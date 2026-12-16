-- Datenbankschema Stufe 2 (SQLite und MySQL/MariaDB kompatibel)
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY,
  betrieb VARCHAR(255), verwalter VARCHAR(255),
  fz_eigentum VARCHAR(20), fz_modell VARCHAR(255), fz_kennzeichen VARCHAR(50),
  export_json TEXT, updated_at VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS saetze (
  id VARCHAR(64) PRIMARY KEY,
  typ VARCHAR(20) NOT NULL,            -- 'aci' (EUR/km) oder 'pauschale' (EUR/Tag)
  gueltig_ab VARCHAR(10) NOT NULL,
  wert DOUBLE NOT NULL
);
CREATE TABLE IF NOT EXISTS kunden (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL, adresse VARCHAR(255), km DOUBLE,
  motive_json TEXT, motiv_standard VARCHAR(255), notiz TEXT,
  ausland INTEGER DEFAULT 0, favorit INTEGER DEFAULT 0, archiviert INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0,
  last_used VARCHAR(30), created_at VARCHAR(30), updated_at VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS monate (
  monat VARCHAR(7) PRIMARY KEY,
  abgeschlossen INTEGER DEFAULT 0,
  tage_inland INTEGER NULL, tage_ausland INTEGER NULL,
  spesen_json TEXT, meta_updated_at VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS fahrten (
  id VARCHAR(64) PRIMARY KEY,
  monat VARCHAR(7) NOT NULL, datum VARCHAR(10) NOT NULL,
  kunden_ids_json TEXT, ort VARCHAR(500), motiv VARCHAR(500), km DOUBLE,
  ausland INTEGER DEFAULT 0, notiz TEXT, deleted INTEGER DEFAULT 0,
  created_at VARCHAR(30), updated_at VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS doc_versions (
  path VARCHAR(40) PRIMARY KEY,
  version VARCHAR(64) NOT NULL
);
