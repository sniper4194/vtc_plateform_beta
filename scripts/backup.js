'use strict';
// Sauvegarde manuelle : npm run backup   (DB_PATH et BACKUP_DIR peuvent être définis)
const path = require('node:path');
const { openDb } = require('../src/db');
const { backupDb } = require('../src/backup');

const root = path.join(__dirname, '..');
const db = openDb(process.env.DB_PATH || path.join(root, 'data', 'hopcab.db'));
console.log('Sauvegarde créée :', backupDb(db, process.env.BACKUP_DIR || path.join(root, 'data', 'backups')));
