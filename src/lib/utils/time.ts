/**
 * Pure time helpers for time-series layers.
 *
 * Ported from `anol/src/modules/timeseries/time.js`. All calculations are done
 * in UTC: the map may display local times, but the window boundaries sent to a
 * SensorThings server must be unambiguous, and a window floored in local time
 * would land in a different bucket than the one being queried.
 */

export type DurationUnit = 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';

export interface Duration {
	unit: DurationUnit;
	count: number;
}

export interface TimeWindow {
	start: Date;
	end: Date;
}

const WORD_ALIASES: Record<string, DurationUnit> = {
	second: 'second',
	minute: 'minute',
	hour: 'hour',
	day: 'day',
	week: 'week',
	month: 'month',
	year: 'year'
};

const DATE_DESIGNATORS: Record<string, DurationUnit> = {
	Y: 'year',
	M: 'month',
	W: 'week',
	D: 'day'
};

const TIME_DESIGNATORS: Record<string, DurationUnit> = {
	H: 'hour',
	M: 'minute',
	S: 'second'
};

const ISO_PATTERN = /^P(?:(\d+)([YMWD])|T(\d+)([HMS]))$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Parse a single-unit ISO 8601 duration or one of the word aliases.
 *
 * `PT1M` is a minute, `P1M` is a month - the `T` is what tells them apart.
 * Compound durations (`P1DT2H`) are not time series buckets and are rejected.
 */
export function parseDuration(duration: string): Duration {
	if (WORD_ALIASES[duration] !== undefined) {
		return { unit: WORD_ALIASES[duration], count: 1 };
	}

	const match = ISO_PATTERN.exec(duration);
	if (match === null) {
		throw new Error(
			`Invalid time series granularity "${duration}". ` +
				'Expected a single-unit ISO 8601 duration such as PT10M, PT1H, P1D, P1W, P1M or P1Y.'
		);
	}

	const [, dateCount, dateDesignator, timeCount, timeDesignator] = match;
	const count = parseInt(dateCount ?? timeCount, 10);
	if (count < 1) {
		throw new Error(
			`Invalid time series granularity "${duration}". The multiple must be at least 1.`
		);
	}
	const unit =
		dateDesignator !== undefined
			? DATE_DESIGNATORS[dateDesignator]
			: TIME_DESIGNATORS[timeDesignator];

	return { unit, count };
}

/**
 * How many units of `unit` fit into its containing parent unit, or `undefined`
 * where the parent has no fixed size (days per month) or no parent at all.
 */
function parentSize(unit: DurationUnit): number | undefined {
	switch (unit) {
		case 'second':
			return 60;
		case 'minute':
			return 60;
		case 'hour':
			return 24;
		case 'month':
			return 12;
		default:
			return undefined;
	}
}

/**
 * Whether the multiple tiles its parent unit evenly. `PT10M` does (six buckets
 * per hour), `PT7M` does not - the last bucket of every hour is then short.
 * The layer still works; the config author just needs to know.
 */
export function dividesEvenly({ unit, count }: Duration): boolean {
	if (count === 1) {
		return true;
	}
	const size = parentSize(unit);
	if (size !== undefined) {
		return size % count === 0;
	}
	// days and weeks have no fixed-size parent, years have no parent at all
	return unit === 'year';
}

/** Monday 00:00 UTC of the ISO week containing `date`, as epoch milliseconds. */
function isoWeekStart(date: Date): number {
	const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
	// getUTCDay() is 0 for Sunday; ISO weeks start on Monday
	const weekday = (new Date(midnight).getUTCDay() + 6) % 7;
	return midnight - weekday * DAY_MS;
}

/**
 * Floor `instant` to the start of the bucket it falls into, then return that
 * bucket's half-open window.
 *
 * Buckets are anchored to the start of the containing parent unit and stepped
 * by the multiple: `PT10M` buckets at :00, :10, :20 within the hour, `PT6H` at
 * 00/06/12/18 within the day, `P<n>M` from January, `P1W` to the ISO week.
 */
