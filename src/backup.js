'use strict';
// Sauvegarde de la base SQLite (copie cohérente, même pendant que le serveur tourne).

const fs = require('node:fs');
const path = require('node:path');

const NAME = /^hopcab-\d{8}-\d{6}\.db$/;

function backupFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => NAME.test(f)).sort();
}

// Crée hopcab-AAAAMMJJ-HHMMSS.db dans dir et ne garde que les `keep` plus récentes.
function backupDb(db, dir, now = new Date(), keep = 7) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-');
  const file = path.join(dir, `hopcab-${stamp}.db`);
  db.prepare('VACUUM INTO ?').run(file);
  const files = backupFiles(dir);
  while (files.length > keep) fs.unlinkSync(path.join(dir, files.shift()));
  return file;
}

// Âge de la sauvegarde la plus récente (null s'il n'y en a aucune).
function latestAgeMs(dir, now = Date.now()) {
  const files = backupFiles(dir);
  if (!files.length) return null;
  return Math.max(0, now - fs.statSync(path.join(dir, files[files.length - 1])).mtimeMs);
}

module.exports = { backupDb, latestAgeMs, backupFiles };
