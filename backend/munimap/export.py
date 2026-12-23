# Export routes for MapFish Print integration
import io
import json
import math
import os
import logging
import requests
from flask import Blueprint, jsonify, request, Response, current_app
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject

from munimap.access import layer_allowed

log = logging.getLogger('munimap.export')

export_bp = Blueprint('export', __name__)

# MapFish Print server configuration
MAPFISH_PRINT_URL = os.environ.get('MAPFISH_PRINT_URL', 'http://munimap-print:8080')
# Name of the print app: the folder below print-apps/ that holds config.yaml
MAPFISH_PRINT_APP = 'munimap'
PRINT_DPI = 300
# For pages whose map would exceed the image size limit of the map server at PRINT_DPI
LARGE_PRINT_DPI = 200
MAX_IMAGE_SIZE = 10_000  # px per side

# Custom page sizes in mm. The maximum is the page of print/templates/custom.jrxml.
MIN_PAGE_SIZE = 50
MAX_PAGE_SIZE = 1000

# Width and height of the portrait pages in mm
PAPER_SIZES = {
    'a5': (148, 210), 'a4': (210, 297), 'a3': (297, 420),
    'a2': (420, 594), 'a1': (594, 841), 'a0': (841, 1189),
}

# The uncropped custom page is larger than Pillow accepts from untrusted sources
Image.MAX_IMAGE_PIXELS = None


def _mm_to_pt(mm: float) -> int:
    return round(mm * 72 / 25.4)


def parse_page_size(value) -> tuple[int, int] | None:
    """Width and height in whole mm, or None if they are not a valid custom page size."""
    try:
        width, height = (int(side) for side in value)
    except (TypeError, ValueError):
        return None
    if all(MIN_PAGE_SIZE <= side <= MAX_PAGE_SIZE for side in (width, height)):
        return width, height
    return None


def layout_page_size(page_layout: str, custom_size) -> tuple[int, int] | None:
    """Page size in mm of a layout like 'a4-portrait' or 'custom', or None if invalid."""
    if page_layout == 'custom':
        return parse_page_size(custom_size)
    paper, _, orientation = page_layout.partition('-')
    if paper not in PAPER_SIZES or orientation not in ('portrait', 'landscape'):
        return None
    width, height = PAPER_SIZES[paper]
    return (width, height) if orientation == 'portrait' else (height, width)


def map_size(page_size: tuple[int, int], attribution_lines: list[str]) -> tuple[int, int] | None:
    """Width and height of the map on a page in pt, or None if too little space is left.

    The attributions take their space from the map. Must match src/lib/printPage.ts,
    which draws the print area, and print/templates/*.jrxml.
    """
    # Margins of 20 pt, at the bottom 40 pt with the first footer line
    width = _mm_to_pt(page_size[0]) - 40
    height = _mm_to_pt(page_size[1]) - 60
    if attribution_lines:
        line_height = 5 if width < 270 else 7.5
        height -= math.ceil(len(attribution_lines) * line_height) + 2
    return (width, height) if height >= 40 else None


def crop_to_page(content: bytes, is_png: bool, page_size: tuple[int, int]) -> bytes:
    """Cut the page out of the top left corner of a print with the custom template."""
    width, height = (_mm_to_pt(side) for side in page_size)
    output = io.BytesIO()

    if is_png:
        with Image.open(io.BytesIO(content)) as image:
            px_per_pt = image.width / _mm_to_pt(MAX_PAGE_SIZE)
            image.crop((0, 0, round(width * px_per_pt), round(height * px_per_pt))).save(output, 'PNG')
        return output.getvalue()

    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(content)))
    page = writer.pages[0]
    top = float(page.mediabox.top)
    page.mediabox = page.cropbox = RectangleObject((0, top - height, width, top))
    writer.write(output)
    return output.getvalue()


# Only these style properties are passed on: MapFish would load the URL of an externalGraphic
SYMBOL_PROPERTIES = (
    'pointRadius', 'fillColor', 'fillOpacity', 'strokeColor', 'strokeOpacity', 'strokeWidth',
)
LABEL_PROPERTIES = (
    'fontSize', 'fontColor', 'fontWeight', 'fontStyle', 'haloColor', 'haloRadius',
    'labelAlign', 'labelRotation', 'labelXOffset', 'labelYOffset',
)


