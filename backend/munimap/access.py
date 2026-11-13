"""Who may see which layer and project.

A layer or project is public unless it has a row in mm_layers / mm_projects.
Protected ones are visible to members of ADMIN_GROUP and of the groups assigned
to them.

The names of the protected layers are kept in memory, because every map tile
asks: they load with the layer config and reload when the admin changes
protection (reload flag, see protection.py). After a manual change in the
database, restart the backend. For public layers the session is not read at
all, so their responses do not depend on who asks.
"""
from flask import current_app, g
from flask_login import current_user

from munimap.model import ProtectedLayer, ProtectedProject


def protected_layer_names():
    app = current_app._get_current_object()
    names = getattr(app, 'protected_layers', None)
    if names is None:
        names = {layer.name for layer in ProtectedLayer.query.all()}
        app.protected_layers = names
    return names


def is_protected(layer_name):
    return layer_name in protected_layer_names()


def _granted_protected_layers():
    """The protected layer names the current user may see, once per request."""
    if 'granted_protected_layers' not in g:
        if not current_user.is_authenticated:
            granted = set()
        elif current_user.is_admin:
            granted = protected_layer_names()
        else:
            granted = {layer.name for group in current_user.groups for layer in group.layers}
        g.granted_protected_layers = granted
    return g.granted_protected_layers


def layer_allowed(layer_name):
    return not is_protected(layer_name) or layer_name in _granted_protected_layers()


def project_allowed(project_name):
    project = ProtectedProject.by_name(project_name)
    if project is None:
        return True
    if not current_user.is_authenticated:
        return False
    return current_user.is_admin or any(group in project.groups for group in current_user.groups)


def visible_layers(anol_layers):
    """The layer tree without what the current user may not see.

    Groups left without a layer disappear.
    """
    if not protected_layer_names():
        return anol_layers
    overlays = []
    for group in anol_layers.get('overlays', []):
        layers = [layer for layer in group.get('layers', []) if layer_allowed(layer['name'])]
        if layers:
            overlays.append({**group, 'layers': layers})
    return {
        **anol_layers,
        'backgroundLayer': [layer for layer in anol_layers.get('backgroundLayer', [])
                            if layer_allowed(layer['name'])],
        'overlays': overlays,
    }
