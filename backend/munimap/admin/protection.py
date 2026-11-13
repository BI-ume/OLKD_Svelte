"""Admin API for protected layers and projects and the groups that may see them.

Registers its routes on admin_bp, so the blueprint's guard (admin session +
CSRF token, see views.py) covers them.

A protected layer or project is a row in mm_layers / mm_projects; groups get
access via mm_layer_group / mm_project_group. Members of ADMIN_GROUP see
everything; the access overview says so.

Layers and projects work the same way, so both go through one set of helpers
parameterised by a `Kind`.
"""
from flask import current_app, jsonify
from sqlalchemy import func
from sqlalchemy.orm import selectinload

from munimap.admin.views import admin_bp, _list_yamls, _touch_reload_flag
from munimap.extensions import db
from munimap.model import MBGroup, MBUser, ProtectedLayer, ProtectedProject
from munimap.model.mb_user import mb_user_mb_group


class Kind:
    def __init__(self, key, label, model, configured):
        self.key = key              # URL segment: 'layers' / 'projects'
        self.label = label          # German noun for messages
        self.model = model
        self.configured = configured  # () -> {name: title}


def _configured_layers():
    return {name: layer.get('title') or name
            for name, layer in current_app.layers_config.get('layers', {}).items()}


def _configured_projects():
    return {f[:-5]: f[:-5] for f in _list_yamls(current_app.config['APP_CONFIG_DIR'])}


LAYERS = Kind('layers', 'Layer', ProtectedLayer, _configured_layers)
PROJECTS = Kind('projects', 'Projekt', ProtectedProject, _configured_projects)
KINDS = {k.key: k for k in (LAYERS, PROJECTS)}


def _protection_changed(kind):
    """Make every server process reread the protected layer names (munimap/access.py)."""
    if kind is LAYERS:
        current_app.protected_layers = None
        _touch_reload_flag(current_app.config['LAYERS_CONF_DIR'])


def _direct_access(kind, name):
    """Such a layer loads straight from the map server: it can be hidden, not secured."""
    if kind is not LAYERS:
        return False
    layer = current_app.layers_config.get('layers', {}).get(name, {})
    return bool(layer.get('source', {}).get('directAccess'))


def _title(item):
    # Only mm_layers has a title column
    return getattr(item, 'title', None) or item.name


def _group_access(groups):
    """Who can see a resource through `groups`: member count per group and in total.

    Counts rather than names — production has ~1100 users.
    """
    ids = [g.id for g in groups]
    if not ids:
        return [], 0
    counts = dict(db.session.query(mb_user_mb_group.c.fkey_mb_group_id, func.count())
                  .filter(mb_user_mb_group.c.fkey_mb_group_id.in_(ids))
                  .group_by(mb_user_mb_group.c.fkey_mb_group_id).all())
    distinct_users = (db.session.query(func.count(func.distinct(mb_user_mb_group.c.fkey_mb_user_id)))
                      .filter(mb_user_mb_group.c.fkey_mb_group_id.in_(ids)).scalar())
    per_group = [{'id': g.id, 'name': g.name, 'title': g.title, 'memberCount': counts.get(g.id, 0)}
                 for g in sorted(groups, key=lambda g: g.name.lower())]
    return per_group, distinct_users


def _admin_group_info():
    group = MBGroup.by_name(current_app.config['ADMIN_GROUP'])
    count = len(group.users) if group else 0
    return {'name': current_app.config['ADMIN_GROUP'], 'memberCount': count}


# ── Lists and details ─────────────────────────────────────────────────────────

def _list(kind):
    configured = kind.configured()
    protected = {p.name: p for p in kind.model.query.options(selectinload(kind.model.groups)).all()}
    entries = []
    for name in sorted(set(configured) | set(protected), key=str.lower):
        item = protected.get(name)
        entries.append({
            'name': name,
            'title': configured.get(name) or (_title(item) if item else name),
            'protected': item is not None,
            'missingConfig': name not in configured,
            'directAccess': _direct_access(kind, name),
            'groups': sorted((g.name for g in item.groups), key=str.lower) if item else [],
        })
    return jsonify({kind.key: entries})


