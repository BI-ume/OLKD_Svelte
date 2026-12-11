"""SQL against a norGIS ALKIS-Import database (GeoInfoDok 7.1, branch gid7).

The queries follow the norBIT QGIS plugin (github.com/norBIT/alkisplugin:
qgisclasses.py ALKISSearch and ALKISOwnerInfo.getPage, alkisplugin.py retrieve),
Copyright (C) Jürgen E. Fischer, norBIT GmbH, GPLv2 or later. Unlike the plugin,
every value is passed as a bind parameter.
"""
import json
import re

from natsort import natsorted
from sqlalchemy import text

# The plugin's default highlight threshold
MAX_RESULTS = 1000
MAX_STREETS = 50

_PARCELS = """
SELECT a.gml_id, f.flsnr, f.gemashl, g.gemarkung, f.flr, f.flsnrk, f.amtlflsfl,
       st_asgeojson(st_transform(a.wkb_geometry, :crs), :decimals) AS geometry
FROM ax_flurstueck a
JOIN fs ON fs.fs_obj = a.gml_id
JOIN flurst f ON f.flsnr = fs.alb_key AND f.ff_stand = 0
LEFT JOIN gema_shl g ON g.gemashl = f.gemashl
WHERE a.endet IS NULL AND ({where})
ORDER BY f.flsnr
LIMIT :limit
"""

_LAGE_MIT = """EXISTS (
    SELECT 1 FROM ax_lagebezeichnungmithausnummer h
    JOIN ax_lagebezeichnungkatalogeintrag k USING (land, regierungsbezirk, kreis, gemeinde, lage)
    WHERE h.endet IS NULL AND k.endet IS NULL AND ARRAY[h.gml_id] <@ a.weistauf
      AND k.schluesselgesamt = :street{hausnummer})"""

_LAGE_OHNE = """EXISTS (
    SELECT 1 FROM ax_lagebezeichnungohnehausnummer h
    JOIN ax_lagebezeichnungkatalogeintrag k USING (land, regierungsbezirk, kreis, gemeinde, lage)
    WHERE h.endet IS NULL AND k.endet IS NULL AND ARRAY[h.gml_id] <@ a.zeigtauf
      AND k.schluesselgesamt = :street)"""


class InvalidQuery(ValueError):
    """Input that cannot become a query; the message is meant for the user."""


def _like(value):
    """`value` as a literal inside a LIKE pattern (escape character backslash)."""
    return re.sub(r'([\\%_])', r'\\\1', value)


def _clean(value):
    """Strings without the padding of the char(n) columns; empty becomes None."""
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def _rows(conn, sql, **params):
    return [{k: _clean(v) for k, v in row._mapping.items()}
            for row in conn.execute(text(sql), params)]


def crs_info(conn, crs):
    """Number of decimals for coordinates in `crs`; InvalidQuery if PostGIS does not know it."""
    srtext = conn.execute(text('SELECT srtext FROM spatial_ref_sys WHERE srid = :crs'),
                          {'crs': crs}).scalar()
    if srtext is None:
        raise InvalidQuery(f'Unbekanntes Koordinatensystem EPSG:{crs}')
    return 7 if srtext.startswith(('GEOGCS', 'GEOGCRS')) else 2


def _flurstueck(flsnrk):
    """'00904/001' → '904/1', '00904/000' → '904'."""
    if not flsnrk:
        return None
    zaehler, _, nenner = flsnrk.partition('/')
    zaehler = str(int(zaehler)) if zaehler.isdigit() else zaehler
    if nenner.isdigit() and int(nenner) == 0 or not nenner:
        return zaehler
    return f'{zaehler}/{int(nenner) if nenner.isdigit() else nenner}'


def _flur(flr):
    return int(flr) if flr and flr.isdigit() else flr


