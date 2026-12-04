'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/app');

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
    const ride = await api('GET', '/api/rides');
    assert.equal(ride.status, 403);
    assert.equal(ride.data.error, 'account_pending');
    server.repo.setDriverStatus(r.data.driver.id, 'approved');
    const ok = await api('GET', '/api/rides');
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data.rides, []); // aucune course importée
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
    assert.equal((await anon('GET', '/api/rides/ride-demo-1')).status, 401);
    assert.equal((await anon('POST', '/api/rides/ride-demo-1/accept')).status, 401);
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
    const { data } = await api('GET', '/api/rides/ride-demo-1');
    assert.equal(data.offerCents, 3340);
    const text = JSON.stringify(Object.keys(data)).toLowerCase();
    for (const key of ['clientprice', 'ttc', 'margin', 'ceiling', 'maxcents']) assert.ok(!text.includes(key), `fuite : ${key}`);
    // aucune valeur ne doit valoir le prix client ou le seuil (comparaison exacte : un horodatage peut contenir « 6130 »)
    assert.ok(!Object.values(data).some((v) => v === 6130 || v === 4235), 'fuite : montant interne');
  } finally { server.close(); }
});

test('accepter au prix affiché : le premier gagne, le second est refusé', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base), bob = client(base);
    await signup(ali, 'Ali'); await signup(bob, 'Bob');
    assert.deepEqual((await ali('POST', '/api/rides/ride-demo-1/accept')).data, { result: 'accepted', priceCents: 3340 });
    assert.equal((await bob('POST', '/api/rides/ride-demo-1/accept')).status, 409);
  } finally { server.close(); }
});

test('deux chauffeurs enchérissent : le plus bas gagne à la clôture', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base), bob = client(base), dina = client(base);
    await signup(ali, 'Ali'); await signup(bob, 'Bob'); await signup(dina, 'Dina');
    assert.equal((await ali('POST', '/api/rides/ride-demo-1/bid', { amount: '41,00' })).data.result, 'recorded');
    assert.equal((await bob('POST', '/api/rides/ride-demo-1/bid', { amount: '38,50' })).data.result, 'recorded');
    assert.equal((await bob('GET', '/api/rides/ride-demo-1')).data.state, 'bid_pending');
    await sleep(350);
    const vb = (await bob('GET', '/api/rides/ride-demo-1')).data;
    assert.equal(vb.state, 'won');
    assert.equal(vb.priceCents, 3850);
    assert.equal((await ali('GET', '/api/rides/ride-demo-1')).data.state, 'lost');
    assert.equal((await dina('GET', '/api/rides/ride-demo-1')).data.state, 'taken');
  } finally { server.close(); }
});

test('enchère refusée, trop basse ou invalide', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    await signup(api, 'Ali');
    assert.deepEqual((await api('POST', '/api/rides/ride-demo-1/bid', { amount: '45' })).data, { result: 'refused', attemptsLeft: 2 });
    assert.deepEqual((await api('POST', '/api/rides/ride-demo-1/bid', { amount: '30' })).data, { result: 'not_a_bid', offerCents: 3340 });
    for (const amount of ['abc', '', '-3', '3,456', 12, null]) assert.equal((await api('POST', '/api/rides/ride-demo-1/bid', { amount })).status, 400, String(amount));
    assert.equal((await api('GET', '/api/rides/ride-demo-1')).data.state, 'open');
  } finally { server.close(); }
});

test('les enchères sont conservées en base : la clôture se fait même sans requête', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base);
    await signup(ali, 'Ali');
    await ali('POST', '/api/rides/ride-demo-1/bid', { amount: '40' });
    await sleep(300);
    server.sweep();
    const ride = server.repo.getRide('ride-demo-1');
    assert.equal(ride.status, 'assigned');
    assert.equal(ride.paidCents, 4000);
  } finally { server.close(); }
});

test('la vue de démonstration liste les enchères avec le nom du chauffeur', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const api = client(base);
    await signup(api, 'Ali');
    await api('POST', '/api/rides/ride-demo-1/bid', { amount: '40' });
    const s = (await api('GET', '/api/demo/state')).data;
    const r = s.rides.find((x) => x.id === 'ride-demo-1');
    assert.equal(r.bids[0].driverId, 'Ali');
    assert.ok(r.bids[0].marginPercent > 24);
  } finally { server.close(); }
});

