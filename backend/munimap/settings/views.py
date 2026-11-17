"""Saved map settings of the logged-in user (mm_project_settings).

One record per user, project and name; saving under an existing name
overwrites. Records in the AngularJS format are converted when loaded
(convert.py) and stay as they are until saved again.

A default per project (mm_project_default_settings) needs the project's row in
mm_projects, which exists only for protected projects — as in the AngularJS
app, public projects have no default.
"""
import json
import re
from datetime import UTC, datetime

from flask import Blueprint, Response, current_app, jsonify, request
from flask_login import current_user, login_required

from munimap.access import project_allowed, visible_layers
from munimap.csrf import check_csrf
from munimap.extensions import db
from munimap.model import ProjectDefaultSettings, ProjectSettings, ProtectedProject
from munimap.settings.convert import FORMAT, convert_angularjs, is_svelte_format

settings_bp = Blueprint('settings', __name__, url_prefix='/api/v1/settings')

MAX_NAME_LENGTH = 100


@settings_bp.before_request
def require_csrf_token():
    return check_csrf()


def _error(message, status=400):
    return jsonify({'error': message}), status


def _own(settings_id):
    """The user's own record, or None (someone else's counts as missing)."""
    record = ProjectSettings.by_id(settings_id)
    if record is None or current_user not in record.user:
        return None
    return record


def _parse(record):
    try:
        return json.loads(record.settings or '{}')
    except ValueError:
        return {}


def _default_id(project):
    protected = ProtectedProject.by_name(project)
    if protected is None:
        return None
    default = ProjectDefaultSettings.by_project_and_user(protected, current_user)
    return default.mm_project_settings_id if default else None


def _summary(record, default_id):
    data = _parse(record)
    return {
        'id': record.id,
        'name': record.name,
        'project': record.project,
        'savedAt': data.get('savedAt') if is_svelte_format(data) else None,
        'legacy': not is_svelte_format(data),
        'isDefault': record.id == default_id,
    }


def _valid_name(name):
    name = (name or '').strip()
    if not name:
        return None, 'Bitte einen Namen eingeben'
    if len(name) > MAX_NAME_LENGTH:
        return None, f'Höchstens {MAX_NAME_LENGTH} Zeichen'
    return name, None


def _project_or_error(project):
    if not project or not re.match(r'^[a-zA-Z0-9_\-]+$', project):
        return _error('Projekt fehlt oder ist ungültig')
    if not project_allowed(project):
        return _error('Kein Zugriff auf dieses Projekt', 403)
    return None


def _store(project, name, data):
    """Create or overwrite the user's record `name` in `project`."""
    record = next((r for r in current_user.project_settings
                   if r.project == project and r.name == name), None)
    text = json.dumps(data)
    if record is None:
        record = ProjectSettings(name=name, project=project, settings=text)
        current_user.project_settings.append(record)
        db.session.add(record)
    else:
        record.settings = text
    db.session.commit()
    return record


@settings_bp.get('')
@login_required
def list_settings():
    """The user's settings of one project, newest first where known."""
    project = request.args.get('project', '')
    error = _project_or_error(project)
    if error:
        return error
    default_id = _default_id(project)
    records = [r for r in current_user.project_settings if r.project == project]
    profiles = sorted((_summary(r, default_id) for r in records),
                      key=lambda p: (p['savedAt'] or '', p['name']), reverse=True)
    return jsonify({
        'profiles': profiles,
        'defaultAvailable': ProtectedProject.by_name(project) is not None,
    })


@settings_bp.get('/<int:settings_id>')
@login_required
def get_settings(settings_id):
    """One record as a SavedProfile, converted if it is in the AngularJS format."""
    record = _own(settings_id)
    if record is None:
        return _error('Profil nicht gefunden', 404)
    data = _parse(record)
    notes = []
    legacy = not is_svelte_format(data)
    if legacy:
        data, notes = convert_angularjs(data, visible_layers(current_app.anol_layers))
    data.update(name=record.name, configId=record.project)
    return jsonify({'id': record.id, 'profile': data, 'legacy': legacy, 'notConverted': notes})