def _feature(row):
    return {
        'type': 'Feature',
        'id': row['gml_id'],
        'geometry': json.loads(row['geometry']) if row['geometry'] else None,
        'properties': {
            'flsnr': row['flsnr'],
            'gemarkungsnummer': row['gemashl'],
            'gemarkung': row['gemarkung'],
            'flur': _flur(row['flr']),
            'flurstueck': _flurstueck(row['flsnrk']),
            'flaeche': row['amtlflsfl'],
        },
    }


def parcels(conn, where, params, crs, decimals):
    """Parcels matching `where` (on ax_flurstueck a / flurst f) as GeoJSON features.

    Returns (features, truncated).
    """
    sql = _PARCELS.format(where=where)
    rows = _rows(conn, sql, crs=crs, decimals=decimals, limit=MAX_RESULTS + 1, **params)
    return [_feature(r) for r in rows[:MAX_RESULTS]], len(rows) > MAX_RESULTS


# --- Filters: (where, params) for parcels() ---------------------------------

def at_point(x, y, crs, db_srid):
    where = ('st_contains(a.wkb_geometry, '
             'st_transform(st_setsrid(st_makepoint(:x, :y), :crs), :db_srid))')
    return where, {'x': x, 'y': y, 'db_srid': db_srid}


def by_kennzeichen(value, land):
    """Gemarkung-Flur-Zähler/Nenner, e.g. 052853-92-904/1, 2853-92-904 or 2853-904.

    As the plugin's free-text search; a four-digit Gemarkung gets the Land prefix.
    """
    m = re.fullmatch(r'\s*(\d+)(?:-(\d+))?-(\d+)(?:/(\d+))?\s*', value or '')
    if not m:
        raise InvalidQuery('Kennzeichen bitte als Gemarkung-Flur-Zähler/Nenner angeben, '
                           'z. B. 2853-92-904/1')
    gemarkung, flur, zaehler, nenner = m.groups()
    if len(gemarkung) <= 4:
        gemarkung = land + gemarkung.zfill(4)
    pattern = gemarkung.zfill(6)
    pattern += f'{int(flur):03d}' if flur and int(flur) > 0 else '___'
    pattern += f'{int(zaehler):05d}'
    pattern += f'{int(nenner):04d}' if nenner and int(nenner) > 0 else '____'
    return "a.flurstueckskennzeichen LIKE :kennzeichen || '%'", {'kennzeichen': pattern}


def by_gemarkung(gemarkung, flur=None, zaehler=None, nenner=None):
    where = ['f.gemashl = :gemarkung']
    params = {'gemarkung': gemarkung}
    if flur:
        if not flur.isdigit():
            raise InvalidQuery('Die Flur ist eine Zahl')
        where.append('f.flr = :flur')
        params['flur'] = f'{int(flur):03d}'
    for name, value in (('Zähler', zaehler), ('Nenner', nenner)):
        if value and not value.isdigit():
            raise InvalidQuery(f'Der {name} ist eine Zahl')
    if zaehler:
        where.append("split_part(f.flsnrk, '/', 1) = :zaehler")
        params['zaehler'] = f'{int(zaehler):05d}'
    if nenner:
        where.append("split_part(f.flsnrk, '/', 2) = :nenner")
        params['nenner'] = f'{int(nenner):03d}'
    return ' AND '.join(where), params


def by_street(street, hausnummer=None):
    """`hausnummer`: None for all parcels of the street, 'ohne' for those without number."""
    params = {'street': street}
    if hausnummer is None:
        return f"{_LAGE_MIT.format(hausnummer='')} OR {_LAGE_OHNE}", params
    if hausnummer.lower() == 'ohne':
        return _LAGE_OHNE, params
    params['hausnummer'] = hausnummer
    return _LAGE_MIT.format(hausnummer=' AND h.hausnummer = :hausnummer'), params


