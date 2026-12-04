'use strict';
// Import d'un fichier CSV de courses :
//   npm run rides -- import chemin\courses.csv --partner "Nom du donneur d'ordre"
// Colonnes : externalId, pickup, destination, distanceKm, durationMin, passengers, departureAt, clientPriceTtc
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createRepo } = require('../src/repo');
const { parseCsv } = require('../src/csv');
const { importRides } = require('../src/importer');

const args = process.argv.slice(2);
const [cmd, file] = args;
const pi = args.indexOf('--partner');
const partnerName = pi >= 0 ? args[pi + 1] : null;

if (cmd !== 'import' || !file || !partnerName) {
  console.error('Usage : npm run rides -- import <fichier.csv> --partner "Nom du donneur d\'ordre"');
  process.exit(1);
}

const repo = createRepo(openDb(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hopcab.db')));
const partner = repo.findPartnerByName(partnerName);
if (!partner || !partner.active) {
  console.error(`Donneur d'ordre introuvable ou révoqué : ${partnerName}. Créez-le avec : npm run partner -- create "${partnerName}"`);
  process.exit(1);
}

const rows = parseCsv(fs.readFileSync(file, 'utf8'));
const results = importRides(repo, partner, rows, Date.now());
results.forEach((r, i) => console.log(`ligne ${i + 2}\t${r.externalId || '-'}\t${r.status}${r.error ? ' (' + r.error + ')' : ''}`));
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\n${count('created')} créée(s), ${count('duplicate')} déjà connue(s), ${count('invalid')} invalide(s).`);
