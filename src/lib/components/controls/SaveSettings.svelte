<script lang="ts">
	import { get } from 'svelte/store';
	import {
		type SavedProfile,
		type AccountProfile,
		loadProfiles as loadStoredProfiles,
		saveProfiles as persistProfiles,
		browserProfiles,
		removeBrowserProfile,
		accountProfiles,
		getCurrentState,
		applyProfile,
		migrationRequested
	} from '$lib/profiles';
	import { configStore } from '$lib/stores/configStore';
	import { isLoggedIn } from '$lib/stores/authStore';

	/**
	 * One entry of the dialog. Logged in, new profiles go to the account;
	 * logged out, to this browser. Browser profiles not (yet) moved into the
	 * account stay listed below the account ones.
	 */
	interface Entry {
		source: 'account' | 'browser';
		name: string;
		savedAt: string | null;
		id?: number;
		legacy?: boolean;
		isDefault?: boolean;
		profile?: SavedProfile;
	}

	let isDialogOpen = $state(false);
	let dialogEl = $state<HTMLDialogElement | null>(null);
	let accountEntries = $state<Entry[]>([]);
	let browserEntries = $state<Entry[]>([]);
	let defaultAvailable = $state(false);
	let accountLoading = $state(false);
	let newProfileName = $state('');
	let feedback = $state<{ type: 'success' | 'error'; message: string } | null>(null);
	let renaming = $state<Entry | null>(null);
	let renameValue = $state('');
	let renameInput = $state<HTMLInputElement | null>(null);
	let busy = $state(false);

	const configId = () => get(configStore).configId || 'default';

	function showFeedback(type: 'success' | 'error', message: string, ms = 2500) {
		feedback = { type, message };
		if (type === 'success') {
			setTimeout(() => {
				if (feedback?.message === message) feedback = null;
			}, ms);
		}
	}

	async function refresh() {
		browserEntries = browserProfiles(configId()).map((p) => ({
			source: 'browser',
			name: p.name,
			savedAt: p.savedAt ?? null,
			profile: p
		}));
		if (!$isLoggedIn) {
			accountEntries = [];
			return;
		}
		accountLoading = true;
		try {
			const data = await accountProfiles.list(configId());
			defaultAvailable = data.defaultAvailable;
			accountEntries = data.profiles.map((p: AccountProfile) => ({ source: 'account', ...p }));
		} catch (e) {
			showFeedback('error', e instanceof Error ? e.message : 'Profile nicht erreichbar');
		} finally {
			accountLoading = false;
		}
	}

	function openDialog() {
		isDialogOpen = true;
		newProfileName = '';
		feedback = null;
		refresh();
	}

	/** Runs when the native dialog has closed (Escape, backdrop, close()). */
	function closeDialog() {
		isDialogOpen = false;
		feedback = null;
		renaming = null;
	}

	function requestClose() {
		dialogEl?.close();
	}

	/** Clicks on the backdrop report the dialog itself as target. */
	function handleDialogClick(e: MouseEvent) {
		if (dialogEl && e.target === dialogEl) dialogEl.close();
	}

	async function saveProfile() {
		const name = newProfileName.trim();
		if (!name) {
			showFeedback('error', 'Bitte einen Namen eingeben');
			return;
		}
		busy = true;
		try {
			if ($isLoggedIn) {
				const result = await accountProfiles.save(configId(), name, getCurrentState());
				showFeedback('success', result.message);
			} else {
				const profile: SavedProfile = { name, savedAt: new Date().toISOString(), ...getCurrentState() };
				const others = loadStoredProfiles().filter(
					(p) => !(p.name === name && (p.configId || 'default') === configId())
				);
				persistProfiles([profile, ...others]);
				showFeedback('success', 'Profil gespeichert');
			}
			newProfileName = '';
			await refresh();
		} catch (e) {
			showFeedback('error', e instanceof Error ? e.message : 'Speichern fehlgeschlagen');
		} finally {
			busy = false;
		}
	}

	async function loadProfile(entry: Entry) {
		busy = true;
		try {
			let profile = entry.profile;
			let notConverted: string[] = [];
			if (entry.source === 'account') {
				const result = await accountProfiles.load(entry.id!);
				profile = result.profile;
				notConverted = result.notConverted;
			}
			await applyProfile(profile!);
			if (notConverted.length) {
				// Stays open: the user should read what the old client had in addition
				showFeedback(
					'success',
					`Profil „${entry.name}“ aus dem alten Kartenclient geladen. Nicht übernommen: ${notConverted.join('; ')}`
				);
				return;
			}
			showFeedback('success', `Profil „${entry.name}“ geladen`);
			setTimeout(requestClose, 1200);
		} catch (e) {
			showFeedback('error', e instanceof Error ? e.message : 'Laden fehlgeschlagen');
		} finally {
			busy = false;
		}
	}

	async function deleteProfile(entry: Entry) {
		if (!confirm(`Profil „${entry.name}“ wirklich löschen?`)) return;
		try {
			if (entry.source === 'account') {
				const result = await accountProfiles.remove(entry.id!);
				showFeedback('success', result.message);
			} else {
				removeBrowserProfile(entry.name, configId());
				showFeedback('success', 'Profil gelöscht');
			}
			await refresh();
		} catch (e) {
			showFeedback('error', e instanceof Error ? e.message : 'Löschen fehlgeschlagen');
		}
	}

	async function toggleDefault(entry: Entry) {
		try {
			const result = await accountProfiles.setDefault(configId(), entry.isDefault ? null : entry.id!);
			showFeedback('success', result.message);
			await refresh();
		} catch (e) {
			showFeedback('error', e instanceof Error ? e.message : 'Fehlgeschlagen');
		}
	}

	function startRename(entry: Entry) {
		renaming = entry;
		renameValue = entry.name;
	}

	async function confirmRename() {
		const entry = renaming;
		const name = renameValue.trim();
		if (!entry) return;
		if (!name) {
			showFeedback('error', 'Bitte einen Namen eingeben');
			return;
		}
		try {
			if (entry.source === 'account') {
				const result = await accountProfiles.rename(entry.id!, name);
				showFeedback('success', result.message);
			} else {
				const profiles = loadStoredProfiles();
				const sameProject = (p: SavedProfile) => (p.configId || 'default') === configId();
				if (profiles.some((p) => p.name === name && p.name !== entry.name && sameProject(p))) {
					showFeedback('error', 'Dieser Name existiert bereits');
					return;
				}
				persistProfiles(profiles.map((p) => (p.name === entry.name && sameProject(p) ? { ...p, name } : p)));
				showFeedback('success', 'Profil umbenannt');
			}
			renaming = null;
			await refresh();
		} catch (e) {
			showFeedback('error', e instanceof Error ? e.message : 'Umbenennen fehlgeschlagen');
		}
	}

	function cancelRename() {
		renaming = null;
		renameValue = '';
	}

	function moveToAccount() {
		requestClose();
		migrationRequested.set(true);
	}

	function formatDate(isoString: string | null): string {
		if (!isoString) return '';
		const date = new Date(isoString);
		return date.toLocaleDateString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	const isRenaming = (entry: Entry) =>
		renaming?.source === entry.source && renaming?.name === entry.name;

	// showModal() gives focus trapping, Escape handling and an inert background.
	$effect(() => {
		if (dialogEl && !dialogEl.open) dialogEl.showModal();
	});

	// Focus the rename field once it is in the DOM (avoids the autofocus attribute).
	$effect(() => {
		if (renaming && renameInput) renameInput.select();
	});
</script>

{#snippet profileList(entries: Entry[])}
	<ul class="profiles-list">
		{#each entries as entry (entry.source + entry.name)}
			<li class="profile-item" class:renaming={isRenaming(entry)}>
				{#if isRenaming(entry)}
					<div class="rename-form">
						<input
							type="text"
							bind:value={renameValue}
							bind:this={renameInput}
							aria-label={`Neuer Name für Profil „${entry.name}“`}
							onkeydown={(e) => {
								if (e.key === 'Enter') confirmRename();
								if (e.key === 'Escape') cancelRename();
							}}
						/>
						<button class="action-btn confirm-btn" onclick={confirmRename} title="Bestätigen" aria-label="Umbenennung bestätigen">
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<polyline points="20 6 9 17 4 12"></polyline>
							</svg>
						</button>
						<button class="action-btn cancel-btn" onclick={cancelRename} title="Abbrechen" aria-label="Umbenennung abbrechen">
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<line x1="18" y1="6" x2="6" y2="18"></line>
								<line x1="6" y1="6" x2="18" y2="18"></line>
							</svg>
						</button>
					</div>
				{:else}
					<button
						class="profile-load"
						onclick={() => loadProfile(entry)}
						disabled={busy}
						title="Klicken zum Laden"
						aria-label={`Profil „${entry.name}“ laden`}
					>
						<span class="profile-name">{entry.name}</span>
						<span class="profile-date">
							{#if entry.legacy}aus dem alten Kartenclient{:else}{formatDate(entry.savedAt)}{/if}
						</span>
					</button>
					<div class="profile-actions">
						{#if entry.source === 'account' && defaultAvailable}
							<button
								class="action-btn default-btn"
								class:is-default={entry.isDefault}
								onclick={() => toggleDefault(entry)}
								title={entry.isDefault ? 'Standardprofil – beim Öffnen des Projekts geladen. Klicken zum Aufheben' : 'Als Standard: beim Öffnen des Projekts laden'}
								aria-label={entry.isDefault ? `„${entry.name}“ nicht mehr als Standard` : `„${entry.name}“ als Standard`}
								aria-pressed={entry.isDefault}
							>
								<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill={entry.isDefault ? 'currentColor' : 'none'}>
									<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
								</svg>
							</button>
						{/if}
						<button
							class="action-btn rename-btn"
							onclick={() => startRename(entry)}
							title="Umbenennen"
							aria-label={`Profil „${entry.name}“ umbenennen`}
						>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
								<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
							</svg>
						</button>
						<button
							class="action-btn delete-btn"
							onclick={() => deleteProfile(entry)}
							title="Löschen"
							aria-label={`Profil „${entry.name}“ löschen`}
						>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<path d="M3 6h18"></path>
								<path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
								<path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
							</svg>
						</button>
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<div class="settings-control" data-tour="save-settings">
	<button
		class="settings-btn"
		onclick={openDialog}
		title="Einstellungen speichern/laden"
		aria-label="Einstellungen speichern oder laden"
	>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
			<polyline points="17 21 17 13 7 13 7 21"></polyline>
			<polyline points="7 3 7 8 15 8"></polyline>
		</svg>
	</button>
</div>

{#if isDialogOpen}
	<dialog
		bind:this={dialogEl}
		class="dialog"
		aria-labelledby="settings-title"
		onclose={closeDialog}
		onclick={handleDialogClick}
	>
		<div class="dialog-header">
			<h2 id="settings-title">Einstellungen</h2>
			<button class="close-btn" onclick={requestClose} aria-label="Schließen">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<line x1="18" y1="6" x2="6" y2="18"></line>
					<line x1="6" y1="6" x2="18" y2="18"></line>
				</svg>
			</button>
		</div>

		<div class="dialog-content">
			{#if feedback}
				<div class="feedback" class:success={feedback.type === 'success'} class:error={feedback.type === 'error'}>
					{feedback.message}
				</div>
			{/if}

			<div class="save-section">
				<h3>Neues Profil speichern</h3>
				<div class="save-form">
					<input
						type="text"
						placeholder="Profilname eingeben..."
						bind:value={newProfileName}
						onkeydown={(e) => e.key === 'Enter' && saveProfile()}
					/>
					<button class="save-btn" onclick={saveProfile} disabled={busy}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
							<polyline points="17 21 17 13 7 13 7 21"></polyline>
							<polyline points="7 3 7 8 15 8"></polyline>
						</svg>
						Speichern
					</button>
				</div>
				<p class="hint">
					Wird {$isLoggedIn ? 'in Ihrem Konto' : 'in diesem Browser'} gespeichert: Kartenposition, Zoom,
					Hintergrundkarte, sichtbare Layer, Transparenz, Layerreihenfolge, aufgeklappte Gruppen,
					Seitenleiste, Druckeinstellungen und Zeichnungen
				</p>
			</div>

			{#if $isLoggedIn}
				<div class="profiles-section">
					<h3>In Ihrem Konto</h3>
					{#if accountLoading && accountEntries.length === 0}
						<p class="no-profiles">Wird geladen…</p>
					{:else if accountEntries.length === 0}
						<p class="no-profiles">Keine Profile gespeichert</p>
					{:else}
						{@render profileList(accountEntries)}
					{/if}
				</div>
			{/if}

			{#if !$isLoggedIn || browserEntries.length > 0}
				<div class="profiles-section">
					<div class="section-head">
						<h3>In diesem Browser</h3>
						{#if $isLoggedIn}
							<button class="link-btn" onclick={moveToAccount}>Ins Konto übernehmen…</button>
						{/if}
					</div>
					{#if browserEntries.length === 0}
						<p class="no-profiles">Keine Profile gespeichert</p>
					{:else}
						{@render profileList(browserEntries)}
					{/if}
				</div>
			{/if}
		</div>
	</dialog>
{/if}

<style>
	.settings-control {
		position: relative;
	}

	.settings-btn {
		width: 36px;
		height: 36px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: white;
		border: none;
		border-radius: 4px;
		cursor: pointer;
		color: #333;
		transition: background-color 0.15s, color 0.15s;
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
	}

	.settings-btn:hover {
		background: #f0f0f0;
	}

	.settings-btn svg {
		width: 18px;
		height: 18px;
	}

	.dialog {
		padding: 0;
		border: none;
		background: white;
		border-radius: 8px;
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
		width: 90%;
		max-width: 480px;
		max-height: 80vh;
		display: flex;
		flex-direction: column;
		color: inherit;
	}

	.dialog::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}

	.dialog-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 16px 20px;
		border-bottom: 1px solid #e0e0e0;
	}

	.dialog-header h2 {
		margin: 0;
		font-size: 18px;
		font-weight: 600;
	}

	.close-btn {
		width: 32px;
		height: 32px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: none;
		border: none;
		border-radius: 4px;
		cursor: pointer;
		color: #666;
	}

	.close-btn:hover {
		background: #f0f0f0;
		color: #333;
	}

	.close-btn svg {
		width: 20px;
		height: 20px;
	}

	.dialog-content {
		padding: 20px;
		overflow-y: auto;
	}

	.feedback {
		padding: 10px 14px;
		border-radius: 6px;
		margin-bottom: 16px;
		font-size: 14px;
	}

	.feedback.success {
		background: #d4edda;
		color: #155724;
	}

	.feedback.error {
		background: #f8d7da;
		color: #721c24;
	}

	.save-section,
	.profiles-section {
		margin-bottom: 24px;
	}

	.profiles-section:last-child {
		margin-bottom: 0;
	}

	.save-section h3,
	.profiles-section h3 {
		margin: 0 0 12px;
		font-size: 14px;
		font-weight: 600;
		color: #333;
	}

	.section-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}

	.link-btn {
		background: none;
		border: none;
		padding: 0;
		font: inherit;
		font-size: 12px;
		color: #1976d2;
		cursor: pointer;
	}

	.link-btn:hover {
		text-decoration: underline;
	}

	.save-form {
		display: flex;
		gap: 8px;
	}

	.save-form input {
		flex: 1;
		padding: 10px 12px;
		border: 1px solid #ccc;
		border-radius: 6px;
		font-size: 14px;
	}

	.save-form input:focus {
		outline: none;
		border-color: #E2001A;
	}

	.save-btn {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 10px 16px;
		background: #E2001A;
		color: white;
		border: none;
		border-radius: 6px;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
		white-space: nowrap;
	}

	.save-btn:hover {
		background: #c00018;
	}

	.save-btn:disabled {
		opacity: 0.6;
		cursor: wait;
	}

	.save-btn svg {
		width: 16px;
		height: 16px;
	}

	.hint {
		margin: 8px 0 0;
		font-size: 12px;
		color: #666;
	}

	.no-profiles {
		color: #666;
		font-style: italic;
		text-align: center;
		padding: 20px;
	}

	.profiles-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.profile-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px;
		border: 1px solid #e0e0e0;
		border-radius: 6px;
		margin-bottom: 8px;
		transition: background-color 0.15s, border-color 0.15s;
	}

	.profile-item:has(.profile-load:hover) {
		background-color: #f8f8f8;
		border-color: #ccc;
	}

	.profile-item:has(.profile-load:focus-visible) {
		border-color: #E2001A;
		box-shadow: 0 0 0 2px rgba(226, 0, 26, 0.2);
	}

	.profile-item.renaming {
		background-color: #fff;
	}

	.profile-item:last-child {
		margin-bottom: 0;
	}

	.profile-load {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		padding: 0;
		background: none;
		border: none;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.profile-load:focus-visible {
		outline: none;
	}

	.profile-name {
		font-weight: 500;
		color: #333;
	}

	.profile-date {
		font-size: 12px;
		color: #666;
	}

	.profile-actions {
		display: flex;
		gap: 4px;
	}

	.action-btn {
		width: 32px;
		height: 32px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: none;
		border: 1px solid #e0e0e0;
		border-radius: 4px;
		cursor: pointer;
		color: #666;
		transition: all 0.15s;
	}

	.action-btn svg {
		width: 16px;
		height: 16px;
	}

	.default-btn.is-default {
		color: #e0a800;
		border-color: #e0a800;
	}

	.default-btn:hover {
		background: #e0a800;
		border-color: #e0a800;
		color: white;
	}

	.rename-btn:hover {
		background: #E2001A;
		border-color: #E2001A;
		color: white;
	}

	.delete-btn:hover {
		background: #dc3545;
		border-color: #dc3545;
		color: white;
	}

	.confirm-btn:hover {
		background: #28a745;
		border-color: #28a745;
		color: white;
	}

	.cancel-btn:hover {
		background: #6c757d;
		border-color: #6c757d;
		color: white;
	}

	.rename-form {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
	}

	.rename-form input {
		flex: 1;
		padding: 8px 10px;
		border: 1px solid #ccc;
		border-radius: 4px;
		font-size: 14px;
	}

	.rename-form input:focus {
		outline: none;
		border-color: #E2001A;
	}
</style>
