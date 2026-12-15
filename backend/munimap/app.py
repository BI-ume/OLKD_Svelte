import os
import time
import yaml
import logging
import requests
import posixpath
from flask import Flask, g, jsonify, send_from_directory, request, Response, session
from flask_cors import CORS
from flask_login import current_user

from munimap.access import is_protected, layer_allowed, project_allowed, visible_layers
from munimap.layers import load_layers_config, create_anol_layers
from munimap.wms_proxy import ProxyRefused, upstream_params
from munimap.app_layers_def import prepare_layers_def, prepare_catalog_names, prepare_catalog_group_def
from munimap.export import export_bp
from munimap.munimap_transport.views import transport_api
from munimap.admin.views import admin_bp
import munimap.admin.accounts  # noqa: F401 — registers the user/group routes on admin_bp
import munimap.admin.protection  # noqa: F401 — registers the layer/project protection routes on admin_bp
import munimap.admin.alkis_logs  # noqa: F401 — registers the ALKIS search log routes on admin_bp
from munimap.auth.views import auth_bp
from munimap.projects.views import projects_bp
from munimap.settings.views import settings_bp
from munimap.alkis import configure_alkis
from munimap.alkis.views import alkis_bp
from munimap.cli import register_cli
from munimap.site_info import SITE_INFO
from munimap.tours import BUILTIN_TOUR_DIR, load_tour
from munimap.csrf import csrf_token
from munimap.extensions import db, login_manager, database_uri
from munimap.model import MBGroup, MBUser
from sqlalchemy.exc import SQLAlchemyError

# Configure logging
logging.basicConfig(level=logging.INFO)
log = logging.getLogger('munimap')

_RELOAD_FLAG = '.admin_reload'
_DEV_SECRET_KEY = 'olkd-svelte-dev'


def _env_bool(name, default=False):
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in ('1', 'true', 'yes', 'on')


def _configure_auth(app):
    """Session login (Flask-Login) and password recovery mails."""
    app.config['SECRET_KEY'] = os.environ.get('SECRET_KEY', _DEV_SECRET_KEY)
    if app.config['SECRET_KEY'] == _DEV_SECRET_KEY:
        log.warning('SECRET_KEY is not set — sessions use the development key')

    # Lax keeps the cookies off cross-site POSTs; Secure needs HTTPS in front
    secure = _env_bool('SESSION_COOKIE_SECURE')
    app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
    app.config['SESSION_COOKIE_SECURE'] = secure
    app.config['REMEMBER_COOKIE_SAMESITE'] = 'Lax'
    app.config['REMEMBER_COOKIE_SECURE'] = secure
    app.config['REMEMBER_COOKIE_NAME'] = 'remember_olkd_token'

    # Members of this group administrate; production uses mm_admin
    app.config['ADMIN_GROUP'] = os.environ.get('ADMIN_GROUP', 'mm_admin').strip()
    app.config['MAX_INVALID_LOGIN_ATTEMPTS'] = int(os.environ.get('MAX_INVALID_LOGIN_ATTEMPTS', 3))
    # Base URL for links in mails; falls back to the request's host
    app.config['PUBLIC_URL'] = os.environ.get('PUBLIC_URL', '')

    # Same names as flask-mailman in the AngularJS app
    app.config['MAIL_SERVER'] = os.environ.get('MAIL_SERVER', '')
    app.config['MAIL_PORT'] = int(os.environ.get('MAIL_PORT', 25))
    app.config['MAIL_USERNAME'] = os.environ.get('MAIL_USERNAME', '')
    app.config['MAIL_PASSWORD'] = os.environ.get('MAIL_PASSWORD', '')
    app.config['MAIL_USE_TLS'] = _env_bool('MAIL_USE_TLS')
    app.config['MAIL_USE_SSL'] = _env_bool('MAIL_USE_SSL')
    app.config['MAIL_DEFAULT_SENDER'] = os.environ.get('MAIL_DEFAULT_SENDER', '')
    app.config['MAIL_DEBUG'] = _env_bool('MAIL_DEBUG')

    login_manager.init_app(app)


