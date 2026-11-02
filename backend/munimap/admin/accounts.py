"""Admin API for users, groups and group memberships.

Registers its routes on admin_bp, so the blueprint's guard (admin session +
CSRF token, see views.py) covers them.

An admin cannot lock themselves out: no deleting or deactivating their own
account, and no leaving the admin group. The admin group itself (ADMIN_GROUP)
cannot be renamed or deleted by anyone — that would lock out every admin.
The CLI (munimap/cli.py) remains the way back in.
"""
import datetime

from flask import current_app, jsonify, request
from flask_login import current_user
from sqlalchemy import func
from sqlalchemy.orm import selectinload

from munimap.admin.views import admin_bp
from munimap.extensions import db
from munimap.model import MBGroup, MBUser, ProjectDefaultSettings, password_error

# (JSON key, column, max length from the database schema, required)
USER_TEXT_FIELDS = [
    ('name', 'mb_user_name', 50, True),
    ('firstname', 'mb_user_firstname', 255, True),
    ('lastname', 'mb_user_lastname', 255, True),
    ('academictitle', 'mb_user_academictitle', 255, False),
    ('email', 'mb_user_email', 100, True),
    ('description', 'mb_user_description', 255, False),
    ('phone', 'mb_user_phone', 50, False),
    ('facsimile', 'mb_user_facsimile', 255, False),
    ('street', 'mb_user_street', 100, False),
    ('housenumber', 'mb_user_housenumber', 50, False),
    ('deliveryPoint', 'mb_user_delivery_point', 255, False),
    ('city', 'mb_user_city', 255, False),
    ('country', 'mb_user_country', 255, False),
    ('organisationName', 'mb_user_organisation_name', 255, False),
    ('department', 'mb_user_department', 255, False),
    ('positionName', 'mb_user_position_name', 255, False),
    ('dienstkey', 'mb_user_dienstkey', 16, False),
]

GROUP_TEXT_FIELDS = [
    ('name', 'mb_group_name', 50, True),
    ('title', 'mb_group_title', 255, True),
    ('description', 'mb_group_description', 255, False),
]

REQUIRED = 'Pflichtfeld'


class ValidationFailed(Exception):
    def __init__(self, errors):
        self.errors = errors


def _invalid(errors):
    return jsonify({'error': 'Bitte prüfen Sie die markierten Felder.', 'errors': errors}), 400


def _refused(message):
    return jsonify({'error': message}), 400


def _not_found(what):
    return jsonify({'error': f'{what} nicht gefunden'}), 404


def _read_text_fields(data, fields, errors):
    values = {}
    for key, column, max_length, required in fields:
        value = (data.get(key) or '').strip()
        if required and not value:
            errors[key] = REQUIRED
        elif len(value) > max_length:
            errors[key] = f'Höchstens {max_length} Zeichen'
        values[column] = value or None
    return values


def _parse_date(value, key, errors):
    if not value:
        return None
    try:
        return datetime.date.fromisoformat(value)
    except (TypeError, ValueError):
        errors[key] = 'Ungültiges Datum'
        return None


def _parse_postal_code(value, errors):
    if value in (None, ''):
        return None
    try:
        return int(str(value).strip())
    except ValueError:
        errors['postalCode'] = 'Nur Ziffern'
        return None


def _is_locked(user):
    return user.mb_user_login_count >= current_app.config['MAX_INVALID_LOGIN_ATTEMPTS']


def _is_expired(user):
    return user.mb_user_valid_to is not None and datetime.date.today() > user.mb_user_valid_to


def _is_admin_group(group):
    return group.name == current_app.config['ADMIN_GROUP']


LOCKOUT_MESSAGE = ('Damit hätten Sie selbst keinen Zugang zur Admin-Oberfläche mehr. '
                   'Lassen Sie die Änderung von einem anderen Admin vornehmen.')
ADMIN_GROUP_MESSAGE = ('Die Admin-Gruppe kann weder umbenannt noch gelöscht werden: ihr Name ist '
                       'in der Konfiguration (ADMIN_GROUP) festgelegt.')


# ── Serialisation ─────────────────────────────────────────────────────────────

def _group_ref(group):
    return {'id': group.id, 'name': group.name, 'title': group.title}


def _user_summary(user):
    return {
        'id': user.id,
        'name': user.name,
        'firstname': user.mb_user_firstname,
        'lastname': user.mb_user_lastname,
        'email': user.mb_user_email,
        'department': user.mb_user_department,
        'active': bool(user.mb_user_active),
        'expired': _is_expired(user),
        'locked': _is_locked(user),
        'groups': [_group_ref(g) for g in sorted(user.groups, key=lambda g: g.name.lower())],
    }


