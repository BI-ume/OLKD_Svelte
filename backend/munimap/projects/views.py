from flask import Blueprint, current_app, render_template
from flask_login import current_user

from munimap.admin.views import _list_yamls
from munimap.model import ProtectedProject

projects_bp = Blueprint('projects', __name__, template_folder='templates')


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

    return render_template('projects.html', projects=projects)