def by_owner(name):
    """Every word must occur in the owner's name (case-insensitive), as in the plugin."""
    words = (name or '').split()
    if not any(len(w) >= 3 for w in words):
        raise InvalidQuery('Bitte mindestens ein Wort mit drei oder mehr Zeichen angeben')
    params = {f'w{i}': f'%{_like(w.lower())}%' for i, w in enumerate(words)}
    conditions = ' AND '.join(f"lower(e.name1) LIKE :w{i} ESCAPE '\\'" for i in range(len(words)))
    where = ('a.gml_id IN (SELECT fs.fs_obj FROM fs '
             'JOIN eignerart ea ON ea.flsnr = fs.alb_key '
             'JOIN eigner e ON e.bestdnr = ea.bestdnr '
             f'WHERE {conditions})')
    return where, params


# --- Lists for the search forms ---------------------------------------------

def gemarkungen(conn):
    return _rows(conn, """
        SELECT g.gemashl AS key, g.gemarkung AS name
        FROM gema_shl g
        WHERE EXISTS (SELECT 1 FROM flurst f WHERE f.gemashl = g.gemashl AND f.ff_stand = 0)
        ORDER BY g.gemarkung""")


def fluren(conn, gemarkung):
    rows = _rows(conn, """
        SELECT DISTINCT flr FROM flurst WHERE gemashl = :gemarkung AND ff_stand = 0 ORDER BY flr""",
                 gemarkung=gemarkung)
    return [_flur(r['flr']) for r in rows]


def streets(conn, prefix):
    if len((prefix or '').strip()) < 2:
        raise InvalidQuery('Bitte mindestens zwei Zeichen angeben')
    return _rows(conn, """
        SELECT DISTINCT k.bezeichnung AS name, k.schluesselgesamt AS key
        FROM ax_lagebezeichnungkatalogeintrag k
        WHERE k.endet IS NULL AND k.bezeichnung ILIKE :prefix ESCAPE '\\'
          AND (EXISTS (SELECT 1 FROM ax_lagebezeichnungmithausnummer m
                       WHERE m.endet IS NULL
                         AND (m.land, m.regierungsbezirk, m.kreis, m.gemeinde, m.lage)
                           = (k.land, k.regierungsbezirk, k.kreis, k.gemeinde, k.lage))
            OR EXISTS (SELECT 1 FROM ax_lagebezeichnungohnehausnummer o
                       WHERE o.endet IS NULL
                         AND (o.land, o.regierungsbezirk, o.kreis, o.gemeinde, o.lage)
                           = (k.land, k.regierungsbezirk, k.kreis, k.gemeinde, k.lage)))
        ORDER BY 1
        LIMIT :limit""", prefix=_like(prefix.strip()) + '%', limit=MAX_STREETS)


def housenumbers(conn, street):
    """House numbers of a street, and whether parcels without number exist ('ohne')."""
    rows = _rows(conn, """
        SELECT DISTINCT h.hausnummer
        FROM ax_lagebezeichnungmithausnummer h
        JOIN ax_lagebezeichnungkatalogeintrag k USING (land, regierungsbezirk, kreis, gemeinde, lage)
        WHERE h.endet IS NULL AND k.endet IS NULL AND k.schluesselgesamt = :street""", street=street)
    without = conn.execute(text("""
        SELECT EXISTS (
            SELECT 1 FROM ax_lagebezeichnungohnehausnummer h
            JOIN ax_lagebezeichnungkatalogeintrag k USING (land, regierungsbezirk, kreis, gemeinde, lage)
            WHERE h.endet IS NULL AND k.endet IS NULL AND k.schluesselgesamt = :street)"""),
        {'street': street}).scalar()
    return natsorted(r['hausnummer'] for r in rows if r['hausnummer']), bool(without)


# --- Flurstücksnachweis -----------------------------------------------------

