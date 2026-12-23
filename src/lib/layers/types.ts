// Layer source configuration
export interface WMSSourceConfig {
	url?: string;
	format?: string;
	params?: {
		LAYERS?: string;
		SRS?: string;
		STYLES?: string;
		TRANSPARENT?: string;
	};
	projection?: string;
	tilePixelRatio?: number;
	tileSize?: number[];
	hqUrl?: string;
	hqLayer?: string;
	hqMatrixSet?: string;
}

export interface WMTSSourceConfig {
	url?: string;
	layer?: string;
	projection?: string;
	format?: string;
	extent?: [number, number, number, number];
	levels?: number;
	matrixSet?: string;
	tileSize?: number[];
	hqUrl?: string;
	hqLayer?: string;
	hqMatrixSet?: string;
}

export interface GeoJSONSourceConfig {
	url?: string;
	dataProjection?: string;
	file?: string;
	additionalParameters?: {
		layers?: string[];
	};
}

export interface SensorThingsSourceConfig {
	url?: string;
	urlParameters?: {
		filter?: string;
		expand?: string;
	};
	refreshInterval?: number;
	layer?: string;
}

export type SourceConfig = WMSSourceConfig | WMTSSourceConfig | GeoJSONSourceConfig | SensorThingsSourceConfig;

// OpenLayers layer configuration (as passed from backend)
export interface OlLayerConfig {
	source?: SourceConfig;
	visible?: boolean;
	opacity?: number;
}

// Legend configuration
export interface LegendConfig {
	type?: string; // 'GetLegendGraphic' | 'link' | 'text'
	url?: string;
	title?: string;
	href?: string; // For link type legends (e.g., PDF)
	text?: string; // Display text for link legends
	version?: string; // WMS version override
	sldVersion?: string; // SLD version override
	format?: string; // Image format override
}

// FeatureInfo configuration
export interface FeatureInfoConfig {
	target?: '_popup' | '_blank' | string;  // default '_popup'
	width?: number;    // iframe width in px (default 300)
	height?: number;   // iframe height in px (default 150)
	featureCount?: number;  // WMS FEATURE_COUNT param
	gml?: boolean;     // Request GML format instead of HTML
	catalog?: boolean; // Show catalog layer links (requires gml)
	gmlGroup?: boolean; // Use group_name instead of layer name from GML
	gmlStyle?: {       // Style for GML feature highlights on map
		strokeWidth?: number;
		strokeColor?: string;
		fillColor?: string;
	};
	/**
	 * Properties to show for a vector feature, as plain keys or `{key, label}`
	 * pairs. Keys address the flattened feature properties, e.g.
	 * `Observations.0.result` for a SensorThings reading.
	 */
	properties?: (string | { key: string; label?: string })[];
	catalogGroup?: string;
}

// Search configuration
export interface SearchConfig {
	field?: string;
	title?: string;
	params?: Record<string, string>;
}

// Style configuration for vector layers.
//
// Two formats reach the frontend. postgis, digitize and geojson layers use the
// simple properties below; sensorthings layers use OpenLayers flat styles,
// which are a flat record of hyphenated keys or an array of rules and are
// passed through to `setStyle()` unchanged.
export interface SimpleStyleConfig {
	fillColor?: string;
	strokeColor?: string;
	strokeWidth?: number;
	radius?: number;
	externalGraphic?: string;
	graphicWidth?: number;
	graphicHeight?: number;
}

export type StyleConfig = SimpleStyleConfig | Record<string, unknown> | Record<string, unknown>[];

/**
 * Marks a layer as a time series. The layerswitcher then shows the time of the
 * data currently drawn, and offers a picker restricted to times that carry
 * data.
 */
