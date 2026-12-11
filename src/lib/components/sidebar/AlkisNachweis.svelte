<script lang="ts">
	import type { Nachweis } from '$lib/alkis/api';

	let { nachweis }: { nachweis: Nachweis } = $props();

	const number = new Intl.NumberFormat('de-DE');

	function area(value: number | string | null): string {
		if (value === null || value === '') return '';
		const n = Number(value);
		return Number.isFinite(n) ? `${number.format(n)} m²` : String(value);
	}

	let owners = $derived(nachweis.bestaende);
</script>

<div class="nachweis">
	<h3>Flurstück</h3>
	<dl>
		<dt>Kennzeichen</dt>
		<dd>{nachweis.flsnr}</dd>
		<dt>Gemarkung</dt>
		<dd>{nachweis.gemarkung ?? ''} ({nachweis.gemarkungsnummer})</dd>
		<dt>Flur</dt>
		<dd>{nachweis.flur ?? ''}</dd>
		<dt>Flurstück</dt>
		<dd>{nachweis.flurstueck ?? ''}</dd>
		<dt>Fläche</dt>
		<dd>{area(nachweis.flaeche)}</dd>
		{#if nachweis.flurkarte}
			<dt>Flurkarte</dt>
			<dd>{nachweis.flurkarte}</dd>
		{/if}
		{#if nachweis.entstehung}
			<dt>Entstehung</dt>
			<dd>{nachweis.entstehung}</dd>
		{/if}
		{#if nachweis.fortfuehrung}
			<dt>Fortführung</dt>
			<dd>{nachweis.fortfuehrung}</dd>
		{/if}
		{#if nachweis.anliegervermerk}
			<dt>Anliegervermerk</dt>
			<dd>{nachweis.anliegervermerk}</dd>
		{/if}
		{#if nachweis.baulastenblatt}
			<dt>Baulastenblatt</dt>
			<dd>{nachweis.baulastenblatt}</dd>
		{/if}
	</dl>

	{#if nachweis.strassen.length > 0 || nachweis.lage}
		<h3>Lage</h3>
		<ul>
			{#each nachweis.strassen as s, i (i)}
				<li>{s.strasse} {s.hausnummer ?? ''}</li>
			{/each}
			{#if nachweis.lage}
				<li>{nachweis.lage}</li>
			{/if}
		</ul>
	{/if}

	{#if nachweis.nutzung.length > 0}
		<h3>Tatsächliche Nutzung</h3>
		<table>
			<tbody>
				{#each nachweis.nutzung as n, i (i)}
					<tr>
						<td>{n.nutzung}</td>
						<td class="num">{area(n.flaeche)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	{#if nachweis.bewertung.length > 0}
		<h3>Bewertung</h3>
		<table>
			<tbody>
				{#each nachweis.bewertung as b, i (i)}
					<tr>
						<td>{b.text}</td>
						<td class="num">{area(b.flaeche)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	{#if nachweis.bodenschaetzung.length > 0}
		<h3>Bodenschätzung</h3>
		<table>
			<tbody>
				{#each nachweis.bodenschaetzung as b, i (i)}
					<tr>
						<td>{b.text}</td>
						<td class="num">{area(b.flaeche)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		{#if nachweis.ertragsmesszahl !== null}
			<p>Ertragsmesszahl des Flurstücks: {number.format(nachweis.ertragsmesszahl)}</p>
		{/if}
	{/if}

	{#if nachweis.ausfuehrendeStellen.length > 0}
		<h3>Ausführende Stellen</h3>
		<ul>
			{#each nachweis.ausfuehrendeStellen as stelle, i (i)}
				<li>{stelle}</li>
			{/each}
		</ul>
	{/if}

	{#if owners}
		<h3>Buchung und Eigentümer</h3>
		{#if owners.length === 0}
			<p class="hint">Keine Buchung vorhanden.</p>
		{/if}
		{#each owners as b (b.bestandsnummer + (b.laufendeNummer ?? ''))}
			<div class="bestand">
				<dl>
					{#if b.amtsgericht}
						<dt>Amtsgericht</dt>
						<dd>{b.amtsgericht}</dd>
					{/if}
					<dt>Grundbuchbezirk</dt>
					<dd>{b.grundbuchbezirk ?? ''}</dd>
					<dt>Blatt</dt>
					<dd>{b.grundbuchblatt ?? ''}</dd>
					{#if b.buchungsart}
						<dt>Buchungsart</dt>
						<dd>{b.buchungsart}</dd>
					{/if}
					{#if b.laufendeNummer}
						<dt>Lfd. Nr.</dt>
						<dd>{b.laufendeNummer}</dd>
					{/if}
					{#if b.anteil}
						<dt>Anteil</dt>
						<dd>{b.anteil}</dd>
					{/if}
				</dl>
				<ul class="owners">
					{#each b.eigentuemer as e, i (i)}
						<li>
							{#if e.namensnummer}<span class="namensnummer">{e.namensnummer}</span>{/if}
							<span class="owner">
								{#each [e.name1, e.name2, e.name3, e.name4].filter(Boolean) as line, j (j)}
									<span class="line">{line}</span>
								{/each}
								{#if e.anteil}<span class="line anteil">Anteil {e.anteil}</span>{/if}
							</span>
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	{/if}

	{#if nachweis.stand}
		<p class="hint">Stand der Daten: {new Date(nachweis.stand).toLocaleDateString('de-DE')}</p>
	{/if}
</div>

<style>
	.nachweis {
		font-size: 13px;
		color: #333;
	}

	h3 {
		margin: 14px 0 6px;
		font-size: 12px;
		font-weight: 600;
		color: #666;
		text-transform: uppercase;
		letter-spacing: 0.5px;
	}

	h3:first-child {
		margin-top: 0;
	}

	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 3px 10px;
		margin: 0;
	}

	dt {
		color: #666;
	}

	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	ul {
		margin: 0;
		padding-left: 18px;
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	td {
		padding: 3px 0;
		border-bottom: 1px solid #eee;
		vertical-align: top;
	}

	td.num {
		text-align: right;
		white-space: nowrap;
		padding-left: 8px;
	}

	p {
		margin: 6px 0 0;
	}

	.hint {
		color: #888;
		font-size: 12px;
	}

	.bestand {
		padding: 8px;
		margin-bottom: 8px;
		background: #fafafa;
		border: 1px solid #e0e0e0;
		border-radius: 4px;
	}

	.owners {
		list-style: none;
		padding: 0;
		margin-top: 8px;
	}

	.owners li {
		display: flex;
		gap: 8px;
		padding-top: 6px;
		border-top: 1px solid #e8e8e8;
	}

	.owners li + li {
		margin-top: 6px;
	}

	.namensnummer {
		color: #666;
		min-width: 1.5em;
	}

	.owner {
		display: flex;
		flex-direction: column;
	}

	.anteil {
		color: #666;
	}

	/* Printed Flurstücksnachweis (AlkisPrint.svelte): keep blocks together */
	@media print {
		.bestand,
		tr,
		li {
			break-inside: avoid;
		}

		h3 {
			break-after: avoid;
		}
	}
</style>
