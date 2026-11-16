from urllib.parse import urlparse

from flask import Blueprint, current_app, redirect, render_template, request, url_for
from flask_login import current_user

from munimap.admin.views import _list_yamls
from munimap.model import EmailVerification, ProtectedProject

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
    if current_user.is_admin:
        protected = {p.name for p in ProtectedProject.query.all()}
        projects = [{'name': n, 'protected': n in protected} for n in config_names]
    else:
        # Projects without a config file cannot be opened, so they are left out
        mine = {p.name for p in current_user.projects}
        projects = [{'name': n, 'protected': True} for n in config_names if n in mine]

    # After a password recovery, password.js comes here with ?passwort=neu
    password_reset = request.args.get('passwort') == 'neu'
    return render_template('projects.html', projects=projects, password_reset=password_reset)