def _build_mapfish_style(style: dict) -> dict:
    """Convert a style of the frontend (PrintStyle in src/lib/printVector.ts) for MapFish."""
    if 'label' in style:
        return {
            # The text is a property of the feature, as MapFish would evaluate [brackets] in it
            'label': '[label]',
            'fontFamily': 'sans-serif',
            'labelAlign': 'cm',
            'conflictResolution': 'false',
            **{key: str(style[key]) for key in LABEL_PROPERTIES if key in style},
            # Hide the point itself; a radius of 0 alone leaves a dot
            'pointRadius': 0, 'fillOpacity': 0, 'strokeOpacity': 0,
        }
    result = {key: style[key] for key in SYMBOL_PROPERTIES if key in style}
    if style.get('strokeDash'):
        result['strokeDashstyle'] = ' '.join(str(float(length)) for length in style['strokeDash'])
    else:
        result['strokeLinecap'] = 'round'
    return result


def build_vector_layer(features: list[dict]) -> dict:
    """Build a MapFish GeoJSON layer from features with their styles, listed from bottom to top."""
    style_ids: dict[str, str] = {}
    styles: dict = {'version': '1', 'styleProperty': 'styleId'}
    collection = []
    for feature in features:
        style = _build_mapfish_style(feature['style'])
        style_id = style_ids.setdefault(json.dumps(style), str(len(style_ids)))
        styles[style_id] = style
        collection.append({
            'type': 'Feature',
            'geometry': feature['geometry'],
            'properties': {'styleId': style_id, 'label': feature['style'].get('label', '')},
        })
    return {
        'type': 'geojson',
        'geoJson': {'type': 'FeatureCollection', 'features': collection},
        'style': styles,
    }


def build_wms_layer(layer_def: dict, opacity: float, dpi: int) -> dict:
    """Convert a WMS layer of the layer config to a MapFish WMS layer spec."""
    source = layer_def['source']
    url = source['url'].strip()
    if url.startswith('//'):
        url = f'http:{url}'

    # Map servers scale symbols and labels by one of these vendor parameters
    params = {'TRANSPARENT': 'true', 'dpi': dpi, 'map_resolution': dpi}
    if source.get('styles'):
        params['STYLES'] = ','.join(source['styles'])

    return {
        'type': 'WMS',
        'baseURL': url,
        'layers': source.get('layers') or [layer_def['name']],
        'imageFormat': source.get('format', 'image/png'),
        'opacity': opacity,
        'customParams': params,
    }


def build_mapfish_spec(data: dict, size: tuple[int, int], layers_config: dict) -> dict:
    """Build MapFish Print specification from request data and the map size in pt.

    `layers` lists the layer names from top to bottom, the order MapFish uses.
    """
    scale = data['scale']
    page_layout = data['pageLayout']
    width, height = size
    # The custom template chooses its type size by the width
    attributes = {'mapWidth': width} if page_layout == 'custom' else {}
    is_large = max(size) * PRINT_DPI / 72 > MAX_IMAGE_SIZE
    dpi = LARGE_PRINT_DPI if is_large else PRINT_DPI
    opacities = data.get('opacities', {})

    layers = []
    if data.get('annotations'):
        layers.append(build_vector_layer(data['annotations']))

    configured = layers_config.get('layers', {})
    vector_layers = data.get('vectorLayers', {})
    for name in data.get('layers', []):
        if name in vector_layers:
            if vector_layers[name]:
                layers.append(build_vector_layer(vector_layers[name]))
            continue
        # A layer can have a variant made for print, e.g. with a higher resolution
        layer_def = configured.get(f'{name}_print') or configured.get(name)
        if layer_def and layer_def['type'] in ('wms', 'tiledwms'):
            layers.append(build_wms_layer(layer_def, float(opacities.get(name, 1)), dpi))
        else:
            log.warning(f'Layer {name} is left out of the print: its type is not supported')

    return {
        'layout': page_layout.replace('-', '_'),
        'outputFormat': data.get('outputFormat', 'pdf'),
        'attributes': {
            **attributes,
            'scale': f'Maßstab 1 : {scale}',
            'attribution': '\n'.join(data.get('attributionLines', [])),
            'mapConfig': {
                'width': width,
                'height': height,
                'projection': f'EPSG:{data.get("srs", 25832)}',
                'dpi': dpi,
                'rotation': 0,
                'center': data['center'],
                'scale': scale,
                'layers': layers
            }
        }
    }


