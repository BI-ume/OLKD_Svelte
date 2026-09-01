<script lang="ts">
	import type { Layer } from '$lib/layers/Layer';
	import { layerStore, metadataPopupStore, mapStore } from '$lib/stores';
	import { getLayerDisplay } from '$lib/stores/layerStore';
	import { SIDEBAR_WIDTH } from '$lib/stores/sidebarStore';
	import { SensorThings } from '$lib/layers/SensorThings';
	import { getTimeSeriesState, attach } from '$lib/stores/timeSeriesStore';
	import TimeSeriesPicker from './TimeSeriesPicker.svelte';
	import { formatBucket } from '$lib/utils/timeFormat';

	interface Props {
		layer: Layer;
		indented?: boolean;
		showOpacity?: boolean;
		/**
		 * The layer stands in for a group line (`showGroup: false`), so it takes
		 * the group header's appearance. Clicking the title toggles visibility
		 * rather than expanding, since there is nothing to expand.
		 */
		standalone?: boolean;
		onRemove?: () => void;
	}

	let {
		layer,
		indented = false,
		showOpacity = true,
		standalone = false,
		onRemove
	}: Props = $props();

	let showMenu = $state(false);
	let showSlider = $state(false);

	function toggleVisibility() {
		layerStore.toggleLayerVisibility(layer.name);
	}

	function handleOpacityChange(e: Event) {
		const target = e.target as HTMLInputElement;
		const opacity = parseFloat(target.value) / 100;
		layerStore.setLayerOpacity(layer.name, opacity);
	}

	function toggleMenu() {
		showMenu = !showMenu;
		if (!showMenu) {
			showSlider = false;
		}
		if (showMenu && showOpacity && opacity < 100) {
			showSlider = true;
		}
	}

	function closeMenu() {
		showMenu = false;
		showSlider = false;
	}

	function toggleSlider() {
		showSlider = !showSlider;
	}

	function handleZoomToExtent() {
		const extent = layer.getExtent();
		if (extent) mapStore.zoomToExtent(extent, [50, 50, 50, SIDEBAR_WIDTH + 50]);
		closeMenu();
	}

	function handleInfo() {
		if (layer.metadataUrl) {
			metadataPopupStore.open(layer.metadataUrl, layer.title);
		}
		closeMenu();
	}

	function handleRemove() {
		if (onRemove) {
			onRemove();
		}
		closeMenu();
	}

	// Subscribe to per-layer store for O(1) reactivity
	const displayStore = getLayerDisplay(layer.name);
	let visible = $derived($displayStore.visible);
	let opacity = $derived(Math.round($displayStore.opacity * 100));

	let hasMetadata = $derived(!!layer.metadataUrl);
	let hasMenuItems = $derived(hasMetadata || showOpacity || !!onRemove || layer.supportsZoomToExtent);
	let showMenuButton = $derived(hasMenuItems && (visible || standalone));

	// Opacity indicator icon: visible as long as opacity<100, OR while slider is still open at 100
	let opacityIndicatorVisible = $derived(opacity < 100 || showSlider);
	// Icon colour: grey when slider is open and dragged to 100%, blue otherwise
	let opacityIconGrey = $derived(showSlider && opacity >= 100);

	let menuContainer: HTMLDivElement;

	// Time series: the line shows the time of the data actually drawn, which in
	// the "latest" state is the only way to see what the map is showing.
	let timeSeriesLayer = $derived(
		layer instanceof SensorThings && layer.hasTimeSeries ? layer : null
	);
	let showPicker = $state(false);
	// Safe to capture: LayerGroup keys each LayerItem by layer.name, so the
	// prop never changes for an instance - same reasoning as displayStore above.
	// svelte-ignore state_referenced_locally
	const timeState = getTimeSeriesState(layer.name);

	// Keep the store in step with the layer's own loads, so the line shows a
	// time from the start rather than only after the picker is used.
	$effect(() => {
		if (timeSeriesLayer) return attach(timeSeriesLayer);
	});

	/**
	 * The line always says something. In order of preference: the range, the
	 * time of the data actually drawn, the requested window (which is what
	 * shows when a chosen bucket turns out to be empty), then a placeholder
	 * while the first response is still on its way.
	 *
	 * While a selection is loading the requested window wins, so the line
	 * follows the choice immediately instead of lingering on the previous
	 * reading until the data arrives.
	 */
	let timeLabel = $derived.by(() => {
		if (!timeSeriesLayer) return '';
		const granularity = timeSeriesLayer.granularity;
		const window = $timeState.time;

		if (timeSeriesLayer.timeSeries?.mode === 'range' && window) {
			// the window is half-open, so the last instant it covers is one
			// millisecond before its end
			const last = new Date(window.end.getTime() - 1);
			return `${formatBucket(window.start, granularity)} – ${formatBucket(last, granularity)}`;
		}

		if ($timeState.loading && window) return formatBucket(window.start, granularity);

		const displayed = $timeState.displayedTime;
		if (displayed) return formatBucket(displayed, granularity);
		if (window) return formatBucket(window.start, granularity);
		return '…';
	});

	// No window picked means the untimed query, which is also the only state
	// the layer keeps polling in.
	let isLatest = $derived($timeState.time === undefined);

	function handleWindowClick(e: MouseEvent) {
		if (showMenu && menuContainer && !menuContainer.contains(e.target as Node)) {
			closeMenu();
		}
	}
