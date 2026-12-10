-- Search log as the QGIS plugin creates it (alkisplugin.py, logQuery), with
-- aktenzeichen and the further legitimation fields of the web app. The names
-- of the added columns are provisional until the city's table is extended.

CREATE TABLE IF NOT EXISTS postnas_search_logging (
	datum timestamp without time zone NOT NULL,
	username text NOT NULL,
	requesttype text,
	search text,
	result text[],
	aktenzeichen text,
	firma text,
	sachbearbeiter text,
	art_interesse text
);
