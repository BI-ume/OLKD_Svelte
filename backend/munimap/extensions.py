import os
import sqlite3

from flask_login import LoginManager
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event
from sqlalchemy.engine import Engine

__all__ = ['db', 'login_manager', 'database_uri']

db = SQLAlchemy()
login_manager = LoginManager()

_DEFAULT_SQLITE_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'munimap.sqlite'
)


def database_uri():
    """URI of the user database, shared by the app and Alembic.

    Defaults to a local SQLite file for development; test and production point
    DATABASE_URL at the shared PostgreSQL database.
    """
    uri = os.environ.get('DATABASE_URL')
    if uri:
        return uri
    os.makedirs(os.path.dirname(_DEFAULT_SQLITE_PATH), exist_ok=True)
    return f'sqlite:///{_DEFAULT_SQLITE_PATH}'


@event.listens_for(Engine, 'connect')
def _enable_sqlite_foreign_keys(dbapi_connection, connection_record):
    # SQLite ignores foreign keys unless asked; enforce them so local
    # development fails the same way PostgreSQL does.
    if isinstance(dbapi_connection, sqlite3.Connection):
        cursor = dbapi_connection.cursor()
        cursor.execute('PRAGMA foreign_keys=ON')
        cursor.close()
