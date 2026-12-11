"""Connections to the ALKIS database: one pool per role, created on first use."""
from contextlib import contextmanager

import sqlalchemy as sa
from flask import current_app
from sqlalchemy.exc import DBAPIError

_engines = {}


class AlkisUnavailable(Exception):
    """The ALKIS database is not configured or not reachable."""


def configured():
    return bool(current_app.config.get('ALKIS_DATABASE_URL'))


def _engine(url):
    schema = current_app.config['ALKIS_DB_SCHEMA']
    key = (url, schema)
    if key not in _engines:
        _engines[key] = sa.create_engine(
            url,
            pool_pre_ping=True,
            connect_args={'options': f'-c search_path={schema},public -c statement_timeout=30000'},
        )
    return _engines[key]


@contextmanager
def connect(owner=False):
    """A transaction on the parcel role, or on the owner role if `owner`."""
    config = current_app.config
    url = config['ALKIS_DATABASE_URL']
    if owner:
        url = config['ALKIS_OWNER_DATABASE_URL'] or url
    if not url:
        raise AlkisUnavailable('ALKIS database not configured')
    try:
        with _engine(url).begin() as conn:
            yield conn
    except DBAPIError as e:
        raise AlkisUnavailable(f'{e.__class__.__name__}: {e.orig}') from e
