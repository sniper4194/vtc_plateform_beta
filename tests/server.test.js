'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/server');

const server = createServer({ demo: true, windowMs: 200, log: () => {} });
let base;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => api('POST', '/api/ride/reset'));

async function api(method, url, body, driver) {
  const headers = {};
  if (driver) headers['X-Driver-Id'] = driver;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('un identifiant de chauffeur est obligatoire', async () => {
  assert.equal((await api('GET', '/api/ride')).status, 400);
  assert.equal((await api('GET', '/api/ride', null, 'a b!')).status, 400);
});

test("l'API chauffeur n'expose ni le prix client, ni le seuil, ni la marge", async () => {
  const { status, data } = await api('GET', '/api/ride', null, 'ali');
  assert.equal(status, 200);
  assert.equal(data.offerCents, 3340);
  const text = JSON.stringify(data).toLowerCase();
  for (const key of ['clientprice', 'ttc', 'margin', 'ceiling', 'maxcents', '6130', '4235']) {
    assert.ok(!text.includes(key), `fuite : ${key}`);
  }
});

test('accepter au prix affiché : le premier gagne, le second est refusé', async () => {
  const a = await api('POST', '/api/ride/accept', null, 'ali');
  assert.deepEqual(a.data, { result: 'accepted', priceCents: 3340 });
  assert.equal((await api('POST', '/api/ride/accept', null, 'bob')).status, 409);
});

test('deux chauffeurs enchérissent : le plus bas gagne à la clôture de la fenêtre', async () => {
  const a = await api('POST', '/api/ride/bid', { amount: '41,00' }, 'ali');
  assert.equal(a.data.result, 'recorded');
  const b = await api('POST', '/api/ride/bid', { amount: '38,50' }, 'bob');
  assert.equal(b.data.result, 'recorded');
  assert.equal((await api('GET', '/api/ride', null, 'bob')).data.state, 'bid_pending');
  await sleep(350);
  const vb = (await api('GET', '/api/ride', null, 'bob')).data;
  assert.equal(vb.state, 'won');
  assert.equal(vb.priceCents, 3850);
  assert.equal((await api('GET', '/api/ride', null, 'ali')).data.state, 'lost');
  assert.equal((await api('GET', '/api/ride', null, 'dina')).data.state, 'taken');
});

test("enchère refusée : aucune information sur le seuil, rien n'est enregistré", async () => {
  const r = await api('POST', '/api/ride/bid', { amount: '45' }, 'ali');
  assert.deepEqual(r.data, { result: 'refused' });
  assert.equal((await api('GET', '/api/ride', null, 'ali')).data.state, 'open');
});

test('montant inférieur au prix affiché : pas une enchère', async () => {
  const r = await api('POST', '/api/ride/bid', { amount: '30' }, 'ali');
  assert.deepEqual(r.data, { result: 'not_a_bid', offerCents: 3340 });
});

test('montant invalide : 400', async () => {
  for (const amount of ['abc', '', '-3', '3,456', 12, null]) {
    assert.equal((await api('POST', '/api/ride/bid', { amount }, 'ali')).status, 400, String(amount));
  }
});

test('la vue de démonstration liste les enchères et la marge', async () => {
  await api('POST', '/api/ride/bid', { amount: '40' }, 'ali');
  const s = (await api('GET', '/api/demo/state')).data;
  assert.equal(s.bids.length, 1);
  assert.equal(s.bids[0].driverId, 'ali');
  assert.ok(s.bids[0].marginPercent > 24);
});

test('route inconnue : 404', async () => {
  assert.equal((await api('GET', '/api/inconnu', null, 'ali')).status, 404);
});
