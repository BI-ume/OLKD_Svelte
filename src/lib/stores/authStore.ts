/**
 * Login state of the map app.
 *
 * The session lives in a cookie set by the backend (/api/v1/auth, see
 * backend/munimap/auth), shared by every tab and by the server-rendered
 * pages (/admin, /projects). The store only mirrors it: refresh() asks the
 * backend who is logged in. Callers refresh on mount and when the tab regains
 * focus, since a login or logout in another tab or page emits no event here
 * (see Sidebar.svelte).
 *
 * Writes to the backend need the session's CSRF token (backend/munimap/csrf.py)
 * in a header; /me and the login/logout answers hand it out, csrfHeaders()
 * adds it to a request.
 */
import { writable, derived } from 'svelte/store';

/** What the backend tells the frontend about the logged-in user. */
export interface SessionUser {
	id: number;
	name: string;
	firstname: string | null;
	lastname: string | null;
	groups: string[];
	isAdmin: boolean;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

interface AuthState {
	user: SessionUser | null;
}

const AUTH_API = '/api/v1/auth';

// Not part of the store state: nothing renders it, it only travels with writes
let csrfToken = '';

/** Headers for a write request, with the session's CSRF token. */
export function csrfHeaders(extra: Record<string, string> = {}): Record<string, string> {
	return { ...extra, 'X-CSRF-Token': csrfToken };
}

function createAuthStore() {
	const { subscribe, set } = writable<AuthState>({ user: null });

	async function refresh(): Promise<void> {
		try {
			const res = await fetch(`${AUTH_API}/me`);
			if (!res.ok) return;
			const data = await res.json();
			csrfToken = data.csrfToken ?? '';
			set({ user: data.user ?? null });
		} catch {
			/* offline or backend down: leave the state as it is */
		}
	}

	return {
		subscribe,

		/** Ask the backend who is logged in. Keeps the state if it cannot be reached. */
		refresh,

		/** Log in; on failure the result carries the backend's (German) message. */
		async login(username: string, password: string): Promise<LoginResult> {
			const send = () =>
				fetch(`${AUTH_API}/login`, {
					method: 'POST',
					headers: csrfHeaders({ 'Content-Type': 'application/json' }),
					body: JSON.stringify({ username, password })
				});

			if (!csrfToken) await refresh();
			let res = await send();
			let data = await res.json().catch(() => ({}));
			// The token changes with every login/logout, also in other tabs and on
			// /admin; fetch the current one and try once more.
			if (data.code === 'csrf') {
				await refresh();
				res = await send();
				data = await res.json().catch(() => ({}));
			}
			if (!res.ok) {
				return { ok: false, error: data.error ?? 'Anmeldung fehlgeschlagen.' };
			}
			csrfToken = data.csrfToken ?? '';
			set({ user: data.user });
			return { ok: true };
		},

		async logout(): Promise<void> {
			try {
				const res = await fetch(`${AUTH_API}/logout`, { method: 'POST', headers: csrfHeaders() });
				const data = await res.json().catch(() => ({}));
				csrfToken = data.csrfToken ?? '';
			} finally {
				set({ user: null });
			}
		}
	};
}

export const authStore = createAuthStore();

export const isLoggedIn = derived(authStore, ($a) => $a.user !== null);

export const isAdmin = derived(authStore, ($a) => $a.user?.isAdmin ?? false);

/** Full name if the account has one, otherwise the login name. */
export const userName = derived(authStore, ($a) => {
	const user = $a.user;
	if (!user) return '';
	const fullName = [user.firstname, user.lastname].filter(Boolean).join(' ');
	return fullName || user.name;
});
