'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv } = require('../src/csv');
const imp = require('../src/importer');
const auth = require('../src/auth');
const { openDb } = require('../src/db');
const { createRepo } = require('../src/repo');

const NOW = Date.parse('2026-12-04T10:00:00Z');
const GOOD = {
  externalId: 'CMD-001',
  pickup: 'Gare de Lyon, Paris 12e',
  destination: 'Aéroport Roissy-CDG, Terminal 2',
  distanceKm: 34,
  durationMin: 42,
  passengers: 3,
  departureAt: '2026-12-05T14:30:00+01:00',
  clientPriceTtc: 61.3,
};

test('une course valide est lue en centimes et en heure UTC', () => {
  const v = imp.validateRide(GOOD, NOW);
  assert.equal(v.value.clientPriceTtcCents, 6130);
  assert.equal(v.value.departureAt, Date.parse('2026-12-05T13:30:00Z'));
});

test('formats acceptés : prix « 61,30 », date française en heure de Paris', () => {
  const v = imp.validateRide({ ...GOOD, clientPriceTtc: '61,30', departureAt: '05/12/2026 14:30', distanceKm: '34,4' }, NOW);
  assert.equal(v.value.clientPriceTtcCents, 6130);
  assert.equal(v.value.departureAt, Date.parse('2026-12-05T13:30:00Z'));
  assert.equal(v.value.distanceKm, 34);
  // heure d'été
  assert.equal(imp.parseDeparture('05/07/2027 14:30'), Date.parse('2027-07-05T12:30:00Z'));
});

test('chaque champ invalide est signalé', () => {
  const bad = (patch) => imp.validateRide({ ...GOOD, ...patch }, NOW).error;
  assert.equal(bad({ externalId: 'a b' }), 'invalid_external_id');
  assert.equal(bad({ pickup: '' }), 'invalid_pickup');
  assert.equal(bad({ destination: 'x' }), 'invalid_destination');
  assert.equal(bad({ distanceKm: 0 }), 'invalid_distance');
  assert.equal(bad({ durationMin: 'abc' }), 'invalid_duration');
  assert.equal(bad({ passengers: 0 }), 'invalid_passengers');
  assert.equal(bad({ passengers: 2.5 }), 'invalid_passengers');
  assert.equal(bad({ departureAt: 'demain' }), 'invalid_departure');
  assert.equal(bad({ departureAt: '2026-12-05T14:30:00' }), 'invalid_departure'); // sans fuseau
  assert.equal(bad({ departureAt: '2026-12-03T14:30:00Z' }), 'departure_in_past');
  assert.equal(bad({ departureAt: '2030-12-03T14:30:00Z' }), 'departure_too_far');
  assert.equal(bad({ clientPriceTtc: -5 }), 'invalid_price');
  assert.equal(bad({ clientPriceTtc: 61.345 }), 'invalid_price');
  assert.equal(bad({ clientPriceTtc: 'gratuit' }), 'invalid_price');
  assert.equal(bad({ clientPriceTtc: 999999 }), 'invalid_price');
  assert.equal(imp.validateRide(null, NOW).error, 'invalid_external_id');
});

test('CSV : séparateur point-virgule, guillemets, BOM, lignes vides', () => {
  const rows = parseCsv('﻿externalId;pickup;clientPriceTtc\r\nA1;"Rue de la Paix; Paris";61,30\r\n\r\nA2;"Avenue ""Foch""";48,50\r\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].pickup, 'Rue de la Paix; Paris');
  assert.equal(rows[1].pickup, 'Avenue "Foch"');
  assert.equal(rows[1].clientPriceTtc, '48,50');
  assert.deepEqual(parseCsv('a,b\n1,2'), [{ a: '1', b: '2' }]);
  assert.deepEqual(parseCsv(''), []);
});

test('import : créée, puis « déjà connue » au deuxième envoi, invalide signalée', () => {
  const repo = createRepo(openDb(':memory:'));
  const pid = repo.createPartner('Hôtel Test', auth.hashToken('cle'), NOW);
  const partner = { id: pid };
  const r1 = imp.importRides(repo, partner, [GOOD, { ...GOOD, externalId: 'CMD-002', clientPriceTtc: 'x' }], NOW);
  assert.deepEqual(r1.map((r) => r.status), ['created', 'invalid']);
  assert.equal(r1[1].error, 'invalid_price');
  const r2 = imp.importRides(repo, partner, [GOOD], NOW);
  assert.equal(r2[0].status, 'duplicate');
  const ride = repo.getRide(r1[0].id);
  assert.equal(ride.clientPriceTtcCents, 6130);
  assert.equal(ride.partnerId, pid);
  // un autre donneur d'ordre peut réutiliser le même identifiant
  const other = repo.createPartner('Autre', auth.hashToken('cle2'), NOW);
  assert.equal(imp.importRides(repo, { id: other }, [GOOD], NOW)[0].status, 'created');
});

test('annulation : possible tant que la course n\'est pas attribuée', () => {
  const repo = createRepo(openDb(':memory:'));
  const partner = { id: repo.createPartner('P', auth.hashToken('k'), NOW) };
  const [r] = imp.importRides(repo, partner, [GOOD], NOW);
  assert.equal(imp.cancelRide(repo, partner, 'inconnue').status, 'not_found');
  assert.equal(imp.cancelRide(repo, partner, 'CMD-001').status, 'cancelled');
  assert.equal(imp.cancelRide(repo, partner, 'CMD-001').status, 'already_cancelled');
  assert.equal(repo.getRide(r.id).status, 'cancelled');
});
