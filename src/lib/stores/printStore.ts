import { writable, derived, get } from 'svelte/store';
import { layerStore, visibleLayerNames } from './layerStore';
import { attributionLines, isPrintable, mapSection, plainAttributions } from '$lib/printPage';
import type { PrintFeature } from '$lib/printVector';

export type PageLayout = string; // e.g. 'a4-portrait', 'a3-landscape', 'custom'
export type OutputFormat = 'pdf' | 'png';
export type PrintStatus = 'idle' | 'preparing' | 'processing' | 'ready' | 'error';

export interface PageSize {
	width: number;  // mm
	height: number; // mm
}

export interface PrintSettings {
	layout: PageLayout;
	pageSize: PageSize;
	scale: number;
	outputFormat: OutputFormat;
}

export interface PrintJob {
	id: string;
	statusUrl: string;
	downloadUrl: string;
}

interface PrintState {
	isOpen: boolean;
	settings: PrintSettings;
	status: PrintStatus;
	job: PrintJob | null;
	error: string | null;
}

// Standard ISO paper sizes in mm (all A0–A5, portrait and landscape)
export const PAGE_SIZES: Record<string, PageSize> = {
	'a5-portrait':  { width: 148, height: 210 },
	'a5-landscape': { width: 210, height: 148 },
	'a4-portrait':  { width: 210, height: 297 },
	'a4-landscape': { width: 297, height: 210 },
	'a3-portrait':  { width: 297, height: 420 },
	'a3-landscape': { width: 420, height: 297 },
	'a2-portrait':  { width: 420, height: 594 },
	'a2-landscape': { width: 594, height: 420 },
	'a1-portrait':  { width: 594, height: 841 },
	'a1-landscape': { width: 841, height: 594 },
	'a0-portrait':  { width: 841, height: 1189 },
	'a0-landscape': { width: 1189, height: 841 },
};

// Default settings
const DEFAULT_SETTINGS: PrintSettings = {
	layout: 'a4-portrait',
	pageSize: { ...PAGE_SIZES['a4-portrait'] },
	scale: 2500,
	outputFormat: 'pdf'
};

// Scale constraints
export const MIN_SCALE = 100;
export const MAX_SCALE = 100000;
// Custom page size constraints (mm)
export const MIN_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 1000;

// Predefined round scales (ascending)
export const AVAILABLE_SCALES = [500, 1000, 2500, 5000, 10000, 15000, 25000, 50000, 100000];