def _detail(kind, name):
    configured = kind.configured()
    item = kind.model.by_name(name)
    if item is None and name not in configured:
        return jsonify({'error': f'{kind.label} „{name}“ nicht gefunden'}), 404
    groups, user_count = _group_access(item.groups) if item else ([], 0)
    return jsonify({'item': {
        'name': name,
        'title': configured.get(name) or (_title(item) if item else name),
        'protected': item is not None,
        'missingConfig': name not in configured,
        'directAccess': _direct_access(kind, name),
        'groups': groups,
        'userCount': user_count,
        'adminGroup': _admin_group_info(),
    }})


@admin_bp.get('/api/<any(layers, projects):kind_key>')
def list_protectable(kind_key):
    return _list(KINDS[kind_key])


@admin_bp.get('/api/<any(layers, projects):kind_key>/<name>')
def get_protectable(kind_key, name):
    return _detail(KINDS[kind_key], name)


# ── Protect / unprotect ───────────────────────────────────────────────────────

@admin_bp.post('/api/<any(layers, projects):kind_key>/<name>/protection')
def protect(kind_key, name):
    kind = KINDS[kind_key]
    configured = kind.configured()
    if name not in configured:
        return jsonify({'error': f'{kind.label} „{name}“ ist nicht konfiguriert'}), 404
    if kind.model.by_name(name) is None:
        item = kind.model(name=name)
        if kind is LAYERS:
            # mm_layers.title is NOT NULL
            item.title = configured[name]
        db.session.add(item)
        db.session.commit()
        _protection_changed(kind)
    return jsonify({'message': f'{kind.label} „{name}“ ist geschützt'})


@admin_bp.delete('/api/<any(layers, projects):kind_key>/<name>/protection')
def unprotect(kind_key, name):
    """Remove the protection together with all group assignments."""
    kind = KINDS[kind_key]
    item = kind.model.by_name(name)
    if item is not None:
        db.session.delete(item)
        db.session.commit()
        _protection_changed(kind)
    return jsonify({'message': f'Schutz für {kind.label} „{name}“ aufgehoben'})


# ── Group assignments ─────────────────────────────────────────────────────────

def _group_and_item(kind, group_id, name):
    group = MBGroup.by_id(group_id)
    item = kind.model.by_name(name)
    if group is None:
        return None, None, (jsonify({'error': 'Gruppe nicht gefunden'}), 404)
    if item is None:
        return None, None, (jsonify({'error': f'{kind.label} „{name}“ ist nicht geschützt'}), 404)
    return group, item, None


@admin_bp.put('/api/groups/<int:group_id>/<any(layers, projects):kind_key>/<name>')
def grant(group_id, kind_key, name):
    kind = KINDS[kind_key]
    group, item, error = _group_and_item(kind, group_id, name)
    if error:
        return error
    if group not in item.groups:
        item.groups.append(group)
        db.session.commit()
    return jsonify({'message': f'Gruppe „{group.name}“ hat Zugriff auf {kind.label} „{name}“'})


@admin_bp.delete('/api/groups/<int:group_id>/<any(layers, projects):kind_key>/<name>')
def revoke(group_id, kind_key, name):
    kind = KINDS[kind_key]
    group, item, error = _group_and_item(kind, group_id, name)
    if error:
        return error
    if group in item.groups:
        item.groups.remove(group)
        db.session.commit()
    return jsonify({'message': f'Gruppe „{group.name}“ hat keinen Zugriff mehr auf {kind.label} „{name}“'})


# ── What a user can see ───────────────────────────────────────────────────────

@admin_bp.get('/api/users/<int:user_id>/access')
def user_access(user_id):
    """The protected layers and projects a user can see, with the granting groups.

    Public layers and projects are open to everyone and not listed. Admins see
    everything; the group-based entries are listed for them too, for reference.
    """
    user = MBUser.by_id(user_id)
    if user is None:
        return jsonify({'error': 'Benutzer nicht gefunden'}), 404

    result = {'user': user.name, 'isAdmin': user.is_admin}
    for kind in (LAYERS, PROJECTS):
        configured = kind.configured()
        via = {}
        for group in user.groups:
            for item in getattr(group, kind.key):
                via.setdefault(item.name, (item, []))[1].append(group.name)
        result[kind.key] = [{
            'name': name,
            'title': configured.get(name) or _title(item),
            'missingConfig': name not in configured,
            'via': sorted(groups, key=str.lower),
        } for name, (item, groups) in sorted(via.items(), key=lambda kv: kv[0].lower())]
        result[f'{kind.key}Total'] = kind.model.query.count()
    return jsonify(result)
