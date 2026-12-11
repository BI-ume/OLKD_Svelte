"""ALKIS API (MIGRATION.md, Phase 9): parcel lookup, Flurstücksnachweis and searches
against a norGIS ALKIS-Import database, for the map app and other clients such as a
QGIS plugin.
"""
import os
import re

INTEREST_KINDS = [
    'Eigentümer/Erbbauberechtigter',
    'Grenznachbar',
    'Erwerber',
    'Kreditangelegenheiten',
    'Auftragsbearbeitung für Gutachtenerstellung',
    'Mieter/Pächter',
    'Erstellung von Bauantrag',
    'Ermächtigung/Vollmacht liegt vor',
    'Schornsteinfeger',
]


def configure_alkis(app):
    """Settings from the environment; the group names as in the AngularJS app."""
    env = os.environ.get
    # Parcel data; the role needs no access to eigner, but INSERT on postnas_search_logging
    app.config['ALKIS_DATABASE_URL'] = env('ALKIS_DATABASE_URL', '')
    # Owner data, only used for users with the owner right; unset: ALKIS_DATABASE_URL
    app.config['ALKIS_OWNER_DATABASE_URL'] = env('ALKIS_OWNER_DATABASE_URL', '')
    schema = env('ALKIS_DB_SCHEMA', 'public')
    if not re.fullmatch(r'[a-z_][a-z0-9_]*', schema):
        raise ValueError(f'ALKIS_DB_SCHEMA is not a plain schema name: {schema!r}')
    app.config['ALKIS_DB_SCHEMA'] = schema
    # Coordinate system of the geometries in the database
    app.config['ALKIS_EPSG'] = int(env('ALKIS_EPSG', '25832'))
    # Land prefix for Flurstückskennzeichen typed with a four-digit Gemarkung
    app.config['ALKIS_LAND'] = env('ALKIS_LAND', '05')

    app.config['ALKIS_LEGITIMATION_GROUP'] = env('ALKIS_LEGITIMATION_GROUP', 'ALKIS_BERECHTIGTES_INTERESSE')
    app.config['ALKIS_WITH_OWNER_GROUP'] = env('ALKIS_WITH_OWNER_GROUP', 'ALKIS_EIGENTUEMER')
    app.config['ALKIS_WITH_OWNER_OFFICIAL'] = env('ALKIS_WITH_OWNER_OFFICIAL', 'ALKIS_EIGENTUEMER_IBR')