@export_bp.route('/export/map', methods=['POST'])
def submit_print_job():
    """Submit a print job to MapFish Print."""
    try:
        data = request.get_json()
        if not data:
            return jsonify({'error': 'No data provided'}), 400

        missing = [key for key in ('center', 'scale', 'pageLayout') if key not in data]
        if missing:
            return jsonify({'error': f'Missing: {", ".join(missing)}'}), 400
        page_size = layout_page_size(data['pageLayout'], data.get('pageSize'))
        if page_size is None:
            return jsonify({'error': 'Invalid page size'}), 400
        size = map_size(page_size, data.get('attributionLines', []))
        if size is None:
            return jsonify({'error': 'The attributions leave too little space for the map'}), 400
        size_query = ''
        if data['pageLayout'] == 'custom':
            # Passed along to the download, which crops the print to this size
            size_query = f'?size={page_size[0]}x{page_size[1]}'

        # MapFish gets the real service URLs, so the proxy's check does not apply
        forbidden = [name for name in data.get('layers', []) if not layer_allowed(name)]
        if forbidden:
            return jsonify({'error': f'Kein Zugriff auf: {", ".join(forbidden)}'}), 403

        # Build MapFish Print specification
        spec = build_mapfish_spec(data, size, current_app.layers_config)

        # Submit to MapFish Print server
        print_url = f'{MAPFISH_PRINT_URL}/print/{MAPFISH_PRINT_APP}/report.{data.get("outputFormat", "pdf")}'

        try:
            resp = requests.post(
                print_url,
                json=spec,
                timeout=30
            )

            if resp.status_code == 200:
                result = resp.json()
                # MapFish returns 'ref' with the job reference
                job_ref = result.get('ref', '')

                return jsonify({
                    'status': 'added',
                    'statusURL': f'/export/map/{job_ref}/status{size_query}',
                    'downloadURL': f'/export/map/{job_ref}/download{size_query}'
                })
            else:
                log.error(f"MapFish Print error: {resp.status_code} - {resp.text}")
                return jsonify({
                    'status': 'error',
                    'error': 'Print service returned an error'
                }), resp.status_code

        except requests.RequestException as e:
            log.error(f"Failed to connect to MapFish Print: {e}")
            return jsonify({
                'status': 'error',
                'error': 'Could not connect to print service'
            }), 503

    except Exception as e:
        log.error(f"Error submitting print job: {e}")
        return jsonify({'error': str(e)}), 500


@export_bp.route('/export/map/<job_id>/status', methods=['GET'])
def get_print_status(job_id):
    """Get the status of a print job."""
    try:
        status_url = f'{MAPFISH_PRINT_URL}/print/status/{job_id}.json'

        resp = requests.get(status_url, timeout=10)

        if resp.status_code == 200:
            result = resp.json()

            # `done` is also true for failed and cancelled jobs
            if result.get('status') in ('error', 'cancelled'):
                log.error(f"MapFish Print job {job_id} failed: {result.get('error')}")
                return jsonify({
                    'status': 'error',
                    'error': 'Print job failed'
                })
            if result.get('done'):
                size = request.args.get('size')
                size_query = f'?size={size}' if size else ''
                return jsonify({
                    'status': 'finished',
                    'downloadURL': f'/export/map/{job_id}/download{size_query}'
                })
            return jsonify({'status': 'inprocess'})
        else:
            return jsonify({
                'status': 'error',
                'error': 'Could not get print status'
            }), resp.status_code

    except requests.RequestException as e:
        log.error(f"Failed to get print status: {e}")
        return jsonify({
            'status': 'error',
            'error': 'Could not connect to print service'
        }), 503


@export_bp.route('/export/map/<job_id>/download', methods=['GET'])
def download_print(job_id):
    """Download the completed print job, cropped to `size` (mm, e.g. 300x200) if given."""
    page_size = None
    if 'size' in request.args:
        page_size = parse_page_size(request.args['size'].split('x'))
        if page_size is None:
            return jsonify({'error': 'Invalid page size'}), 400

    try:
        download_url = f'{MAPFISH_PRINT_URL}/print/report/{job_id}'

        resp = requests.get(download_url, timeout=60, stream=True)

        if resp.status_code == 200:
            # Get content type from response
            content_type = resp.headers.get('Content-Type', 'application/pdf')

            # Determine filename extension
            if 'pdf' in content_type:
                ext = 'pdf'
            elif 'png' in content_type:
                ext = 'png'
            else:
                ext = 'pdf'

            headers = {
                'Content-Type': content_type,
                'Content-Disposition': f'attachment; filename="karte.{ext}"'
            }

            content = resp.content
            if page_size:
                content = crop_to_page(content, ext == 'png', page_size)

            return Response(
                content,
                status=200,
                headers=headers
            )
        else:
            return jsonify({
                'error': 'Could not download print result'
            }), resp.status_code

    except requests.RequestException as e:
        log.error(f"Failed to download print: {e}")
        return jsonify({
            'error': 'Could not connect to print service'
        }), 503