def _warn_if_no_admin(app):
    """Point to `flask create-admin` while no user can open the admin interface.

    Goes to the server log only; on a database taken over from the AngularJS
    app admins already exist.
    """
    admin_group = app.config['ADMIN_GROUP']
    try:
        with app.app_context():
            has_admin = db.session.query(MBUser).join(MBUser.groups).filter(
                MBGroup.mb_group_name == admin_group
            ).first() is not None
    except SQLAlchemyError as e:
        log.warning(
            f'User database not reachable or not set up (alembic upgrade head?), '
            f'admin check skipped: {e.__class__.__name__}'
        )
        return
    if not has_admin:
        log.warning(
            f'No user in the admin group ({admin_group}) — '
            'create one with: flask create-admin <name>'
        )


def _load_layers(app):
    """Load (or reload) layers config into app context. Called at startup and by the admin reload endpoint."""
    # Read again on first use, see munimap/access.py
    app.protected_layers = None
    layers_conf_dir = app.config['LAYERS_CONF_DIR']
    if not os.path.exists(layers_conf_dir):
        log.warning(f'Layers config directory not found: {layers_conf_dir}')
        app.layers_config = {'backgrounds': [], 'groups': [], 'layers': {}, 'hash_map': {}}
        app.anol_layers = {'backgroundLayer': [], 'overlays': []}
        app.layers_last_loaded = time.time()
        return
    try:
        layers_config = load_layers_config(
            layers_conf_dir,
            proxy_hash_salt=app.config.get('PROXY_HASH_SALT', '')
        )
        app.layers_config = layers_config
        app.anol_layers = create_anol_layers(layers_config)
        app.layers_last_loaded = time.time()
        log.info(f"Loaded {len(layers_config['layers'])} layers from {layers_conf_dir}")
    except Exception as e:
        log.error(f'Failed to load layers config: {e}')
        app.layers_config = {'backgrounds': [], 'groups': [], 'layers': {}, 'hash_map': {}}
        app.anol_layers = {'backgroundLayer': [], 'overlays': []}
        app.layers_last_loaded = time.time()


def load_app_config(config_name=None, config_dir='configs/app_configs'):
    """Load application configuration from YAML file."""
    # Load default config
    default_path = os.path.join(config_dir, 'default.yaml')
    if os.path.exists(default_path):
        with open(default_path, 'r') as f:
            config = yaml.safe_load(f) or {}
    else:
        config = {}

    # Merge with specific config if provided
    if config_name and config_name != 'default':
        specific_path = os.path.join(config_dir, f'{config_name}.yaml')
        if os.path.exists(specific_path):
            with open(specific_path, 'r') as f:
                specific_config = yaml.safe_load(f) or {}
            config = deep_merge(config, specific_config)

    return config


def deep_merge(base, override):
    """Deep merge two dictionaries."""
    result = base.copy()
    for key, value in override.items():
        if key in result and isinstance(result[key], dict) and isinstance(value, dict):
            result[key] = deep_merge(result[key], value)
        else:
            result[key] = value
    return result


