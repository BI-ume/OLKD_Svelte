"""Baseline: the user database schema as left by the AngularJS app

Revision ID: f25bceb5b510
Revises:
Create Date: 2026-10-02

Carries the revision ID of the AngularJS app's newest migration
(make_timestamp_tz_aware), so an AngularJS database, which is already at that
revision, counts as up to date and this migration never runs against it.
It only builds fresh databases (local SQLite development).

Column types follow the existing PostgreSQL schema, including the Mapbender
columns the app does not use, so that local development sees the same
lengths, defaults and constraints as production.
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision = 'f25bceb5b510'
down_revision = None
branch_labels = None
depends_on = None


class _PostGISGeometry(sa.types.UserDefinedType):
    cache_ok = True

    def get_col_spec(self, **kw):
        return 'geometry(GEOMETRY,25832)'


def upgrade():
    mb_role = op.create_table(
        'mb_role',
        sa.Column('role_id', sa.Integer(), nullable=False),
        sa.Column('role_name', sa.String(50), nullable=True),
        sa.Column('role_description', sa.String(255), nullable=True),
        sa.Column('role_exclude_auth', sa.Integer(), nullable=False, server_default='0'),
        sa.PrimaryKeyConstraint('role_id', name='role_id')
    )
    # mb_user_mb_group.mb_user_mb_group_type defaults to 1 and references this table
    op.bulk_insert(mb_role, [
        {'role_id': 1, 'role_name': 'standard role', 'role_description': 'No special role - old behaviour.', 'role_exclude_auth': 0},
        {'role_id': 2, 'role_name': 'primary', 'role_description': 'Primary group for a mapbender user.', 'role_exclude_auth': 0},
        {'role_id': 3, 'role_name': 'metadata editor', 'role_description': 'Group for which the user can edit and publish metadata.', 'role_exclude_auth': 1},
    ])

    op.create_table(
        'mb_group',
        sa.Column('mb_group_id', sa.Integer(), nullable=False),
        sa.Column('mb_group_name', sa.String(50), nullable=False, server_default=''),
        sa.Column('mb_group_owner', sa.Integer(), nullable=True),
        sa.Column('mb_group_description', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_title', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_ext_id', sa.BigInteger(), nullable=True),
        sa.Column('mb_group_address', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_postcode', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_city', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_stateorprovince', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_country', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_voicetelephone', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_facsimiletelephone', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_email', sa.String(255), nullable=False, server_default=''),
        sa.Column('mb_group_logo_path', sa.Text(), nullable=False, server_default=''),
        sa.Column('mb_group_homepage', sa.String(255), nullable=True),
        sa.PrimaryKeyConstraint('mb_group_id', name='pk_group_id')
    )

    op.create_table(
        'mb_user',
        sa.Column('mb_user_id', sa.Integer(), nullable=False),
        sa.Column('mb_user_name', sa.String(50), nullable=False, server_default=''),
        sa.Column('mb_user_password', sa.String(50), nullable=False, server_default=''),
        sa.Column('mb_user_owner', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('mb_user_description', sa.String(255), nullable=True),
        sa.Column('mb_user_login_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('mb_user_email', sa.String(100), nullable=True),
        sa.Column('mb_user_phone', sa.String(50), nullable=True),
        sa.Column('mb_user_department', sa.String(255), nullable=True),
        sa.Column('mb_user_resolution', sa.Integer(), nullable=False, server_default='72'),
        sa.Column('mb_user_organisation_name', sa.String(255), nullable=True),
        sa.Column('mb_user_position_name', sa.String(255), nullable=True),
        sa.Column('mb_user_phone1', sa.String(255), nullable=True),
        sa.Column('mb_user_facsimile', sa.String(255), nullable=True),
        sa.Column('mb_user_delivery_point', sa.String(255), nullable=True),
        sa.Column('mb_user_city', sa.String(255), nullable=True),
        sa.Column('mb_user_postal_code', sa.Integer(), nullable=True),
        sa.Column('mb_user_country', sa.String(255), nullable=True),
        sa.Column('mb_user_online_resource', sa.String(255), nullable=True),
        sa.Column('mb_user_realname', sa.String(100), nullable=True),
        sa.Column('mb_user_street', sa.String(100), nullable=True),
        sa.Column('mb_user_housenumber', sa.String(50), nullable=True),
        sa.Column('mb_user_reference', sa.String(100), nullable=True),
        sa.Column('mb_user_for_attention_of', sa.String(100), nullable=True),
        sa.Column('mb_user_valid_from', sa.Date(), nullable=True),
        sa.Column('mb_user_valid_to', sa.Date(), nullable=True),
        sa.Column('mb_user_password_ticket', sa.String(100), nullable=True),
        sa.Column('mb_user_digest', sa.Text(), nullable=True),
        sa.Column('mb_user_firstname', sa.String(255), nullable=True, server_default=''),
        sa.Column('mb_user_lastname', sa.String(255), nullable=True, server_default=''),
        sa.Column('mb_user_academictitle', sa.String(255), nullable=True, server_default=''),
        sa.Column('mb_user_dienstkey', sa.String(16), nullable=True),
        sa.Column('mb_new_user_name', sa.String(8), nullable=True),
        sa.Column('mb_user_active', sa.Boolean(), nullable=True),
        sa.Column('mb_user_idm_managed', sa.Boolean(), nullable=True),
        sa.PrimaryKeyConstraint('mb_user_id', name='pk_mb_user_id')
    )
    op.create_index('idx_mb_user_id', 'mb_user', ['mb_user_id'])
    op.create_index('idx_mb_user_name', 'mb_user', ['mb_user_name'])

    op.create_table(
        'mb_user_mb_group',
        sa.Column('fkey_mb_user_id', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('fkey_mb_group_id', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('mb_user_mb_group_type', sa.Integer(), nullable=False, server_default='1'),
        sa.PrimaryKeyConstraint('fkey_mb_user_id', 'fkey_mb_group_id', 'mb_user_mb_group_type',
                                name='pk_fkey_mb_user_mb_group_id'),
        sa.ForeignKeyConstraint(['fkey_mb_user_id'], ['mb_user.mb_user_id'],
                                name='fkey_mb_user_mb_group_mb_use_id', ondelete='CASCADE', onupdate='CASCADE'),
        sa.ForeignKeyConstraint(['mb_user_mb_group_type'], ['mb_role.role_id'],
                                name='fkey_mb_user_mb_group_role_id', ondelete='CASCADE', onupdate='CASCADE'),
        sa.ForeignKeyConstraint(['fkey_mb_group_id'], ['mb_group.mb_group_id'],
                                name='mb_user_mb_group_ibfk_1', ondelete='CASCADE', onupdate='CASCADE')
    )

    op.create_table(
        'mm_layers',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(), nullable=False),
        sa.Column('title', sa.String(), nullable=False),
        sa.PrimaryKeyConstraint('id', name='mm_layers_pkey'),
        sa.UniqueConstraint('name', name='mm_layers_name_key')
    )
    op.create_table(
        'mm_projects',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(), nullable=False),
        sa.PrimaryKeyConstraint('id', name='mm_projects_pkey'),
        sa.UniqueConstraint('name', name='mm_projects_name_key')
    )
    op.create_table(
        'mm_layer_group',
        sa.Column('mm_layer_id', sa.Integer(), nullable=True),
        sa.Column('mb_group_id', sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(['mb_group_id'], ['mb_group.mb_group_id'], name='mm_layer_group_mb_group_id_fkey'),
        sa.ForeignKeyConstraint(['mm_layer_id'], ['mm_layers.id'], name='mm_layer_group_mm_layer_id_fkey')
    )
    op.create_table(
        'mm_project_group',
        sa.Column('mm_project_id', sa.Integer(), nullable=True),
        sa.Column('mb_group_id', sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(['mb_group_id'], ['mb_group.mb_group_id'], name='mm_project_group_mb_group_id_fkey'),
        sa.ForeignKeyConstraint(['mm_project_id'], ['mm_projects.id'], name='mm_project_group_mm_project_id_fkey')
    )

    op.create_table(
        'mm_project_settings',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(), nullable=False),
        sa.Column('project', sa.String(), nullable=False),
        sa.Column('settings', sa.String(), nullable=True),
        sa.PrimaryKeyConstraint('id', name='mm_project_settings_pkey')
    )
    op.create_table(
        'mm_project_settings_user',
        sa.Column('mm_project_settings_id', sa.Integer(), nullable=True),
        sa.Column('mb_user_id', sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(['mb_user_id'], ['mb_user.mb_user_id'],
                                name='mm_project_settings_user_mb_user_id_fkey'),
        sa.ForeignKeyConstraint(['mm_project_settings_id'], ['mm_project_settings.id'],
                                name='mm_project_settings_user_mm_project_settings_id_fkey')
    )
    op.create_table(
        'mm_project_default_settings',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('mm_project_id', sa.Integer(), nullable=True),
        sa.Column('mm_project_settings_id', sa.Integer(), nullable=True),
        sa.Column('mb_user_id', sa.Integer(), nullable=True),
        sa.PrimaryKeyConstraint('id', name='mm_project_default_settings_pkey')
    )

    op.create_table(
        'password_recovery',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('hash', sa.String(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=True),
        sa.Column('valid_till', sa.TIMESTAMP(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['mb_user.mb_user_id'], name='password_recovery_user_id_fkey'),
        sa.PrimaryKeyConstraint('id', name='password_recovery_pkey'),
        sa.UniqueConstraint('hash', name='password_recovery_hash_key')
    )

    # Geometry is PostGIS on PostgreSQL and plain text (WKT) on SQLite until
    # Phase 13 decides on SpatiaLite.
    op.create_table(
        'digitize_features',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('layer_name', sa.String(), nullable=True),
        sa.Column('geometry', sa.Text().with_variant(_PostGISGeometry(), 'postgresql'), nullable=True),
        sa.Column('properties', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True),
        sa.Column('created', sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column('created_by', sa.Integer(), nullable=True),
        sa.Column('modified', sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column('modified_by', sa.Integer(), nullable=True),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_digitize_features_layer_name', 'digitize_features', ['layer_name'])
    if op.get_bind().dialect.name == 'postgresql':
        op.execute('CREATE INDEX idx_digitize_features_geometry ON digitize_features USING gist (geometry)')


def downgrade():
    op.drop_table('digitize_features')
    op.drop_table('password_recovery')
    op.drop_table('mm_project_default_settings')
    op.drop_table('mm_project_settings_user')
    op.drop_table('mm_project_settings')
    op.drop_table('mm_project_group')
    op.drop_table('mm_layer_group')
    op.drop_table('mm_projects')
    op.drop_table('mm_layers')
    op.drop_table('mb_user_mb_group')
    op.drop_table('mb_user')
    op.drop_table('mb_group')
    op.drop_table('mb_role')
