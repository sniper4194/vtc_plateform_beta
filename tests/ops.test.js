'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/app');
const { openDb } = require('../src/db');
const { backupDb, backupFiles, latestAgeMs } = require('../src/backup');

const TOKEN = 'un-code-admin-tres-long-et-secret-123';

function start(opts) {
  const server = createServer({ log: () => {}, ...opts });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}
async function call(base, method, url, body, headers = {}) {
  const h = { ...headers };
  if (method === 'POST') h['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers: h, body: method === 'POST' ? JSON.stringify(body || {}) : undefined });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
const admin = { Authorization: `Bearer ${TOKEN}` };

test('santé : /healthz répond sans authentification', async () => {
  const { server, base } = await start({});
  try {
    const r = await call(base, 'GET', '/healthz');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, { ok: true });
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  } finally { server.close(); }
});

test('HTTPS : en-tête HSTS seulement avec COOKIE_SECURE', async () => {
  const a = await start({ secureCookies: true });
  const b = await start({});
  try {
    assert.ok((await call(a.base, 'GET', '/healthz')).headers.get('strict-transport-security'));
    assert.equal((await call(b.base, 'GET', '/healthz')).headers.get('strict-transport-security'), null);
  } finally { a.server.close(); b.server.close(); }
});

test('back-office : absent sans ADMIN_TOKEN, refuse un code court', async () => {
  const { server, base } = await start({});
  try {
    assert.equal((await call(base, 'GET', '/api/admin/drivers', null, admin)).status, 404);
    assert.equal((await call(base, 'GET', '/gestion')).status, 404);
  } finally { server.close(); }
  assert.throws(() => createServer({ adminToken: 'court' }), /24 caractères/);
});

test('back-office : code obligatoire, blocage après 10 essais', async () => {
  const { server, base } = await start({ adminToken: TOKEN });
  try {
    assert.equal((await call(base, 'GET', '/api/admin/drivers')).status, 401);
    assert.equal((await call(base, 'GET', '/api/admin/drivers', null, { Authorization: 'Bearer faux' })).status, 401);
    assert.equal((await call(base, 'GET', '/api/admin/drivers', null, admin)).status, 200);
    assert.equal((await call(base, 'GET', '/gestion')).status, 200);
    for (let i = 0; i < 10; i++) await call(base, 'GET', '/api/admin/drivers', null, { Authorization: 'Bearer faux' });
    assert.equal((await call(base, 'GET', '/api/admin/drivers', null, admin)).status, 429);
  } finally { server.close(); }
});

test("parcours complet sans ligne de commande : validation d'un chauffeur, clé d'API, import", async () => {
  const { server, base } = await start({ adminToken: TOKEN });
  try {
    // inscription : en attente
    const reg = await call(base, 'POST', '/api/auth/register', { email: 'k@example.com', password: 'mot-de-passe-solide', name: 'Karim', phone: '0612345678', vtcCardNumber: 'VTC-9' });
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    assert.equal((await call(base, 'GET', '/api/rides', null, { Cookie: cookie })).status, 403);
    // validation par le back-office
    const list = (await call(base, 'GET', '/api/admin/drivers', null, admin)).data.drivers;
    assert.equal(list[0].status, 'pending');
    assert.equal((await call(base, 'POST', `/api/admin/drivers/${list[0].id}/status`, { status: 'inconnu' }, admin)).status, 400);
    assert.equal((await call(base, 'POST', `/api/admin/drivers/${list[0].id}/status`, { status: 'approved' }, admin)).status, 200);
    assert.equal((await call(base, 'GET', '/api/rides', null, { Cookie: cookie })).status, 200);
    // donneur d'ordre : clé affichée une seule fois, API partenaire
    const p = await call(base, 'POST', '/api/admin/partners', { name: 'Hôtel Test' }, admin);
    assert.equal(p.status, 201);
    assert.match(p.data.apiKey, /^hpk_/);
    assert.equal((await call(base, 'POST', '/api/admin/partners', { name: 'Hôtel Test' }, admin)).status, 409);
    assert.ok(!JSON.stringify((await call(base, 'GET', '/api/admin/partners', null, admin)).data).includes(p.data.apiKey));
    const dep = new Date(Date.now() + 5 * 3600 * 1000).toISOString();
    const viaApi = await call(base, 'POST', '/api/partner/rides', { externalId: 'X1', pickup: 'Place Vendôme', destination: 'Gare du Nord', distanceKm: 5, durationMin: 20, passengers: 2, departureAt: dep, clientPriceTtc: 30 }, { Authorization: `Bearer ${p.data.apiKey}` });
    assert.equal(viaApi.data.results[0].status, 'created');
    // import CSV depuis le back-office
    const csv = `externalId;pickup;destination;distanceKm;durationMin;passengers;departureAt;clientPriceTtc\nX2;Place Vendôme;Gare Saint-Lazare;3;15;1;${dep};22,50\nX3;;;;;;;`;
    const imp = await call(base, 'POST', '/api/admin/rides/import', { partnerId: p.data.id, csv }, admin);
    assert.deepEqual(imp.data.results.map((r) => r.status), ['created', 'invalid']);
    const rides = (await call(base, 'GET', '/api/admin/rides', null, admin)).data.rides;
    assert.equal(rides.length, 2);
    assert.equal(rides[0].clientPriceTtcCents > 0, true);
    // révocation : la clé ne marche plus
    assert.equal((await call(base, 'POST', `/api/admin/partners/${p.data.id}/revoke`, {}, admin)).status, 200);
    assert.equal((await call(base, 'POST', '/api/partner/rides', {}, { Authorization: `Bearer ${p.data.apiKey}` })).status, 401);
    // suspension : le chauffeur est déconnecté
    await call(base, 'POST', `/api/admin/drivers/${list[0].id}/status`, { status: 'suspended' }, admin);
    assert.equal((await call(base, 'GET', '/api/auth/me', null, { Cookie: cookie })).status, 401);
  } finally { server.close(); }
});

test("derrière un proxy : la limite de connexion se fait par visiteur, pas pour tout le monde", async () => {
  const { server, base } = await start({ demo: true, trustProxy: true });
  try {
    const body = { email: 'x@example.com', password: 'mauvais-mot-de-passe' };
    for (let i = 0; i < 5; i++) await call(base, 'POST', '/api/auth/login', body, { 'X-Forwarded-For': '1.1.1.1' });
    assert.equal((await call(base, 'POST', '/api/auth/login', body, { 'X-Forwarded-For': '1.1.1.1' })).status, 429);
    assert.equal((await call(base, 'POST', '/api/auth/login', body, { 'X-Forwarded-For': '2.2.2.2' })).status, 401);
    // une adresse ajoutée par le visiteur n'échappe pas à la limite (seule la dernière entrée compte)
    assert.equal((await call(base, 'POST', '/api/auth/login', body, { 'X-Forwarded-For': '9.9.9.9, 1.1.1.1' })).status, 429);
  } finally { server.close(); }
});

test('sauvegarde : copie lisible, rotation, ancienneté', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hopcab-bak-'));
  const db = openDb(path.join(dir, 'live.db'));
  db.prepare("INSERT INTO drivers (email, password_hash, name, phone, vtc_card_number, status, created_at) VALUES ('a@b.fr', 'h', 'Ali', '0612345678', 'V1', 'approved', 1)").run();
  assert.equal(latestAgeMs(path.join(dir, 'bak')), null);
  for (let i = 0; i < 4; i++) backupDb(db, path.join(dir, 'bak'), new Date(Date.UTC(2025, 11, 1 + i, 3, 0, 0)), 3);
  const files = backupFiles(path.join(dir, 'bak'));
  assert.equal(files.length, 3);
  assert.equal(files[0], 'hopcab-20251202-030000.db'); // la plus ancienne a été supprimée
  const copy = openDb(path.join(dir, 'bak', files[2]));
  assert.equal(copy.prepare('SELECT name FROM drivers').get().name, 'Ali');
  assert.ok(latestAgeMs(path.join(dir, 'bak')) >= 0);
  copy.close(); db.close();
});