def nachweis(conn, gml_id, crs, decimals):
    """The Flurstücksnachweis without land-register data, or None if the parcel is unknown."""
    parcel = _rows(conn, """
        SELECT f.*, g.gemarkung,
               st_asgeojson(st_transform(a.wkb_geometry, :crs), :decimals) AS geometry
        FROM ax_flurstueck a
        JOIN fs ON fs.fs_obj = a.gml_id
        JOIN flurst f ON f.flsnr = fs.alb_key AND f.ff_stand = 0
        LEFT JOIN gema_shl g ON g.gemashl = f.gemashl
        WHERE a.gml_id = :id AND a.endet IS NULL""", id=gml_id, crs=crs, decimals=decimals)
    if len(parcel) != 1:
        return None
    p = parcel[0]
    flsnr = p['flsnr']

    result = {
        'id': gml_id,
        'flsnr': flsnr,
        'gemarkungsnummer': p['gemashl'],
        'gemarkung': p['gemarkung'],
        'flur': _flur(p['flr']),
        'flurstueck': _flurstueck(p['flsnrk']),
        'flurkarte': p['flurknr'],
        'entstehung': p['entst'],
        'fortfuehrung': p['fortf'],
        'flaeche': p['amtlflsfl'],
        'lage': p['lagebez'],
        'anliegervermerk': p['anl_verm'],
        'baulastenblatt': p['blbnr'],
        'geometry': json.loads(p['geometry']) if p['geometry'] else None,
    }

    result['strassen'] = _rows(conn, """
        SELECT s.strname AS strasse, st.hausnr AS hausnummer
        FROM strassen st JOIN str_shl s ON s.strshl = st.strshl
        WHERE st.flsnr = :flsnr AND st.ff_stand = 0
        ORDER BY s.strname, coalesce(substring(st.hausnr FROM '^(\\d+)$')::integer, 0), st.hausnr""",
                               flsnr=flsnr)

    result['nutzung'] = _rows(conn, """
        SELECT nu.nutzung, nu.nutzshl AS schluessel, nullif(trim(n.fl), '')::numeric AS flaeche
        FROM nutz_21 n JOIN nutz_shl nu ON nu.nutzshl = n.nutzsl
        WHERE n.flsnr = :flsnr AND n.ff_stand = 0
        ORDER BY 3 DESC NULLS LAST""", flsnr=flsnr)

    result['bewertung'] = _rows(conn, """
        SELECT coalesce(k.beschreibung, '(' || b.klassifizierung || ')', '(Klassifizierung fehlt)') AS text,
               st_area(st_intersection(a.wkb_geometry, b.wkb_geometry))::int AS flaeche
        FROM ax_flurstueck a
        JOIN ax_bewertung b ON st_relate(a.wkb_geometry, b.wkb_geometry, '2********')
        LEFT JOIN ax_klassifizierung_bewertung k ON k.wert = b.klassifizierung
        WHERE a.gml_id = :id AND a.endet IS NULL AND b.endet IS NULL""", id=gml_id)

    result['bodenschaetzung'] = _rows(conn, """
        SELECT array_to_string(ARRAY[
                 (SELECT beschreibung FROM ax_nutzungsart_bodenschaetzung WHERE wert = b.nutzungsart),
                 'Bodenart ' || (SELECT beschreibung FROM ax_bodenart_bodenschaetzung WHERE wert = b.bodenart),
                 (SELECT beschreibung FROM ax_bodenstufe WHERE wert = b.bodenstufe),
                 'Zustandsstufe ' || (SELECT beschreibung FROM ax_zustandsstufe WHERE wert = b.zustandsstufe),
                 'Entstehungsart(en) ' || (SELECT array_to_string(array_agg(beschreibung), ', ')
                                           FROM ax_entstehungsart WHERE wert = ANY(b.entstehungsart)),
                 (SELECT beschreibung FROM ax_klimastufe WHERE wert = b.klimastufe),
                 CASE WHEN b.nutzungsart < 3000 THEN 'Bodenzahl' ELSE 'Grünlandgrundzahl' END
                   || ' ' || b.bodenzahlodergruenlandgrundzahl,
                 CASE WHEN b.nutzungsart < 3000 THEN 'Ackerzahl' ELSE 'Grünlandzahl' END
                   || ' ' || b.ackerzahlodergruenlandzahl,
                 'sonstige Angaben ' || (SELECT array_to_string(array_agg(beschreibung), ', ')
                                         FROM ax_sonstigeangaben_bodenschaetzung WHERE wert = ANY(b.sonstigeangaben)),
                 'Ertragsmesszahl ' || alkis_toint(b.ackerzahlodergruenlandzahl)
                   * st_area(st_intersection(a.wkb_geometry, b.wkb_geometry))::int / 100
               ], ', ') AS text,
               st_area(st_intersection(a.wkb_geometry, b.wkb_geometry))::int AS flaeche,
               (alkis_toint(b.ackerzahlodergruenlandzahl)
                 * st_area(st_intersection(a.wkb_geometry, b.wkb_geometry)) / 100)::int AS emz
        FROM ax_flurstueck a
        JOIN ax_bodenschaetzung b ON st_relate(a.wkb_geometry, b.wkb_geometry, '2********')
        WHERE a.gml_id = :id AND a.endet IS NULL AND b.endet IS NULL
        ORDER BY 2 DESC""", id=gml_id)
    emz = [r.pop('emz') for r in result['bodenschaetzung']]
    result['ertragsmesszahl'] = sum(e for e in emz if e is not None) if any(e is not None for e in emz) else None

    result['ausfuehrendeStellen'] = [r['afst_txt'] for r in _rows(conn, """
        SELECT af.afst_txt FROM ausfst au JOIN afst_shl af ON af.ausf_st = au.ausf_st
        WHERE au.flsnr = :flsnr AND au.ff_stand = 0""", flsnr=flsnr)]

    stand = conn.execute(text("SELECT max(nullif(datadate, '')) FROM alkis_importe")).scalar()
    result['stand'] = stand[:10] if stand else None
    return result