function createPrintStore() {
	const { subscribe, set, update } = writable<PrintState>({
		isOpen: false,
		settings: { ...DEFAULT_SETTINGS },
		status: 'idle',
		job: null,
		error: null
	});

	let pollInterval: ReturnType<typeof setInterval> | null = null;

	function stopPolling() {
		if (pollInterval) {
			clearInterval(pollInterval);
			pollInterval = null;
		}
	}

	return {
		subscribe,

		/**
		 * Open the print panel
		 */
		open: (): void => {
			update((s) => ({ ...s, isOpen: true }));
		},

		/**
		 * Close the print panel and clean up
		 */
		close: (): void => {
			stopPolling();
			update((s) => ({
				...s,
				isOpen: false,
				status: 'idle',
				job: null,
				error: null
			}));
		},

		/**
		 * Set page layout and update page size accordingly
		 */
		setLayout: (layout: PageLayout): void => {
			update((s) => {
				const pageSize = (layout === 'custom' || !(layout in PAGE_SIZES))
					? s.settings.pageSize
					: { ...PAGE_SIZES[layout] };
				return {
					...s,
					settings: { ...s.settings, layout, pageSize }
				};
			});
		},

		/**
		 * Set custom page size (clamped to min/max)
		 */
		setPageSize: (pageSize: PageSize): void => {
			const clamped: PageSize = {
				width: Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, pageSize.width)),
				height: Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, pageSize.height))
			};
			update((s) => ({
				...s,
				settings: { ...s.settings, layout: 'custom', pageSize: clamped }
			}));
		},

		/**
		 * Set scale (clamped to min/max)
		 */
		setScale: (scale: number): void => {
			const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
			update((s) => ({
				...s,
				settings: { ...s.settings, scale: clampedScale }
			}));
		},

		/**
		 * Set output format
		 */
		setOutputFormat: (outputFormat: OutputFormat): void => {
			update((s) => ({
				...s,
				settings: { ...s.settings, outputFormat }
			}));
		},

		/**
		 * Submit print job. `center` is the centre of the printed map section,
		 * `layers` the layer names from top to bottom, `vectorLayers` the features of
		 * those that are vector layers. `annotations` are printed on top of them all.
		 */
		submitPrint: async (
			center: [number, number],
			layers: string[],
			opacities: Record<string, number> = {},
			srs: number = 25832,
			vectorLayers: Record<string, PrintFeature[]> = {},
			annotations: PrintFeature[] = []
		): Promise<void> => {
			const state = get({ subscribe });
			const { settings } = state;

			update((s) => ({ ...s, status: 'preparing', error: null }));

			try {
				const response = await fetch('/export/map', {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({
						center,
						srs,
						scale: settings.scale,
						outputFormat: settings.outputFormat,
						pageLayout: settings.layout,
						pageSize: [settings.pageSize.width, settings.pageSize.height],
						attributionLines: attributionLines(get(printAttributions), settings.pageSize),
						layers,
						opacities,
						vectorLayers,
						annotations
					})
				});

				if (!response.ok) {
					throw new Error(`Print request failed: ${response.status}`);
				}

				const data = await response.json();

				update((s) => ({
					...s,
					status: 'processing',
					job: {
						id: data.statusURL.split('/').slice(-2)[0], // Extract ID from URL
						statusUrl: data.statusURL,
						downloadUrl: data.downloadURL
					}
				}));

				// Start polling for status (max 5 minutes: A0 takes over a minute per layer)
				const MAX_POLL_ATTEMPTS = 300;
				let pollCount = 0;
				pollInterval = setInterval(async () => {
					pollCount++;
					const currentState = get({ subscribe });
					if (!currentState.job) {
						stopPolling();
						return;
					}

					if (pollCount >= MAX_POLL_ATTEMPTS) {
						stopPolling();
						update((s) => ({
							...s,
							status: 'error',
							error: 'Zeitüberschreitung: Druckauftrag dauert zu lange'
						}));
						return;
					}

					try {
						const statusResponse = await fetch(currentState.job.statusUrl);
						const statusData = await statusResponse.json();

						if (statusData.status === 'finished') {
							stopPolling();
							update((s) => ({
								...s,
								status: 'ready',
								job: s.job ? { ...s.job, downloadUrl: statusData.downloadURL } : null
							}));
						} else if (statusData.status === 'error') {
							stopPolling();
							update((s) => ({
								...s,
								status: 'error',
								error: 'Druckauftrag fehlgeschlagen'
							}));
						}
						// Otherwise keep polling (status === 'inprocess')
					} catch (err) {
						stopPolling();
						update((s) => ({
							...s,
							status: 'error',
							error: 'Statusabfrage fehlgeschlagen'
						}));
					}
				}, 1000);

			} catch (err) {
				update((s) => ({
					...s,
					status: 'error',
					error: err instanceof Error ? err.message : 'Unbekannter Fehler'
				}));
			}
		},

		/**
		 * Reset to default settings
		 */
		reset: (): void => {
			stopPolling();
			set({
				isOpen: false,
				settings: { ...DEFAULT_SETTINGS },
				status: 'idle',
				job: null,
				error: null
			});
		},

		/**
		 * Get current state synchronously
		 */
		getState: (): PrintState => {
			return get({ subscribe });
		}
	};
}

export const printStore = createPrintStore();

// Derived stores for convenient access
export const printIsOpen = derived(printStore, ($s) => $s.isOpen);
export const printSettings = derived(printStore, ($s) => $s.settings);
export const printStatus = derived(printStore, ($s) => $s.status);
export const printJob = derived(printStore, ($s) => $s.job);
export const printError = derived(printStore, ($s) => $s.error);

/** Attributions of the visible layers that can be printed, the background first */
export const printAttributions = derived(
	[layerStore, visibleLayerNames],
	([$layers, $visible]) => {
		const layers = [
			...$layers.backgroundLayers,
			...$layers.overlayGroups.flatMap((group) => group.layers)
		];
		return plainAttributions(layers.filter((l) => $visible.has(l.name) && isPrintable(l)));
	}
);

/** The map section for the current page and layers, in mm */
export const printMapSection = derived(
	[printSettings, printAttributions],
	([$settings, $attributions]) => mapSection($settings.pageSize, $attributions)
);

/** Centre of the print area on the map, set by PrintPreview; null while the panel is closed */
export const printCenter = writable<[number, number] | null>(null);