</script>

<svelte:window onclick={handleWindowClick} />

<div class="layer-item" class:indented class:standalone>
	<div class="layer-row">
		<button
			class="visibility-btn"
			onclick={toggleVisibility}
			title={visible ? 'Thema ausblenden' : 'Thema einblenden'}
			aria-label={visible ? `${layer.title} ausblenden` : `${layer.title} einblenden`}
		>
			<span class="visibility-icon" class:visible>
				{#if visible}
					<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
						<path
							d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
						/>
					</svg>
				{:else}
					<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
						<path
							d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"
						/>
					</svg>
				{/if}
			</span>
			<span class="layer-title" class:visible title={layer.title}>{layer.title}</span>
		</button>

		{#if standalone}
			<button
				class="drag-handle"
				title="Reihenfolge ändern"
				aria-label="Layer verschieben"
				tabindex="-1"
			>
				<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
					<path d="M3 9h18v2H3V9zm0 4h18v2H3v-2z" />
				</svg>
			</button>
		{/if}

		{#if showMenuButton}
			<div class="menu-container" bind:this={menuContainer}>
				<button
					class="menu-btn"
					class:active={showMenu}
					onclick={toggleMenu}
					title="Mehr Optionen"
					aria-label="Mehr Optionen"
					aria-expanded={showMenu}
				>
					{#if showOpacity && opacityIndicatorVisible}
						<svg
							viewBox="0 0 24 24"
							width="16"
							height="16"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							style="color: {opacityIconGrey ? '#999' : '#2196f3'}"
						>
							<circle cx="12" cy="12" r="10" opacity="0.3"></circle>
							<path d="M12 2a10 10 0 0 0 0 20" fill="currentColor" stroke="none"></path>
						</svg>
					{/if}
					<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
						<path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
					</svg>
				</button>

				{#if showMenu}
					<div class="menu-dropdown">
						{#if layer.supportsZoomToExtent}
							<button class="menu-item" onclick={handleZoomToExtent}>
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
									<polyline points="15 3 21 3 21 9"></polyline>
									<polyline points="9 21 3 21 3 15"></polyline>
									<line x1="21" y1="3" x2="14" y2="10"></line>
									<line x1="3" y1="21" x2="10" y2="14"></line>
								</svg>
								<span>Auf Layer zoomen</span>
							</button>
						{/if}

						{#if hasMetadata}
							<button class="menu-item" onclick={handleInfo}>
								<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
									<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
								</svg>
								<span>Info</span>
							</button>
						{/if}

						{#if showOpacity}
							<button class="menu-item" class:active={showSlider} onclick={toggleSlider}>
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
									<circle cx="12" cy="12" r="10" opacity="0.3"></circle>
									<path d="M12 2a10 10 0 0 0 0 20" fill="currentColor" stroke="none"></path>
								</svg>
								<span>Deckkraft</span>
								<span class="opacity-value">{opacity}%</span>
							</button>

							{#if showSlider}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="slider-row">
									<input
										type="range"
										min="0"
										max="100"
										value={opacity}
										oninput={handleOpacityChange}
										class="opacity-slider"
									/>
								</div>
							{/if}
						{/if}

						{#if onRemove}
							<button class="menu-item remove" onclick={handleRemove}>
								<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
									<path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
								</svg>
								<span>Entfernen</span>
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#if timeSeriesLayer && visible}
		<div class="time-line">
			<button
				class="time-btn"
				onclick={() => (showPicker = !showPicker)}
				aria-expanded={showPicker}
				title={isLatest
					? 'Zeitpunkt wählen - zeigt laufend den aktuellsten Wert'
					: 'Zeitpunkt wählen - feste Auswahl, keine Aktualisierung'}
			>
				<span class="time-icon" class:live={isLatest}>
					<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
						<path
							d="M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z"
						/>
					</svg>
				</span>
				<span>{timeLabel}</span>
			</button>
		</div>

		{#if showPicker}
			<TimeSeriesPicker layer={timeSeriesLayer} onClose={() => (showPicker = false)} />
		{/if}
	{/if}
</div>

<style>
	.layer-item {
		padding: 4px 0;
	}

	.time-line {
		margin-left: 24px;
		margin-top: 2px;
	}

	.time-btn {
		display: flex;
		align-items: center;
		gap: 4px;
		background: none;
		border: none;
		padding: 1px 2px;
		cursor: pointer;
		font-size: 12px;
		color: #666;
		border-radius: 4px;
	}

	.time-btn:hover {
		background-color: #f0f0f0;
	}

	.time-icon {
		display: flex;
		transition: color 0.3s;
	}

	.time-icon.live {
		color: #2196f3;
	}

	.layer-item.indented {
		margin-left: 24px;
	}

	.layer-item.standalone .layer-row {
		align-items: center;
	}

	.layer-item.standalone .visibility-btn {
		flex: 1;
	}

	.layer-item.standalone .layer-title {
		font-size: 14px;
		font-weight: 600;
		color: #333;
		padding: 4px 8px;
	}

	.layer-item.standalone .time-line {
		margin-left: 34px;
	}

	.drag-handle {
		background: none;
		border: none;
		cursor: grab;
		padding: 4px 2px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: #ccc;
		border-radius: 4px;
		flex-shrink: 0;
		transition:
			color 0.15s,
			background-color 0.15s;
		touch-action: none;
	}

	.drag-handle:hover {
		color: #888;
		background-color: #f0f0f0;
	}

	.drag-handle:active {
		cursor: grabbing;
	}

	.layer-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 6px;
	}

	.visibility-btn {
		background: none;
		border: none;
		cursor: pointer;
		padding: 2px;
		display: flex;
		gap: 6px;
		align-items: center;
		text-align: start;
		color: #666;
		border-radius: 4px;
		transition: background-color 0.15s;
	}

	.visibility-btn:hover {
		background-color: #f0f0f0;
	}

	.visibility-icon {
		display: flex;
		opacity: 0.5;
		transition: opacity 0.15s;
	}

	.visibility-icon.visible {
		opacity: 1;
		color: #2196f3;
	}

	.layer-title {
		font-size: 13px;
		color: #666;
		transition: color 0.15s;
		user-select: none;
		flex: 1;
		line-height: 1.4;
		padding-top: 2px;
		overflow-wrap: anywhere;
	}

	.layer-title.visible {
		color: #333;
		font-weight: 500;
	}

	.menu-container {
		position: relative;
		flex-shrink: 0;
	}

	.menu-btn {
		background: none;
		border: none;
		cursor: pointer;
		padding: 2px;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
		color: #999;
		border-radius: 4px;
		transition: background-color 0.15s, color 0.15s;
	}

	.menu-btn:hover {
		background-color: #f0f0f0;
		color: #666;
	}

	.menu-btn.active {
		background-color: #e8f4fc;
		color: #2196f3;
	}

	.menu-dropdown {
		position: absolute;
		top: 100%;
		right: 0;
		margin-top: 4px;
		background: white;
		border: 1px solid #e0e0e0;
		border-radius: 6px;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
		min-width: 160px;
		z-index: 100;
		overflow: hidden;
	}

	.menu-item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 8px 12px;
		background: none;
		border: none;
		cursor: pointer;
		font-size: 13px;
		color: #333;
		text-align: left;
		transition: background-color 0.1s;
	}

	.menu-item:hover {
		background-color: #f5f5f5;
	}

	.menu-item.active {
		background-color: #e8f4fc;
	}

	.menu-item.remove:hover {
		background-color: #fee;
		color: #d32f2f;
	}

	.menu-item svg {
		flex-shrink: 0;
	}

	.menu-item span:first-of-type {
		flex: 1;
	}

	.opacity-value {
		font-size: 11px;
		color: #666;
		min-width: 32px;
		text-align: right;
	}

	.slider-row {
		padding: 8px 12px;
		border-top: 1px solid #f0f0f0;
	}

	.opacity-slider {
		--track-height: 4px;
		width: 100%;
		height: var(--track-height);
		border-radius: 2px;
		background: #ddd;
		outline: none;
		-webkit-appearance: none;
		appearance: none;
	}

	.opacity-slider::-webkit-slider-thumb {
		--size: 16px;
		-webkit-appearance: none;
		appearance: none;
		width: var(--size);
		height: var(--size);
		position: relative;
		bottom: calc(var(--size)/2 - var(--track-height)/2);
		border-radius: 50%;
		background: #2196f3;
		cursor: pointer;
		border: 2px solid white;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
	}

	.opacity-slider::-moz-range-thumb {
		--size: 16px;
		width: var(--size);
		height: var(--size);
		position: relative;
		bottom: calc(var(--size)/2 - var(--track-height)/2);
		border-radius: 50%;
		background: #2196f3;
		cursor: pointer;
		border: 2px solid white;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
	}

	.opacity-slider::-webkit-slider-runnable-track {
		height: 4px;
		border-radius: 2px;
	}

	.opacity-slider::-moz-range-track {
		height: 4px;
		border-radius: 2px;
		background: #ddd;
	}
</style>
