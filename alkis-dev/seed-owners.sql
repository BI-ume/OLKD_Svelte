-- Made-up land-register data for development: the NRW open data has none,
-- so bestand, eignerart and eigner are empty after the import. Every parcel
-- within 250 m of the Rathaus (Niederwall 23) gets one of three test records.
-- All names are invented and marked as test data.

BEGIN;

DELETE FROM eigner WHERE bestdnr LIKE 'TEST%';
DELETE FROM eignerart WHERE bestdnr LIKE 'TEST%';
DELETE FROM bestand WHERE bestdnr LIKE 'TEST%';

INSERT INTO bestand (bestdnr, gbbz, gbblnr, ff_entst, ff_stand) VALUES
	('TEST01-1', '9999', '1', 0, 0),
	('TEST01-2', '9999', '2', 0, 0),
	('TEST01-3', '9999', '3', 0, 0);

INSERT INTO eigner (bestdnr, pk, namensnr, antverh, name1, name2, ff_entst, ff_stand) VALUES
	('TEST01-1', 'TEST0001', '1', NULL, 'Testeigentümerin, Erika', 'Teststraße 1, 33602 Bielefeld', 0, 0),
	('TEST01-2', 'TEST0002', '1', '1/2', 'Testeigentümer, Max', 'Teststraße 2, 33602 Bielefeld', 0, 0),
	('TEST01-2', 'TEST0003', '2', '1/2', 'Testeigentümerin, Maria', 'Teststraße 2, 33602 Bielefeld', 0, 0),
	('TEST01-3', 'TEST0004', '1', NULL, 'Test-Wohnbau GmbH', 'Testweg 3, 33602 Bielefeld', 0, 0);

INSERT INTO eignerart (flsnr, bestdnr, bvnr, b, ff_entst, ff_stand)
SELECT
	f.flsnr,
	'TEST01-' || (1 + (row_number() OVER (ORDER BY f.flsnr)) % 3),
	to_char(row_number() OVER (ORDER BY f.flsnr), 'fm0000'),
	(SELECT min(b) FROM eign_shl),
	0,
	0
FROM ax_flurstueck a
JOIN flurst f ON f.flsnr = alkis_flsnr(a) AND f.ff_stand = 0
WHERE a.endet IS NULL
	AND st_dwithin(
		a.wkb_geometry,
		st_transform(st_setsrid(st_makepoint(8.5345, 52.0210), 4326), 25832),
		250
	);

SELECT count(*) AS parcels_with_test_owners FROM eignerart WHERE bestdnr LIKE 'TEST%';

COMMIT;
