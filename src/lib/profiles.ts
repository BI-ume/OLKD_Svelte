/**
 * Saved map profiles (Kartenprofile).
 *
 * Logged in, profiles live in the user's account (mm_project_settings, via
 * /api/v1/settings); logged out, in this browser (localStorage). Both hold the
 * same SavedProfile. Profiles saved by the AngularJS app come from the backend
 * already converted (backend/munimap/settings/convert.py).
 *
 * Used by the SaveSettings dialog, the move dialog (ProfileMigration) and the
 * app layout (?profile=<name>, default profile).
 */
import { get, writable } from 'svelte/store';
import { transform } from 'ol/proj';
import { layerStore, overlayGroups, groupExpansion } from '$lib/stores/layerStore';
import { configStore } from '$lib/stores/configStore';
import { drawStore } from '$lib/stores/drawStore';
import { sidebarStore, sidebarIsOpen } from '$lib/stores/sidebarStore';
import { printStore, type OutputFormat } from '$lib/stores/printStore';
import { csrfHeaders } from '$lib/stores/authStore';
import { createGroup } from '$lib/layers/factory';
import { getMapState, applyMapState, type MapState } from '$lib/mapState';
import type { GroupConfig } from '$lib/layers/types';

export interface SavedProfile {
	name: string;
	savedAt?: string;
	/** Project (app config) the profile belongs to */
	configId?: string;
	/**
	 * The shared map state, identical to what the URL encodes. Keeping it in
	 * one place means anything added to `MapState` is carried by both without
	 * a second implementation here.
	 */
	map: MapState;
	drawFeatures?: string; // GeoJSON FeatureCollection string
	/** Set on converted AngularJS profiles whose centre is not in EPSG:25832 */
	centerCrs?: string;
	sidebarOpen?: boolean;
	/** Overlay groups shown expanded in the layer list */
	expandedGroups?: string[];
	print?: { scale?: number; outputFormat?: OutputFormat };
}

/** A profile in the account, as the list returns it */
export interface AccountProfile {
	id: number;
	name: string;
	project: string;
	savedAt: string | null;
	/** Saved by the AngularJS app; converted when loaded */
	legacy: boolean;
	isDefault: boolean;
}

// ── Browser (localStorage) ───────────────────────────────────────────────────

export const STORAGE_KEY = 'olkd_map_profiles';

export function loadProfiles(): SavedProfile[] {
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		if (stored) {
			return JSON.parse(stored);
		}
	} catch (e) {
		console.error('Failed to load profiles:', e);
	}
	return [];
}

export function saveProfiles(profiles: SavedProfile[]): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
	} catch (e) {
		console.error('Failed to save profiles:', e);
	}
}

/** Browser profiles of one project; older ones without configId count as 'default' */
export function browserProfiles(configId: string): SavedProfile[] {
	return loadProfiles().filter((p) => (p.configId || 'default') === configId);
}

/** Remove one browser profile (names are unique per project) */
export function removeBrowserProfile(name: string, configId: string): void {
	saveProfiles(loadProfiles().filter((p) => !(p.name === name && (p.configId || 'default') === configId)));
}

/** Opens the dialog that moves browser profiles into the account (ProfileMigration) */
export const migrationRequested = writable(false);

// ── Account (/api/v1/settings) ───────────────────────────────────────────────

const API = '/api/v1/settings';

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
	const write = init.method && init.method !== 'GET';
	const res = await fetch(url, {
		...init,
		headers: write ? csrfHeaders({ 'Content-Type': 'application/json' }) : undefined
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error(data.error ?? `Fehler ${res.status}`);
	}
	return data as T;
}

export const accountProfiles = {
	list: (project: string) =>
		request<{ profiles: AccountProfile[]; defaultAvailable: boolean }>(
			`${API}?project=${encodeURIComponent(project)}`
		),
	load: (id: number) =>
		request<{ id: number; profile: SavedProfile; legacy: boolean; notConverted: string[] }>(`${API}/${id}`),
	save: (project: string, name: string, profile: Omit<SavedProfile, 'name'>) =>
		request<{ id: number; message: string }>(API, {
			method: 'POST',
			body: JSON.stringify({ project, name, profile })
		}),
	rename: (id: number, name: string) =>
		request<{ message: string }>(`${API}/${id}`, { method: 'PUT', body: JSON.stringify({ name }) }),
	remove: (id: number) => request<{ message: string }>(`${API}/${id}`, { method: 'DELETE' }),
	setDefault: (project: string, id: number | null) =>
		request<{ message: string }>(`${API}/default`, {
			method: 'PUT',
			body: JSON.stringify({ project, id })
		})
};