export function timeWindow(instant: Date, { unit, count }: Duration): TimeWindow {
	const y = instant.getUTCFullYear();
	const mo = instant.getUTCMonth();
	const d = instant.getUTCDate();
	const h = instant.getUTCHours();
	const mi = instant.getUTCMinutes();
	const s = instant.getUTCSeconds();

	let start: number;
	let end: number;

	switch (unit) {
		case 'second':
			start = Date.UTC(y, mo, d, h, mi, s - (s % count));
			end = start + count * 1000;
			break;
		case 'minute':
			start = Date.UTC(y, mo, d, h, mi - (mi % count));
			end = start + count * 60 * 1000;
			break;
		case 'hour':
			start = Date.UTC(y, mo, d, h - (h % count));
			end = start + count * 60 * 60 * 1000;
			break;
		case 'day': {
			// day of month is 1-based, so shift to a 0-based index before flooring
			const dayIndex = d - 1;
			start = Date.UTC(y, mo, dayIndex - (dayIndex % count) + 1);
			end = start + count * DAY_MS;
			break;
		}
		case 'week': {
			const weekStart = isoWeekStart(instant);
			if (count === 1) {
				start = weekStart;
			} else {
				// step from the first ISO week that starts in the containing year
				const yearAnchor = isoWeekStart(new Date(Date.UTC(y, 0, 1)));
				const weekIndex = Math.round((weekStart - yearAnchor) / (7 * DAY_MS));
				start = yearAnchor + (weekIndex - (weekIndex % count)) * 7 * DAY_MS;
			}
			end = start + count * 7 * DAY_MS;
			break;
		}
		case 'month':
			start = Date.UTC(y, mo - (mo % count), 1);
			end = Date.UTC(y, mo - (mo % count) + count, 1);
			break;
		case 'year': {
			const flooredYear = y - (y % count);
			start = Date.UTC(flooredYear, 0, 1);
			end = Date.UTC(flooredYear + count, 0, 1);
			break;
		}
		default:
			throw new Error(`Unknown time series unit "${unit}".`);
	}

	return { start: new Date(start), end: new Date(end) };
}

/**
 * The finest field a granularity actually addresses. Drives which picker
 * controls the dialog shows.
 */
export function needsTimeOfDay(unit: DurationUnit): boolean {
	return unit === 'second' || unit === 'minute' || unit === 'hour';
}

/**
 * Parse a SensorThings temporal extent. A datastream reports its coverage as
 * an ISO 8601 interval `start/end`; one holding a single observation may
 * report a bare instant instead, and one that never reported omits it
 * altogether.
 */
export function parseInterval(value: unknown): TimeWindow | undefined {
	if (typeof value !== 'string' || value === '') {
		return undefined;
	}
	const [startPart, endPart] = value.split('/');
	const start = new Date(startPart);
	if (isNaN(start.getTime())) {
		return undefined;
	}
	if (endPart === undefined) {
		return { start, end: start };
	}
	const end = new Date(endPart);
	return { start, end: isNaN(end.getTime()) ? start : end };
}

function pad(value: number, length = 2): string {
	return String(value).padStart(length, '0');
}

/**
 * Format as ISO 8601 basic (no separators, no colons).
 *
 * The url encodes layer state inside parentheses and separates entries with
 * commas and colons, so a timestamp carrying colons could not survive it.
 */
export function toCompactIso(date: Date): string {
	const base =
		`${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
		`T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
	const seconds = date.getUTCSeconds();
	return seconds === 0 ? `${base}Z` : `${base}${pad(seconds)}Z`;
}

const COMPACT_ISO_PATTERN = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z$/;

/** Inverse of {@link toCompactIso}. */
export function fromCompactIso(value: string): Date | undefined {
	const match = COMPACT_ISO_PATTERN.exec(value);
	if (match === null) {
		return undefined;
	}
	const [, year, month, day, hours, minutes, seconds] = match;
	return new Date(
		Date.UTC(
			Number(year),
			Number(month) - 1,
			Number(day),
			Number(hours),
			Number(minutes),
			Number(seconds ?? 0)
		)
	);
}

