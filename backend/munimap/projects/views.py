import json
from urllib.parse import urlparse

from flask import Blueprint, current_app, redirect, render_template, request, url_for
from flask_login import current_user

from munimap.access import project_allowed
from munimap.admin.views import _list_yamls
from munimap.model import EmailVerification, ProjectDefaultSettings, ProtectedProject
from munimap.settings.convert import is_svelte_format

projects_bp = Blueprint('projects', __name__, template_folder='templates')


def _safe_next(target):
    """Only a path on this site: the login must not forward people to other sites."""
    if not target or not target.startswith('/') or target.startswith('//') or '\\' in target:
        return None
    parsed = urlparse(target)
    return target if not parsed.scheme and not parsed.netloc else None


@projects_bp.get('/login')
def login():
    """Login for pages that need one; goes back to `next` afterwards.

    session.js reloads the page after a successful login, which lands here
    logged in.
    """
    if current_user.is_authenticated:
        return redirect(_safe_next(request.args.get('next')) or url_for('projects.projects'))
    return render_template('login.html', heading='Anmeldung')


@projects_bp.get('/no-access')
def no_access():
    """Where the map app sends a logged-in user without access to a protected project."""
    return render_template('no_access.html', heading='Kein Zugriff', message='für dieses Projekt'), 403


# ── Password pages ────────────────────────────────────────────────────────────
# Forms for the auth API (munimap/auth/views.py); password.js sends them.

@projects_bp.get('/password/forgot')
def password_forgot():
    return render_template('password_forgot.html', heading='Passwort vergessen')


@projects_bp.get('/password/recover/<token>')
def password_recover(token):
    """The page the recovery mail links to."""
    verify = EmailVerification.by_hash(token)
    if verify is None or verify.expired:
        return render_template('password_recover.html', heading='Neues Passwort', username=None), 404
    return render_template('password_recover.html', heading='Neues Passwort',
                           username=verify.user.name, token=token)


@projects_bp.get('/password/change')
def password_change():
    if not current_user.is_authenticated:
        return redirect(url_for('projects.login', next=url_for('projects.password_change')))
    return render_template('password_change.html', heading='Passwort ändern')


@projects_bp.get('/projects')
def projects():
    """The logged-in user's projects, as /user/projects in the AngularJS app.

    Admins see every app config, with the protected ones marked; everyone else
    sees the protected projects their groups give them access to.
    """
    if not current_user.is_authenticated:
        return render_template('login.html', heading='Anmeldung')

    config_names = [f[:-5] for f in _list_yamls(current_app.config['APP_CONFIG_DIR'])]
    protected = {p.name for p in ProtectedProject.query.all()}
    profiles = _account_profiles()
    if current_user.is_admin:
        names = config_names
    else:
        # Projects without a config file cannot be opened, so they are left out.
        # Public projects show up where the user has saved profiles.
        mine = {p.name for p in current_user.projects}
        names = [n for n in config_names
                 if n in mine or (n in profiles and project_allowed(n))]
    projects = [{'name': n, 'protected': n in protected, 'profiles': profiles.get(n, [])}
                for n in names]

    # After a password recovery, password.js comes here with ?passwort=neu
    password_reset = request.args.get('passwort') == 'neu'
    return render_template('projects.html', projects=projects, password_reset=password_reset)


def _account_profiles():
    """The user's saved settings per project, newest first where the date is known."""
    default_ids = {d.mm_project_settings_id for d in ProjectDefaultSettings.by_user(current_user)}
    by_project = {}
    for record in current_user.project_settings:
        try:
            data = json.loads(record.settings or '{}')
        except ValueError:
            data = {}
        svelte = is_svelte_format(data)
        by_project.setdefault(record.project, []).append({
            'id': record.id,
            'name': record.name,
            'savedAt': data.get('savedAt') if svelte else None,
            'legacy': not svelte,
            'isDefault': record.id in default_ids,
        })
    for entries in by_project.values():
        entries.sort(key=lambda p: (p['savedAt'] or '', p['name']), reverse=True)
    return by_project
