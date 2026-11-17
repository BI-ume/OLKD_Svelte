<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		type SavedProfile,
		loadProfiles,
		removeBrowserProfile,
		accountProfiles,
		migrationRequested
	} from '$lib/profiles';
	import { authStore } from '$lib/stores/authStore';

	/**
	 * Moves browser profiles (localStorage) into the account. Opens by itself
	 * once per user when someone is logged in and this browser still holds
	 * profiles, and on request from the SaveSettings dialog. All profiles start
	 * checked; unchecked ones stay in the browser. Profiles of every project are
	 * offered at once, so nobody has to visit each project.
	 */
	interface Item {
		profile: SavedProfile;
		project: string;
		checked: boolean;
		/** Why it starts unchecked or cannot be moved */
		note: string | null;
		blocked: boolean;
	}

	const DISMISSED_KEY = 'olkd_profiles_moved_for_user';

	let open = $state(false);
	let dialogEl = $state<HTMLDialogElement | null>(null);
	let items = $state<Item[]>([]);
	let busy = $state(false);
	let message = $state<{ type: 'success' | 'error'; text: string } | null>(null);
	let userId: number | null = null;

	function dismissedFor(id: number): boolean {
		try {
			return (JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as number[]).includes(id);
		} catch {
			return false;
		}
	}

	function dismiss() {
		if (userId === null) return;
		try {
			const ids = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as number[];
			if (!ids.includes(userId)) localStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids, userId]));
		} catch {
			/* storage unavailable: the dialog may ask again */
		}
	}

	async function prepare(): Promise<boolean> {
		const profiles = loadProfiles();
		if (profiles.length === 0) return false;
		const projects = [...new Set(profiles.map((p) => p.configId || 'default'))];
		const taken = new Map<string, Set<string> | null>();
		await Promise.all(
			projects.map(async (project) => {
				try {
					const { profiles: existing } = await accountProfiles.list(project);
					taken.set(project, new Set(existing.map((p) => p.name)));
				} catch {
					taken.set(project, null); // no access to the project (any more)
				}
			})
		);
		items = profiles.map((profile) => {
			const project = profile.configId || 'default';
			const names = taken.get(project);
			if (names === null) {
				return { profile, project, checked: false, note: 'kein Zugriff auf das Projekt', blocked: true };
			}
			const clash = names?.has(profile.name) ?? false;
			return { profile, project, checked: !clash, note: clash ? 'existiert bereits im Konto' : null, blocked: false };
		});
		return true;
	}

	async function show() {
		message = null;
		if (await prepare()) open = true;
	}

	const unsubscribeAuth = authStore.subscribe(($auth) => {
		const id = $auth.user?.id ?? null;
		if (id === userId) return;
		userId = id;
		if (id !== null && !dismissedFor(id)) show();
	});

	const unsubscribeRequest = migrationRequested.subscribe((requested) => {
		if (requested) {
			migrationRequested.set(false);
			show();
		}
	});

	onDestroy(() => {
		unsubscribeAuth();
		unsubscribeRequest();
	});

	function close() {
		dialogEl?.close();
	}

	function later() {
		dismiss();
		close();
	}

	async function moveChecked() {
		busy = true;
		message = null;
		const failed: string[] = [];
		let moved = 0;
		for (const item of items.filter((i) => i.checked)) {
			const { name, ...rest } = item.profile;
			try {
				await accountProfiles.save(item.project, name, rest);
				removeBrowserProfile(name, item.project);
				moved++;
			} catch (e) {
				failed.push(`${name}: ${e instanceof Error ? e.message : 'Fehler'}`);
			}
		}
		busy = false;
		dismiss();
		if (failed.length) {
			message = { type: 'error', text: `Nicht übernommen – ${failed.join('; ')}` };
			await prepare();
			return;
		}
		message = { type: 'success', text: moved === 1 ? '1 Profil übernommen' : `${moved} Profile übernommen` };
		setTimeout(close, 1200);
	}

	let checkedCount = $derived(items.filter((i) => i.checked).length);

	$effect(() => {
		if (open && dialogEl && !dialogEl.open) dialogEl.showModal();
	});
</script>

{#if open}
	<dialog
		bind:this={dialogEl}
		class="dialog"
		aria-labelledby="migration-title"
		onclose={() => (open = false)}
	>
		<div class="dialog-header">
			<h2 id="migration-title">Profile ins Konto übernehmen</h2>
		</div>
		<div class="dialog-content">
			<p class="intro">
				In diesem Browser sind Kartenprofile gespeichert. Im Konto stehen sie Ihnen auf jedem Gerät zur
				Verfügung. Was Sie abwählen, bleibt in diesem Browser.
			</p>
			{#if message}
				<div class="feedback" class:success={message.type === 'success'} class:error={message.type === 'error'}>
					{message.text}
				</div>
			{/if}
			<ul class="items">
				{#each items as item (item.project + item.profile.name)}
					<li>
						<label class:blocked={item.blocked}>
							<input type="checkbox" bind:checked={item.checked} disabled={item.blocked || busy} />
							<span class="name">{item.profile.name}</span>
							<span class="meta">
								Projekt {item.project}{#if item.note}{' · '}<em>{item.note}</em>{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
			<div class="actions">
				<button type="button" class="later-btn" onclick={later} disabled={busy}>Später</button>
				<button type="button" class="move-btn" onclick={moveChecked} disabled={busy || checkedCount === 0}>
					{busy ? 'Übernehmen…' : `${checkedCount} übernehmen`}
				</button>
			</div>
		</div>
	</dialog>
{/if}

<style>
	.dialog {
		padding: 0;
		border: none;
		background: white;
		border-radius: 8px;
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
		width: 90%;
		max-width: 480px;
		max-height: 80vh;
		color: inherit;
	}

	.dialog::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}

	.dialog-header {
		padding: 16px 20px;
		border-bottom: 1px solid #e0e0e0;
	}

	.dialog-header h2 {
		margin: 0;
		font-size: 18px;
		font-weight: 600;
	}

	.dialog-content {
		padding: 16px 20px 20px;
	}

	.intro {
		margin: 0 0 12px;
		font-size: 13px;
		color: #555;
	}

	.feedback {
		padding: 10px 14px;
		border-radius: 6px;
		margin-bottom: 12px;
		font-size: 13px;
	}

	.feedback.success {
		background: #d4edda;
		color: #155724;
	}

	.feedback.error {
		background: #f8d7da;
		color: #721c24;
	}

	.items {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 45vh;
		overflow-y: auto;
		border: 1px solid #e0e0e0;
		border-radius: 6px;
	}

	.items li + li {
		border-top: 1px solid #eee;
	}

	label {
		display: grid;
		grid-template-columns: auto 1fr;
		column-gap: 10px;
		align-items: center;
		padding: 8px 12px;
		cursor: pointer;
	}

	label.blocked {
		cursor: default;
		opacity: 0.6;
	}

	.name {
		font-weight: 500;
		color: #333;
	}

	.meta {
		grid-column: 2;
		font-size: 12px;
		color: #666;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 16px;
	}

	.later-btn,
	.move-btn {
		padding: 8px 16px;
		border-radius: 4px;
		font-size: 13px;
		font-family: inherit;
		cursor: pointer;
	}

	.later-btn {
		background: #fff;
		border: 1px solid #b0b0b0;
		color: #333;
	}

	.move-btn {
		background: #2196f3;
		border: 1px solid #2196f3;
		color: white;
		font-weight: 500;
	}

	.later-btn:disabled,
	.move-btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
