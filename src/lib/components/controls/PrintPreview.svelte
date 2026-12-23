<script lang="ts">
	/**
	 * The print area on the map while the print panel is open. It can be dragged,
	 * and resized at its corners (which sets a custom page size). It stays in place
	 * when the map is moved or zoomed; opening the panel puts it into the viewport.
	 */
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { mapStore } from '$lib/stores/mapStore';
	import {
		printStore,
		printSettings,
		printAttributions,
		printMapSection,
		printCenter,
		AVAILABLE_SCALES,
		MIN_PAGE_SIZE,
		MAX_PAGE_SIZE,
		type PageSize
	} from '$lib/stores/printStore';
	import { mapSection, pageForMapSection } from '$lib/printPage';
	import { sidebarShowPrint, sidebarIsOpen, SIDEBAR_WIDTH } from '$lib/stores/sidebarStore';
	import { Z_INDEX } from '$lib/constants';
	import VectorLayer from 'ol/layer/Vector';
	import VectorSource from 'ol/source/Vector';
	import Feature from 'ol/Feature';
	import { MultiPoint, Polygon } from 'ol/geom';
	import { fromExtent } from 'ol/geom/Polygon';
	import { Circle, Fill, Stroke, Style } from 'ol/style';
	import { Pointer as PointerInteraction } from 'ol/interaction';
	import { buffer, containsCoordinate, containsExtent, getWidth } from 'ol/extent';
	import type { Extent } from 'ol/extent';
	import type { Coordinate } from 'ol/coordinate';
	import type { MapBrowserEvent } from 'ol';
	import type OlMap from 'ol/Map';

	const CORNER_HIT_PX = 12;

	let map = $state<OlMap | null>(null);
	let layer: VectorLayer<VectorSource> | null = null;
	let interaction: PointerInteraction | null = null;
	const feature = new Feature<Polygon>();

	// What the area was last drawn with, to see what has changed
	let drawn: { layout: string; page: PageSize; scale: number; height: number } | null = null;

	/** Centre of the viewport, without the part covered by the sidebar */
	function viewportCenter(): [number, number] | null {
		const center = map?.getView().getCenter();
		const resolution = map?.getView().getResolution();
		if (!center || !resolution) return null;
		const offset = $sidebarIsOpen ? SIDEBAR_WIDTH / 2 : 0;
		return [center[0] + offset * resolution, center[1]];
	}

	/** Choose the largest predefined scale at which the page fits into the viewport. */
	function fitScaleToViewport() {
		const size = map?.getSize();
		if (!map || !size) return;

		const resolution = map.getView().getResolution() ?? 1;
		const { pageSize } = get(printSettings);
		const width = size[0] - ($sidebarIsOpen ? SIDEBAR_WIDTH : 0);
		const height = size[1];

		// Leave a border of 50 px, less in small viewports
		const usableWidth = width - 2 * Math.min(50, width * 0.2);
		const usableHeight = height - 2 * Math.min(50, height * 0.2);
		const maxScale =
			Math.min(usableWidth / pageSize.width, usableHeight / pageSize.height) * resolution * 1000;

		const fitting = AVAILABLE_SCALES.filter((scale) => scale <= maxScale);
		printStore.setScale(fitting.at(-1) ?? AVAILABLE_SCALES[0]);
	}

	function areaExtent(): Extent {
		return feature.getGeometry()!.getExtent();
	}

	function corners([left, bottom, right, top]: Extent): Coordinate[] {
		return [
			[left, bottom],
			[right, bottom],
			[right, top],
			[left, top]
		];
	}

	/** Redraw the area after a change of the settings, the layers or its position. */
	function update() {
		const { layout, pageSize, scale } = get(printSettings);
		const section = get(printMapSection);
		const width = (section.width * scale) / 1000;
		const height = (section.height * scale) / 1000;
		let center = get(printCenter);

		if (drawn && layout !== drawn.layout && layout !== 'custom') {
			center = viewportCenter();
		} else if (center && drawn && pageSize === drawn.page && scale === drawn.scale) {
			// Only the footer has grown or shrunk: keep the upper edge
			center = [center[0], center[1] + (drawn.height - height) / 2];
		}
		center ??= viewportCenter();
		if (!center) return;

		drawn = { layout, page: pageSize, scale, height };
		feature.setGeometry(
			fromExtent([
				center[0] - width / 2,
				center[1] - height / 2,
				center[0] + width / 2,
				center[1] + height / 2
			])
		);
		const current = get(printCenter);
		if (current?.[0] !== center[0] || current?.[1] !== center[1]) printCenter.set(center);
	}

	// The map section of the custom page size the user has chosen
	let custom: { page: PageSize; section: PageSize } | null = null;

	/**
	 * With a custom page size, the page grows and shrinks with the attributions and
	 * the map section stays. Only the preset sizes take the space from the map.
	 */
	function fitCustomPage() {
		const { layout, pageSize } = get(printSettings);
		const attributions = get(printAttributions);
		if (layout !== 'custom') {
			custom = null;
		} else if (custom?.page !== pageSize) {
			custom = { page: pageSize, section: mapSection(pageSize, attributions) };
		} else {
			const wanted = pageForMapSection(custom.section, attributions).height;
			const height = Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, wanted));
			if (height === pageSize.height) return;
			printStore.setPageSize({ width: pageSize.width, height });
			custom.page = get(printSettings).pageSize;
		}
	}

	/** Resize the area by one corner; the opposite corner stays. */
	function resize(anchor: Coordinate, corner: Coordinate, direction: [number, number]) {
		const { scale } = get(printSettings);
		const attributions = get(printAttributions);
		const clamp = (mm: number) => Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, mm));
		const wanted = pageForMapSection(
			{
				width: (Math.max(0, (corner[0] - anchor[0]) * direction[0]) / scale) * 1000,
				height: (Math.max(0, (corner[1] - anchor[1]) * direction[1]) / scale) * 1000
			},
			attributions
		);
		const page = { width: clamp(wanted.width), height: clamp(wanted.height) };
		const section = mapSection(page, attributions);

		printStore.setPageSize(page);
		drawn = null;
		printCenter.set([
			anchor[0] + (direction[0] * section.width * scale) / 2000,
			anchor[1] + (direction[1] * section.height * scale) / 2000
		]);
		update();
	}

	// --- Mouse and touch ---

	/** Index of the corner at this position, or -1 */
	function cornerAt(evt: MapBrowserEvent): number {
		return corners(areaExtent()).findIndex((corner) => {
			const [x, y] = evt.map.getPixelFromCoordinate(corner);
			return Math.hypot(x - evt.pixel[0], y - evt.pixel[1]) <= CORNER_HIT_PX;
		});
	}

	/** Inside the area, unless it fills the viewport: then dragging has to move the map. */
	function isDraggableAt(evt: MapBrowserEvent): boolean {
		return (
			containsCoordinate(areaExtent(), evt.coordinate) &&
			!containsExtent(areaExtent(), evt.map.getView().calculateExtent(evt.map.getSize()))
		);
	}

	function setCursor(cursor: string) {
		const element = map?.getTargetElement();
		if (element) element.style.cursor = cursor;
	}

	function createInteraction(): PointerInteraction {
		let onDrag: ((coordinate: Coordinate) => void) | null = null;

		return new PointerInteraction({
			handleDownEvent(evt) {
				if (isBusy()) return false;
				const start = evt.coordinate.slice();
				const index = cornerAt(evt);
				if (index >= 0) {
					const all = corners(areaExtent());
					const corner = all[index];
					const anchor = all[(index + 2) % 4];
					const direction: [number, number] = [
						Math.sign(corner[0] - anchor[0]),
						Math.sign(corner[1] - anchor[1])
					];
					onDrag = ([x, y]) =>
						resize(anchor, [corner[0] + x - start[0], corner[1] + y - start[1]], direction);
					return true;
				}
				const center = get(printCenter);
				if (!center || !isDraggableAt(evt)) return false;
				onDrag = ([x, y]) => {
					printCenter.set([center[0] + x - start[0], center[1] + y - start[1]]);
					update();
				};
				setCursor('grabbing');
				return true;
			},
			handleDragEvent(evt) {
				onDrag?.(evt.coordinate);
			},
			handleUpEvent() {
				onDrag = null;
				setCursor('');
				return false;
			},
			handleMoveEvent(evt) {
				const index = isBusy() ? -1 : cornerAt(evt);
				if (index >= 0) setCursor(index % 2 ? 'nwse-resize' : 'nesw-resize');
				else setCursor(!isBusy() && isDraggableAt(evt) ? 'grab' : '');
			}
		});
	}

	/** The panel locks its fields while a job is running, so the area is locked, too. */
	function isBusy(): boolean {
		const { status } = printStore.getState();
		return status === 'preparing' || status === 'processing';
	}

	// --- Layer ---

	const outline = new Style({ stroke: new Stroke({ color: '#2196f3', width: 2 }) });
	const mask = new Style({ fill: new Fill({ color: 'rgba(0, 0, 0, 0.3)' }) });
	const handles = new Style({
		image: new Circle({
			radius: 6,
			fill: new Fill({ color: '#fff' }),
			stroke: new Stroke({ color: '#2196f3', width: 2 })
		})
	});

	function areaStyle(): Style[] {
		const extent = areaExtent();
		handles.setGeometry(new MultiPoint(corners(extent)));
		if (map) {
			// Darken the surroundings, with a reserve for moving the map
			const view = map.getView().calculateExtent(map.getSize());
			const surroundings = fromExtent(buffer(view, getWidth(view)));
			surroundings.appendLinearRing(fromExtent(extent).getLinearRing(0)!);
			mask.setGeometry(surroundings);
		}
		return [mask, outline, handles];
	}

	function open() {
		if (!map || layer) return;
		drawn = null;
		fitScaleToViewport();
		printCenter.set(viewportCenter());
		update();

		layer = new VectorLayer({
			source: new VectorSource({ features: [feature] }),
			style: areaStyle,
			zIndex: Z_INDEX.PRINT_AREA,
			updateWhileAnimating: true,
			updateWhileInteracting: true
		});
		map.addLayer(layer);
		interaction = createInteraction();
		map.addInteraction(interaction);
	}

	function close() {
		if (!map || !layer) return;
		map.removeLayer(layer);
		if (interaction) map.removeInteraction(interaction);
		layer = null;
		interaction = null;
		printCenter.set(null);
		setCursor('');
	}

	$effect(() => {
		if (!map) return;
		if ($sidebarShowPrint) open();
		else close();
	});

	$effect(() => {
		void [$printSettings, $printAttributions];
		fitCustomPage();
		if (layer) update();
	});

	onMount(() => {
		map = mapStore.getMap();
	});

	onDestroy(close);
</script>
