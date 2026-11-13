"""Checks and translates requests to the WMS proxy.

The browser names layers by their configured name; only here do they become
the map server's internal names (`source.layers`). Nothing but the known
parameters of the three request types the app uses reaches the map server, so
the proxy cannot be used for other layers of a service or for other requests.
SLD and SLD_BODY in particular stay out: they could name any layer.
"""
from munimap.access import is_protected, layer_allowed

# Which parameters carry layer names, and what else may pass, per request type
REQUEST_TYPES = {
    'GetMap': (
        ('LAYERS',),
        ('SERVICE', 'VERSION', 'REQUEST', 'FORMAT', 'TRANSPARENT', 'STYLES',
         'SRS', 'CRS', 'WIDTH', 'HEIGHT', 'BBOX'),
    ),
    'GetFeatureInfo': (
        ('LAYERS', 'QUERY_LAYERS'),
        ('SERVICE', 'VERSION', 'REQUEST', 'FORMAT', 'TRANSPARENT', 'STYLES',
         'SRS', 'CRS', 'WIDTH', 'HEIGHT', 'BBOX', 'INFO_FORMAT', 'FEATURE_COUNT',
         'I', 'J', 'X', 'Y', 'EXCEPTIONS'),
    ),
    'GetLegendGraphic': (
        ('LAYER',),
        ('SERVICE', 'VERSION', 'REQUEST', 'FORMAT', 'SLD_VERSION', 'STYLE',
         'SCALE', 'WIDTH', 'HEIGHT'),
    ),
}


class ProxyRefused(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message


def _internal_names(names, url_hash, configured_layers):
    """Translate configured names, refusing what may not be requested here."""
    internal = []
    for name in names.split(','):
        layer = configured_layers.get(name)
        if layer is None or layer.get('hash') != url_hash:
            raise ProxyRefused(400, f'Layer „{name}“ gibt es bei diesem Dienst nicht')
        if not layer_allowed(name):
            raise ProxyRefused(403, f'Kein Zugriff auf den geschützten Layer „{name}“')
        internal += layer['source'].get('layers') or [name]
    return ','.join(internal)


def upstream_params(args, url_hash, configured_layers):
    """The parameters for the map server, and whether a protected layer is involved.

    WMS parameter names are case-insensitive, so they are normalised first:
    otherwise `layers=` could slip past a check of `LAYERS=`.
    """
    params = {key.upper(): value for key, value in args.items()}
    request_type = params.get('REQUEST')
    if request_type not in REQUEST_TYPES:
        raise ProxyRefused(400, 'Diese WMS-Anfrage wird nicht unterstützt')

    layer_keys, other_keys = REQUEST_TYPES[request_type]
    upstream = {key: params[key] for key in other_keys if key in params}
    protected = False
    for key in layer_keys:
        if key not in params:
            raise ProxyRefused(400, f'Parameter {key} fehlt')
        upstream[key] = _internal_names(params[key], url_hash, configured_layers)
        protected = protected or any(is_protected(name) for name in params[key].split(','))
    return upstream, protected
