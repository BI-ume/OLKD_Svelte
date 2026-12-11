"""Admin API for the ALKIS search log, the table postnas_search_logging (MIGRATION.md, Phase 9).

Read only: the log is legally required, so the app offers no way to change or
delete entries. Entries come from this app (munimap/alkis) and possibly from
QGIS with the norBIT plugin, which writes to the same table.

Registers its routes on admin_bp, so the blueprint's guard (admin session, see
views.py) covers them. The parcel role (ALKIS_DATABASE_URL) needs SELECT on the
table besides INSERT.
"""
import csv
import datetime
import io
from itertools import chain

from flask import Response, jsonify, request, stream_with_context
from sqlalchemy import text

from munimap.admin.views import admin_bp, log
from munimap.alkis.db import AlkisUnavailable, connect
from munimap.alkis.queries import _like

PAGE_SIZE = 100

_COLUMNS = 'datum, username, requesttype, search, result, aktenzeichen, firma, sachbearbeiter, art_interesse'

# Column order of the old monthly CSV files, plus the parcels found
_CSV_HEADER = ['Funktion', 'Flurstücks-ID/ Suchbegriffe', 'Benutzername', 'Firma', 'Aktenzeichen',
               'Sachbearbeiter', 'Art des berechtigten Interesses', 'Uhrzeit', 'Datum',
               'Ergebnis (Flurstücke)']


class _BadFilter(Exception):
    pass


def _date(value, name):
    try:
        return datetime.date.fromisoformat(value)
    except ValueError:
        raise _BadFilter(f'{name}: Datum bitte als JJJJ-MM-TT angeben')


def _filters(args):
    """WHERE clause and parameters from the query string: from, to, user, type, q."""
    where, params = [], {}
    if args.get('from'):
        where.append('datum >= :date_from')
        params['date_from'] = _date(args['from'], 'Von')
    if args.get('to'):
        # Including the whole day
        where.append('datum < :date_to')
        params['date_to'] = _date(args['to'], 'Bis') + datetime.timedelta(days=1)
    if args.get('user', '').strip():
        where.append("username ILIKE :user ESCAPE '\\'")
        params['user'] = f"%{_like(args['user'].strip())}%"
    if args.get('type'):
        where.append('requesttype = :type')
        params['type'] = args['type']
    if args.get('q', '').strip():
        # Also the parcels found: who looked at parcel X?
        where.append("(search ILIKE :q ESCAPE '\\' OR aktenzeichen ILIKE :q ESCAPE '\\' "
                     "OR firma ILIKE :q ESCAPE '\\' OR sachbearbeiter ILIKE :q ESCAPE '\\' "
                     "OR array_to_string(result, ' ') ILIKE :q ESCAPE '\\')")
        params['q'] = f"%{_like(args['q'].strip())}%"
    return (' WHERE ' + ' AND '.join(where)) if where else '', params


def _unavailable(e):
    log.error('ALKIS database: %s', e)
    return jsonify({'error': 'Die ALKIS-Datenbank ist nicht erreichbar.'}), 503


@admin_bp.get('/api/alkis-logs')
def list_alkis_logs():
    """One page of entries, newest first, with the total and the request types for the filter."""
    try:
        where, params = _filters(request.args)
        page = max(int(request.args.get('page', 1)), 1)
    except (_BadFilter, ValueError) as e:
        return jsonify({'error': str(e) if isinstance(e, _BadFilter) else 'Ungültige Seite'}), 400
    try:
        with connect() as conn:
            total = conn.execute(text(f'SELECT count(*) FROM postnas_search_logging{where}'), params).scalar()
            rows = conn.execute(text(
                f'SELECT {_COLUMNS} FROM postnas_search_logging{where} '
                'ORDER BY datum DESC LIMIT :limit OFFSET :offset'),
                {**params, 'limit': PAGE_SIZE, 'offset': (page - 1) * PAGE_SIZE}).mappings().all()
            types = conn.execute(text(
                'SELECT DISTINCT requesttype FROM postnas_search_logging '
                'WHERE requesttype IS NOT NULL ORDER BY 1')).scalars().all()
    except AlkisUnavailable as e:
        return _unavailable(e)

    entries = [{**row, 'datum': row['datum'].isoformat(timespec='seconds'), 'result': row['result'] or []}
               for row in rows]
    return jsonify({'entries': entries, 'total': total, 'page': page, 'pageSize': PAGE_SIZE,
                    'requestTypes': types})


def _csv_line(values):
    buffer = io.StringIO()
    csv.writer(buffer, delimiter=';', quotechar='"', quoting=csv.QUOTE_ALL, lineterminator='\n').writerow(values)
    return buffer.getvalue()


@admin_bp.get('/api/alkis-logs.csv')
def download_alkis_logs():
    """All entries matching the filters as CSV, oldest first, streamed."""
    try:
        where, params = _filters(request.args)
    except _BadFilter as e:
        return jsonify({'error': str(e)}), 400

    def rows():
        with connect() as conn:
            result = conn.execution_options(yield_per=1000).execute(text(
                f'SELECT {_COLUMNS} FROM postnas_search_logging{where} ORDER BY datum'), params)
            # BOM: Excel then reads the umlauts as UTF-8
            yield '﻿' + _csv_line(_CSV_HEADER)
            for r in result.mappings():
                yield _csv_line([r['requesttype'], r['search'], r['username'], r['firma'], r['aktenzeichen'],
                                 r['sachbearbeiter'], r['art_interesse'], r['datum'].strftime('%H:%M:%S'),
                                 r['datum'].strftime('%d.%m.%Y'), ', '.join(r['result'] or [])])

    lines = stream_with_context(rows())
    try:
        # Runs the query now, so a database error still gets a proper answer
        first = next(lines)
    except AlkisUnavailable as e:
        return _unavailable(e)

    period = '_'.join(filter(None, [
        params['date_from'].isoformat() if 'date_from' in params else None,
        (params['date_to'] - datetime.timedelta(days=1)).isoformat() if 'date_to' in params else None,
    ]))
    filename = f'alkis-protokoll{"_" + period if period else ""}.csv'
    return Response(chain([first], lines), mimetype='text/csv; charset=utf-8', headers={
        'Content-Disposition': f'attachment; filename="{filename}"',
        'Cache-Control': 'private, no-store',
    })
