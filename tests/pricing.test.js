'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../src/pricing');

const TTC = 6130; // 61,30 € TTC

test('prix client HT, départ et seuil pour 61,30 € TTC', () => {
  assert.equal(p.htCents(TTC), 5573);
  assert.equal(p.startCents(TTC), 3340);
  assert.equal(p.maxCents(TTC), 4235);
});

test('la marge au seuil est d\'au moins 24 %', () => {
  assert.ok(p.marginPercent(TTC, p.maxCents(TTC)) >= 24);
  assert.ok(p.marginPercent(TTC, p.maxCents(TTC) + 1) < 24);
});

test('la marge au prix de départ dépasse 25 %', () => {
  assert.ok(p.marginPercent(TTC, p.startCents(TTC)) > 25);
});

test('enchère dans la limite : acceptée au prix proposé', () => {
  assert.deepEqual(p.evaluateBid(TTC, 3850), { result: 'accepted', priceCents: 3850 });
  assert.equal(p.evaluateBid(TTC, 4235).result, 'accepted');
});

test('enchère au-dessus du seuil : refusée', () => {
  assert.equal(p.evaluateBid(TTC, 4236).result, 'refused');
  assert.equal(p.evaluateBid(TTC, 9999).result, 'refused');
});

test('montant inférieur ou égal au prix de départ : pas une enchère', () => {
  assert.equal(p.evaluateBid(TTC, 3340).result, 'not_a_bid');
  assert.equal(p.evaluateBid(TTC, 100).result, 'not_a_bid');
});

test('lecture des montants saisis', () => {
  assert.equal(p.parseEuros('38,50'), 3850);
  assert.equal(p.parseEuros('38.5'), 3850);
  assert.equal(p.parseEuros(' 40 '), 4000);
  assert.equal(p.parseEuros('abc'), null);
  assert.equal(p.parseEuros('-5'), null);
  assert.equal(p.parseEuros('38,555'), null);
  assert.equal(p.parseEuros(''), null);
  assert.equal(p.parseEuros('0'), null);
  assert.equal(p.parseEuros(42), null);
});
