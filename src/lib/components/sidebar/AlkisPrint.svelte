<script lang="ts">
	/**
	 * Print layout of the Flurstücksnachweis (lib/alkis/print.ts), mounted
	 * directly into <body>; invisible on screen, alone on the page when printing.
	 */
	import AlkisNachweis from './AlkisNachweis.svelte';
	import type { PrintProps } from '$lib/alkis/print';

	let { nachweis, extract, user, aktenzeichen }: PrintProps = $props();

	const created = new Date().toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
</script>

<div class="alkis-print">
	<header>
		<img class="logo" src="/img/amtslogo.svg" alt="Stadt Bielefeld" />
		<div class="title">
			<h1>Flurstücksnachweis</h1>
			<p>Nicht amtlicher Auszug aus dem Liegenschaftskataster (ALKIS)</p>
		</div>
	</header>

	<dl class="meta">
		<dt>Flurstück</dt>
		<dd>{nachweis.gemarkung ?? ''}, Flur {nachweis.flur ?? ''}, Flurstück {nachweis.flurstueck ?? ''}</dd>
		<dt>Erstellt</dt>
		<dd>{created}{user ? ` von ${user}` : ''}</dd>
		{#if aktenzeichen}
			<dt>Aktenzeichen</dt>
			<dd>{aktenzeichen}</dd>
		{/if}
	</dl>

	{#if extract}
		<figure>
			<img class="map" src={extract.dataUrl} alt="Kartenausschnitt des Flurstücks" />
			{#if extract.scale}
				<figcaption>Maßstab ca. 1 : {new Intl.NumberFormat('de-DE').format(extract.scale)}</figcaption>
			{/if}
		</figure>
	{:else}
		<p class="no-map">Der Kartenausschnitt ist nicht verfügbar.</p>
	{/if}

	<AlkisNachweis {nachweis} />
</div>

<style>
	@media screen {
		.alkis-print {
			display: none;
		}
	}

	@media print {
		/* Only this layout on paper; the map app keeps its state underneath */
		:global(body > *:not(.alkis-print)) {
			display: none !important;
		}

		:global(html),
		:global(body) {
			height: auto !important;
			overflow: visible !important;
			background: white !important;
		}
	}

	@page {
		size: A4;
		margin: 15mm;
	}

	.alkis-print {
		font-family: Arial, Helvetica, sans-serif;
		color: #000;
		print-color-adjust: exact;
		-webkit-print-color-adjust: exact;
	}

	header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 10mm;
		padding-bottom: 4mm;
		border-bottom: 0.5mm solid #e30613;
	}

	.logo {
		height: 18mm;
	}

	.title {
		text-align: right;
	}

	h1 {
		margin: 0;
		font-size: 20pt;
	}

	.title p {
		margin: 1mm 0 0;
		font-size: 9pt;
		color: #555;
	}

	.meta {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 1mm 5mm;
		margin: 4mm 0;
		font-size: 10pt;
	}

	.meta dt {
		color: #555;
	}

	.meta dd {
		margin: 0;
	}

	figure {
		margin: 0 0 5mm;
		break-inside: avoid;
	}

	.map {
		display: block;
		width: 180mm;
		max-width: 100%;
		border: 0.3mm solid #999;
	}

	figcaption {
		margin-top: 1mm;
		font-size: 8pt;
		color: #555;
	}

	.no-map {
		font-size: 9pt;
		color: #555;
		font-style: italic;
	}
</style>
