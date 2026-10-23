import os
import re
import time
import tempfile
import shutil
import yaml
import logging

from flask import Blueprint, current_app, jsonify, render_template, request
from flask_login import current_user

from munimap.layers import load_layers_config, create_anol_layers

log = logging.getLogger('munimap.admin')

admin_bp = Blueprint(
    'admin', __name__,
    url_prefix='/admin',
    template_folder='templates',
    static_folder='static',
    static_url_path='/admin/static',
)

_RELOAD_FLAG = '.admin_reload'


# ── Auth ──────────────────────────────────────────────────────────────────────

@admin_bp.before_request
def require_admin_for_api():
    """Every /admin/api/ route needs a logged-in member of an admin group.

    The pages decide what to render themselves (see index()); the static
    files stay public so the login page can be styled.
    """
    if not request.path.startswith('/admin/api/'):
        return None
    if not current_user.is_authenticated:
        return jsonify({'error': 'Nicht angemeldet'}), 401
    if not current_user.is_admin:
        return jsonify({'error': 'Keine Admin-Berechtigung'}), 403
    # Writes send raw YAML, so the JSON-only rule of the auth API does not
    # apply. A custom header cannot be sent cross-origin without a CORS
    # preflight, which fails for cookie requests — this keeps other sites,
    # including other *.bielefeld.de hosts that SameSite=Lax does not stop,
    # from writing here with an admin's session.
    if request.method not in ('GET', 'HEAD') and request.headers.get('X-Requested-With') != 'XMLHttpRequest':
        return jsonify({'error': 'Ungültige Anfrage'}), 400
    return None


# ── Filename validation ───────────────────────────────────────────────────────

def _safe_name(name):
    """Validate and normalise a YAML config filename. Returns None if unsafe."""
    name = name.strip()
    basename = name[:-5] if name.endswith('.yaml') else name
    if not re.match(r'^[a-zA-Z0-9_\-]+$', basename):
        return None
    return basename + '.yaml'


def _list_yamls(directory):
    try:
        return sorted(f for f in os.listdir(directory) if f.endswith('.yaml'))
    except OSError:
        return []


def _touch_reload_flag(directory):
    try:
        with open(os.path.join(directory, _RELOAD_FLAG), 'w') as f:
            f.write(str(time.time()))
    except OSError as e:
        log.warning(f'Could not write reload flag: {e}')


# ── Admin page ────────────────────────────────────────────────────────────────

@admin_bp.get('/')
@admin_bp.get('')
def index():
    if not current_user.is_authenticated:
        return render_template('login.html', heading='Admin-Anmeldung')
    if not current_user.is_admin:
        return render_template('no_access.html'), 403
    return render_template('admin_index.html')


# ── App-configs CRUD ──────────────────────────────────────────────────────────

@admin_bp.get('/api/configs/app')
def list_app_configs():
    return jsonify({'files': _list_yamls(current_app.config['APP_CONFIG_DIR'])})


@admin_bp.get('/api/configs/app/<name>')
def get_app_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    path = os.path.join(current_app.config['APP_CONFIG_DIR'], name)
    if not os.path.exists(path):
        return jsonify({'error': 'Datei nicht gefunden'}), 404
    return jsonify({'name': name, 'content': open(path, encoding='utf-8').read()})


@admin_bp.put('/api/configs/app/<name>')
def save_app_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    content = request.get_data(as_text=True)
    try:
        yaml.safe_load(content)
    except yaml.YAMLError as e:
        return jsonify({'error': f'Ungültiges YAML: {e}'}), 400
    path = os.path.join(current_app.config['APP_CONFIG_DIR'], name)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)
    return jsonify({'message': f'{name} gespeichert'})


@admin_bp.post('/api/configs/app/<name>')
def create_app_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    path = os.path.join(current_app.config['APP_CONFIG_DIR'], name)
    if os.path.exists(path):
        return jsonify({'error': f'{name} existiert bereits'}), 409
    content = request.get_data(as_text=True) or ''
    if content:
        try:
            yaml.safe_load(content)
        except yaml.YAMLError as e:
            return jsonify({'error': f'Ungültiges YAML: {e}'}), 400
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)
    return jsonify({'message': f'{name} erstellt'}), 201


