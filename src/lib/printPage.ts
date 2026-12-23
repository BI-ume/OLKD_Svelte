/**
 * Geometry of a printed page: the attributions in the footer and the map section
 * that is left above them. Must match backend/munimap/export.py (map_size) and
 * print/templates/*.jrxml.
 */
import type { Layer } from '$lib/layers/Layer';
import type { PageSize } from '$lib/stores/printStore';

const MM_PER_PT = 25.4 / 72;
// Page margins, at the bottom including the first footer line
const MARGIN_X = 40;
const MARGIN_Y = 60;
// Smallest printable map height
const MIN_MAP_HEIGHT = 40;
// Below this map width (pt), the attributions are printed in small type
const NARROW_WIDTH = 270;
// Upper bound for the mean character width of the print fonts, relative to the font size
const CHAR_WIDTH = 0.6;

const mmToPt = (mm: number) => Math.round(mm / MM_PER_PT);

/** WMS and vector layers can be printed, WMTS layers cannot */
export function isPrintable(layer: Layer): boolean {
	return layer.type !== 'wmts';
}

/** Attributions (HTML) as plain text, each one once */
export function plainAttributions(layers: Layer[]): string[] {
	const parser = new DOMParser();
	const texts = layers
		.filter((layer) => layer.attribution)
		.map((layer) =>
			(parser.parseFromString(layer.attribution!, 'text/html').body.textContent ?? '')
				.replace(/\s+/g, ' ')
				.trim()
		);
	return [...new Set(texts)].filter(Boolean);
}

/** The attributions, wrapped to the width of the page */
export function attributionLines(attributions: string[], page: PageSize): string[] {
	const width = mmToPt(page.width) - MARGIN_X;
	const fontSize = width < NARROW_WIDTH ? 4 : 6;
	const maxChars = Math.floor(width / (fontSize * CHAR_WIDTH));

	const lines: string[] = [];
	for (const word of attributions.join(' | ').split(' ')) {
		const last = lines.length - 1;
		if (word && last >= 0 && lines[last].length + 1 + word.length <= maxChars) {
			lines[last] += ` ${word}`;
		} else if (word) {
			lines.push(word);
		}
	}
	return lines;
}

export interface MapSection extends PageSize {
	/** false if the attributions leave too little space for the map */
	fits: boolean;
}

/** The map section on a page in mm */
export function mapSection(page: PageSize, attributions: string[]): MapSection {
	const width = mmToPt(page.width) - MARGIN_X;
	const lineCount = attributionLines(attributions, page).length;
	const lineHeight = width < NARROW_WIDTH ? 5 : 7.5;
	const attributionHeight = lineCount ? Math.ceil(lineCount * lineHeight) + 2 : 0;
	const height = mmToPt(page.height) - MARGIN_Y - attributionHeight;
	return {
		width: width * MM_PER_PT,
		height: Math.max(height, MIN_MAP_HEIGHT) * MM_PER_PT,
		fits: height >= MIN_MAP_HEIGHT
	};
}

/** The page in whole mm whose map section has the given size (mm) */
export function pageForMapSection(section: PageSize, attributions: string[]): PageSize {
	const width = Math.round(section.width + MARGIN_X * MM_PER_PT);
	const probe = { width, height: 1000 };
	const footer = probe.height - mapSection(probe, attributions).height;
	const minHeight = Math.ceil(MIN_MAP_HEIGHT * MM_PER_PT + footer);
	return { width, height: Math.max(minHeight, Math.round(section.height + footer)) };
}
