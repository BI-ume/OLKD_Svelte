"""ALKIS API under /api/v1/alkis (MIGRATION.md, Phase 9).

Two kinds of clients:
- browsers with the session cookie (logged in or not). They send the session's
  X-CSRF-Token on every request, reads included: otherwise another site could make
  the browser run an owner lookup and put a false entry into a legally required log.
- other clients, e.g. a QGIS plugin, with HTTP Basic and an existing account, under
  the same rules as the login form (inactive, expired, failed-attempt lockout). The
  server never asks for Basic credentials (no WWW-Authenticate), so browsers never
  store and resend them.

Logged lookups — Flurstücksnachweis and owner search — are POSTs with a JSON body,
so names and case numbers stay out of URLs and web server logs. The log entry is
written before the answer; if it cannot be written, there is no answer.
"""
import logging

from flask import Blueprint, current_app, g, jsonify, request
from flask_login import current_user

from munimap.alkis import INTEREST_KINDS
from munimap.alkis import queries
from munimap.alkis.db import AlkisUnavailable, connect
from munimap.alkis.queries import InvalidQuery
from munimap.auth.credentials import CredentialsRefused, check_credentials
from munimap.csrf import check_csrf

log = logging.getLogger('munimap.alkis')

alkis_bp = Blueprint('alkis', __name__, url_prefix='/api/v1/alkis')

_NO_RIGHTS = {'owner': False, 'official': False, 'legitimation': False}
_LEGITIMATION_FIELDS = ('firma', 'aktenzeichen', 'sachbearbeiter', 'art')
_MAX_FIELD_LENGTH = 200


class LegitimationMissing(Exception):
    pass


def _error(message, status=400, **extra):
    return jsonify({'error': message, **extra}), status


@alkis_bp.before_request
def authenticate():
    g.alkis_user = None
    auth = request.authorization
    if auth is not None:
        if auth.type != 'basic':
            return _error('Nur HTTP Basic wird unterstützt', 401)
        try:
            g.alkis_user = check_credentials(auth.username, auth.password)
        except CredentialsRefused as e:
            return _error(e.message, e.status)
        return None

    refused = check_csrf(include_reads=True)
    if refused:
        return refused
    if current_user.is_authenticated:
        g.alkis_user = current_user
    return None


@alkis_bp.after_request
def no_caching(response):
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@alkis_bp.errorhandler(AlkisUnavailable)
def alkis_unavailable(e):
    log.error('ALKIS database: %s', e)
    return _error('Die ALKIS-Datenbank ist nicht erreichbar.', 503)


@alkis_bp.errorhandler(InvalidQuery)
def invalid_query(e):
    return _error(str(e), 400)


@alkis_bp.errorhandler(LegitimationMissing)
def legitimation_missing(e):
    return _error('Bitte geben Sie Firma, Aktenzeichen, Sachbearbeiter und die Art des '
                  'berechtigten Interesses an.', 400, code='legitimation')


def _rights():
    user = g.alkis_user
    return user.alkis_rights if user is not None else dict(_NO_RIGHTS)


def _username():
    return g.alkis_user.name if g.alkis_user is not None else 'guest'


def _body():
    data = request.get_json()
    if not isinstance(data, dict):
        raise InvalidQuery('JSON-Objekt erwartet')
    return data


def _crs(value):
    """EPSG code as 25832 or 'EPSG:25832'; default: the database's."""
    if value in (None, ''):
        return current_app.config['ALKIS_EPSG']
    code = str(value).upper().removeprefix('EPSG:')
    if not code.isdigit():
        raise InvalidQuery('crs bitte als EPSG-Code angeben, z. B. EPSG:25832')
    return int(code)


def _legitimation(body):
    """The legitimation fields; all required for the legitimation group."""
    raw = body.get('legitimation') or {}
    if not isinstance(raw, dict):
        raise InvalidQuery('legitimation muss ein Objekt sein')
    data = {k: (str(raw.get(k) or '').strip()[:_MAX_FIELD_LENGTH] or None) for k in _LEGITIMATION_FIELDS}
    if data['art'] is not None and data['art'] not in INTEREST_KINDS:
        raise InvalidQuery('Unbekannte Art des berechtigten Interesses')
    if _rights()['legitimation'] and not all(data.values()):
        raise LegitimationMissing()
    return data


def _feature_collection(features, crs, truncated):
    return {
        'type': 'FeatureCollection',
        'crs': {'type': 'name', 'properties': {'name': f'urn:ogc:def:crs:EPSG::{crs}'}},
        'features': features,
        'truncated': truncated,
        'maxResults': queries.MAX_RESULTS,
    }