export interface TimeSeriesConfig {
	/**
	 * Bucket size as a single-unit ISO 8601 duration (`PT10M`, `P1D`, `P1M`),
	 * or one of the word aliases. Note `PT1M` (minute) versus `P1M` (month).
	 */
	granularity: string;
	/** A single instant (default) or a from-to range. */
	mode?: 'instant' | 'range';
	/** `latest` (default), `now`, an ISO timestamp, or an offset like `-1h`. */
	default?: string;
	min?: string;
	max?: string;
	/**
	 * Aggregates over the observations of the selected window, written as
	 * `Observations.<name>` on each feature: `count`, `sum`, `mean`, `min`,
	 * `max` - one or a list.
	 */
	aggregate?: string | string[];
}

/**
 * Offers the "Auswählbare Zeiten" choice in the picker. It decides which
 * sensors count when asking what data exists - it does not hide features and
 * triggers no reload.
 */
export interface ViewportFilterConfig {
	enabled?: boolean;
	default?: 'off' | 'viewport';
}

// Layer types supported by the application
export type LayerType =
	| 'wms'
	| 'tiledwms'
	| 'wmts'
	| 'postgis'
	| 'static_geojson'
	| 'dynamic_geojson'
	| 'digitize'
	| 'sensorthings';

// Individual layer configuration
export interface LayerConfig {
	name: string;
	title: string;
	type: LayerType;
	isBackground?: boolean;
	status?: 'active' | 'inactive';
	catalog?: boolean | { title?: string; visible?: boolean };
	olLayer?: OlLayerConfig;
	visible?: boolean;
	metadataUrl?: string;
	legend?: boolean | LegendConfig;
	opacity?: number;
	attribution?: string;
	searchConfig?: SearchConfig[];
	featureinfo?: FeatureInfoConfig;
	style?: StyleConfig;
	externalGraphicPrefix?: string;
	timeSeries?: TimeSeriesConfig;
	viewportFilter?: ViewportFilterConfig;
	displayInLayerswitcher?: boolean;
	permalink?: boolean;
	catalogLayer?: boolean;
	predefined?: boolean;
	abstract?: string;
	previewImage?: string; // URL to preview image for background selector
}

// Layer group configuration
export interface GroupConfig {
	name: string;
	title: string;
	layers: LayerConfig[];
	status?: 'active' | 'inactive';
	metadataUrl?: string;
	showGroup?: boolean;
	abstract?: string;
	singleSelect?: boolean;
	singleSelectGroup?: boolean;
	legend?: boolean | LegendConfig;
	defaultVisibleLayers?: string[];
	collapsed?: boolean;
	catalog?: boolean | { title?: string; visible?: boolean };
	predefined?: boolean;
}

// Layers definition (returned by Flask API)
export interface LayersDef {
	backgroundLayer: LayerConfig[];
	overlays: GroupConfig[];
	overviewLayer?: { url: string; layers: string; format: string; srs: string } | null;
}

// Map configuration
export interface MapConfig {
	center?: [number, number];
	centerProjection?: string;
	zoom?: number;
	projection?: string;
	projectionExtent?: [number, number, number, number];
	maxExtent?: [number, number, number, number];
	minZoom?: number;
	maxZoom?: number;
	defaultBackground?: string;
	defaultOverlays?: string[];
}

// Component toggles configuration
export interface ComponentsConfig {
	search?: boolean;
	zoomControls?: boolean;
	homeButton?: boolean;
	geolocation?: boolean;
	gotoButton?: boolean;
	measure?: boolean;
	saveSettings?: boolean;
	scaleLine?: boolean;
	overviewmap?: boolean;
	layerswitcher?: boolean;
	backgroundSelection?: boolean;
	sidebar?: boolean;
	catalog?: boolean;
	searchCatalog?: boolean;
	legend?: boolean;
	print?: boolean;
	draw?: boolean;
	helpTour?: boolean;
	transport?: boolean;
	alkis?: AlkisModulesConfig;
}

/** ALKIS panel modules (MIGRATION.md, Phase 9); the panel is off unless one is on */
export interface AlkisModulesConfig {
	/** Click a parcel in the map → Flurstücksnachweis */
	simple?: boolean;
	/** Searches: Flurstück, address, owner */
	selection?: boolean;
	/** „Drucken / PDF“ for the open Flurstücksnachweis, with a map extract */
	pdf?: boolean;
}