test('hors démo : pas de page de coulisses ni de remise à zéro', async () => {
  const { server, base } = await start({ demo: false });
  try {
    const api = client(base);
    assert.equal((await api('GET', '/api/demo/state')).status, 404);
    assert.notEqual((await api('POST', '/api/demo/reset')).status, 200);
  } finally { server.close(); }
});

// ---------- Courses importées par un donneur d'ordre ----------
const crypto = require('node:crypto');
const authLib = require('../src/auth');

function partnerFixture(server) {
  const key = 'hpk_' + crypto.randomBytes(16).toString('base64url');
  server.repo.createPartner('Hôtel Test', authLib.hashToken(key), Date.now());
  return key;
}
const inHours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const ride = (id, extra = {}) => ({ externalId: id, pickup: 'Place Vendôme, Paris 1er', destination: 'Gare du Nord, Paris 10e', distanceKm: 5, durationMin: 20, passengers: 2, departureAt: inHours(5), clientPriceTtc: 30, ...extra });

test("API partenaire : clé obligatoire, import idempotent, rejet des courses invalides", async () => {
  const { server, base } = await start({ demo: false });
  try {
    const key = partnerFixture(server);
    const api = client(base);
    const auth = { Authorization: `Bearer ${key}` };
    assert.equal((await api('POST', '/api/partner/rides', ride('A1'))).status, 401);
    assert.equal((await api('POST', '/api/partner/rides', ride('A1'), { Authorization: 'Bearer mauvaise' })).status, 401);
    const r1 = await api('POST', '/api/partner/rides', { rides: [ride('A1'), ride('A2', { clientPriceTtc: 'x' })] }, auth);
    assert.deepEqual(r1.data.results.map((r) => r.status), ['created', 'invalid']);
    const r2 = await api('POST', '/api/partner/rides', ride('A1'), auth);
    assert.equal(r2.data.results[0].status, 'duplicate');
    assert.equal((await api('POST', '/api/partner/rides', { rides: [] }, auth)).status, 400);
  } finally { server.close(); }
});

test('liste de courses : un chauffeur voit les courses ouvertes, annulées retirées', async () => {
  const { server, base } = await start({ demo: false, autoApprove: true });
  try {
    const key = partnerFixture(server);
    const auth = { Authorization: `Bearer ${key}` };
    const partner = client(base);
    await partner('POST', '/api/partner/rides', { rides: [ride('B1', { departureAt: inHours(3) }), ride('B2', { departureAt: inHours(2) })] }, auth);
    const ali = client(base);
    await signup(ali, 'Ali');
    const list = (await ali('GET', '/api/rides')).data.rides;
    assert.equal(list.length, 2);
    assert.ok(list[0].departureAt < list[1].departureAt, 'triées par heure de départ');
    assert.equal(list[0].offerCents, 1640); // 30 € TTC -> 27,27 € HT -> 60 % = 16,36 -> 16,40
    assert.ok(!JSON.stringify(list).toLowerCase().includes('ttc'));
    const cancelled = await partner('POST', '/api/partner/rides/cancel', { externalId: 'B2' }, auth);
    assert.equal(cancelled.data.status, 'cancelled');
    assert.equal((await ali('GET', '/api/rides')).data.rides.length, 1);
    assert.equal((await ali('GET', `/api/rides/${list[0].id}`)).data.state, 'cancelled');
  } finally { server.close(); }
});

test('liste de courses : une course attribuée disparaît pour les autres chauffeurs', async () => {
  const { server, base } = await start({ demo: false, autoApprove: true });
  try {
    const key = partnerFixture(server);
    await client(base)('POST', '/api/partner/rides', ride('C1'), { Authorization: `Bearer ${key}` });
    const ali = client(base), bob = client(base);
    await signup(ali, 'Ali'); await signup(bob, 'Bob');
    const id = (await ali('GET', '/api/rides')).data.rides[0].id;
    assert.equal((await ali('POST', `/api/rides/${id}/accept`)).status, 200);
    const mine = (await ali('GET', '/api/rides')).data.rides;
    assert.equal(mine[0].state, 'won');
    assert.equal((await bob('GET', '/api/rides')).data.rides.length, 0);
    const seen = (await bob('GET', `/api/rides/${id}`)).data;
    assert.deepEqual(Object.keys(seen).sort(), ['demo', 'id', 'state']); // aucun détail d'une course attribuée à un autre
    assert.equal(seen.state, 'taken');
    assert.equal((await bob('POST', `/api/rides/${id}/accept`)).status, 409);
  } finally { server.close(); }
});

