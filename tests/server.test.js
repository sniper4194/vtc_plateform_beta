'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DEMO = '1';
const server = require('../src/server');

let base;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function api(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

test.beforeEach(() => api('POST', '/api/ride/reset'));

test("l'API chauffeur n'expose ni le prix client, ni le seuil, ni la marge", async () => {
  const { status, data } = await api('GET', '/api/ride');
  assert.equal(status, 200);
  assert.equal(data.offerCents, 3340);
  const text = JSON.stringify(data);
  for (const key of ['clientPrice', 'ttc', 'ht', 'max', 'margin', 'ceiling', '6130', '4235']) {
    assert.ok(!text.toLowerCase().includes(key.toLowerCase()), `fuite : ${key}`);
  }
});

test('accepter au prix affiché attribue la course', async () => {
  const a = await api('POST', '/api/ride/accept');
  assert.deepEqual(a.data, { result: 'accepted', priceCents: 3340 });
  const b = await api('POST', '/api/ride/accept');
  assert.equal(b.status, 409);
});

test('enchère acceptée : le chauffeur touche son prix', async () => {
  const r = await api('POST', '/api/ride/bid', { amount: '38,50' });
  assert.deepEqual(r.data, { result: 'accepted', priceCents: 3850 });
  assert.equal((await api('GET', '/api/ride')).data.status, 'assigned');
});

test("enchère refusée : aucune information sur le seuil, la course reste ouverte", async () => {
  const r = await api('POST', '/api/ride/bid', { amount: '45' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { result: 'refused' });
  assert.equal((await api('GET', '/api/ride')).data.status, 'open');
});

test('montant inférieur au prix affiché : pas une enchère', async () => {
  const r = await api('POST', '/api/ride/bid', { amount: '30' });
  assert.deepEqual(r.data, { result: 'not_a_bid', offerCents: 3340 });
});

test('montant invalide : 400', async () => {
  for (const amount of ['abc', '', '-3', '3,456', 12, null]) {
    const r = await api('POST', '/api/ride/bid', { amount });
    assert.equal(r.status, 400, String(amount));
  }
});

test('route inconnue : 404', async () => {
  const r = await api('GET', '/api/inconnu');
  assert.equal(r.status, 404);
});