@admin_bp.delete('/api/configs/app/<name>')
def delete_app_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    path = os.path.join(current_app.config['APP_CONFIG_DIR'], name)
    if not os.path.exists(path):
        return jsonify({'error': 'Datei nicht gefunden'}), 404
    os.remove(path)
    return jsonify({'message': f'{name} gelöscht'})


# ── Layers-configs CRUD ───────────────────────────────────────────────────────

@admin_bp.get('/api/configs/layers')
def list_layers_configs():
    return jsonify({'files': _list_yamls(current_app.config['LAYERS_CONF_DIR'])})


@admin_bp.get('/api/configs/layers/<name>')
def get_layers_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    path = os.path.join(current_app.config['LAYERS_CONF_DIR'], name)
    if not os.path.exists(path):
        return jsonify({'error': 'Datei nicht gefunden'}), 404
    return jsonify({'name': name, 'content': open(path, encoding='utf-8').read()})


@admin_bp.put('/api/configs/layers/<name>')
def save_layers_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    content = request.get_data(as_text=True)
    try:
        yaml.safe_load(content)
    except yaml.YAMLError as e:
        return jsonify({'error': f'Ungültiges YAML: {e}'}), 400

    layers_dir = current_app.config['LAYERS_CONF_DIR']

    # Semantic dry-run: validate that all layer/group references still resolve
    with tempfile.TemporaryDirectory() as tmpdir:
        for f in os.listdir(layers_dir):
            if f.endswith('.yaml'):
                shutil.copy2(os.path.join(layers_dir, f), os.path.join(tmpdir, f))
        with open(os.path.join(tmpdir, name), 'w', encoding='utf-8') as f:
            f.write(content)
        try:
            load_layers_config(tmpdir)
        except Exception as e:
            return jsonify({'error': f'Konfigurationsfehler: {e}'}), 400

    with open(os.path.join(layers_dir, name), 'w', encoding='utf-8') as f:
        f.write(content)
    _touch_reload_flag(layers_dir)
    return jsonify({'message': f'{name} gespeichert'})


@admin_bp.post('/api/configs/layers/<name>')
def create_layers_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    path = os.path.join(current_app.config['LAYERS_CONF_DIR'], name)
    if os.path.exists(path):
        return jsonify({'error': f'{name} existiert bereits'}), 409
    content = request.get_data(as_text=True) or ''
    if content:
        try:
            yaml.safe_load(content)
        except yaml.YAMLError as e:
            return jsonify({'error': f'Ungültiges YAML: {e}'}), 400
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)
    _touch_reload_flag(current_app.config['LAYERS_CONF_DIR'])
    return jsonify({'message': f'{name} erstellt'}), 201


@admin_bp.delete('/api/configs/layers/<name>')
def delete_layers_config(name):
    name = _safe_name(name)
    if name is None:
        return jsonify({'error': 'Ungültiger Dateiname'}), 400
    path = os.path.join(current_app.config['LAYERS_CONF_DIR'], name)
    if not os.path.exists(path):
        return jsonify({'error': 'Datei nicht gefunden'}), 404
    os.remove(path)
    _touch_reload_flag(current_app.config['LAYERS_CONF_DIR'])
    return jsonify({'message': f'{name} gelöscht'})


# ── Reload ────────────────────────────────────────────────────────────────────

@admin_bp.post('/api/reload')
def reload_layers():
    app = current_app._get_current_object()
    try:
        cfg = load_layers_config(
            app.config['LAYERS_CONF_DIR'],
            proxy_hash_salt=app.config.get('PROXY_HASH_SALT', '')
        )
        app.layers_config = cfg
        app.anol_layers = create_anol_layers(cfg)
        app.layers_last_loaded = time.time()
        return jsonify({'message': f"Layer-Konfiguration neu geladen ({len(cfg['layers'])} Layer)"})
    except Exception as e:
        log.error(f'Admin reload failed: {e}')
        return jsonify({'error': str(e)}), 500
