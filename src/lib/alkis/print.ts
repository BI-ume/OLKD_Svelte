/**
 * Printable Flurstücksnachweis (module `pdf`, MIGRATION.md Phase 9): a map
 * extract of the parcel plus the Flurstücksnachweis, printed through the
 * browser's print dialog — „Als PDF speichern“ gives the PDF. Not logged: the
 * data is the Flurstücksnachweis already loaded (and logged) for the panel.
 */
import { mount, tick, unmount } from 'svelte';
import type { Map } from 'ol';
import type BaseLayer from 'ol/layer/Base';
import type { Extent } from 'ol/extent';
import AlkisPrint from '$lib/components/sidebar/AlkisPrint.svelte';
import type { Nachweis } from './api';

/** Size of the map extract in CSS pixels; printed 180 mm wide (AlkisPrint.svelte) */
const EXTRACT_SIZE: [number, number] = [900, 600];
const EXTRACT_WIDTH_MM = 180;

export interface MapExtract {
	dataUrl: string;
	/** Approximate scale denominator on paper, rounded; null if the map is not in metres */
	scale: number | null;
}

function roundScale(scale: number): number {
	const step = scale < 1000 ? 10 : 100;
	return Math.round(scale / step) * step;
}

export interface PrintProps {
	nachweis: Nachweis;
	/** null: no map extract (see captureMap) */
	extract: MapExtract | null;
	user: string;
	aktenzeichen: string;
}

function composite(map: Map): HTMLCanvasElement {
	const [width, height] = map.getSize()!;
	const ratio = window.devicePixelRatio || 1;
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(width * ratio);
	canvas.height = Math.round(height * ratio);
	const context = canvas.getContext('2d')!;
	map.getViewport().querySelectorAll<HTMLCanvasElement>('.ol-layer canvas, canvas.ol-layer').forEach((layerCanvas) => {
		if (layerCanvas.width === 0) return;
		const parent = layerCanvas.parentElement as HTMLElement;
		const opacity = parent.style.opacity || layerCanvas.style.opacity;
		context.globalAlpha = opacity === '' ? 1 : Number(opacity);
		const match = layerCanvas.style.transform.match(/^matrix\(([^(]*)\)$/);
		const matrix = match
			? match[1].split(',').map(Number)
			: [
					parseFloat(layerCanvas.style.width) / layerCanvas.width, 0, 0,
					parseFloat(layerCanvas.style.height) / layerCanvas.height, 0, 0
				];
		// CSS pixels → pixels of the composite
		context.setTransform(...(matrix.map((v) => v * ratio) as [number, number, number, number, number, number]));
		if (parent.style.backgroundColor) {
			context.fillStyle = parent.style.backgroundColor;
			context.fillRect(0, 0, layerCanvas.width, layerCanvas.height);
		}
		context.drawImage(layerCanvas, 0, 0);
	});
	return canvas;
}

/**
 * Renders the map at the extract size around `extent`, without the `hidden`
 * layers, and returns it as an image; restores size and view afterwards.
 * null if the map cannot be read: a layer loaded straight from another server
 * (directAccess) makes the browser refuse the export.
 */
export async function captureMap(map: Map, extent: Extent, hidden: BaseLayer[]): Promise<MapExtract | null> {
	const view = map.getView();
	const size = map.getSize();
	const before = { center: view.getCenter(), resolution: view.getResolution(), rotation: view.getRotation() };
	const visible = hidden.map((l) => l.getVisible());

	try {
		hidden.forEach((l) => l.setVisible(false));
		const rendered = new Promise<boolean>((resolve) => {
			const timer = setTimeout(() => resolve(false), 15000);
			map.once('rendercomplete', () => {
				clearTimeout(timer);
				resolve(true);
			});
		});
		map.setSize(EXTRACT_SIZE);
		view.setRotation(0);
		view.fit(extent, { size: EXTRACT_SIZE, padding: [40, 40, 40, 40], minResolution: 0.2 });
		if (!(await rendered)) return null;

		const dataUrl = composite(map).toDataURL('image/png');
		const resolution = view.getResolution() ?? 0;
		const metric = view.getProjection().getUnits() === 'm';
		const widthMeters = resolution * EXTRACT_SIZE[0];
		return { dataUrl, scale: metric ? roundScale(widthMeters / (EXTRACT_WIDTH_MM / 1000)) : null };
	} catch (e) {
		console.warn('ALKIS map extract failed', e);
		return null;
	} finally {
		hidden.forEach((l, i) => l.setVisible(visible[i]));
		if (size) map.setSize(size);
		map.updateSize();
		view.setRotation(before.rotation);
		if (before.center) view.setCenter(before.center);
		if (before.resolution) view.setResolution(before.resolution);
	}
}

function imagesLoaded(root: Element): Promise<unknown> {
	return Promise.all(
		[...root.querySelectorAll('img')].map((img) =>
			img.complete ? null : new Promise((resolve) => {
				img.addEventListener('load', resolve, { once: true });
				img.addEventListener('error', resolve, { once: true });
			})
		)
	);
}

/** Shows the print layout, opens the print dialog and removes the layout afterwards. */
export async function printDocument(props: PrintProps): Promise<void> {
	const component = mount(AlkisPrint, { target: document.body, props });
	try {
		await tick();
		const root = document.querySelector('.alkis-print');
		if (root) await imagesLoaded(root);
		await new Promise<void>((resolve) => {
			window.addEventListener('afterprint', () => resolve(), { once: true });
			window.print();
		});
	} finally {
		unmount(component);
	}
}