@alkis_bp.get('/rights')
def rights():
    """What the caller may do, and the kinds of legitimate interest for the form."""
    user = g.alkis_user
    return jsonify({'user': user.name if user is not None else None, **_rights(),
                    'interestKinds': INTEREST_KINDS})


@alkis_bp.get('/gemarkungen')
def gemarkungen():
    with connect() as conn:
        return jsonify(queries.gemarkungen(conn))


@alkis_bp.get('/gemarkungen/<gemarkung>/fluren')
def fluren(gemarkung):
    with connect() as conn:
        return jsonify(queries.fluren(conn, gemarkung))


@alkis_bp.get('/streets')
def streets():
    with connect() as conn:
        return jsonify(queries.streets(conn, request.args.get('q', '')))


@alkis_bp.get('/streets/<street>/housenumbers')
def housenumbers(street):
    with connect() as conn:
        numbers, without = queries.housenumbers(conn, street)
    return jsonify({'housenumbers': numbers, 'withoutNumber': without})


@alkis_bp.get('/parcels')
def parcels():
    """Parcels at a point or by Kennzeichen, Gemarkung/Flur/Flurstück or street — not logged.

    Exactly one of: x+y | kennzeichen | gemarkung[+flur, zaehler, nenner] | street[+housenumber]
    """
    args = request.args
    crs = _crs(args.get('crs'))
    modes = [m for m in ('x', 'kennzeichen', 'gemarkung', 'street') if args.get(m)]
    if len(modes) != 1:
        raise InvalidQuery('Genau eine Suche angeben: x und y, kennzeichen, gemarkung oder street')
    mode = modes[0]

    if mode == 'x':
        try:
            x, y = float(args['x']), float(args.get('y', ''))
        except ValueError:
            raise InvalidQuery('x und y müssen Zahlen sein')
        where, params = queries.at_point(x, y, crs, current_app.config['ALKIS_EPSG'])
    elif mode == 'kennzeichen':
        where, params = queries.by_kennzeichen(args['kennzeichen'], current_app.config['ALKIS_LAND'])
    elif mode == 'gemarkung':
        where, params = queries.by_gemarkung(args['gemarkung'], args.get('flur'),
                                             args.get('zaehler'), args.get('nenner'))
    else:
        where, params = queries.by_street(args['street'], args.get('housenumber') or None)

    with connect() as conn:
        decimals = queries.crs_info(conn, crs)
        features, truncated = queries.parcels(conn, where, params, crs, decimals)
    return jsonify(_feature_collection(features, crs, truncated))


@alkis_bp.post('/parcels/owner-search')
def owner_search():
    """Parcels by owner name — owner right only, logged. Body: {name, crs, legitimation}."""
    if not _rights()['owner']:
        if g.alkis_user is None:
            return _error('Nicht angemeldet', 401)
        return _error('Keine Berechtigung für Eigentümerdaten', 403)
    body = _body()
    crs = _crs(body.get('crs'))
    legitimation = _legitimation(body)
    name = str(body.get('name') or '').strip()
    where, params = queries.by_owner(name)

    with connect(owner=True) as conn:
        decimals = queries.crs_info(conn, crs)
        features, truncated = queries.parcels(conn, where, params, crs, decimals)
    with connect() as conn:
        queries.log_search(conn, _username(), 'eigentuemerSuche', name,
                           [f['properties']['flsnr'] for f in features], legitimation)
    return jsonify(_feature_collection(features, crs, truncated))


@alkis_bp.post('/parcels/<gml_id>/nachweis')
def nachweis(gml_id):
    """The Flurstücksnachweis, with Bestände and owners for the owner right — logged.

    Body: {crs, legitimation}.
    """
    body = _body()
    crs = _crs(body.get('crs'))
    legitimation = _legitimation(body)
    with_owners = _rights()['owner']

    with connect() as conn:
        decimals = queries.crs_info(conn, crs)
        result = queries.nachweis(conn, gml_id, crs, decimals)
    if result is None:
        return _error('Flurstück nicht gefunden', 404)
    if with_owners:
        with connect(owner=True) as conn:
            result['bestaende'] = queries.bestaende(conn, result['flsnr'])

    # The plugin's request types: with owners 'eigentuemerInfo'
    requesttype = 'eigentuemerInfo' if with_owners else 'flurstuecksnachweis'
    with connect() as conn:
        queries.log_search(conn, _username(), requesttype, result['flsnr'], [result['flsnr']], legitimation)
    return jsonify(result)