test('sauvegarde automatique au démarrage du serveur', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hopcab-auto-'));
  const { server } = await start({ backupDir: dir });
  try {
    assert.equal(backupFiles(dir).length, 1);
  } finally { server.close(); }
});

test('contact : demande enregistrée, champs contrôlés, piège anti-robot, limite', async () => {
  const db = openDb(':memory:');
  const server = createServer({ db, adminToken: 'x'.repeat(30), log() {} });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (b) => fetch(`${base}/api/contact`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(b) });
  const ok = { kind: 'partenaire', name: 'Jeanne', company: 'Agence', email: 'j@agence.fr', message: 'Bonjour, 40 courses par mois.' };
  try {
    assert.equal((await post({ ...ok, email: 'pas-un-mail' })).status, 400);
    assert.equal((await post({ ...ok, kind: 'autre' })).status, 400);
    assert.equal((await post({ ...ok, website: 'http://spam' })).status, 201);
    assert.equal(server.repo.recentContacts(10).length, 0);
    assert.equal((await post(ok)).status, 201);
    const list = await fetch(`${base}/api/admin/contacts`, { headers: { Authorization: `Bearer ${'x'.repeat(30)}` } });
    const { contacts } = await list.json();
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0].email, 'j@agence.fr');
    for (let i = 0; i < 4; i++) await post(ok);
    assert.equal((await post(ok)).status, 429);
    for (const p of ['/', '/chauffeurs', '/partenaires', '/site.css', '/site.js']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
    }
    const old = await fetch(`${base}/societes`, { redirect: 'manual' });
    assert.equal(old.status, 301);
    assert.equal(old.headers.get('location'), '/chauffeurs');
    assert.match((await fetch(`${base}/site.css`)).headers.get('content-type'), /text\/css/);
  } finally { server.close(); }
});
