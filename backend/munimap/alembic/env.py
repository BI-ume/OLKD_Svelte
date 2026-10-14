from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool

from munimap.extensions import db, database_uri
import munimap.model  # noqa: F401 — registers the tables on db.metadata

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = db.metadata


def include_name(name, type_, parent_names):
    if type_ == 'table':
        return name != 'spatial_ref_sys'
    return True


def run_migrations_offline():
    context.configure(
        url=database_uri(),
        target_metadata=target_metadata,
        literal_binds=True,
        include_name=include_name
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    connectable = create_engine(database_uri(), poolclass=pool.NullPool)

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_name=include_name
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