/** Format a full ISO 8601 extended timestamp for a SensorThings `$filter`. */
export function toStaTimestamp(date: Date): string {
	return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Resolve a configured `default` into an instant.
 *
 * Accepts `latest` (no time filter at all, signalled by `undefined`), `now`,
 * a full ISO timestamp, or a relative offset such as `-1h` / `-30m` / `-7d`.
 */
export function resolveConfiguredTime(
	value: string | undefined,
	now: Date = new Date()
): Date | undefined {
	if (value === undefined || value === 'latest') {
		return undefined;
	}
	if (value === 'now') {
		return now;
	}

	const relative = /^([+-])(\d+)([smhdw])$/.exec(value);
	if (relative !== null) {
		const [, sign, amount, unit] = relative;
		const factor = { s: 1000, m: 60000, h: 3600000, d: DAY_MS, w: 7 * DAY_MS }[unit] as number;
		const offset = Number(amount) * factor * (sign === '-' ? -1 : 1);
		return new Date(now.getTime() + offset);
	}

	const parsed = new Date(value);
	if (isNaN(parsed.getTime())) {
		throw new Error(
			`Invalid time series time "${value}". ` +
				'Expected "latest", "now", an ISO timestamp, or a relative offset such as "-1h".'
		);
	}
	return parsed;
}

/**
 * Resolve a configured `default` into the window to query.
 *
 * A single value is floored to its bucket. `start/end` - each side anything
 * resolveConfiguredTime() accepts, e.g. `-7d/now` or `-2d/-1d` - spans from
 * the start's bucket through the bucket the end falls into; an end sitting
 * exactly on a bucket boundary is exclusive, so `…/2026-09-01T00:00Z` stops
 * at midnight rather than reaching into September. `latest` cannot be one
 * side of a range. ISO timestamps carry no `/`, so the split is unambiguous.
 *
 * @returns `undefined` for `latest`
 */
export function resolveConfiguredWindow(
	value: string | undefined,
	granularity: Duration,
	now: Date = new Date()
): TimeWindow | undefined {
	if (value === undefined) {
		return undefined;
	}
	const parts = String(value).split('/');
	if (parts.length === 1) {
		const instant = resolveConfiguredTime(value, now);
		return instant === undefined ? undefined : timeWindow(instant, granularity);
	}
	if (parts.length !== 2) {
		throw new Error(`Invalid time series range "${value}". Expected "start/end".`);
	}
	const start = resolveConfiguredTime(parts[0], now);
	const end = resolveConfiguredTime(parts[1], now);
	if (start === undefined || end === undefined) {
		throw new Error(
			`Invalid time series range "${value}". "latest" cannot be one side of a range.`
		);
	}
	const endBucket = timeWindow(end, granularity);
	const window: TimeWindow = {
		start: timeWindow(start, granularity).start,
		end: endBucket.start.getTime() === end.getTime() ? end : endBucket.end
	};
	if (window.end <= window.start) {
		throw new Error(`Invalid time series range "${value}". The end must be after the start.`);
	}
	return window;
}

/**
 * Ready-made ranges, each reaching to the present. `sinceDays` counts back
 * from now, `days` back from today's midnight - so "today" is 0 and
 * "yesterday" is 1 with an end at midnight.
 */
export interface RangePreset {
	label: string;
	sinceDays?: number;
	days?: number;
	endsAtMidnight?: boolean;
	/** Meaningless on daily buckets, where it would span two of them. */
	subDayOnly?: boolean;
}

export const RANGE_PRESETS: readonly RangePreset[] = [
	{ label: 'Letzte 24 h', sinceDays: 1, subDayOnly: true },
	{ label: 'Heute', days: 0 },
	{ label: 'Gestern', days: 1, endsAtMidnight: true },
	{ label: 'Letzte 7 Tage', sinceDays: 7 }
];

/** The window a preset stands for, on the layer's buckets. */
export function presetWindow(
	preset: RangePreset,
	granularity: Duration,
	now: Date = new Date()
): TimeWindow {
	const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	if (preset.sinceDays !== undefined) {
		return {
			start: timeWindow(new Date(now.getTime() - preset.sinceDays * DAY_MS), granularity).start,
			end: timeWindow(now, granularity).end
		};
	}
	const days = preset.days ?? 0;
	const start = new Date(midnight - days * DAY_MS);
	const end = preset.endsAtMidnight
		? new Date(midnight - (days - 1) * DAY_MS)
		: timeWindow(now, granularity).end;
	return { start: timeWindow(start, granularity).start, end };
}
