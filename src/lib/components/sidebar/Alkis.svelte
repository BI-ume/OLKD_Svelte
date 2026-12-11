<script lang="ts">
	import { sidebarStore, sidebarShowAlkis } from '$lib/stores/sidebarStore';
	import { componentsConfig } from '$lib/stores/configStore';
	import { alkisStore, alkisLegitimation } from '$lib/stores/alkisStore';
	import { alkisApi, type Street } from '$lib/alkis/api';
	import AlkisNachweis from './AlkisNachweis.svelte';

	type Tab = 'parcel' | 'address' | 'owner';

	let tab = $state<Tab>('parcel');

	// Flurstück
	let kennzeichen = $state('');
	let gemarkungen = $state<{ key: string; name: string }[]>([]);
	let gemarkung = $state('');
	let fluren = $state<(number | string)[]>([]);
	let flur = $state('');
	let zaehler = $state('');
	let nenner = $state('');

	// Adresse
	let streetInput = $state('');
	let streetSuggestions = $state<Street[]>([]);
	let street = $state<Street | null>(null);
	let housenumbers = $state<string[]>([]);
	let withoutNumber = $state(false);
	let housenumber = $state('');

	// Eigentümer
	let ownerName = $state('');

	let clickMode = $derived($componentsConfig?.alkis?.simple === true);
	let searches = $derived($componentsConfig?.alkis?.selection === true);
	let printModule = $derived($componentsConfig?.alkis?.pdf === true);
	let rights = $derived($alkisStore.rights);
	let results = $derived($alkisStore.results);
	let nachweis = $derived($alkisStore.nachweis);

	// Rights after opening and after a login/logout (the store drops them then)
	$effect(() => {
		if ($sidebarShowAlkis && !rights && !$alkisStore.busy && !$alkisStore.error) {
			alkisStore.loadRights();
		}
	});

	// The owner tab disappears with the right
	$effect(() => {
		if (tab === 'owner' && !rights?.owner) tab = 'parcel';
	});

	$effect(() => {
		if ($sidebarShowAlkis && searches && rights && gemarkungen.length === 0) {
			alkisApi.gemarkungen().then((list) => (gemarkungen = list)).catch(() => {});
		}
	});

	async function selectGemarkung() {
		flur = '';
		fluren = [];
		if (!gemarkung) return;
		const selected = gemarkung;
		const list = await alkisApi.fluren(selected).catch(() => []);
		if (gemarkung === selected) fluren = list;
	}

	let streetTimer: ReturnType<typeof setTimeout> | undefined;

	function typeStreet() {
		street = null;
		housenumbers = [];
		withoutNumber = false;
		housenumber = '';
		clearTimeout(streetTimer);
		const prefix = streetInput.trim();
		if (prefix.length < 2) {
			streetSuggestions = [];
			return;
		}
		streetTimer = setTimeout(async () => {
			const list = await alkisApi.streets(prefix).catch(() => []);
			if (streetInput.trim() === prefix) streetSuggestions = list;
		}, 250);
	}

	async function selectStreet(s: Street) {
		street = s;
		streetInput = s.name;
		streetSuggestions = [];
		const answer = await alkisApi.housenumbers(s.key).catch(() => null);
		if (street?.key !== s.key || !answer) return;
		housenumbers = answer.housenumbers;
		withoutNumber = answer.withoutNumber;
	}

	function searchKennzeichen(e: SubmitEvent) {
		e.preventDefault();
		if (kennzeichen.trim()) alkisStore.search({ kind: 'parcels', query: { kennzeichen: kennzeichen.trim() } });
	}

	function searchGemarkung(e: SubmitEvent) {
		e.preventDefault();
		if (!gemarkung) return;
		alkisStore.search({
			kind: 'parcels',
			query: { gemarkung, flur, zaehler: zaehler.trim(), nenner: nenner.trim() }
		});
	}

	function searchAddress(e: SubmitEvent) {
		e.preventDefault();
		if (street) alkisStore.search({ kind: 'parcels', query: { street: street.key, housenumber } });
	}

	function searchOwner(e: SubmitEvent) {
		e.preventDefault();
		if (ownerName.trim()) alkisStore.search({ kind: 'owner', name: ownerName.trim() });
	}

	function handleBack() {
		sidebarStore.hideAlkis();
	}

	function parcelLabel(p: { gemarkung: string | null; flur: number | string | null; flurstueck: string | null }) {
		return `${p.gemarkung ?? ''}, Flur ${p.flur ?? '?'}, Flurstück ${p.flurstueck ?? '?'}`;
	}