def create_app(config_path=None):
    """Create and configure the Flask application."""
    app = Flask(__name__)

    # CORS only for public, read-only data that outside websites may read.
    # The app itself talks to the backend on the same origin (Vite/nginx
    # proxy). Never add credentials here: with them, other sites could act
    # with a user's session on /admin and /api/v1/auth.
    CORS(app, send_wildcard=True, resources={
        r'/proxy/*': {'origins': '*'},
        r'/static_geojson/*': {'origins': '*'},
    })

    # Register blueprints
    app.register_blueprint(export_bp)
    app.register_blueprint(transport_api)
    app.register_blueprint(admin_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(projects_bp)
    app.register_blueprint(settings_bp)
    app.register_blueprint(alkis_bp)

    # Configuration
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    app.config['LAYERS_CONF_DIR'] = os.path.join(base_dir, 'configs', 'layers_conf')
    app.config['APP_CONFIG_DIR'] = os.path.join(base_dir, 'configs', 'app_configs')
    app.config['STATIC_GEOJSON_DIR'] = os.path.join(base_dir, 'configs', 'static_geojson')
    app.config['TOUR_DIR'] = os.environ.get('TOUR_DIR') or BUILTIN_TOUR_DIR
    app.config['PROXY_HASH_SALT'] = os.environ.get('PROXY_HASH_SALT', 'olkd-svelte-dev')

    @app.context_processor
    def inject_site_info():
        return {'site': SITE_INFO, 'csrf_token': csrf_token}

    # Registered before Flask-Login's hook and so running after it (after_request
    # runs in reverse order): that hook reads the session on every request, which
    # makes Flask add `Vary: Cookie` even to public map tiles.
    @app.after_request
    def keep_public_responses_cacheable(response):
        if g.get('public_response'):
            session.accessed = False
        return response

    # If protection data cannot be read, refuse rather than treat layers as public
    @app.errorhandler(SQLAlchemyError)
    def user_database_unavailable(e):
        log.error(f'User database error: {e.__class__.__name__}: {e}')
        return jsonify({'error': 'Die Benutzerdatenbank ist nicht erreichbar.'}), 503

    # User database (users, groups, protected layers/projects, saved settings).
    # Schema changes go through Alembic only; see munimap/alembic/.
    app.config['SQLALCHEMY_DATABASE_URI'] = database_uri()
    db.init_app(app)
    _configure_auth(app)
    configure_alkis(app)
    register_cli(app)
    _warn_if_no_admin(app)

    # Transport / ÖPNV configuration (override via environment variables in production)
    app.config['SQLALCHEMY_LAYER_DATABASE_URI'] = os.environ.get('SQLALCHEMY_LAYER_DATABASE_URI', '')
    app.config['TRANSPORT_OPERATOR'] = os.environ.get('TRANSPORT_OPERATOR', None)
    app.config['TIMETABLE_DOCUMENTS_CSV'] = os.environ.get('TIMETABLE_DOCUMENTS_CSV', None)
    app.config['TIMETABLE_DOCUMENTS_BASE_URL'] = os.environ.get('TIMETABLE_DOCUMENTS_BASE_URL', '')
    app.config['TIMETABLE_NIGHTLINE_CSV'] = os.environ.get('TIMETABLE_NIGHTLINE_CSV', None)
    app.config['TIMETABLE_NIGHTLINE_DOCUMENTS_BASE_URL'] = os.environ.get('TIMETABLE_NIGHTLINE_DOCUMENTS_BASE_URL', '')
    app.config['TIMETABLE_CACHE_DIR'] = os.environ.get('TIMETABLE_CACHE_DIR', '/tmp')

    # Load layers configuration on startup
    _load_layers(app)

    # Auto-reload layers when the admin touches the reload flag file.
    # Each gunicorn worker independently detects the flag on the next request.
    @app.before_request
    def auto_reload_layers():
        flag = os.path.join(app.config['LAYERS_CONF_DIR'], _RELOAD_FLAG)
        if os.path.exists(flag):
            try:
                if os.path.getmtime(flag) > getattr(app, 'layers_last_loaded', 0):
                    _load_layers(app)
            except OSError:
                pass

    def _project_refusal(config):
        """The 401/403 answer if the current user may not open this project, else None.

        A name without config file gets the default config, so the default
        project's protection applies to it.
        """
        path = os.path.join(app.config['APP_CONFIG_DIR'], f'{config}.yaml')
        project = config if config and os.path.exists(path) else 'default'
        if project_allowed(project):
            return None
        if current_user.is_authenticated:
            return jsonify({'error': 'Kein Zugriff auf dieses Projekt'}), 403
        return jsonify({'error': 'Dieses Projekt erfordert eine Anmeldung'}), 401

    # API Routes
    @app.route('/api/v1/app/<config>/config')
    @app.route('/api/v1/app/config')
    def get_config(config=None):
        """Return app configuration and the layers this user may see."""
        refusal = _project_refusal(config)
        if refusal:
            return refusal
        anol_layers = visible_layers(app.anol_layers)
        try:
            app_config = load_app_config(
                config,
                app.config['APP_CONFIG_DIR']
            )
            layers_def = prepare_layers_def(
                app_config,
                anol_layers,
                app.layers_config.get('layers', {})
            )
            tour = []
            if (app_config.get('components') or {}).get('helpTour') is not False:
                tour = load_tour((app_config.get('app') or {}).get('tour'), app.config['TOUR_DIR'])
            response = jsonify({
                'app': app_config,
                'layers': layers_def,
                'site': SITE_INFO,
                'tour': tour
            })
            # Differs per user
            response.headers['Cache-Control'] = 'private, no-store'
            return response
        except Exception as e:
            log.error(f"Error loading config: {e}")
            return jsonify({'error': str(e)}), 500

    @app.route('/static_geojson/<path:filename>')
    def serve_static_geojson(filename):
        """Serve static GeoJSON files; those of protected layers only to who may see them."""
        requested = posixpath.normpath(filename)
        owners = [name for name, layer in app.layers_config.get('layers', {}).items()
                  if layer['type'] == 'static_geojson'
                  and posixpath.normpath(layer['source'].get('file', '')) == requested]
        if any(is_protected(name) for name in owners):
            if not any(layer_allowed(name) for name in owners):
                return jsonify({'error': 'Kein Zugriff'}), 403
        else:
            g.public_response = True
        response = send_from_directory(
            app.config['STATIC_GEOJSON_DIR'],
            filename
        )
        if not g.get('public_response'):
            response.headers['Cache-Control'] = 'private'
        return response

    @app.route('/proxy/wms/<hash>/service')
    def proxy_wms(hash):
        """Proxy WMS requests to hide actual service URLs and to enforce layer access."""
        hash_map = app.layers_config.get('hash_map', {})

        if hash not in hash_map:
            log.warning(f"Unknown proxy hash: {hash}")
            return jsonify({'error': 'Unknown service'}), 404

        target_url = hash_map[hash]

        try:
            params, protected = upstream_params(
                request.args, hash, app.layers_config.get('layers', {})
            )
        except ProxyRefused as e:
            log.warning(f'WMS proxy refused ({e.status}): {e.message}')
            return jsonify({'error': e.message}), e.status

        try:
            # Make request to actual WMS server
            resp = requests.get(
                target_url,
                params=params,
                timeout=30,
                stream=True
            )

            # Build response with same content type
            excluded_headers = ['content-encoding', 'content-length', 'transfer-encoding', 'connection']
            headers = [(name, value) for name, value in resp.raw.headers.items()
                      if name.lower() not in excluded_headers]

            response = Response(
                resp.content,
                status=resp.status_code,
                headers=headers
            )
            if protected:
                response.headers['Cache-Control'] = 'private'
            else:
                g.public_response = True
            return response
        except requests.RequestException as e:
            log.error(f"Proxy error for {target_url}: {e}")
            return jsonify({'error': 'Proxy request failed'}), 502

    @app.route('/proxy/sensorthings/<hash>/<layer_name>')
    @app.route('/proxy/sensorthings/<hash>/<layer_name>/<api_version>/<root>')
    def proxy_sensorthings(hash, layer_name, api_version='v1.1', root='Datastreams'):
        """Proxy SensorThings requests to hide actual service URLs.

        Unlike the WMS proxy this addresses a collection: the client appends
        /<api_version>/<root> for both Datastreams (the features) and
        Observations (which times carry data).
        """
        hash_map = app.layers_config.get('hash_map', {})

        if hash not in hash_map:
            log.warning(f"Unknown proxy hash: {hash}")
            return jsonify({'error': 'Unknown service'}), 404

        layer = app.layers_config.get('layers', {}).get(layer_name)
        if layer is None or layer.get('hash') != hash:
            log.warning(f"SensorThings proxy: layer '{layer_name}' does not match hash")
            return jsonify({'error': 'Unknown layer'}), 404

        if not layer_allowed(layer_name):
            return jsonify({'error': f'Kein Zugriff auf den geschützten Layer „{layer_name}“'}), 403

        base_url = hash_map[hash].rstrip('/')
        target_url = f'{base_url}/{api_version}/{root}'

        try:
            resp = requests.get(target_url, params=dict(request.args), timeout=30)
        except requests.RequestException as e:
            log.error(f"Proxy error for {target_url}: {e}")
            return jsonify({'error': 'Proxy request failed'}), 502

        if not resp.ok:
            log.error(f"SensorThings request failed with {resp.status_code}: {target_url}")
            return jsonify({'error': 'Upstream request failed'}), 502

        response = Response(resp.content, status=resp.status_code)
        response.content_type = resp.headers.get('content-type', 'application/json')
        response.headers['Cache-Control'] = 'private'
        return response

    @app.route('/api/v1/app/<config>/catalog')
    @app.route('/api/v1/app/catalog')
    def get_catalog(config=None):
        """Return the catalog-eligible groups this user may see."""
        refusal = _project_refusal(config)
        if refusal:
            return refusal
        anol_layers = visible_layers(app.anol_layers)
        try:
            app_config = load_app_config(
                config,
                app.config['APP_CONFIG_DIR']
            )
            if not app_config.get('components', {}).get('catalog'):
                return jsonify({'groups': []})

            groups = prepare_catalog_names(
                app_config,
                anol_layers,
                app.layers_config.get('layers', {})
            )
            response = jsonify({'groups': groups})
            response.headers['Cache-Control'] = 'private, no-store'
            return response
        except Exception as e:
            log.error(f"Error loading catalog: {e}")
            return jsonify({'error': str(e)}), 500

    @app.route('/api/v1/app/<config>/catalog/group/<name>')
    @app.route('/api/v1/app/catalog/group/<name>')
    def get_catalog_group(config=None, name=None):
        """Return full group definition for a catalog item, with the layers this user may see."""
        refusal = _project_refusal(config)
        if refusal:
            return refusal
        anol_layers = visible_layers(app.anol_layers)
        try:
            app_config = load_app_config(
                config,
                app.config['APP_CONFIG_DIR']
            )
            if not app_config.get('components', {}).get('catalog'):
                return jsonify({'error': 'Catalog not enabled'}), 404

            group_def = prepare_catalog_group_def(
                name,
                app_config,
                anol_layers,
                app.layers_config.get('layers', {})
            )
            if group_def is None:
                return jsonify({'error': f'Group "{name}" not found in catalog'}), 404

            response = jsonify({'group': group_def})
            response.headers['Cache-Control'] = 'private, no-store'
            return response
        except Exception as e:
            log.error(f"Error loading catalog group: {e}")
            return jsonify({'error': str(e)}), 500

    @app.route('/api/v1/app/<config>/catalog/names')
    @app.route('/api/v1/app/catalog/names')
    def get_catalog_names(config=None):
        """Resolve layer/group names to titles for featureinfo catalog display."""
        refusal = _project_refusal(config)
        if refusal:
            return refusal
        anol_layers = visible_layers(app.anol_layers)
        try:
            names_param = request.args.get('names', '')
            if not names_param:
                return jsonify({'groups': [], 'layers': []})

            names = [n.strip() for n in names_param.split(',') if n.strip()]
            if not names:
                return jsonify({'groups': [], 'layers': []})

            result = {'groups': [], 'layers': []}

            # Build lookup of all groups and layers
            for group in anol_layers.get('overlays', []):
                if group['name'] in names:
                    result['groups'].append({
                        'name': group['name'],
                        'title': group['title']
                    })
                for layer in group.get('layers', []):
                    if layer['name'] in names:
                        result['layers'].append({
                            'name': layer['name'],
                            'title': layer['title']
                        })

            return jsonify(result)
        except Exception as e:
            log.error(f"Error resolving catalog names: {e}")
            return jsonify({'error': str(e)}), 500

    @app.route('/health')
    def health():
        """Health check endpoint."""
        return jsonify({'healthy': True})

    @app.route('/')
    def index():
        """Redirect to API info."""
        return jsonify({
            'name': 'OLKD Svelte Backend',
            'version': '1.0.0',
            'endpoints': {
                'config': '/api/v1/app/<config>/config',
                'health': '/health'
            }
        })

    return app


# For running directly
if __name__ == '__main__':
    app = create_app()
    app.run(host='0.0.0.0', port=8080, debug=True)