def _user_detail(user):
    detail = {key: getattr(user, column) or '' for key, column, _, _ in USER_TEXT_FIELDS}
    detail.update(
        id=user.id,
        postalCode=user.mb_user_postal_code,
        active=bool(user.mb_user_active),
        validTo=user.mb_user_valid_to.isoformat() if user.mb_user_valid_to else None,
        validFrom=user.mb_user_valid_from.isoformat() if user.mb_user_valid_from else None,
        loginCount=user.mb_user_login_count,
        locked=_is_locked(user),
        expired=_is_expired(user),
        groups=[_group_ref(g) for g in sorted(user.groups, key=lambda g: g.name.lower())],
    )
    return detail


def _group_detail(group):
    return {
        'id': group.id,
        'name': group.name,
        'title': group.title,
        'description': group.description or '',
        'isAdminGroup': _is_admin_group(group),
        'users': [{'id': u.id, 'name': u.name} for u in sorted(group.users, key=lambda u: u.name.lower())],
        'layers': sorted(l.name for l in group.layers),
        'projects': sorted(p.name for p in group.projects),
    }


# ── Users ─────────────────────────────────────────────────────────────────────

def _apply_user_data(user, data):
    """Validate the form data and write it to `user`; raises ValidationFailed."""
    errors = {}
    values = _read_text_fields(data, USER_TEXT_FIELDS, errors)
    postal_code = _parse_postal_code(data.get('postalCode'), errors)
    valid_to = _parse_date(data.get('validTo'), 'validTo', errors)

    name = values['mb_user_name']
    if name and 'name' not in errors:
        clash = MBUser.query.filter(func.lower(MBUser.mb_user_name) == name.lower())
        if user.mb_user_id is not None:
            clash = clash.filter(MBUser.mb_user_id != user.mb_user_id)
        if clash.first():
            errors['name'] = 'Benutzername ist bereits vergeben'

    password = data.get('password') or ''
    if password or user.mb_user_id is None:
        error = password_error(password)
        if error:
            errors['password'] = error

    if errors:
        raise ValidationFailed(errors)

    for column, value in values.items():
        setattr(user, column, value)
    user.mb_user_postal_code = postal_code
    user.mb_user_valid_to = valid_to
    user.mb_user_active = bool(data.get('active'))
    if password:
        user.update_password(password)


@admin_bp.get('/api/users')
def list_users():
    # Groups in one extra query instead of one per user (~1100 users in production)
    users = (MBUser.query.options(selectinload(MBUser.groups))
             .order_by(func.lower(MBUser.mb_user_name)).all())
    return jsonify({'users': [_user_summary(u) for u in users]})


@admin_bp.get('/api/users/<int:user_id>')
def get_user(user_id):
    user = MBUser.by_id(user_id)
    if user is None:
        return _not_found('Benutzer')
    return jsonify({'user': _user_detail(user)})


@admin_bp.post('/api/users')
def create_user():
    """Create a user; `groups` (ids) copies memberships, e.g. when duplicating."""
    data = request.get_json()
    user = MBUser(
        mb_user_valid_from=datetime.date.today(),
        mb_user_owner=current_user.id,
    )
    try:
        _apply_user_data(user, data)
    except ValidationFailed as e:
        return _invalid(e.errors)

    for group_id in data.get('groups') or []:
        group = MBGroup.by_id(group_id)
        if group is not None:
            user.groups.append(group)

    db.session.add(user)
    db.session.commit()
    return jsonify({'user': _user_detail(user), 'message': f'Benutzer „{user.name}“ angelegt'}), 201


@admin_bp.put('/api/users/<int:user_id>')
def update_user(user_id):
    user = MBUser.by_id(user_id)
    if user is None:
        return _not_found('Benutzer')
    data = request.get_json()

    if user.id == current_user.id:
        valid_to = _parse_date(data.get('validTo'), 'validTo', {})
        if not data.get('active') or (valid_to is not None and valid_to < datetime.date.today()):
            return _refused('Sie können Ihr eigenes Konto nicht deaktivieren. ' + LOCKOUT_MESSAGE)

    try:
        _apply_user_data(user, data)
    except ValidationFailed as e:
        db.session.rollback()
        return _invalid(e.errors)
    db.session.commit()
    return jsonify({'user': _user_detail(user), 'message': f'Benutzer „{user.name}“ gespeichert'})


@admin_bp.post('/api/users/<int:user_id>/unlock')
def unlock_user(user_id):
    user = MBUser.by_id(user_id)
    if user is None:
        return _not_found('Benutzer')
    user.mb_user_login_count = 0
    db.session.commit()
    return jsonify({'user': _user_detail(user), 'message': f'Benutzer „{user.name}“ entsperrt'})