test('course dont le départ est dépassé sans enchère : retirée de la liste', async () => {
  const { server, base } = await start({ demo: false, autoApprove: true });
  try {
    const ali = client(base);
    await signup(ali, 'Ali');
    server.repo.insertRide({ id: 'old', pickup: 'A', destination: 'B', distanceKm: 1, durationMin: 1, passengers: 1, departureAt: Date.now() - 1000, clientPriceTtcCents: 3000 }, Date.now());
    assert.equal((await ali('GET', '/api/rides')).data.rides.length, 0);
    server.sweep();
    assert.equal(server.repo.getRide('old').status, 'cancelled');
  } finally { server.close(); }
});

test('plusieurs courses : les enchères sont indépendantes', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base);
    await signup(ali, 'Ali');
    const list = (await ali('GET', '/api/rides')).data.rides;
    assert.equal(list.length, 3);
    await ali('POST', '/api/rides/ride-demo-2/bid', { amount: '30' });
    const after = (await ali('GET', '/api/rides')).data.rides;
    assert.equal(after.find((r) => r.id === 'ride-demo-2').state, 'bid_pending');
    assert.equal(after.find((r) => r.id === 'ride-demo-1').state, 'open');
  } finally { server.close(); }
});

test('limite de propositions : 3 par course et par chauffeur, 429 ensuite', async () => {
  const { server, base } = await start({ demo: true });
  try {
    const ali = client(base), bob = client(base);
    await signup(ali, 'Ali'); await signup(bob, 'Bob');
    const bid = (c, id, amount) => c('POST', `/api/rides/${id}/bid`, { amount });
    assert.equal((await bid(ali, 'ride-demo-1', '50')).data.attemptsLeft, 2);
    assert.equal((await bid(ali, 'ride-demo-1', '48')).data.attemptsLeft, 1);
    assert.equal((await bid(ali, 'ride-demo-1', '46')).data.attemptsLeft, 0);
    const blocked = await bid(ali, 'ride-demo-1', '40');
    assert.equal(blocked.status, 429);
    assert.deepEqual(blocked.data, { error: 'too_many_bids', attemptsLeft: 0 });
    // le refus et le blocage ne disent rien du seuil : même réponse que pour un montant valide
    assert.equal((await bid(ali, 'ride-demo-1', '99')).status, 429);
    // un montant trop bas n'est pas une proposition : il ne compte pas, même une fois la limite atteinte
    assert.equal((await bid(ali, 'ride-demo-1', '30')).data.result, 'not_a_bid');
    // la vue indique les propositions restantes
    assert.equal((await ali('GET', '/api/rides/ride-demo-1')).data.attemptsLeft, 0);
    // la limite est propre à chaque course et à chaque chauffeur
    assert.equal((await ali('GET', '/api/rides/ride-demo-2')).data.attemptsLeft, 3);
    assert.equal((await bob('GET', '/api/rides/ride-demo-1')).data.attemptsLeft, 3);
    assert.equal((await bid(bob, 'ride-demo-1', '40')).data.result, 'recorded');
    // accepter le prix affiché reste toujours possible
    assert.equal((await ali('POST', '/api/rides/ride-demo-2/accept')).status, 200);
  } finally { server.close(); }
});

test('limite de propositions configurable', async () => {
  const { server, base } = await start({ demo: true, maxBidAttempts: 1 });
  try {
    const ali = client(base);
    await signup(ali, 'Ali');
    assert.equal((await ali('POST', '/api/rides/ride-demo-1/bid', { amount: '50' })).data.attemptsLeft, 0);
    assert.equal((await ali('POST', '/api/rides/ride-demo-1/bid', { amount: '40' })).status, 429);
  } finally { server.close(); }
});
