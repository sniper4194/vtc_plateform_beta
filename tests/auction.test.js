'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/auction');

const SAMPLE = { id: 'r1', clientPriceTtcCents: 6130, pickup: 'A', destination: 'B', distanceKm: 1, durationMin: 1, passengers: 1, departureAt: 60000 };
const W = 60000;

test("accepter au prix affiché attribue tout de suite, les autres sont refusés", () => {
  const r = a.newRide(SAMPLE);
  assert.deepEqual(a.acceptAtOffer(r, 'ali', 0), { result: 'accepted', priceCents: 3340 });
  assert.equal(a.acceptAtOffer(r, 'bob', 1).result, 'taken');
  assert.equal(a.placeBid(r, 'bob', 3800, 2, W).result, 'taken');
});

test('la première enchère valide ouvre la fenêtre, la plus basse gagne à la clôture', () => {
  const r = a.newRide(SAMPLE);
  assert.equal(a.placeBid(r, 'ali', 4200, 0, W).result, 'recorded');
  assert.equal(r.closesAt, W);
  a.placeBid(r, 'bob', 3800, 5000, W);
  a.placeBid(r, 'chloe', 4000, 9000, W);
  assert.equal(r.closesAt, W, 'la fenêtre ne se prolonge pas');
  assert.equal(a.viewFor(r, 'bob', W - 1).state, 'bid_pending');
  const won = a.viewFor(r, 'bob', W);
  assert.equal(won.state, 'won');
  assert.equal(won.priceCents, 3800);
  assert.equal(a.viewFor(r, 'ali', W).state, 'lost');
  assert.equal(a.viewFor(r, 'dina', W).state, 'taken');
});

test('à prix égal, la proposition la plus ancienne gagne', () => {
  const r = a.newRide(SAMPLE);
  a.placeBid(r, 'ali', 3900, 0, W);
  a.placeBid(r, 'bob', 3900, 10, W);
  assert.equal(a.viewFor(r, 'bob', W).state, 'lost');
  assert.equal(a.viewFor(r, 'ali', W).state, 'won');
});

test("un chauffeur n'a qu'une enchère : la nouvelle remplace l'ancienne", () => {
  const r = a.newRide(SAMPLE);
  a.placeBid(r, 'ali', 4200, 0, W);
  a.placeBid(r, 'ali', 3700, 10, W);
  assert.equal(r.bids.length, 1);
  assert.equal(a.viewFor(r, 'ali', W).priceCents, 3700);
});

test('une enchère refusée ou trop basse ne s\'enregistre pas et n\'ouvre pas de fenêtre', () => {
  const r = a.newRide(SAMPLE);
  assert.equal(a.placeBid(r, 'ali', 5000, 0, W).result, 'refused');
  assert.equal(a.placeBid(r, 'ali', 3000, 0, W).result, 'not_a_bid');
  assert.equal(r.bids.length, 0);
  assert.equal(r.closesAt, null);
});

test("accepter le prix affiché pendant la fenêtre l'emporte sur les enchères", () => {
  const r = a.newRide(SAMPLE);
  a.placeBid(r, 'ali', 3500, 0, W);
  assert.equal(a.acceptAtOffer(r, 'bob', 1000).result, 'accepted');
  assert.equal(a.viewFor(r, 'ali', 1001).state, 'lost');
  assert.equal(a.viewFor(r, 'bob', 1001).priceCents, 3340);
});

test("la vue chauffeur n'expose pas les enchères des autres", () => {
  const r = a.newRide(SAMPLE);
  a.placeBid(r, 'ali', 3500, 0, W);
  const v = JSON.stringify(a.viewFor(r, 'bob', 10));
  assert.ok(!v.includes('3500') && !v.includes('ali'));
});

test('limite de propositions : refus et enchères comptent, un montant trop bas ne compte pas', () => {
  const r = a.newRide(SAMPLE);
  assert.equal(a.placeBid(r, 'ali', 3000, 0, W, 2).result, 'not_a_bid');
  assert.equal(a.viewFor(r, 'ali', 0, 2).attemptsLeft, 2);
  assert.equal(a.placeBid(r, 'ali', 9000, 0, W, 2).attemptsLeft, 1); // refusée
  assert.equal(a.placeBid(r, 'ali', 4000, 0, W, 2).attemptsLeft, 0); // enregistrée
  assert.equal(a.placeBid(r, 'ali', 3800, 0, W, 2).result, 'limit');
  assert.equal(r.bids[0].cents, 4000, "l'enchère enregistrée reste inchangée");
  assert.equal(a.viewFor(r, 'ali', 0, 2).attemptsLeft, 0);
  assert.equal(a.viewFor(r, 'bob', 0, 2).attemptsLeft, 2);
});
