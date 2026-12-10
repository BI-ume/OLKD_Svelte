#!/usr/bin/env bash
#
# Builds the development ALKIS database: NRW open data for Bielefeld (NAS,
# GeoInfoDok 7.1, no owners) imported with norGIS ALKIS-Import into the
# `alkis-db` service, then made-up owners and the search log table.
#
# Needs on the host: GDAL >= 3.8 with the NAS driver, psql, GNU parallel, git,
# make, curl, unzip.
#
#   docker compose up -d alkis-db
#   alkis-dev/import.sh
#
# Rerunning rebuilds the database from scratch; downloads are kept in work/.

set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$here/work

# Branch gid7 reads GeoInfoDok 7.1; master only 6.0. Fixed commit, so every
# developer gets the same table structure.
ALKISIMPORT_REPO=https://github.com/norBIT/alkisimport.git
ALKISIMPORT_BRANCH=gid7
ALKISIMPORT_COMMIT=15585cf07545a0aa998ed0dd677b07f3cccfc9b2

DATA_URL=https://www.opengeodata.nrw.de/produkte/geobasis/lk/akt/gru_xml/gru_05711000_Bielefeld_EPSG25832_NAS.zip

PG=${ALKIS_DEV_PG:-host=localhost port=5433 dbname=alkis user=alkis password=alkis}
JOBS=${JOBS:-4}

mkdir -p "$work"

if [ ! -d "$work/alkisimport" ]; then
	git clone --branch "$ALKISIMPORT_BRANCH" "$ALKISIMPORT_REPO" "$work/alkisimport"
fi
git -C "$work/alkisimport" fetch origin "$ALKISIMPORT_BRANCH"
git -C "$work/alkisimport" checkout --detach "$ALKISIMPORT_COMMIT"
# Generated files the import needs (tables.lst comes with it)
make -C "$work/alkisimport" alkis-functions.sql

zip=$work/${DATA_URL##*/}
if [ ! -f "$zip" ]; then
	curl --fail --location --retry 3 --output "$zip.part" "$DATA_URL"
	mv "$zip.part" "$zip"
fi

rm -rf "$work/nas"
mkdir "$work/nas"
unzip -q "$zip" -d "$work/nas"

psql "$PG" -v ON_ERROR_STOP=1 -c 'SELECT postgis_full_version()'

# Control file for alkis-import.sh: connection, options, then the files.
# `create` (re)creates the schema; the postprocessing that runs after the
# last file also builds the tables the QGIS plugin reads (flurst, eigner, …).
{
	echo "PG:$PG"
	echo "epsg 25832"
	echo "jobs $JOBS"
	echo "log"
	echo "create"
	find "$work/nas" -name '*.xml' | sort
} >|"$work/import.lst"

bash "$work/alkisimport/alkis-import.sh" "$work/import.lst"

psql "$PG" -v ON_ERROR_STOP=1 -f "$here/seed-owners.sql"
psql "$PG" -v ON_ERROR_STOP=1 -f "$here/search-logging.sql"

# The unpacked XML (~7.5 GB) is only needed during the import
rm -rf "$work/nas"
