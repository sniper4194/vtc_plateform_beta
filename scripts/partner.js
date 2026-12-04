'use strict';
// Gestion des donneurs d'ordre (clés d'API) :
//   npm run partner -- create "Nom du donneur d'ordre"   (la clé n'est affichée qu'une seule fois)
//   npm run partner -- list
//   npm run partner -- revoke "Nom du donneur d'ordre"
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { createRepo } = require('../src/repo');
const { hashToken } = require('../src/auth');

const repo = createRepo(openDb(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hopcab.db')));
const [cmd, name] = process.argv.slice(2);

if (cmd === 'create' && name) {
  if (repo.findPartnerByName(name)) { console.error('Ce donneur d\'ordre existe déjà.'); process.exit(1); }
  const key = 'hpk_' + crypto.randomBytes(32).toString('base64url');
  repo.createPartner(name, hashToken(key), Date.now());
  console.log(`Donneur d'ordre créé : ${name}`);
  console.log(`Clé d'API (à transmettre en privé, elle ne sera plus affichée) :\n${key}`);
} else if (cmd === 'list') {
  const rows = repo.listPartners();
  if (!rows.length) console.log('Aucun donneur d\'ordre.');
  for (const p of rows) console.log(`${p.id}\t${p.active ? 'actif' : 'révoqué'}\t${p.name}`);
} else if (cmd === 'revoke' && name) {
  const p = repo.findPartnerByName(name);
  if (!p) { console.error('Donneur d\'ordre introuvable.'); process.exit(1); }
  repo.setPartnerActive(p.id, false);
  console.log(`Clé révoquée : ${name}`);
} else {
  console.error('Usage : npm run partner -- create "Nom" | list | revoke "Nom"');
  process.exit(1);
}
