<script lang="ts">
	/**
	 * Time picker for a SensorThings layer.
	 *
	 * Everything is UTC. The service's timestamps are UTC and windows are
	 * floored in UTC, so showing local times would put the displayed boundary in
	 * a different bucket than the one being queried.
	 *
	 * A range layer takes two clicks in the grid: the first sets the start and
	 * clears the end, the second sets the end - swapped when it comes first -
	 * and only then reloads, so the map never shows a half-picked range.
	 */
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { unByKey } from 'ol/Observable';
	import type { EventsKey } from 'ol/events';
	import type { SensorThings } from '$lib/layers/SensorThings';
	import { mapStore } from '$lib/stores/mapStore';
	import { getTimeSeriesState, setTime, setViewportFilter } from '$lib/stores/timeSeriesStore';
	import {
		timeWindow,
		needsTimeOfDay,
		resolveConfiguredTime,
		presetWindow,
		RANGE_PRESETS,
		type RangePreset,
		type TimeWindow
	} from '$lib/utils/time';
	import { formatDay } from '$lib/utils/timeFormat';
	import {
		daysWithData,
		bucketsWithData,
		cancelPending,
		type DayAvailability
	} from '$lib/services/timeSeriesAvailability';
	import MonthGrid from './MonthGrid.svelte';
	import type { Extent } from 'ol/extent';

	interface Props {
		layer: SensorThings;
		onClose: () => void;
	}

	let { layer, onClose }: Props = $props();

	// Not `state`: that would collide with the $state rune. The caller keys this
	// component by layer name, so the subscription never needs to follow a
	// changing prop.
	// svelte-ignore state_referenced_locally
	const tsState = getTimeSeriesState(layer.name);

	let granularity = $derived(layer.granularity);
	let isRange = $derived(layer.timeSeriesMode === 'range');
	let showTimeOfDay = $derived(granularity ? needsTimeOfDay(granularity.unit) : false);
	let showYearSelect = $derived(granularity?.unit === 'year');
	let showMonthSelect = $derived(granularity?.unit === 'month');
	let showGrid = $derived(!showYearSelect && !showMonthSelect);

	/**
	 * Day-sized presets are meaningless on weekly or coarser buckets, and
	 * "24 h" on daily ones.
	 */
	let presets = $derived.by(() => {
		if (!isRange) return [];
		if (showTimeOfDay) return RANGE_PRESETS;
		if (granularity?.unit === 'day') return RANGE_PRESETS.filter((preset) => !preset.subDayOnly);
		return [];
	});

	let configMin = $derived(resolveConfiguredTime(layer.timeSeries?.min));
	let configMax = $derived(resolveConfiguredTime(layer.timeSeries?.max));

	/** The instant being edited - the start, for a range - always UTC. */
	let editing = $state<Date>(new Date());
	/**
	 * The last instant of the range, one millisecond before the window's end
	 * so it sits inside the last bucket. `undefined` while the end is still to
	 * be picked.
	 */
	let editingEnd = $state<Date | undefined>(undefined);
	let pickingEnd = $state(false);
	let browse = $state<Date>(new Date());
	let availableDays = $state<Set<number> | undefined>(undefined);
	let availableMonth = $state<string>('');
	/** Bucket availability per day, keyed by dayKey(). */
	let bucketsByDay = $state<Record<string, DayAvailability>>({});
	let noSensorsInView = $state(false);

	let latest = $derived($tsState.time === undefined);

	/**
	 * Seed the editable instants from the layer, once, as soon as a time is
	 * known - preferring the drawn data over the requested window.
	 *
	 * Deliberately not a continuous mirror: every later store update would
	 * otherwise overwrite what the user is doing. In the "latest" state the
	 * layer keeps polling, and each poll would drag the calendar back to the
	 * newest reading's month while they were browsing another one. From here on
	 * the picker owns these, and apply()/useLatest() move them explicitly.
	 *
	 * A plain `let`, not `$state`, so writing it cannot re-trigger the effect.
	 */
	let seeded = false;
	$effect(() => {
		if (seeded) return;
		const window = $tsState.time;
		const seed = window ? window.start : $tsState.displayedTime;
		if (!seed) return;
		editing = seed;
		editingEnd = window ? new Date(window.end.getTime() - 1) : seed;
		browse = seed;
		seeded = true;
	});

	function scopeExtent(): Extent | undefined {
		if (!layer.getViewportFilter()) return undefined;
		const view = mapStore.getView();
		const map = mapStore.getMap();
		const size = map?.getSize();
		if (!view || !size) return undefined;
		return view.calculateExtent(size);
	}

	/** Bound the picker to the span the data actually covers. */
	let bounds = $derived.by(() => {
		void $tsState.viewportFilter;
		void $tsState.displayedTime;
		const extent = scopeExtent();
		const coverage = layer.getCoverage(extent) ?? layer.getCoverage();
		let min = configMin;
		let max = configMax;
		if (coverage) {
			min = min === undefined || coverage.start > min ? coverage.start : min;
			max = max === undefined || coverage.end < max ? coverage.end : max;
		}
		return { min, max };
	});

	/**
	 * Which days of the month on show and which buckets of the chosen days
	 * carry data.
	 *
	 * Deliberately never awaited by anything that redraws the map: showing the
	 * features is the priority, and these only grey out choices.
	 */
	async function refreshAvailability() {
		if (!granularity || showYearSelect || showMonthSelect) return;
		const extent = scopeExtent();
		const ids = layer.getDatastreamIds(extent);
		noSensorsInView = layer.getViewportFilter() && ids.length === 0;

		const year = browse.getUTCFullYear();
		const month = browse.getUTCMonth();
		try {
			const days = await daysWithData(layer, year, month, ids);
			availableDays = days;
			availableMonth = `${year}-${month}`;
		} catch (error) {
			reportAvailabilityError(error);
		}

		if (!showTimeOfDay) return;
		const days = [editing];
		if (isRange && editingEnd) days.push(editingEnd);
		for (const day of days) {
			try {
				const buckets = await bucketsWithData(layer, day, granularity, ids);
				if (buckets) {
					bucketsByDay[dayKey(day)] = buckets;
				}
			} catch (error) {
				reportAvailabilityError(error);
			}
		}
	}

	/**
	 * Availability is a nicety, so a failure must not break the picker - but it
	 * must not vanish silently either, or a picker that greys out nothing looks
	 * like a logic error rather than a failed request.
	 */
	function reportAvailabilityError(error: unknown) {
		if (error instanceof Error && error.name === 'AbortError') return;
		console.error('Could not determine time series availability:', error);
	}

	function dayKey(d: Date): string {
		return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
	}

	function dayIsAvailable(day: Date): boolean {
		if (availableDays === undefined) return true;
		if (`${day.getUTCFullYear()}-${day.getUTCMonth()}` !== availableMonth) return true;
		return availableDays.has(day.getUTCDate());
	}

	/** Hour/minute/second options, confined to the granularity multiple. */
	function stepped(size: number, count: number): number[] {
		const options: number[] = [];
		for (let value = 0; value < size; value += count) options.push(value);
		return options;
	}

	let hourOptions = $derived(
		granularity?.unit === 'hour' ? stepped(24, granularity.count) : stepped(24, 1)
	);
	let minuteOptions = $derived(
		granularity?.unit === 'minute'
			? stepped(60, granularity.count)
			: granularity?.unit === 'second'
				? stepped(60, 1)
				: undefined
	);
	let secondOptions = $derived(
		granularity?.unit === 'second' ? stepped(60, granularity.count) : undefined
	);

	/**
	 * A lone hour select would read as "12" rather than a time, so the minutes
	 * follow as static text: :00 after the start, :59 after the end.
	 */
	let startSuffix = $derived(granularity?.unit === 'hour' ? ':00' : '');
	let endSuffix = $derived(granularity?.unit === 'hour' ? ':59' : '');

	type Field = 'hour' | 'minute' | 'second';

	/**
	 * Label of an option in the end row's selects. The option's value stays the
	 * bucket start, which is what the query needs; the label shows the last
	 * unit the bucket covers, so with PT3H the bucket starting at 15 reads 17.
	 */
	function endLabel(field: Field, value: number): string {
		if (!granularity) return pad(value);
		return pad(field === granularity.unit ? value + granularity.count - 1 : value);
	}

	/** Whether one option of the time selects has data behind it. */
	function slotHasData(instant: Date | undefined, field: Field, value: number): boolean {
		if (!granularity || !instant) return true;
		const known = bucketsByDay[dayKey(instant)];
		if (known === undefined) return true;
		if (field === 'hour' && granularity.unit !== 'hour') {
			return known.hours.has(value);
		}
		return known.buckets.has(timeWindow(withField(instant, field, value), granularity).start.getTime());
	}

	let yearOptions = $derived.by(() => {
		const last = bounds.max?.getUTCFullYear() ?? new Date().getUTCFullYear();
		const first = bounds.min?.getUTCFullYear() ?? last - 20;
		const years: number[] = [];
		for (let year = last; year >= first; year -= 1) years.push(year);
		return years;
	});

	const MONTHS = [
		'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
		'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'
	];

	/**
	 * Apply the edited instants as a window. Redrawing the map comes first.
	 * A range with its end still to be picked is not ready to query.
	 */
	async function apply() {
		if (!granularity) return;
		let window: TimeWindow = timeWindow(editing, granularity);
		if (isRange) {
			if (!editingEnd) return;
			const endWindow = timeWindow(editingEnd, granularity);
			// a backwards range would produce an empty result set rather
			// than an error, which reads as a bug
			if (endWindow.end > window.start) {
				window = { start: window.start, end: endWindow.end };
			}
		}
		await setTime(layer, window);
		// availability only greys out choices, so it waits for the feature
		// request rather than competing with it for connections
		refreshAvailability();
	}

	/** The instant with its date replaced by `day`'s, keeping the time. */
	function withDay(instant: Date, day: Date): Date {
		return new Date(
			Date.UTC(
				day.getUTCFullYear(),
				day.getUTCMonth(),
				day.getUTCDate(),
				instant.getUTCHours(),
				instant.getUTCMinutes(),
				instant.getUTCSeconds()
			)
		);
	}

	function withField(instant: Date, field: Field, value: number): Date {
		return new Date(
			Date.UTC(
				instant.getUTCFullYear(),
				instant.getUTCMonth(),
				instant.getUTCDate(),
				field === 'hour' ? value : instant.getUTCHours(),
				field === 'minute' ? value : instant.getUTCMinutes(),
				field === 'second' ? value : instant.getUTCSeconds()
			)
		);
	}

	/** The year and month selects set their end directly, no click-click. */
	function setStartDay(day: Date) {
		editing = withDay(editing, day);
		apply();
	}

	function setEndDay(day: Date) {
		editingEnd = withDay(editingEnd ?? editing, day);
		pickingEnd = false;
		apply();
	}

	/** A day picked in the grid. */
	function onSelect(day: Date) {
		if (!isRange) {
			editing = withDay(editing, day);
			apply();
			return;
		}
		if (!pickingEnd) {
			editing = withDay(editing, day);
			editingEnd = undefined;
			pickingEnd = true;
			return;
		}
		let end = withDay(editingEnd ?? editing, day);
		pickingEnd = false;
		if (end < editing) {
			[editing, end] = [withDay(editing, end), withDay(end, editing)];
		}
		editingEnd = end;
		apply();
	}

	function setStartField(field: Field, value: number) {
		editing = withField(editing, field, value);
		apply();
	}

	function setEndField(field: Field, value: number) {
		if (!editingEnd) return;
		editingEnd = withField(editingEnd, field, value);
		apply();
	}

	/**
	 * A preset is offered only while data lies within it, so a service whose
	 * newest reading is a month old shows none of them rather than four
	 * buttons to an empty map.
	 */
	function presetHasData(preset: RangePreset): boolean {
		if (!granularity) return false;
		const window = presetWindow(preset, granularity);
		return (
			(bounds.min === undefined || window.end > bounds.min) &&
			(bounds.max === undefined || window.start < bounds.max)
		);
	}

	function presetIsActive(preset: RangePreset): boolean {
		const current = $tsState.time;
		if (!current || !granularity) return false;
		const window = presetWindow(preset, granularity);
		return (
			current.start.getTime() === window.start.getTime() &&
			current.end.getTime() === window.end.getTime()
		);
	}

	function applyPreset(preset: RangePreset) {
		if (!granularity) return;
		const window = presetWindow(preset, granularity);
		editing = window.start;
		editingEnd = new Date(window.end.getTime() - 1);
		browse = editing;
		pickingEnd = false;
		apply();
	}

	async function useLatest() {
		await setTime(layer, undefined);
		const displayed = get(tsState).displayedTime;
		if (displayed) {
			editing = displayed;
			editingEnd = displayed;
			browse = displayed;
		}
		pickingEnd = false;
		refreshAvailability();
	}

	function onViewportChange(active: boolean) {
		setViewportFilter(layer, active);
		refreshAvailability();
	}

	function onBrowse(month: Date) {
		// `browse` is a tracked dependency of the effect below, so paging to
		// another month re-runs the lookup on its own
		browse = month;
	}

	function pad(value: number): string {
		return String(value).padStart(2, '0');
	}

	function selectValue(event: Event): number {
		return Number((event.target as HTMLSelectElement).value);
	}

	// First lookup once the panel opens, and again whenever the month on show
	// changes. Only the reads before the first await are tracked, so writing the
	// results back cannot re-trigger this.
	$effect(() => {
		refreshAvailability();
	});

	/**
	 * Re-scope the lookups when the map settles, so panning while the picker is
	 * open updates which times are on offer.
	 *
	 * Only relevant while the viewport filter is on - otherwise availability
	 * covers every sensor and the extent makes no difference. Debounced at the
	 * same 300 ms as UrlSync, since a drag fires moveend once but a pinch-zoom
	 * can fire several. No refetch of the layer itself: the viewport choice
	 * changes which times are selectable, never which features are drawn.
	 */
	const MOVE_DEBOUNCE_MS = 300;
	let moveTimer: ReturnType<typeof setTimeout> | undefined;
	let moveEndKey: EventsKey | undefined;

	onMount(() => {
		const map = mapStore.getMap();
		if (!map) return;
		moveEndKey = map.on('moveend', () => {
			if (!layer.getViewportFilter()) return;
			clearTimeout(moveTimer);
			moveTimer = setTimeout(refreshAvailability, MOVE_DEBOUNCE_MS);
		});
	});

	onDestroy(() => {
		if (moveEndKey) unByKey(moveEndKey);
		clearTimeout(moveTimer);
		cancelPending();
	});
