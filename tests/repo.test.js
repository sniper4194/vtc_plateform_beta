'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createRepo } = require('../src/repo');
const auction = require('../src/auction');

const RIDE = { id: 'r1', pickup: 'A', destination: 'B', distanceKm: 10, durationMin: 20, passengers: 2, departureAt: 1000000, clientPriceTtcCents: 6130 };
const DRIVER = { email: 'a@b.fr', passwordHash: 'h', name: 'Ali', phone: '0612345678', vtcCardNumber: 'VTC1', status: 'approved' };

test('les données survivent à la fermeture de la base', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hopcab-')), 'test.db');
  let db = openDb(file);
  let repo = createRepo(db);
  const d1 = repo.createDriver(DRIVER, 1);
  const d2 = repo.createDriver({ ...DRIVER, email: 'c@d.fr', name: 'Bob' }, 1);
  repo.insertRide(RIDE, 1);
  repo.transaction(() => {
    const ride = repo.getRide('r1');
    auction.placeBid(ride, d1, 4100, 100, 5000);
    auction.placeBid(ride, d2, 3800, 200, 5000);
    repo.saveRide(ride);
  });
  db.close();

  db = openDb(file);
  repo = createRepo(db);
  const ride = repo.getRide('r1');
  assert.equal(ride.bids.length, 2);
  assert.equal(ride.closesAt, 5100);
  // la clôture après redémarrage attribue à la plus basse enchère
  assert.deepEqual(repo.dueRideIds(5100), ['r1']);
  repo.transaction(() => {
    const r = repo.getRide('r1');
    assert.equal(auction.resolveIfDue(r, 5100), true);
    repo.saveRide(r);
  });
  const done = repo.getRide('r1');
  assert.equal(done.status, 'assigned');
  assert.equal(done.winnerId, d2);
  assert.equal(done.paidCents, 3800);
  db.close();
});

test('e-mail unique, session valide puis expirée, suspension coupe les sessions', () => {
  const repo = createRepo(openDb(':memory:'));
  const id = repo.createDriver(DRIVER, 1);
  assert.throws(() => repo.createDriver(DRIVER, 2));
  repo.createSession('hash1', id, 0, 1000);
  assert.equal(repo.driverForSession('hash1', 500).id, id);
  assert.equal(repo.driverForSession('hash1', 1000), null);
  repo.createSession('hash2', id, 0, 9999);
  repo.setDriverStatus(id, 'suspended');
  assert.equal(repo.driverForSession('hash2', 10), null);
});

test('une transaction échouée annule tout', () => {
  const repo = createRepo(openDb(':memory:'));
  assert.throws(() => repo.transaction(() => { repo.createDriver(DRIVER, 1); throw new Error('boom'); }));
  assert.equal(repo.findDriverByEmail('a@b.fr'), null);
});

test('le nombre de propositions utilisées survit à la fermeture de la base', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hopcab-')), 'attempts.db');
  let db = openDb(file);
  let repo = createRepo(db);
  const d = repo.createDriver(DRIVER, 1);
  repo.insertRide(RIDE, 1);
  repo.transaction(() => {
    const ride = repo.getRide('r1');
    auction.placeBid(ride, d, 9000, 10, 5000, 3);
    auction.placeBid(ride, d, 9000, 20, 5000, 3);
    repo.saveRide(ride);
  });
  db.close();
  db = openDb(file);
  repo = createRepo(db);
  assert.equal(auction.viewFor(repo.getRide('r1'), d, 30, 3).attemptsLeft, 1);
  db.close();
});
