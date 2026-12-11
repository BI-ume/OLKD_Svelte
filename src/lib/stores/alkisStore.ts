/**
 * ALKIS panel state (MIGRATION.md, Phase 9): rights, search results, the open
 * Flurstücksnachweis and the legitimation form, plus the map layer highlighting
 * results and the parcel of the open Flurstücksnachweis.
 *
 * While the ALKIS panel is open, a map click looks up the parcel there if the
 * project enables the module `simple` (feature info is off then, see
 * FeatureInfo.svelte); `selection` adds the searches (Alkis.svelte). One result opens its
 * Flurstücksnachweis directly; the backend logs every Flurstücksnachweis.
 *
 * Everything is dropped when the logged-in user changes, so owner data of one
 * account never stays on screen for the next.
 */
import { writable, derived, get } from 'svelte/store';
import type { Map, MapBrowserEvent } from 'ol';
import type { EventsKey } from 'ol/events';
import { unByKey } from 'ol/Observable';
import { Vector as VectorSource } from 'ol/source';
import { Vector as VectorLayer } from 'ol/layer';
import { GeoJSON } from 'ol/format';
import { Fill, Stroke, Style } from 'ol/style';
import { isEmpty } from 'ol/extent';
import type { Extent } from 'ol/extent';
import {
	alkisApi,
	AlkisError,
	type AlkisRights,
	type Legitimation,
	type Nachweis,
	type ParcelCollection,
	type ParcelFeature,
	type ParcelQuery
} from '$lib/alkis/api';
import { captureMap, printDocument } from '$lib/alkis/print';
import { authStore, userName } from './authStore';
import { componentsConfig } from './configStore';
import { measureActive } from './measureStore';
import { sidebarShowAlkis, SIDEBAR_WIDTH } from './sidebarStore';
import { Z_INDEX } from '$lib/constants';

export type AlkisSearch = { kind: 'parcels'; query: ParcelQuery } | { kind: 'owner'; name: string };

interface AlkisState {
	rights: AlkisRights | null;
	/** null: nothing searched yet */
	results: ParcelFeature[] | null;
	truncated: boolean;
	maxResults: number;
	nachweis: Nachweis | null;
	busy: boolean;
	/** The print layout is being prepared or the print dialog is open */
	printing: boolean;
	error: string | null;
}

const EMPTY: AlkisState = {
	rights: null,
	results: null,
	truncated: false,
	maxResults: 0,
	nachweis: null,
	busy: false,
	printing: false,
	error: null
};

// Kept in the browser: who asks and why rarely changes. The Aktenzeichen belongs
// to one case, so it is kept only while the page is open.
const LEGITIMATION_KEY = 'alkisLegitimation';
const EMPTY_LEGITIMATION: Legitimation = { firma: '', aktenzeichen: '', sachbearbeiter: '', art: '' };

function loadLegitimation(): Legitimation {
	if (typeof localStorage === 'undefined') return { ...EMPTY_LEGITIMATION };
	try {
		const saved = JSON.parse(localStorage.getItem(LEGITIMATION_KEY) ?? '{}');
		return {
			...EMPTY_LEGITIMATION,
			firma: String(saved.firma ?? ''),
			sachbearbeiter: String(saved.sachbearbeiter ?? ''),
			art: String(saved.art ?? '')
		};
	} catch {
		return { ...EMPTY_LEGITIMATION };
	}
}

function createLegitimationStore() {
	const store = writable<Legitimation>(loadLegitimation());
	store.subscribe(({ firma, sachbearbeiter, art }) => {
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem(LEGITIMATION_KEY, JSON.stringify({ firma, sachbearbeiter, art }));
		}
	});
	return store;
}

export const alkisLegitimation = createLegitimationStore();

const resultStyle = new Style({
	stroke: new Stroke({ color: 'rgba(230, 81, 0, 0.9)', width: 2 }),
	fill: new Fill({ color: 'rgba(255, 152, 0, 0.15)' })
});
const selectedStyle = new Style({
	stroke: new Stroke({ color: 'rgba(211, 47, 47, 1)', width: 3 }),
	fill: new Fill({ color: 'rgba(211, 47, 47, 0.2)' })
});