export function alkisEnabled(alkis: AlkisModulesConfig | undefined): boolean {
	return !!(alkis?.simple || alkis?.selection);
}

// Transport / ÖPNV configuration
export interface TransportConfig {
	timetableServiceURL?: string;
	stopfinderAPI?: string;
	tripAPI?: string;
	stopfinderPriorities?: string[];
	dayLayers?: string[];
	nightLayers?: string[];
}

// Sidebar configuration
export interface SidebarConfig {
	defaultOpen?: boolean;
}

// URL sync configuration
export type UrlSyncMode = 'xyz' | 'map' | 'full';

export interface UrlSyncConfig {
	mode?: UrlSyncMode;
}

// Print configuration
export interface PrintLayoutDef {
	label: string;
	mapElementSize?: [number, number]; // pixel dimensions for MapFish Print backend
}

export interface PrintConfig {
	pageLayoutDefs?: Record<string, PrintLayoutDef>; // all defined layouts with print-server specs
	enabledPageLayouts?: string[];                   // subset of pageLayoutDefs keys shown in UI
	availableScales?: number[];
	minPageSize?: number;          // backend pixel constraint
	maxPageSize?: number;          // backend pixel constraint
	downloadPrefix?: string;
	chooseCells?: boolean;
	chooseStreetIndex?: boolean;
	conditionsOfUse?: boolean;
}

// Geolocation configuration
export interface GeolocationConfig {
	tracking?: boolean;
	zoom?: number;
	style?: SimpleStyleConfig;
}

// Search provider configuration
export interface SearchProviderConfig {
	url?: string;
	params?: Record<string, string>;
	responseProcessor?: string;
}

// Application configuration (header, title, etc.)
export interface AppHeaderConfig {
	title?: string;
	headerLogo?: string;
	headerLogoLink?: string;
	ogImage?: string;
	iframe?: string;
	/** Name of the help tour file; the backend falls back to the default tour */
	tour?: string;
	tooltipDelay?: number;
	/** Offer "Kein Hintergrund" in the background selection (default: true) */
	showNoBackground?: boolean;
	showLogin?: boolean;
}

// Full application configuration
export interface AppConfig {
	app?: AppHeaderConfig;
	map?: MapConfig;
	components?: ComponentsConfig;
	sidebar?: SidebarConfig;
	urlSync?: UrlSyncConfig;
	printConfig?: PrintConfig;
	geolocationConfig?: GeolocationConfig;
	searchConfig?: SearchProviderConfig[];
	transport?: TransportConfig;
	backgrounds?: {
		include?: string[];
		exclude?: string[];
		explicit?: string[];
	};
	layers?: {
		include?: string[];
		exclude?: string[];
		explicit?: string[];
	};
	groups?: {
		include?: string[];
		exclude?: string[];
		explicit?: string[];
		singleSelect?: string[];
	};
}

// API response structure
// Contact details and footer links, the same for every app
// (backend/munimap/site_info.py)
export interface SiteInfo {
	copyright: string;
	imprintUrl: string;
	termsUrl: string;
	contact: {
		email: string;
		emailSubject: string;
		phones: { label: string; tel: string }[];
		publicServicesUrl: string;
	};
}

// One step of the help tour (backend/munimap/tours.py)
export interface TourStep {
	title: string;
	description: string;
	/** `data-tour` name of the control to highlight */
	target: string | null;
}

export interface ConfigApiResponse {
	app: AppConfig;
	layers: LayersDef;
	site: SiteInfo;
	/** Empty if the app has no help tour */
	tour: TourStep[];
}

// URL configuration for proxies
export interface UrlConfig {
	wmsProxy?: string;
	wmtsProxy?: string;
	staticGeojson?: string;
	icons?: string;
}