@settings_bp.post('')
@login_required
def save_settings():
    """Save the map's state under a name; an existing name in the project is overwritten."""
    body = request.get_json()
    project = body.get('project', '')
    error = _project_or_error(project)
    if error:
        return error
    name, message = _valid_name(body.get('name'))
    if message:
        return _error(message)
    profile = body.get('profile')
    if not isinstance(profile, dict) or not isinstance(profile.get('map'), dict):
        return _error('Ungültiges Profil')

    # A browser profile moved into the account keeps its date
    data = {**profile, 'format': FORMAT, 'name': name, 'projectName': project,
            'savedAt': profile.get('savedAt') or datetime.now(UTC).isoformat()}
    record = _store(project, name, data)
    return jsonify({'id': record.id, 'message': f'Profil „{name}“ gespeichert'})


@settings_bp.post('/import')
@login_required
def import_settings():
    """Store an exported profile file — either format — in a project."""
    body = request.get_json()
    project = body.get('project', '')
    error = _project_or_error(project)
    if error:
        return error
    data = body.get('profile')
    if not isinstance(data, dict) or not isinstance(data.get('map'), dict):
        return _error('Die Datei enthält kein Kartenprofil')
    name, message = _valid_name(data.get('name'))
    if message:
        return _error(f'Profil ohne gültigen Namen: {message}')
    data = {**data, 'name': name, 'projectName': project}
    record = _store(project, name, data)
    return jsonify({'id': record.id, 'message': f'Profil „{name}“ importiert'})


@settings_bp.get('/<int:settings_id>/export')
@login_required
def export_settings(settings_id):
    """The record as stored, as a file — as the AngularJS app exported it."""
    record = _own(settings_id)
    if record is None:
        return _error('Profil nicht gefunden', 404)
    safe = re.sub(r'[^\w\-]+', '_', record.name)
    filename = f"{safe}_{datetime.now(UTC).strftime('%Y%m%d-%H%M%S')}.json"
    return Response(
        json.dumps(_parse(record), sort_keys=True, indent=2, ensure_ascii=False),
        mimetype='application/json',
        headers={'Content-Disposition': f'attachment; filename="{filename}"'}
    )


@settings_bp.put('/<int:settings_id>')
@login_required
def rename_settings(settings_id):
    record = _own(settings_id)
    if record is None:
        return _error('Profil nicht gefunden', 404)
    name, message = _valid_name(request.get_json().get('name'))
    if message:
        return _error(message)
    clash = any(r.project == record.project and r.name == name and r.id != record.id
                for r in current_user.project_settings)
    if clash:
        return _error('Dieser Name existiert bereits')
    record.name = name
    data = _parse(record)
    if is_svelte_format(data):
        data['name'] = name
        record.settings = json.dumps(data)
    db.session.commit()
    return jsonify({'message': 'Profil umbenannt'})


@settings_bp.delete('/<int:settings_id>')
@login_required
def delete_settings(settings_id):
    record = _own(settings_id)
    if record is None:
        return _error('Profil nicht gefunden', 404)
    ProjectDefaultSettings.query.filter(
        ProjectDefaultSettings.mb_user_id == current_user.id,
        ProjectDefaultSettings.mm_project_settings_id == record.id
    ).delete()
    name = record.name
    db.session.delete(record)
    db.session.commit()
    return jsonify({'message': f'Profil „{name}“ gelöscht'})


@settings_bp.put('/default')
@login_required
def set_default():
    """Make a profile the project's default, or clear it with id null."""
    body = request.get_json()
    project = body.get('project', '')
    error = _project_or_error(project)
    if error:
        return error
    protected = ProtectedProject.by_name(project)
    if protected is None:
        return _error('Einen Standard gibt es nur für geschützte Projekte')

    current = ProjectDefaultSettings.by_project_and_user(protected, current_user)
    settings_id = body.get('id')
    if settings_id is None:
        if current:
            db.session.delete(current)
            db.session.commit()
        return jsonify({'message': 'Kein Standardprofil mehr'})

    record = _own(settings_id)
    if record is None or record.project != project:
        return _error('Profil nicht gefunden', 404)
    if current is None:
        db.session.add(ProjectDefaultSettings(protected, record, current_user))
    else:
        current.mm_project_settings_id = record.id
    db.session.commit()
    return jsonify({'message': f'„{record.name}“ ist das Standardprofil'})