def bestaende(conn, flsnr):
    """Land-register records of a parcel with their owners — owner role only."""
    rows = _rows(conn, """
        SELECT b.bestdnr AS bestandsnummer, b.gbbz AS grundbuchbezirk, b.gbblnr AS grundbuchblatt,
               (SELECT d.bezeichnung FROM ax_buchungsblattbezirk bbb
                JOIN ax_dienststelle d ON bbb.gehoertzu_land || bbb.gehoertzu_stelle = d.schluesselgesamt
                                      AND d.stellenart = '1000'
                WHERE b.gbbz = bbb.bezirk AND substr(b.bestdnr, 1, 2) = bbb.land LIMIT 1) AS amtsgericht,
               ea.anteil, (SELECT eignerart FROM eign_shl WHERE eign_shl.b = ea.b) AS buchungsart,
               ea.bvnr AS "laufendeNummer"
        FROM eignerart ea JOIN bestand b ON b.bestdnr = ea.bestdnr AND b.ff_stand = 0
        WHERE ea.flsnr = :flsnr AND ea.ff_stand = 0
        ORDER BY ea.b, b.bestdnr""", flsnr=flsnr)
    for row in rows:
        row['eigentuemer'] = _rows(conn, """
            SELECT antverh AS anteil, namensnr AS namensnummer, name1, name2, name3, name4
            FROM eigner WHERE bestdnr = :bestdnr AND ff_stand = 0
            ORDER BY coalesce(namensnr, '0')""", bestdnr=row['bestandsnummer'])
    return rows


# --- Search log (the plugin's table, see alkis-dev/search-logging.sql) ------

def log_search(conn, username, requesttype, search, result, legitimation):
    conn.execute(text("""
        INSERT INTO postnas_search_logging
            (datum, username, requesttype, search, result, aktenzeichen, firma, sachbearbeiter, art_interesse)
        VALUES (now(), :username, :requesttype, :search, :result, :aktenzeichen, :firma,
                :sachbearbeiter, :art_interesse)"""), {
        'username': username,
        'requesttype': requesttype,
        'search': search,
        'result': list(result),
        'aktenzeichen': legitimation.get('aktenzeichen'),
        'firma': legitimation.get('firma'),
        'sachbearbeiter': legitimation.get('sachbearbeiter'),
        'art_interesse': legitimation.get('art'),
    })
