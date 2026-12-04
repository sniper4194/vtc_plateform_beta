'use strict';
// Base de données SQLite (module intégré à Node 22.13+, aucune dépendance).
// Le schéma est en SQL standard : le passage à MySQL (hébergement Hostinger) ne touchera que ce fichier et repo.js.

const fs = require('node:fs');
const path = require('node:path');

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  throw new Error('Node 22.13 ou plus est requis (module node:sqlite). Vérifiez avec : node --version');
}

const MIGRATIONS = [
  // version 1
  `
  CREATE TABLE drivers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    vtc_card_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE rides (
    id TEXT PRIMARY KEY,
    pickup TEXT NOT NULL,
    destination TEXT NOT NULL,
    distance_km INTEGER NOT NULL,
    duration_min INTEGER NOT NULL,
    passengers INTEGER NOT NULL,
    departure_at INTEGER NOT NULL,
    client_price_ttc_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'assigned', 'cancelled')),
    closes_at INTEGER,
    winner_id INTEGER REFERENCES drivers(id),
    paid_cents INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE bids (
    ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    driver_id INTEGER NOT NULL REFERENCES drivers(id),
    cents INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (ride_id, driver_id)
  );
  CREATE INDEX idx_sessions_driver ON sessions(driver_id);
  CREATE INDEX idx_rides_status ON rides(status, closes_at);
  `,
  // version 2 : donneurs d'ordre (partenaires) et courses importées
  `
  CREATE TABLE partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    api_key_hash TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  ALTER TABLE rides ADD COLUMN partner_id INTEGER REFERENCES partners(id);
  ALTER TABLE rides ADD COLUMN external_id TEXT;
  CREATE UNIQUE INDEX idx_rides_external ON rides(partner_id, external_id);
  CREATE INDEX idx_rides_departure ON rides(departure_at);
  `,
  // version 3 : nombre de propositions utilisées par chauffeur et par course
  `
  CREATE TABLE bid_attempts (
    ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    driver_id INTEGER NOT NULL REFERENCES drivers(id),
    count INTEGER NOT NULL,
    PRIMARY KEY (ride_id, driver_id)
  );
  `,
  // version 4 : demandes de contact (partenaires, sociétés)
  `
  CREATE TABLE contact_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('partenaire','societe')),
    name TEXT NOT NULL,
    company TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
];

function openDb(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return db;
}

module.exports = { openDb };