@admin_bp.delete('/api/users/<int:user_id>')
def delete_user(user_id):
    user = MBUser.by_id(user_id)
    if user is None:
        return _not_found('Benutzer')
    if user.id == current_user.id:
        return _refused('Sie können Ihr eigenes Konto nicht löschen.')

    name = user.name
    # Saved settings belong to exactly one user; without the user nobody can
    # reach them any more. The default-settings rows reference users by id
    # only (no foreign key), so they are not cleaned up by the database.
    for settings in list(user.project_settings):
        db.session.delete(settings)
    ProjectDefaultSettings.query.filter(ProjectDefaultSettings.mb_user_id == user.id).delete()
    db.session.delete(user)
    db.session.commit()
    return jsonify({'message': f'Benutzer „{name}“ gelöscht'})


# ── Groups ────────────────────────────────────────────────────────────────────

def _apply_group_data(group, data):
    errors = {}
    values = _read_text_fields(data, GROUP_TEXT_FIELDS, errors)
    name = values['mb_group_name']
    if name and 'name' not in errors:
        clash = MBGroup.query.filter(MBGroup.mb_group_name == name)
        if group.mb_group_id is not None:
            clash = clash.filter(MBGroup.mb_group_id != group.mb_group_id)
        if clash.first():
            errors['name'] = 'Gruppenname ist bereits vergeben'
    if errors:
        raise ValidationFailed(errors)
    group.name = name
    group.title = values['mb_group_title']
    group.description = values['mb_group_description'] or ''


@admin_bp.get('/api/groups')
def list_groups():
    groups = (MBGroup.query
              .options(selectinload(MBGroup.users), selectinload(MBGroup.layers), selectinload(MBGroup.projects))
              .order_by(func.lower(MBGroup.mb_group_name)).all())
    return jsonify({'groups': [_group_detail(g) for g in groups]})


@admin_bp.get('/api/groups/<int:group_id>')
def get_group(group_id):
    group = MBGroup.by_id(group_id)
    if group is None:
        return _not_found('Gruppe')
    return jsonify({'group': _group_detail(group)})


@admin_bp.post('/api/groups')
def create_group():
    group = MBGroup()
    try:
        _apply_group_data(group, request.get_json())
    except ValidationFailed as e:
        return _invalid(e.errors)
    db.session.add(group)
    db.session.commit()
    return jsonify({'group': _group_detail(group), 'message': f'Gruppe „{group.name}“ angelegt'}), 201


@admin_bp.put('/api/groups/<int:group_id>')
def update_group(group_id):
    group = MBGroup.by_id(group_id)
    if group is None:
        return _not_found('Gruppe')
    data = request.get_json()

    if _is_admin_group(group) and (data.get('name') or '').strip() != group.name:
        return _refused(ADMIN_GROUP_MESSAGE)

    try:
        _apply_group_data(group, data)
    except ValidationFailed as e:
        db.session.rollback()
        return _invalid(e.errors)
    db.session.commit()
    return jsonify({'group': _group_detail(group), 'message': f'Gruppe „{group.name}“ gespeichert'})


@admin_bp.delete('/api/groups/<int:group_id>')
def delete_group(group_id):
    group = MBGroup.by_id(group_id)
    if group is None:
        return _not_found('Gruppe')
    if _is_admin_group(group):
        return _refused(ADMIN_GROUP_MESSAGE)
    name = group.name
    db.session.delete(group)
    db.session.commit()
    return jsonify({'message': f'Gruppe „{name}“ gelöscht'})


# ── Memberships ───────────────────────────────────────────────────────────────

def _group_and_user(group_id, user_id):
    return MBGroup.by_id(group_id), MBUser.by_id(user_id)


@admin_bp.put('/api/groups/<int:group_id>/users/<int:user_id>')
def add_member(group_id, user_id):
    group, user = _group_and_user(group_id, user_id)
    if group is None or user is None:
        return _not_found('Gruppe oder Benutzer')
    if user not in group.users:
        group.users.append(user)
        db.session.commit()
    return jsonify({'message': f'„{user.name}“ ist in der Gruppe „{group.name}“'})


@admin_bp.delete('/api/groups/<int:group_id>/users/<int:user_id>')
def remove_member(group_id, user_id):
    group, user = _group_and_user(group_id, user_id)
    if group is None or user is None:
        return _not_found('Gruppe oder Benutzer')
    if user.id == current_user.id and _is_admin_group(group):
        return _refused(LOCKOUT_MESSAGE)
    if user in group.users:
        group.users.remove(user)
        db.session.commit()
    return jsonify({'message': f'„{user.name}“ aus der Gruppe „{group.name}“ entfernt'})