</script>

<div class="alkis-panel">
	<button class="alkis-header" onclick={handleBack} title="Zurück zur Übersicht">
		<svg class="back-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<polyline points="15 18 9 12 15 6"></polyline>
		</svg>
		<h2 class="alkis-title">Flurstücke (ALKIS)</h2>
	</button>

	<div class="alkis-content">
		{#if $alkisStore.error}
			<div class="message error" role="alert">
				<span>{$alkisStore.error}</span>
				<button class="close" onclick={() => alkisStore.clearError()} title="Meldung schließen">×</button>
			</div>
		{/if}

		{#if rights?.legitimation}
			<details class="legitimation" open={!$alkisLegitimation.aktenzeichen}>
				<summary>Berechtigtes Interesse</summary>
				<label>
					Firma
					<input type="text" maxlength="200" bind:value={$alkisLegitimation.firma} />
				</label>
				<label>
					Aktenzeichen
					<input type="text" maxlength="200" bind:value={$alkisLegitimation.aktenzeichen} />
				</label>
				<label>
					Sachbearbeiter/in
					<input type="text" maxlength="200" bind:value={$alkisLegitimation.sachbearbeiter} />
				</label>
				<label>
					Art des berechtigten Interesses
					<select bind:value={$alkisLegitimation.art}>
						<option value="">– bitte wählen –</option>
						{#each rights.interestKinds as kind (kind)}
							<option value={kind}>{kind}</option>
						{/each}
					</select>
				</label>
				<p class="hint">Die Angaben werden mit jeder Abfrage protokolliert.</p>
			</details>
		{/if}

		{#if nachweis}
			<div class="nav-row">
				<button class="link-btn" onclick={() => alkisStore.closeNachweis()}>
					‹ {results && results.length > 0 ? 'Zurück zur Trefferliste' : 'Zurück zur Suche'}
				</button>
				{#if printModule}
					<button
						class="link-btn"
						onclick={() => alkisStore.printNachweis()}
						disabled={$alkisStore.printing}
						title="Druckansicht öffnen; „Als PDF speichern“ im Druckdialog erzeugt eine PDF-Datei"
					>
						{$alkisStore.printing ? 'Wird vorbereitet …' : 'Drucken / PDF'}
					</button>
				{/if}
			</div>
			<AlkisNachweis {nachweis} />
		{:else}
			{#if clickMode && searches}
				<p class="hint">Klicken Sie in die Karte, um ein Flurstück auszuwählen, oder suchen Sie:</p>
			{:else if clickMode}
				<p class="hint">Klicken Sie in die Karte, um ein Flurstück auszuwählen.</p>
			{/if}

			{#if searches}
				<div class="tabs" role="tablist">
					<button role="tab" class:active={tab === 'parcel'} aria-selected={tab === 'parcel'} onclick={() => (tab = 'parcel')}>
						Flurstück
					</button>
					<button role="tab" class:active={tab === 'address'} aria-selected={tab === 'address'} onclick={() => (tab = 'address')}>
						Adresse
					</button>
					{#if rights?.owner}
						<button role="tab" class:active={tab === 'owner'} aria-selected={tab === 'owner'} onclick={() => (tab = 'owner')}>
							Eigentümer
						</button>
					{/if}
				</div>

				{#if tab === 'parcel'}
					<form class="search-form" onsubmit={searchKennzeichen}>
						<label>
							Flurstückskennzeichen
							<input type="text" placeholder="z. B. 2853-92-904" bind:value={kennzeichen} />
						</label>
						<button type="submit" class="search-btn" disabled={!kennzeichen.trim() || $alkisStore.busy}>Suchen</button>
					</form>
					<div class="or">oder</div>
					<form class="search-form" onsubmit={searchGemarkung}>
						<label>
							Gemarkung
							<select bind:value={gemarkung} onchange={selectGemarkung}>
								<option value="">– bitte wählen –</option>
								{#each gemarkungen as g (g.key)}
									<option value={g.key}>{g.name} ({g.key})</option>
								{/each}
							</select>
						</label>
						<div class="field-row">
							<label>
								Flur
								<select bind:value={flur} disabled={fluren.length === 0}>
									<option value="">alle</option>
									{#each fluren as f (f)}
										<option value={String(f)}>{f}</option>
									{/each}
								</select>
							</label>
							<label>
								Zähler
								<input type="text" inputmode="numeric" bind:value={zaehler} />
							</label>
							<label>
								Nenner
								<input type="text" inputmode="numeric" bind:value={nenner} />
							</label>
						</div>
						<button type="submit" class="search-btn" disabled={!gemarkung || $alkisStore.busy}>Suchen</button>
					</form>
				{:else if tab === 'address'}
					<form class="search-form" onsubmit={searchAddress}>
						<label class="street-field">
							Straße
							<input type="text" autocomplete="off" bind:value={streetInput} oninput={typeStreet} />
							{#if streetSuggestions.length > 0}
								<ul class="suggestions">
									{#each streetSuggestions as s (s.key)}
										<li><button type="button" onclick={() => selectStreet(s)}>{s.name}</button></li>
									{/each}
								</ul>
							{/if}
						</label>
						<label>
							Hausnummer
							<select bind:value={housenumber} disabled={!street}>
								<option value="">alle</option>
								{#each housenumbers as h (h)}
									<option value={h}>{h}</option>
								{/each}
								{#if withoutNumber}
									<option value="ohne">ohne Hausnummer</option>
								{/if}
							</select>
						</label>
						<button type="submit" class="search-btn" disabled={!street || $alkisStore.busy}>Suchen</button>
					</form>
				{:else if tab === 'owner'}
					<form class="search-form" onsubmit={searchOwner}>
						<label>
							Name
							<input type="text" placeholder="z. B. Mustermann Erika" bind:value={ownerName} />
						</label>
						<p class="hint">Alle Wörter müssen im Namen vorkommen. Die Suche wird protokolliert.</p>
						<button type="submit" class="search-btn" disabled={!ownerName.trim() || $alkisStore.busy}>Suchen</button>
					</form>
				{/if}
			{/if}

			{#if results}
				<div class="results">
					<div class="results-head">
						<span>
							{#if results.length === 0}
								Keine Flurstücke gefunden
							{:else}
								{results.length} {results.length === 1 ? 'Flurstück' : 'Flurstücke'}
							{/if}
						</span>
						<button class="link-btn" onclick={() => alkisStore.clear()}>Leeren</button>
					</div>
					{#if $alkisStore.truncated}
						<p class="hint">Nur die ersten {$alkisStore.maxResults} Treffer; bitte die Suche eingrenzen.</p>
					{/if}
					<ul class="result-list">
						{#each results as r (r.id)}
							<li>
								<button onclick={() => alkisStore.openNachweis(r.id)} disabled={$alkisStore.busy}>
									<span class="result-title">{parcelLabel(r.properties)}</span>
									<span class="result-sub">{r.properties.flsnr}</span>
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		{/if}

		{#if $alkisStore.busy}
			<p class="hint busy">Wird geladen …</p>
		{/if}
	</div>
</div>

<style>
	.alkis-panel {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.alkis-header {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 16px;
		background: none;
		border: none;
		border-bottom: 1px solid #e0e0e0;
		cursor: pointer;
		text-align: left;
		width: 100%;
	}

	.alkis-header:hover {
		background: #f5f5f5;
	}

	.back-icon {
		width: 24px;
		height: 24px;
		color: #666;
		flex-shrink: 0;
	}

	.alkis-header:hover .back-icon {
		color: #333;
	}

	.alkis-title {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
		color: #333;
	}

	.alkis-content {
		padding: 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		font-size: 13px;
	}

	.message {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 4px;
	}

	.message.error {
		background: #ffebee;
		color: #c62828;
	}

	.message span {
		flex: 1;
	}

	.close {
		background: none;
		border: none;
		color: inherit;
		font-size: 18px;
		line-height: 1;
		cursor: pointer;
		padding: 0;
	}

	.hint {
		margin: 0;
		font-size: 12px;
		color: #888;
	}

	.busy {
		font-style: italic;
	}

	label {
		display: flex;
		flex-direction: column;
		gap: 3px;
		font-size: 12px;
		color: #666;
	}

	input,
	select {
		padding: 6px 8px;
		border: 1px solid #ccc;
		border-radius: 4px;
		font-size: 13px;
		color: #333;
		background: white;
		width: 100%;
		box-sizing: border-box;
	}

	.legitimation {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 8px 10px;
		background: #fff8e1;
		border: 1px solid #ffe082;
		border-radius: 4px;
	}

	.legitimation[open] {
		padding-bottom: 10px;
	}

	.legitimation summary {
		font-weight: 600;
		color: #333;
		cursor: pointer;
	}

	.legitimation label {
		margin-top: 8px;
	}

	.legitimation .hint {
		margin-top: 8px;
	}

	.tabs {
		display: flex;
		border-bottom: 1px solid #e0e0e0;
	}

	.tabs button {
		flex: 1;
		padding: 8px 4px;
		background: none;
		border: none;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
		font-size: 13px;
		color: #666;
		cursor: pointer;
	}

	.tabs button.active {
		color: #e65100;
		border-bottom-color: #ff9800;
		font-weight: 600;
	}

	.search-form {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.field-row {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}

	.or {
		text-align: center;
		color: #999;
		font-size: 12px;
	}

	.search-btn {
		padding: 8px 16px;
		border: none;
		border-radius: 4px;
		background: #e3f2fd;
		color: #1565c0;
		font-size: 13px;
		cursor: pointer;
	}

	.search-btn:hover:not(:disabled) {
		background: #bbdefb;
	}

	.search-btn:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.street-field {
		position: relative;
	}

	.suggestions {
		position: absolute;
		top: 100%;
		left: 0;
		right: 0;
		z-index: 1;
		max-height: 220px;
		overflow-y: auto;
		margin: 2px 0 0;
		padding: 0;
		list-style: none;
		background: white;
		border: 1px solid #ccc;
		border-radius: 4px;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
	}

	.suggestions button {
		width: 100%;
		padding: 6px 8px;
		background: none;
		border: none;
		text-align: left;
		font-size: 13px;
		color: #333;
		cursor: pointer;
	}

	.suggestions button:hover {
		background: #f5f5f5;
	}

	.results {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 8px;
		border-top: 1px solid #e0e0e0;
	}

	.results-head,
	.nav-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-weight: 600;
		color: #333;
	}

	.link-btn {
		background: none;
		border: none;
		padding: 0;
		color: #1565c0;
		font-size: 13px;
		cursor: pointer;
	}

	.link-btn:hover {
		text-decoration: underline;
	}

	.result-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.result-list button {
		display: flex;
		flex-direction: column;
		width: 100%;
		padding: 6px 4px;
		background: none;
		border: none;
		border-bottom: 1px solid #eee;
		text-align: left;
		cursor: pointer;
	}

	.result-list button:hover:not(:disabled) {
		background: #fff3e0;
	}

	.result-title {
		color: #333;
		font-size: 13px;
	}

	.result-sub {
		color: #888;
		font-size: 11px;
	}
</style>