function createAlkisStore() {
	const { subscribe, set, update } = writable<AlkisState>({ ...EMPTY });

	let map: Map | null = null;
	let resultSource: VectorSource | null = null;
	let selectedSource: VectorSource | null = null;
	let layers: VectorLayer<VectorSource>[] = [];
	let clickKey: EventsKey | null = null;
	let unsubscribers: (() => void)[] = [];
	// Answers to superseded requests are dropped
	let requestId = 0;

	function crs(): string {
		return map?.getView().getProjection().getCode() ?? 'EPSG:25832';
	}

	function geojson() {
		return new GeoJSON({ dataProjection: crs(), featureProjection: crs() });
	}

	function fit(extent: Extent) {
		if (!map || isEmpty(extent)) return;
		map.getView().fit(extent, {
			padding: [60, 60, 60, SIDEBAR_WIDTH + 60],
			minResolution: 0.2,
			duration: 300
		});
	}

	/** Runs a request; returns undefined if it failed or was superseded. */
	async function run<T>(task: () => Promise<T>): Promise<T | undefined> {
		const id = ++requestId;
		update((s) => ({ ...s, busy: true, error: null }));
		try {
			const result = await task();
			if (id !== requestId) return undefined;
			update((s) => ({ ...s, busy: false }));
			return result;
		} catch (e) {
			if (id === requestId) {
				const message = e instanceof AlkisError ? e.message : 'Die Anfrage ist fehlgeschlagen.';
				update((s) => ({ ...s, busy: false, error: message }));
			}
			return undefined;
		}
	}

	/** The legitimation to send, or null with an error shown if fields are missing. */
	function legitimation(): Legitimation | null {
		const value = get(alkisLegitimation);
		const required = get({ subscribe }).rights?.legitimation ?? false;
		if (required && !(value.firma.trim() && value.aktenzeichen.trim() && value.sachbearbeiter.trim() && value.art)) {
			update((s) => ({
				...s,
				error: 'Bitte geben Sie Firma, Aktenzeichen, Sachbearbeiter und die Art des berechtigten Interesses an.'
			}));
			return null;
		}
		return value;
	}

	function showResults(collection: ParcelCollection) {
		resultSource?.clear();
		selectedSource?.clear();
		const features = geojson().readFeatures(collection);
		resultSource?.addFeatures(features);
		update((s) => ({
			...s,
			results: collection.features,
			truncated: collection.truncated,
			maxResults: collection.maxResults,
			nachweis: null
		}));
		if (resultSource && features.length > 0) fit(resultSource.getExtent());
	}

	async function openNachweis(id: string) {
		const value = legitimation();
		if (!value) return;
		const nachweis = await run(() => alkisApi.nachweis(id, crs(), value));
		if (!nachweis) return;
		update((s) => ({ ...s, nachweis }));
		selectedSource?.clear();
		if (nachweis.geometry && selectedSource) {
			selectedSource.addFeatures(geojson().readFeatures({ type: 'Feature', geometry: nachweis.geometry, properties: {} }));
			fit(selectedSource.getExtent());
		}
	}

	async function handleClick(evt: MapBrowserEvent<PointerEvent>) {
		if (!get(sidebarShowAlkis) || get(measureActive)) return;
		if (!get(componentsConfig)?.alkis?.simple) return;
		const [x, y] = evt.coordinate;
		const collection = await run(() => alkisApi.parcels({ x, y }, crs()));
		if (!collection) return;
		if (collection.features.length === 1) {
			resultSource?.clear();
			update((s) => ({ ...s, results: null, truncated: false }));
			await openNachweis(collection.features[0].id);
		} else {
			showResults(collection);
		}
	}

	function reset(rights: AlkisRights | null = null) {
		requestId++;
		resultSource?.clear();
		selectedSource?.clear();
		set({ ...EMPTY, rights });
	}

	return {
		subscribe,

		initialize(olMap: Map): void {
			if (map === olMap) return;
			map = olMap;
			resultSource = new VectorSource();
			selectedSource = new VectorSource();
			layers = [
				new VectorLayer({ source: resultSource, style: resultStyle, zIndex: Z_INDEX.ALKIS }),
				new VectorLayer({ source: selectedSource, style: selectedStyle, zIndex: Z_INDEX.ALKIS + 1 })
			];
			layers.forEach((l) => map!.addLayer(l));
			clickKey = map.on('singleclick', (evt) => handleClick(evt as MapBrowserEvent<PointerEvent>));

			// The highlight belongs to the panel
			unsubscribers.push(sidebarShowAlkis.subscribe((visible) => layers.forEach((l) => l.setVisible(visible))));
			let userId: number | null | undefined;
			unsubscribers.push(
				authStore.subscribe(({ user }) => {
					const id = user?.id ?? null;
					if (userId !== undefined && id !== userId) reset();
					userId = id;
				})
			);
		},

		destroy(): void {
			unsubscribers.forEach((u) => u());
			unsubscribers = [];
			if (clickKey) unByKey(clickKey);
			clickKey = null;
			layers.forEach((l) => map?.removeLayer(l));
			layers = [];
			map = null;
			reset();
		},

		/** Loads the caller's rights, also the kinds of legitimate interest. */
		async loadRights(): Promise<void> {
			const rights = await run(() => alkisApi.rights());
			if (rights) update((s) => ({ ...s, rights }));
		},

		async search(search: AlkisSearch): Promise<void> {
			let collection: ParcelCollection | undefined;
			if (search.kind === 'owner') {
				const value = legitimation();
				if (!value) return;
				collection = await run(() => alkisApi.ownerSearch(search.name, crs(), value));
			} else {
				collection = await run(() => alkisApi.parcels(search.query, crs()));
			}
			if (collection) showResults(collection);
		},

		openNachweis,

		/** Prints the open Flurstücksnachweis with a map extract (module `pdf`). */
		async printNachweis(): Promise<void> {
			const state = get({ subscribe });
			if (!state.nachweis || state.printing || !map) return;
			update((s) => ({ ...s, printing: true, error: null }));
			try {
				const extent = selectedSource?.getExtent();
				// Only the parcel itself, not the other results
				const extract = extent && !isEmpty(extent) ? await captureMap(map, extent, [layers[0]]) : null;
				await printDocument({
					nachweis: state.nachweis,
					extract,
					user: get(userName),
					aktenzeichen: state.rights?.legitimation ? get(alkisLegitimation).aktenzeichen.trim() : ''
				});
			} finally {
				update((s) => ({ ...s, printing: false }));
			}
		},

		/** Back from the Flurstücksnachweis to the result list. */
		closeNachweis(): void {
			selectedSource?.clear();
			update((s) => ({ ...s, nachweis: null, error: null }));
			if (resultSource && resultSource.getFeatures().length > 0) fit(resultSource.getExtent());
		},

		/** Drops results and Flurstücksnachweis; keeps the rights. */
		clear(): void {
			reset(get({ subscribe }).rights);
		},

		clearError(): void {
			update((s) => ({ ...s, error: null }));
		}
	};
}

export const alkisStore = createAlkisStore();

export const alkisRights = derived(alkisStore, ($s) => $s.rights);
