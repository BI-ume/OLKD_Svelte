/**
 * Client for the ALKIS API (/api/v1/alkis, backend/munimap/alkis/views.py).
 *
 * Every request carries the session's CSRF token, reads included: the backend
 * refuses ALKIS reads without it, so no other site can trigger logged lookups.
 */
import { authStore, csrfHeaders } from '$lib/stores/authStore';

const ALKIS_API = '/api/v1/alkis';

/** GeoJSON geometry, read by ol/format/GeoJSON */
export type Geometry = { type: string; coordinates: unknown };

export interface AlkisRights {
	user: string | null;
	owner: boolean;
	official: boolean;
	legitimation: boolean;
	interestKinds: string[];
}

/** Details of a legitimate interest; required for ALKIS_BERECHTIGTES_INTERESSE. */
export interface Legitimation {
	firma: string;
	aktenzeichen: string;
	sachbearbeiter: string;
	art: string;
}

export interface ParcelProperties {
	flsnr: string;
	gemarkungsnummer: string;
	gemarkung: string | null;
	flur: number | string | null;
	flurstueck: string | null;
	flaeche: number | null;
}

export interface ParcelFeature {
	type: 'Feature';
	id: string;
	geometry: Geometry | null;
	properties: ParcelProperties;
}

export interface ParcelCollection {
	type: 'FeatureCollection';
	features: ParcelFeature[];
	truncated: boolean;
	maxResults: number;
}

export interface Owner {
	anteil: string | null;
	namensnummer: string | null;
	name1: string | null;
	name2: string | null;
	name3: string | null;
	name4: string | null;
}

export interface Bestand {
	bestandsnummer: string;
	grundbuchbezirk: string | null;
	grundbuchblatt: string | null;
	amtsgericht: string | null;
	anteil: string | null;
	buchungsart: string | null;
	laufendeNummer: string | null;
	eigentuemer: Owner[];
}

export interface Nachweis {
	id: string;
	flsnr: string;
	gemarkungsnummer: string;
	gemarkung: string | null;
	flur: number | string | null;
	flurstueck: string | null;
	flurkarte: string | null;
	entstehung: string | null;
	fortfuehrung: string | null;
	flaeche: number | null;
	lage: string | null;
	anliegervermerk: string | null;
	baulastenblatt: string | null;
	geometry: Geometry | null;
	strassen: { strasse: string; hausnummer: string | null }[];
	nutzung: { nutzung: string; schluessel: string; flaeche: string | number | null }[];
	bewertung: { text: string; flaeche: number | null }[];
	bodenschaetzung: { text: string; flaeche: number | null }[];
	ertragsmesszahl: number | null;
	ausfuehrendeStellen: string[];
	stand: string | null;
	/** Only for users with the owner right */
	bestaende?: Bestand[];
}

export interface Street {
	name: string;
	key: string;
}

export interface ParcelQuery {
	x?: number;
	y?: number;
	kennzeichen?: string;
	gemarkung?: string;
	flur?: string;
	zaehler?: string;
	nenner?: string;
	street?: string;
	housenumber?: string;
}

export class AlkisError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code?: string
	) {
		super(message);
	}
}

async function request<T>(path: string, body?: unknown): Promise<T> {
	const send = () =>
		fetch(ALKIS_API + path, {
			method: body === undefined ? 'GET' : 'POST',
			headers: csrfHeaders(body === undefined ? {} : { 'Content-Type': 'application/json' }),
			body: body === undefined ? undefined : JSON.stringify(body)
		});

	let res: Response;
	try {
		res = await send();
	} catch {
		throw new AlkisError('Der Server ist nicht erreichbar.', 0);
	}
	let data = await res.json().catch(() => ({}));
	// The token changes with every login/logout, also in other tabs
	if (data.code === 'csrf') {
		await authStore.refresh();
		res = await send();
		data = await res.json().catch(() => ({}));
	}
	if (!res.ok) {
		throw new AlkisError(data.error ?? `Anfrage fehlgeschlagen (${res.status})`, res.status, data.code);
	}
	return data as T;
}

function query(params: Record<string, string | number | undefined>): string {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined && value !== '') search.set(key, String(value));
	}
	return search.toString();
}

export const alkisApi = {
	rights: () => request<AlkisRights>('/rights'),

	gemarkungen: () => request<{ key: string; name: string }[]>('/gemarkungen'),

	fluren: (gemarkung: string) =>
		request<(number | string)[]>(`/gemarkungen/${encodeURIComponent(gemarkung)}/fluren`),

	streets: (prefix: string) => request<Street[]>(`/streets?${query({ q: prefix })}`),

	housenumbers: (street: string) =>
		request<{ housenumbers: string[]; withoutNumber: boolean }>(
			`/streets/${encodeURIComponent(street)}/housenumbers`
		),

	/** Not logged; exactly one of point, kennzeichen, gemarkung or street. */
	parcels: (params: ParcelQuery, crs: string) =>
		request<ParcelCollection>(`/parcels?${query({ ...params, crs })}`),

	/** Logged; owner right only. */
	ownerSearch: (name: string, crs: string, legitimation: Legitimation) =>
		request<ParcelCollection>('/parcels/owner-search', { name, crs, legitimation }),

	/** Logged; with Bestände and owners for the owner right. */
	nachweis: (id: string, crs: string, legitimation: Legitimation) =>
		request<Nachweis>(`/parcels/${encodeURIComponent(id)}/nachweis`, { crs, legitimation })
};
