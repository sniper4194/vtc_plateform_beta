'use strict';
// Point d'entrée : démarre toujours le serveur (l'hébergeur charge ce fichier
// via un wrapper, un test « require.main === module » y empêcherait le démarrage).
const path = require('node:path');
const { createServer } = require('./app');
const { openDb } = require('./db');

const demo = process.env.DEMO === '1';
const windowSec = Number(process.env.BID_WINDOW_SEC) || 60;
const port = Number(process.env.PORT) || 3000;
const dbFile = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hopcab.db');
createServer({
  db: openDb(dbFile),
  demo,
  autoApprove: process.env.AUTO_APPROVE === '1' || demo,
  windowMs: windowSec * 1000,
  maxBidAttempts: Number(process.env.BID_MAX_ATTEMPTS) || undefined,
  secureCookies: process.env.COOKIE_SECURE === '1',
  adminToken: process.env.ADMIN_TOKEN || null,
  trustProxy: process.env.TRUST_PROXY === '1',
  backupDir: process.env.BACKUP_DIR || null,
}).listen(port, () => {
  console.log(`Hopcab : http://localhost:${port} (fenêtre d'enchères : ${windowSec} s, base : ${dbFile})`);
  if (demo) console.log(`Mode démo : http://localhost:${port}/admin`);
  if (process.env.ADMIN_TOKEN) console.log(`Back-office : http://localhost:${port}/gestion`);
});
