"""Saved map settings: telling the two formats apart, converting AngularJS ones.

mm_project_settings.settings holds JSON in one of two formats:

- written by this app: {"format": "olkd-svelte", "map": <MapState>, ...}
  (src/lib/profiles.ts, SavedProfile)
- written by the AngularJS app: {"map": <permalink parameters>,
  "layerswitcher": {...}, "controls": {...}, "print": {...}}
  (anol savesettings-service.js; map from permalink-service.js getParameters())

AngularJS settings are converted when loaded; the stored record is left as it
is. Converting needs the layer tree, because the old format lists visible
layers without their group and keeps opacity per group.
"""
FORMAT = 'olkd-svelte'


def is_svelte_format(data):
    return isinstance(data, dict) and data.get('format') == FORMAT


def _layer_groups(anol_layers):
    """Overlay group name → its layer names, in configuration order."""
    return {group['name']: [layer['name'] for layer in group.get('layers', [])]
            for group in anol_layers.get('overlays', [])}


def convert_angularjs(data, anol_layers):
    """An AngularJS settings dict as a SavedProfile, plus German notes on what was lost.

    `anol_layers` is the layer tree the user may see: layers and groups outside
    it are left out, as the map would ignore them anyway.
    """
    old_map = data.get('map') or {}
    groups = _layer_groups(anol_layers)
    group_of = {layer: name for name, layers in groups.items() for layer in layers}
    backgrounds = [layer['name'] for layer in anol_layers.get('backgroundLayer', [])]

    visible = list(old_map.get('layers') or [])
    opacities = old_map.get('opacities') or {}
    times = old_map.get('times') or {}
    viewport_filter = set(old_map.get('viewportFilter') or [])

    # Group order: the layerswitcher order first (older records keep it in
    # layerswitcher.order), then groups only reachable through the catalog or
    # through a visible layer
    layerswitcher = data.get('layerswitcher') or {}
    order = list(old_map.get('groupOrder') or [])
    if not order and layerswitcher.get('order'):
        order = [entry['name'] for entry in layerswitcher['order'] if 'name' in entry]
    order += old_map.get('catalogGroups') or []
    order += [group_of[name] for name in (old_map.get('catalogLayers') or []) + visible
              if name in group_of]

    group_states = []
    seen = set()
    for group_name in order:
        if group_name in seen or group_name not in groups:
            continue
        seen.add(group_name)
        layer_states = []
        for layer_name in groups[group_name]:
            # Opacity was per group in the AngularJS app; a per-layer value wins
            opacity = opacities.get(layer_name, opacities.get(group_name, 1))
            state = {'name': layer_name, 'visible': layer_name in visible, 'opacity': opacity}
            if layer_name in times:
                state['time'] = times[layer_name]
            if layer_name in viewport_filter:
                state['viewportFilter'] = True
            layer_states.append(state)
        group_states.append({'name': group_name, 'layers': layer_states})

    profile = {
        'format': FORMAT,
        'name': data.get('name', ''),
        'map': {
            'center': old_map.get('center'),
            'zoom': old_map.get('zoom'),
            'activeBackground': next((name for name in visible if name in backgrounds), None),
            'groups': group_states,
        },
        'expandedGroups': list(layerswitcher.get('open') or []),
    }
    crs = old_map.get('crs')
    if crs and crs != 'EPSG:25832':
        # Transformed in the browser, which has proj4
        profile['centerCrs'] = crs
    if old_map.get('sidebarStatus') in ('open', 'closed'):
        profile['sidebarOpen'] = old_map['sidebarStatus'] == 'open'

    old_print = data.get('print') or {}
    print_settings = {}
    if old_print.get('scale'):
        print_settings['scale'] = old_print['scale']
    output_format = (old_print.get('outputFormat') or {}).get('value')
    if output_format in ('pdf', 'png'):
        print_settings['outputFormat'] = output_format
    if print_settings:
        profile['print'] = print_settings

    notes = []
    if old_print.get('cellsX') or old_print.get('cellsY'):
        notes.append('Raster des Straßenverzeichnisses (gibt es im neuen Kartenclient noch nicht)')
    if (data.get('controls') or {}).get('catalogVariant'):
        notes.append('Ansicht des Katalogs (der neue Katalog hat nur eine)')
    return profile, notes
