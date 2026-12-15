"""Help tours: one YAML file per tour, chosen per app with `app.tour`."""
import logging
import os

import yaml

log = logging.getLogger('munimap.tours')

BUILTIN_TOUR_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'configs', 'tours')
DEFAULT_TOUR = 'default'


def _read_steps(path):
    """The steps of a tour file; raises ValueError if it is not a valid tour."""
    with open(path, 'r', encoding='utf-8') as f:
        try:
            tour = yaml.safe_load(f)
        except yaml.YAMLError as e:
            raise ValueError(f'invalid YAML: {e}') from e

    steps = tour.get('steps') if isinstance(tour, dict) else None
    if not isinstance(steps, list) or not steps:
        raise ValueError('`steps` must be a non-empty list')

    result = []
    for number, step in enumerate(steps, start=1):
        if not isinstance(step, dict) or not step.get('title') or not step.get('description'):
            raise ValueError(f'step {number} needs a title and a description')
        target = step.get('target')
        result.append({
            'title': str(step['title']),
            'description': str(step['description']),
            'target': str(target) if target else None,
        })
    return result


def load_tour(name, tour_dir):
    """Return the steps of the named tour, else those of the default tour.

    The default tour in `tour_dir` takes precedence over the built-in one.
    """
    name = str(name or DEFAULT_TOUR)
    candidates = []
    if os.path.basename(name) != name:
        log.warning('Invalid tour name %r, using the default tour', name)
    elif name != DEFAULT_TOUR:
        candidates.append((os.path.join(tour_dir, f'{name}.yaml'), True))
    # Not having an own default tour is normal, a missing named or built-in one is not
    builtin = os.path.join(BUILTIN_TOUR_DIR, f'{DEFAULT_TOUR}.yaml')
    own_default = os.path.join(tour_dir, f'{DEFAULT_TOUR}.yaml')
    if os.path.abspath(own_default) != builtin:
        candidates.append((own_default, False))
    candidates.append((builtin, True))

    for path, expected in candidates:
        try:
            return _read_steps(path)
        except FileNotFoundError:
            if expected:
                log.warning('Tour file %s not found', path)
        except (OSError, ValueError) as e:
            log.warning('Tour file %s not usable: %s', path, e)
    return []
