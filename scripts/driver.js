'use strict';
// Gestion des chauffeurs en ligne de commande (validation de la carte VTC) :
//   npm run driver -- list [pending|approved|suspended]
//   npm run driver -- approve <email>
//   npm run driver -- suspend <email>
const path = require('node:path');
const { openDb } = require('../src/db');
const { createRepo } = require('../src/repo');

const repo = createRepo(openDb(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hopcab.db')));
const [cmd, arg] = process.argv.slice(2);

if (cmd === 'list') {
  const rows = repo.listDrivers(arg);
  if (!rows.length) console.log('Aucun chauffeur.');
  for (const d of rows) console.log(`${d.id}\t${d.status}\t${d.email}\t${d.name}\t${d.phone}\tcarte VTC : ${d.vtc_card_number}`);
} else if (cmd === 'approve' || cmd === 'suspend') {
  const d = arg && repo.findDriverByEmail(arg.trim().toLowerCase());
  if (!d) { console.error('Chauffeur introuvable. Utilisez : npm run driver -- list'); process.exit(1); }
  repo.setDriverStatus(d.id, cmd === 'approve' ? 'approved' : 'suspended');
  console.log(`${d.email} : ${cmd === 'approve' ? 'validé' : 'suspendu'}`);
} else {
  console.error('Usage : npm run driver -- list [statut] | approve <email> | suspend <email>');
  process.exit(1);
}