// ── Current state and applying a profile ─────────────────────────────────────

export function getCurrentState(): Omit<SavedProfile, 'name' | 'savedAt'> {
	const print = get(printStore).settings;
	return {
		configId: get(configStore).configId || 'default',
		map: getMapState(),
		drawFeatures: drawStore.exportGeoJSON() || undefined,
		sidebarOpen: get(sidebarIsOpen),
		expandedGroups: get(overlayGroups)
			.filter((g) => !g.collapsed)
			.map((g) => g.name),
		print: { scale: print.scale, outputFormat: print.outputFormat }
	};
}

/**
 * Fetch a group definition from the catalog API and add it to the layerswitcher
 */
async function fetchAndAddGroup(groupName: string): Promise<boolean> {
	const configId = get(configStore).configId || 'default';
	try {
		const response = await fetch(`/api/v1/app/${configId}/catalog/group/${groupName}`);
		if (!response.ok) {
			console.warn(`Could not fetch group "${groupName}" from catalog`);
			return false;
		}

		const data = await response.json();
		if (!data.group) {
			console.warn(`Group definition not found for "${groupName}"`);
			return false;
		}

		const groupConfig: GroupConfig = data.group;
		const group = createGroup(groupConfig);
		layerStore.addGroup(group);
		return true;
	} catch (e) {
		console.error(`Error fetching group "${groupName}":`, e);
		return false;
	}
}

/** The profile's centre in the map's projection */
function mapCenter(profile: SavedProfile): [number, number] | undefined {
	const center = profile.map.center;
	if (!center || !profile.centerCrs || profile.centerCrs === 'EPSG:25832') return center;
	try {
		return transform(center, profile.centerCrs, 'EPSG:25832') as [number, number];
	} catch {
		console.warn(`Profil "${profile.name}": Koordinatensystem ${profile.centerCrs} unbekannt`);
		return undefined;
	}
}

/**
 * Apply a saved profile to the running map app (view, background, groups,
 * layer visibility/opacity, draw features, sidebar, expanded groups, print
 * settings). Requires the map to be ready.
 */
export async function applyProfile(profile: SavedProfile): Promise<void> {
	const state = profile.map;
	if (!state) {
		console.warn(`Profile "${profile.name}" has no map state — skipping`);
		return;
	}

	// Groups the profile expects but that are not on the map have to be fetched
	// from the catalog first; applyMapState() only touches groups that exist.
	if (state.groups && state.groups.length > 0) {
		const savedGroupNames = new Set(state.groups.map((g) => g.name));
		const currentGroups = get(overlayGroups);
		const currentGroupNames = new Set(currentGroups.map((g) => g.name));

		for (const group of currentGroups) {
			if (!savedGroupNames.has(group.name)) {
				layerStore.removeGroup(group.name);
			}
		}

		for (const groupState of state.groups) {
			if (!currentGroupNames.has(groupState.name)) {
				await fetchAndAddGroup(groupState.name);
			}
		}
	}

	applyMapState({ ...state, center: mapCenter(profile) });

	if (profile.drawFeatures) {
		drawStore.clearAll();
		drawStore.importGeoJSON(profile.drawFeatures);
	}
	if (profile.sidebarOpen === true) sidebarStore.open();
	if (profile.sidebarOpen === false) sidebarStore.close();
	if (profile.expandedGroups) groupExpansion.set(new Set(profile.expandedGroups));
	if (profile.print?.scale) printStore.setScale(profile.print.scale);
	if (profile.print?.outputFormat) printStore.setOutputFormat(profile.print.outputFormat);
}

/**
 * The profile `name` of a project: logged in, from the account first, then
 * from this browser. Used for ?profile=<name>.
 */
export async function findProfile(
	name: string,
	configId: string,
	loggedIn: boolean
): Promise<SavedProfile | null> {
	if (loggedIn) {
		try {
			const { profiles } = await accountProfiles.list(configId);
			const match = profiles.find((p) => p.name === name);
			if (match) return (await accountProfiles.load(match.id)).profile;
		} catch (e) {
			console.warn('Kontoprofile nicht erreichbar:', e);
		}
	}
	return browserProfiles(configId).find((p) => p.name === name) ?? null;
}

/** The project's default profile in the account, if there is one */
export async function findDefaultProfile(configId: string): Promise<SavedProfile | null> {
	try {
		const { profiles } = await accountProfiles.list(configId);
		const match = profiles.find((p) => p.isDefault);
		return match ? (await accountProfiles.load(match.id)).profile : null;
	} catch {
		return null;
	}
}
