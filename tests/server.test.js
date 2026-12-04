'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/server');

function start(opts) {
  const server = createServer({ windowMs: 200, log: () => {}, ...opts });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

// Petit client avec son pot de cookies : un client = un navigateur.
function client(base) {
  let cookie = '';
  return async function api(method, url, body, headers = {}) {
    const h = { ...headers };
    if (method === 'POST') h['Content-Type'] = 'application/json';
    if (cookie) h.Cookie = cookie;
    const res = await fetch(base + url, { method, headers: h, body: method === 'POST' ? JSON.stringify(body || {}) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    res.cookie = set;
    res.data = await res.json();
    return res;
  };
}

let n = 0;
const signup = (api, name) =>
  api('POST', '/api/auth/register', { email: `${name}${n++}@example.com`, password: 'mot-de-passe-solide', name, phone: '0612345678', vtcCardNumber: 'VTC-1234' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('inscription : cookie HttpOnly, compte validé en démo, /me fonctionne', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    const r = await signup(api, 'Ali');
    assert.equal(r.status, 201);
    assert.equal(r.data.driver.status, 'approved');
    assert.ok(/HttpOnly/.test(r.cookie) && /SameSite=Strict/.test(r.cookie));
    assert.ok(!JSON.stringify(r.data).includes('password'));
    assert.equal((await api('GET', '/api/auth/me')).data.driver.name, 'Ali');
  } finally { server.close(); }
});

test('hors démo : compte en attente, pas de course tant que non validé', async () => {
  const { server, base } = await start({ demo: false });
  try {
    const api = client(base);
    const r = await signup(api, 'Bob');
    assert.equal(r.data.driver.status, 'pending');
    const ride = await api('GET', '/api/ride');
    assert.equal(ride.status, 403);
    assert.equal(ride.data.error, 'account_pending');
    server.repo.setDriverStatus(r.data.driver.id, 'approved');
    const ok = await api('GET', '/api/ride');
    assert.equal(ok.status, 200);
    assert.equal(ok.data.state, 'none'); // aucune course importée
  } finally { server.close(); }
});

test('connexion : mauvais mot de passe, e-mail inconnu, blocage après 5 échecs', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    const email = (await signup(api, 'Chloe')).data.driver.email;
    await api('POST', '/api/auth/logout');
    assert.equal((await api('GET', '/api/auth/me')).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { email, password: 'mauvais-mot-de-passe' })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { email: 'inconnu@example.com', password: 'mauvais-mot-de-passe' })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { email, password: 'mot-de-passe-solide' })).status, 200);
    for (let i = 0; i < 5; i++) await api('POST', '/api/auth/login', { email, password: 'mauvais-mot-de-passe' });
    assert.equal((await api('POST', '/api/auth/login', { email, password: 'mot-de-passe-solide' })).status, 429);
  } finally { server.close(); }
});

test('inscription : e-mail déjà pris, champs invalides', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    const body = { email: 'dup@example.com', password: 'mot-de-passe-solide', name: 'Dina', phone: '0612345678', vtcCardNumber: 'VTC-1' };
    assert.equal((await api('POST', '/api/auth/register', body)).status, 201);
    assert.equal((await client(base)('POST', '/api/auth/register', { ...body, email: 'DUP@example.com' })).status, 409);
    assert.equal((await client(base)('POST', '/api/auth/register', { ...body, email: 'x@example.com', password: 'court' })).data.error, 'invalid_password');
  } finally { server.close(); }
});

test('protections : course sans session, JSON obligatoire, origine étrangère', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const anon = client(base);
    assert.equal((await anon('GET', '/api/ride')).status, 401);
    assert.equal((await anon('POST', '/api/ride/accept')).status, 401);
    const raw = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
    assert.equal(raw.status, 415);
    const evil = await anon('POST', '/api/auth/logout', {}, { Origin: 'https://evil.example' });
    assert.equal(evil.status, 403);
  } finally { server.close(); }
});

test("l'API chauffeur n'expose ni le prix client, ni le seuil, ni la marge", async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    await signup(api, 'Ali');
    const { data } = await api('GET', '/api/ride');
    assert.equal(data.offerCents, 3340);
    const text = JSON.stringify(data).toLowerCase();
    for (const key of ['clientprice', 'ttc', 'margin', 'ceiling', 'maxcents', '6130', '4235']) assert.ok(!text.includes(key), `fuite : ${key}`);
  } finally { server.close(); }
});

test('accepter au prix affiché : le premier gagne, le second est refusé', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base), bob = client(base);
    await signup(ali, 'Ali'); await signup(bob, 'Bob');
    assert.deepEqual((await ali('POST', '/api/ride/accept')).data, { result: 'accepted', priceCents: 3340 });
    assert.equal((await bob('POST', '/api/ride/accept')).status, 409);
  } finally { server.close(); }
});

test('deux chauffeurs enchérissent : le plus bas gagne à la clôture', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base), bob = client(base), dina = client(base);
    await signup(ali, 'Ali'); await signup(bob, 'Bob'); await signup(dina, 'Dina');
    assert.equal((await ali('POST', '/api/ride/bid', { amount: '41,00' })).data.result, 'recorded');
    assert.equal((await bob('POST', '/api/ride/bid', { amount: '38,50' })).data.result, 'recorded');
    assert.equal((await bob('GET', '/api/ride')).data.state, 'bid_pending');
    await sleep(350);
    const vb = (await bob('GET', '/api/ride')).data;
    assert.equal(vb.state, 'won');
    assert.equal(vb.priceCents, 3850);
    assert.equal((await ali('GET', '/api/ride')).data.state, 'lost');
    assert.equal((await dina('GET', '/api/ride')).data.state, 'taken');
  } finally { server.close(); }
});

test('enchère refusée, trop basse ou invalide', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    await signup(api, 'Ali');
    assert.deepEqual((await api('POST', '/api/ride/bid', { amount: '45' })).data, { result: 'refused' });
    assert.deepEqual((await api('POST', '/api/ride/bid', { amount: '30' })).data, { result: 'not_a_bid', offerCents: 3340 });
    for (const amount of ['abc', '', '-3', '3,456', 12, null]) assert.equal((await api('POST', '/api/ride/bid', { amount })).status, 400, String(amount));
    assert.equal((await api('GET', '/api/ride')).data.state, 'open');
  } finally { server.close(); }
});

test('les enchères sont conservées en base : la clôture se fait même sans requête', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base);
    await signup(ali, 'Ali');
    await ali('POST', '/api/ride/bid', { amount: '40' });
    await sleep(300);
    server.sweep();
    const ride = server.repo.getRide(server.repo.currentRideId());
    assert.equal(ride.status, 'assigned');
    assert.equal(ride.paidCents, 4000);
  } finally { server.close(); }
});

test('la vue de démonstration liste les enchères avec le nom du chauffeur', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    await signup(api, 'Ali');
    await api('POST', '/api/ride/bid', { amount: '40' });
    const s = (await api('GET', '/api/demo/state')).data;
    assert.equal(s.bids[0].driverId, 'Ali');
    assert.ok(s.bids[0].marginPercent > 24);
  } finally { server.close(); }
});

test('hors démo : pas de page de coulisses ni de remise à zéro', async () => {
  const { server, base } = await start({ demo: false });
  try {
    const api = client(base);
    assert.equal((await api('GET', '/api/demo/state')).status, 404);
    assert.notEqual((await api('POST', '/api/ride/reset')).status, 200);
  } finally { server.close(); }
});
