/** Lengths, areas and labels of measurements, for the map and the print */
import { transform } from 'ol/proj';
import { getArea, getLength } from 'ol/sphere';
import { LineString, Point, Polygon } from 'ol/geom';
import type { Geometry } from 'ol/geom';
import type { Coordinate } from 'ol/coordinate';

const PROJECTION = 'EPSG:25832';

export function lineLength(coordinates: Coordinate[]): number {
	return getLength(new LineString(coordinates), { projection: PROJECTION });
}

export function polygonArea(polygon: Polygon): number {
	return getArea(polygon, { projection: PROJECTION });
}

export function formatLength(length: number): string {
	if (length > 1000) {
		return (length / 1000).toFixed(2).replace('.', ',') + ' km';
	}
	return length.toFixed(2).replace('.', ',') + ' m';
}

export function formatArea(area: number): string {
	if (area > 10000) {
		return (area / 10000).toFixed(2).replace('.', ',') + ' ha';
	}
	return area.toFixed(2).replace('.', ',') + ' m²';
}

export function formatPoint([x, y]: Coordinate): { wgs84: string; utm: string } {
	const [lon, lat] = transform([x, y], PROJECTION, 'EPSG:4326');
	return {
		wgs84: `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`,
		utm: `${y.toFixed(2)}, ${x.toFixed(2)}`
	};
}

/** Length and middle of every segment that is long enough for a label */
export function segmentLabels(coordinates: Coordinate[]): { text: string; position: Coordinate }[] {
	const labels = [];
	for (let i = 0; i < coordinates.length - 1; i++) {
		const [start, end] = [coordinates[i], coordinates[i + 1]];
		const length = lineLength([start, end]);
		if (length > 0.5) {
			labels.push({
				text: formatLength(length),
				position: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]
			});
		}
	}
	return labels;
}

export interface MeasureLabel {
	text: string;
	position: Coordinate;
	isTotal: boolean;
	/** Right of the position instead of centred on it */
	isBeside: boolean;
}

/** All labels of a finished measurement */
export function measureLabels(geometry: Geometry): MeasureLabel[] {
	const segments = (coordinates: Coordinate[]) =>
		segmentLabels(coordinates).map((label) => ({ ...label, isTotal: false, isBeside: false }));

	if (geometry instanceof Point) {
		const position = geometry.getCoordinates();
		const { wgs84, utm } = formatPoint(position);
		const text = `WGS84: ${wgs84}\n${PROJECTION}: ${utm}`;
		return [{ text, position, isTotal: true, isBeside: true }];
	}
	if (geometry instanceof LineString) {
		const coordinates = geometry.getCoordinates();
		const text = formatLength(lineLength(coordinates));
		const position = geometry.getLastCoordinate();
		return [...segments(coordinates), { text, position, isTotal: true, isBeside: true }];
	}
	if (geometry instanceof Polygon) {
		const ring = geometry.getCoordinates()[0];
		const text = `${formatArea(polygonArea(geometry))}\nUmfang: ${formatLength(lineLength(ring))}`;
		const position = geometry.getInteriorPoint().getCoordinates().slice(0, 2);
		return [...segments(ring), { text, position, isTotal: true, isBeside: false }];
	}
	return [];
}
