/**
 * Vector layers for the print: the features as they are styled on the screen, with
 * their style in the terms of MapFish. backend/munimap/export.py builds the layers.
 */
import GeoJSON from 'ol/format/GeoJSON';
import { asArray } from 'ol/color';
import { getUid } from 'ol/util';
import { GeometryCollection, LineString, MultiPoint, Point, Polygon } from 'ol/geom';
import RegularShape from 'ol/style/RegularShape';
import type VectorLayer from 'ol/layer/Vector';
import type VectorSource from 'ol/source/Vector';
import type { Extent } from 'ol/extent';
import type { Coordinate } from 'ol/coordinate';
import type { Geometry } from 'ol/geom';
import type { Fill, Stroke, Style, Text } from 'ol/style';
import { measureLabels } from '$lib/measure';

/** Without `label` a symbol, with it only the text */
export interface PrintStyle {
	pointRadius?: number;
	fillColor?: string;
	fillOpacity?: number;
	strokeColor?: string;
	strokeOpacity?: number;
	strokeWidth?: number;
	strokeDash?: number[];
	label?: string;
	fontSize?: number;
	fontColor?: string;
	fontWeight?: string;
	fontStyle?: string;
	haloColor?: string;
	haloRadius?: number;
	labelAlign?: string;
	labelRotation?: number;
	labelXOffset?: number;
	labelYOffset?: number;
}

export interface PrintFeature {
	geometry: object;
	style: PrintStyle;
}

const format = new GeoJSON();
const MEASURE_COLOR = '#e2001a';

function toPrint(geometry: Geometry, style: PrintStyle): PrintFeature {
	return { geometry: format.writeGeometryObject(geometry, { decimals: 2 }), style };
}

/** A color as hex and opacity; patterns and gradients cannot be printed */
function parseColor(color: unknown): { hex: string; alpha: number } | null {
	if (typeof color !== 'string' && !Array.isArray(color)) return null;
	const [r, g, b, alpha = 1] = asArray(color);
	const hex = [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
	return { hex: `#${hex}`, alpha };
}

function symbolStyle(fill: Fill | null, stroke: Stroke | null, opacity: number): PrintStyle | null {
	const fillColor = parseColor(fill?.getColor());
	const strokeColor = parseColor(stroke?.getColor());
	if (!fillColor && !strokeColor) return null;
	return {
		fillOpacity: (fillColor?.alpha ?? 0) * opacity,
		strokeOpacity: (strokeColor?.alpha ?? 0) * opacity,
		...(fillColor && { fillColor: fillColor.hex }),
		...(strokeColor && {
			strokeColor: strokeColor.hex,
			strokeWidth: stroke?.getWidth() ?? 1,
			strokeDash: stroke?.getLineDash() ?? []
		})
	};
}

function labelStyle(text: Text): PrintStyle | null {
	const value = text.getText();
	// Rich text alternates between texts and fonts
	const label = Array.isArray(value) ? value.filter((_, i) => i % 2 === 0).join('') : value;
	if (!label) return null;

	const font = text.getFont() ?? '10px sans-serif';
	const scale = text.getScale() ?? 1;
	const align = text.getTextAlign();
	const halo = parseColor(text.getStroke()?.getColor());
	return {
		label,
		fontSize: parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '10') * (Array.isArray(scale) ? scale[1] : scale),
		fontColor: parseColor(text.getFill()?.getColor())?.hex ?? '#333333',
		fontWeight: /\bbold\b/.test(font) ? 'bold' : 'normal',
		fontStyle: /\bitalic\b/.test(font) ? 'italic' : 'normal',
		...(halo && { haloColor: halo.hex, haloRadius: (text.getStroke()?.getWidth() ?? 1) / 2 }),
		labelAlign: align === 'left' || align === 'start' ? 'lm' : align === 'right' || align === 'end' ? 'rm' : 'cm',
		labelRotation: ((text.getRotation() ?? 0) * 180) / Math.PI,
		labelXOffset: text.getOffsetX(),
		labelYOffset: -text.getOffsetY()
	};
}

/** Where OpenLayers puts the text of a geometry */
function labelPosition(geometry: Geometry): Geometry {
	if (geometry instanceof Polygon) {
		return new Point(geometry.getInteriorPoint().getCoordinates().slice(0, 2));
	}
	if (geometry instanceof LineString) return new Point(geometry.getCoordinateAt(0.5));
	if (geometry instanceof Point || geometry instanceof MultiPoint) return geometry;
	const [left, bottom, right, top] = geometry.getExtent();
	return new Point([(left + right) / 2, (bottom + top) / 2]);
}

function printGeometry(geometry: Geometry, style: Style, opacity: number): PrintFeature[] {
	if (geometry instanceof GeometryCollection) {
		return geometry.getGeometries().flatMap((part) => printGeometry(part, style, opacity));
	}

	const features: PrintFeature[] = [];
	if (geometry instanceof Point || geometry instanceof MultiPoint) {
		const image = style.getImage();
		if (image instanceof RegularShape) {
			const symbol = symbolStyle(image.getFill(), image.getStroke(), image.getOpacity() * opacity);
			if (symbol) features.push(toPrint(geometry, { ...symbol, pointRadius: image.getRadius() }));
		} else if (image) {
			console.warn('Icons are left out of the print');
		}
	} else {
		const isLine = geometry.getType().endsWith('LineString');
		const symbol = symbolStyle(isLine ? null : style.getFill(), style.getStroke(), opacity);
		if (symbol) features.push(toPrint(geometry, symbol));
	}

	const text = style.getText();
	const label = text && labelStyle(text);
	if (label) features.push(toPrint(labelPosition(geometry), label));
	return features;
}

/** The features of a layer in the extent, from bottom to top */
export function printFeatures(
	layer: VectorLayer<VectorSource>,
	extent: Extent,
	resolution: number
): PrintFeature[] {
	const features = layer.getSource()?.getFeaturesInExtent(extent) ?? [];
	// The drawing order of OpenLayers
	features.sort((a, b) => Number(getUid(a)) - Number(getUid(b)));

	return features.flatMap((feature) => {
		const styleFunction = feature.getStyleFunction() ?? layer.getStyleFunction();
		const styles = styleFunction?.(feature, resolution) ?? [];
		return (Array.isArray(styles) ? styles : [styles]).flatMap((style) => {
			const geometry = style.getGeometryFunction()(feature) as Geometry | undefined;
			return geometry ? printGeometry(geometry, style, layer.getOpacity()) : [];
		});
	});
}

/** The measurement with its labels, which are HTML overlays on the screen */
export function printMeasurement(
	layer: VectorLayer<VectorSource>,
	extent: Extent,
	resolution: number
): PrintFeature[] {
	const inExtent = layer.getSource()?.getFeaturesInExtent(extent) ?? [];
	const labels = inExtent.flatMap((feature) =>
		measureLabels(feature.getGeometry()!).map(({ text, position, isTotal, isBeside }) =>
			toPrint(new Point(position as Coordinate), {
				label: text,
				fontSize: isTotal ? 10 : 8,
				fontColor: MEASURE_COLOR,
				fontWeight: isTotal ? 'bold' : 'normal',
				haloColor: '#ffffff',
				haloRadius: 2,
				...(isBeside && { labelAlign: 'lm', labelXOffset: 10 })
			})
		)
	);
	return [...printFeatures(layer, extent, resolution), ...labels];
}