</script>

<div class="picker">
	<div class="header">
		<div class="section-title">Zeit</div>
		<button type="button" class="close-btn" onclick={onClose} title="Schließen" aria-label="Zeitauswahl schließen">
			<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
				<path
					d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
				/>
			</svg>
		</button>
	</div>

	<div class="presets">
		<button type="button" class="latest-btn" class:active={latest} onclick={useLatest}>
			Aktuellster Wert
		</button>
		<!-- ranges people ask for most; hidden while no data lies in them -->
		{#each presets as preset (preset.label)}
			{#if presetHasData(preset)}
				<button
					type="button"
					class="latest-btn"
					class:active={presetIsActive(preset)}
					onclick={() => applyPreset(preset)}
				>
					{preset.label}
				</button>
			{/if}
		{/each}
	</div>

	{#if showYearSelect}
		<div class="row">
			{#if isRange}<span class="end-label">Von</span>{/if}
			<select
				class="control"
				value={editing.getUTCFullYear()}
				onchange={(e) => setStartDay(new Date(Date.UTC(selectValue(e), 0, 1)))}
			>
				{#each yearOptions as year (year)}
					<option value={year}>{year}</option>
				{/each}
			</select>
		</div>
		{#if isRange}
			<div class="row">
				<span class="end-label">Bis</span>
				<select
					class="control"
					value={editingEnd?.getUTCFullYear()}
					onchange={(e) => setEndDay(new Date(Date.UTC(selectValue(e), 0, 1)))}
				>
					{#each yearOptions as year (year)}
						<option value={year}>{year}</option>
					{/each}
				</select>
			</div>
		{/if}
	{:else if showMonthSelect}
		<div class="row">
			{#if isRange}<span class="end-label">Von</span>{/if}
			<select
				class="control"
				value={editing.getUTCMonth()}
				onchange={(e) =>
					setStartDay(new Date(Date.UTC(editing.getUTCFullYear(), selectValue(e), 1)))}
			>
				{#each MONTHS as label, index (label)}
					<option value={index}>{label}</option>
				{/each}
			</select>
			<select
				class="control"
				value={editing.getUTCFullYear()}
				onchange={(e) =>
					setStartDay(new Date(Date.UTC(selectValue(e), editing.getUTCMonth(), 1)))}
			>
				{#each yearOptions as year (year)}
					<option value={year}>{year}</option>
				{/each}
			</select>
		</div>
		{#if isRange}
			<div class="row">
				<span class="end-label">Bis</span>
				<select
					class="control"
					value={editingEnd?.getUTCMonth()}
					onchange={(e) =>
						setEndDay(
							new Date(Date.UTC((editingEnd ?? editing).getUTCFullYear(), selectValue(e), 1))
						)}
				>
					{#each MONTHS as label, index (label)}
						<option value={index}>{label}</option>
					{/each}
				</select>
				<select
					class="control"
					value={editingEnd?.getUTCFullYear()}
					onchange={(e) =>
						setEndDay(
							new Date(Date.UTC(selectValue(e), (editingEnd ?? editing).getUTCMonth(), 1))
						)}
				>
					{#each yearOptions as year (year)}
						<option value={year}>{year}</option>
					{/each}
				</select>
			</div>
		{/if}
	{/if}

	{#if showGrid}
		<MonthGrid
			value={editing}
			rangeEnd={isRange ? editingEnd : undefined}
			{browse}
			min={bounds.min}
			max={bounds.max}
			isAvailable={dayIsAvailable}
			{onSelect}
			{onBrowse}
		/>
		{#if pickingEnd}
			<div class="hint">Jetzt das Ende des Bereichs wählen.</div>
		{/if}
	{/if}

	<!-- start / instant: the units finer than the granularity are static
	     text, so a lone hour select reads as 12:00, not 12 -->
	{#if showTimeOfDay || (isRange && showGrid)}
		<div class="row time-of-day">
			{#if isRange}
				<span class="end-label">Von</span>
				<span class="date">{formatDay(editing, granularity)}</span>
			{/if}
			{#if showTimeOfDay}
				<select
					class="control"
					value={editing.getUTCHours()}
					onchange={(e) => setStartField('hour', selectValue(e))}
				>
					{#each hourOptions as hour (hour)}
						<option value={hour} disabled={!slotHasData(editing, 'hour', hour)}>{pad(hour)}</option>
					{/each}
				</select>
				{#if minuteOptions}
					<span>:</span>
					<select
						class="control"
						value={editing.getUTCMinutes()}
						onchange={(e) => setStartField('minute', selectValue(e))}
					>
						{#each minuteOptions as minute (minute)}
							<option value={minute} disabled={!slotHasData(editing, 'minute', minute)}>{pad(minute)}</option>
						{/each}
					</select>
				{/if}
				{#if secondOptions}
					<span>:</span>
					<select
						class="control"
						value={editing.getUTCSeconds()}
						onchange={(e) => setStartField('second', selectValue(e))}
					>
						{#each secondOptions as second (second)}
							<option value={second} disabled={!slotHasData(editing, 'second', second)}>{pad(second)}</option>
						{/each}
					</select>
				{/if}
				{#if startSuffix}<span>{startSuffix}</span>{/if}
			{/if}
		</div>
	{/if}

	<!-- end, range mode only. Its selects show the last unit of each bucket
	     and wait for the end day to be picked. -->
	{#if isRange && (showTimeOfDay || showGrid)}
		<div class="row time-of-day">
			<span class="end-label">Bis</span>
			<span class="date">{editingEnd ? formatDay(editingEnd, granularity) : '–'}</span>
			{#if showTimeOfDay}
				<select
					class="control"
					value={editingEnd?.getUTCHours()}
					disabled={pickingEnd}
					onchange={(e) => setEndField('hour', selectValue(e))}
				>
					{#each hourOptions as hour (hour)}
						<option value={hour} disabled={!slotHasData(editingEnd, 'hour', hour)}>{endLabel('hour', hour)}</option>
					{/each}
				</select>
				{#if minuteOptions}
					<span>:</span>
					<select
						class="control"
						value={editingEnd?.getUTCMinutes()}
						disabled={pickingEnd}
						onchange={(e) => setEndField('minute', selectValue(e))}
					>
						{#each minuteOptions as minute (minute)}
							<option value={minute} disabled={!slotHasData(editingEnd, 'minute', minute)}>{endLabel('minute', minute)}</option>
						{/each}
					</select>
				{/if}
				{#if secondOptions}
					<span>:</span>
					<select
						class="control"
						value={editingEnd?.getUTCSeconds()}
						disabled={pickingEnd}
						onchange={(e) => setEndField('second', selectValue(e))}
					>
						{#each secondOptions as second (second)}
							<option value={second} disabled={!slotHasData(editingEnd, 'second', second)}>{endLabel('second', second)}</option>
						{/each}
					</select>
				{/if}
				{#if endSuffix}<span>{endSuffix}</span>{/if}
			{/if}
		</div>
	{/if}

	{#if layer.hasViewportFilter}
		<div class="section-title">Auswählbare Zeiten</div>
		<label class="radio">
			<input
				type="radio"
				name={`viewport-${layer.name}`}
				checked={!$tsState.viewportFilter}
				onchange={() => onViewportChange(false)}
			/>
			Alle verfügbaren
		</label>
		<label class="radio">
			<input
				type="radio"
				name={`viewport-${layer.name}`}
				checked={$tsState.viewportFilter}
				onchange={() => onViewportChange(true)}
			/>
			Nur im Kartenausschnitt verfügbare
		</label>
		{#if noSensorsInView}
			<div class="warning">
				Keine Sensoren im Kartenausschnitt – es werden alle verfügbaren Zeiten angeboten.
			</div>
		{/if}
	{/if}
</div>

<style>
	.picker {
		padding: 8px;
		background: #fafafa;
		border: 1px solid #e0e0e0;
		border-radius: 6px;
		margin-top: 4px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.section-title {
		font-size: 12px;
		font-weight: 600;
		color: #333;
	}

	.header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	/* pulled into the panel's padding so the glyph sits in the corner */
	.close-btn {
		display: flex;
		margin: -4px -4px 0 0;
		padding: 2px;
		background: none;
		border: none;
		border-radius: 4px;
		cursor: pointer;
		color: #999;
		transition:
			background-color 0.15s,
			color 0.15s;
	}

	.close-btn:hover {
		background-color: #f0f0f0;
		color: #666;
	}

	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.latest-btn {
		background: white;
		border: 1px solid #ccc;
		border-radius: 4px;
		padding: 3px 8px;
		font-size: 12px;
		cursor: pointer;
		color: #333;
	}

	.latest-btn:hover {
		background: #f0f0f0;
	}

	.latest-btn.active {
		background: #e8f4fc;
		border-color: #2196f3;
		color: #2196f3;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: 12px;
	}

	.time-of-day {
		margin-top: 2px;
	}

	.end-label {
		flex: 0 0 2em;
		font-weight: 600;
		color: #666;
	}

	.date {
		white-space: nowrap;
	}

	.hint {
		font-size: 11px;
		color: #999;
	}

	.control {
		font-size: 12px;
		padding: 2px 4px;
		border: 1px solid #ccc;
		border-radius: 4px;
		background: white;
	}

	.control option:disabled {
		color: #ccc;
	}

	.radio {
		display: flex;
		align-items: baseline;
		gap: 5px;
		font-size: 12px;
		color: #333;
	}

	.warning {
		font-size: 11px;
		color: #a94442;
	}
</style>
