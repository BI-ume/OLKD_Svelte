import { writable, derived, get } from 'svelte/store';
import type { AppConfig, LayersDef, ConfigApiResponse, SiteInfo, TourStep } from '$lib/layers/types';

interface ConfigState {
	app: AppConfig | null;
	layers: LayersDef | null;
	site: SiteInfo | null;
	tour: TourStep[];
	loading: boolean;
	error: string | null;
	configId: string | null;
}

/**
 * A protected project answers 401 (log in, then come back here) or 403 (logged
 * in, but no access). Returns true when the page is on its way elsewhere.
 */
function redirectIfRefused(status: number): boolean {
	if (status === 401) {
		const here = window.location.pathname + window.location.search;
		window.location.assign(`/login?next=${encodeURIComponent(here)}`);
		return true;
	}
	if (status === 403) {
		window.location.assign('/no-access');
		return true;
	}
	return false;
}

function layerNames(layers: LayersDef | null): string[] {
	if (!layers) return [];
	return [
		...layers.backgroundLayer.map((l) => l.name),
		...layers.overlays.flatMap((g) => (g.layers ?? []).map((l) => l.name))
	];
}

function createConfigStore() {
	const { subscribe, set, update } = writable<ConfigState>({
		app: null,
		layers: null,
		site: null,
		tour: [],
		loading: false,
		error: null,
		configId: null
	});

	return {
		subscribe,

		/**
		 * Load configuration from Flask API
		 */
		load: async (configId: string = 'default'): Promise<void> => {
			update((s) => ({ ...s, loading: true, error: null, configId }));

			try {
				const response = await fetch(`/api/v1/app/${configId}/config`);

				if (redirectIfRefused(response.status)) return;

				if (!response.ok) {
					throw new Error(`Failed to load configuration: ${response.status} ${response.statusText}`);
				}

				const data: ConfigApiResponse = await response.json();

				set({
					app: data.app,
					layers: data.layers,
					site: data.site,
					tour: data.tour,
					loading: false,
					error: null,
					configId
				});
			} catch (e) {
				const errorMessage = e instanceof Error ? e.message : 'Unknown error';
				update((s) => ({
					...s,
					loading: false,
					error: errorMessage
				}));
			}
		},

		/**
		 * After a login or logout: leave the project if it is no longer allowed,
		 * reload if the user now sees other layers. Otherwise nothing happens, so
		 * unsaved work on the map (drawings) survives.
		 */
		recheckAccess: async (): Promise<void> => {
			const { configId, layers } = get({ subscribe });
			if (!configId || !layers) return;
			try {
				const response = await fetch(`/api/v1/app/${configId}/config`);
				if (redirectIfRefused(response.status) || !response.ok) return;
				const data: ConfigApiResponse = await response.json();
				if (layerNames(data.layers).join() !== layerNames(layers).join()) {
					window.location.reload();
				}
			} catch {
				/* backend not reachable: stay on the page */
			}
		},

		/**
		 * Set configuration directly (useful for testing or embedded config)
		 */
		setConfig: (app: AppConfig, layers: LayersDef, configId: string = 'default'): void => {
			set({
				app,
				layers,
				site: null,
				tour: [],
				loading: false,
				error: null,
				configId
			});
		},

		/**
		 * Reset the store
		 */
		reset: (): void => {
			set({
				app: null,
				layers: null,
				site: null,
				tour: [],
				loading: false,
				error: null,
				configId: null
			});
		},

		/**
		 * Get current state synchronously
		 */
		getState: (): ConfigState => {
			return get({ subscribe });
		}
	};
}

export const configStore = createConfigStore();

// Derived stores for convenient access
export const appConfig = derived(configStore, ($config) => $config.app);
export const layersConfig = derived(configStore, ($config) => $config.layers);
export const siteInfo = derived(configStore, ($config) => $config.site);
export const tourSteps = derived(configStore, ($config) => $config.tour);
export const mapConfig = derived(configStore, ($config) => $config.app?.map);
export const componentsConfig = derived(configStore, ($config) => $config.app?.components);
export const isLoading = derived(configStore, ($config) => $config.loading);
export const configError = derived(configStore, ($config) => $config.error);
