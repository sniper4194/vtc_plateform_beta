'use strict';
// Accès aux données. Tout est synchrone (node:sqlite) : une transaction IMMEDIATE
// protège chaque lecture-décision-écriture d'une course contre les accès simultanés.

function createRepo(db) {
  const st = {
    insertDriver: db.prepare('INSERT INTO drivers (email, password_hash, name, phone, vtc_card_number, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    driverByEmail: db.prepare('SELECT * FROM drivers WHERE email = ?'),
    driverById: db.prepare('SELECT * FROM drivers WHERE id = ?'),
    listDrivers: db.prepare('SELECT * FROM drivers ORDER BY id'),
    listDriversByStatus: db.prepare('SELECT * FROM drivers WHERE status = ? ORDER BY id'),
    setDriverStatus: db.prepare('UPDATE drivers SET status = ? WHERE id = ?'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, driver_id, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    sessionDriver: db.prepare('SELECT d.* FROM sessions s JOIN drivers d ON d.id = s.driver_id WHERE s.token_hash = ? AND s.expires_at > ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    deleteDriverSessions: db.prepare('DELETE FROM sessions WHERE driver_id = ?'),
    insertRide: db.prepare('INSERT INTO rides (id, pickup, destination, distance_km, duration_min, passengers, departure_at, client_price_ttc_cents, status, closes_at, winner_id, paid_cents, created_at, partner_id, external_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    ridesForDriver: db.prepare(`SELECT id FROM rides WHERE status != 'cancelled' AND (
      (status = 'open' AND departure_at > ?)
      OR ((winner_id = ? OR id IN (SELECT ride_id FROM bids WHERE driver_id = ?)) AND departure_at > ?)
    ) ORDER BY departure_at, rowid LIMIT 100`),
    allRideIds: db.prepare('SELECT id FROM rides ORDER BY departure_at, rowid'),
    rideIdByExternal: db.prepare('SELECT id, status FROM rides WHERE partner_id = ? AND external_id = ?'),
    cancelRide: db.prepare("UPDATE rides SET status = 'cancelled' WHERE id = ? AND status = 'open'"),
    cancelExpired: db.prepare("UPDATE rides SET status = 'cancelled' WHERE status = 'open' AND closes_at IS NULL AND departure_at <= ?"),
    insertPartner: db.prepare('INSERT INTO partners (name, api_key_hash, active, created_at) VALUES (?, ?, 1, ?)'),
    partnerByKeyHash: db.prepare('SELECT * FROM partners WHERE api_key_hash = ? AND active = 1'),
    partnerByName: db.prepare('SELECT * FROM partners WHERE name = ?'),
    partnerById: db.prepare('SELECT * FROM partners WHERE id = ?'),
    recentRideIds: db.prepare('SELECT id FROM rides ORDER BY departure_at DESC, rowid DESC LIMIT ?'),
    listPartners: db.prepare('SELECT * FROM partners ORDER BY id'),
    insertContact: db.prepare('INSERT INTO contact_requests (kind, name, company, email, phone, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    listContacts: db.prepare('SELECT * FROM contact_requests ORDER BY id DESC LIMIT ?'),
    setPartnerActive: db.prepare('UPDATE partners SET active = ? WHERE id = ?'),
    rideById: db.prepare('SELECT * FROM rides WHERE id = ?'),
    bidsByRide: db.prepare('SELECT driver_id, cents, at FROM bids WHERE ride_id = ? ORDER BY at, rowid'),
    attemptsByRide: db.prepare('SELECT driver_id, count FROM bid_attempts WHERE ride_id = ?'),
    upsertAttempt: db.prepare('INSERT INTO bid_attempts (ride_id, driver_id, count) VALUES (?, ?, ?) ON CONFLICT(ride_id, driver_id) DO UPDATE SET count = excluded.count'),
    updateRide: db.prepare('UPDATE rides SET status = ?, closes_at = ?, winner_id = ?, paid_cents = ? WHERE id = ?'),
    upsertBid: db.prepare('INSERT INTO bids (ride_id, driver_id, cents, at) VALUES (?, ?, ?, ?) ON CONFLICT(ride_id, driver_id) DO UPDATE SET cents = excluded.cents, at = excluded.at'),
    dueRides: db.prepare("SELECT id FROM rides WHERE status = 'open' AND closes_at IS NOT NULL AND closes_at <= ?"),
    deleteRide: db.prepare('DELETE FROM rides WHERE id = ?'),
  };

  function rowToRide(row) {
    if (!row) return null;
    return {
      id: row.id,
      pickup: row.pickup,
      destination: row.destination,
      distanceKm: row.distance_km,
      durationMin: row.duration_min,
      passengers: row.passengers,
      departureAt: row.departure_at,
      clientPriceTtcCents: row.client_price_ttc_cents,
      status: row.status,
      partnerId: row.partner_id,
      externalId: row.external_id,
      closesAt: row.closes_at,
      winnerId: row.winner_id,
      paidCents: row.paid_cents,
      attempts: st.attemptsByRide.all(row.id).map((a) => ({ driverId: a.driver_id, count: a.count })),
      bids: st.bidsByRide.all(row.id).map((b) => ({ driverId: b.driver_id, cents: b.cents, at: b.at })),
    };
  }

  return {
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // Chauffeurs
    createDriver(d, now) {
      const r = st.insertDriver.run(d.email, d.passwordHash, d.name, d.phone, d.vtcCardNumber, d.status, now);
      return Number(r.lastInsertRowid);
    },
    findDriverByEmail: (email) => st.driverByEmail.get(email) || null,
    getDriver: (id) => st.driverById.get(id) || null,
    listDrivers: (status) => (status ? st.listDriversByStatus.all(status) : st.listDrivers.all()),
    setDriverStatus(id, status) {
      st.setDriverStatus.run(status, id);
      if (status === 'suspended') st.deleteDriverSessions.run(id);
    },

    // Sessions
    createSession: (tokenHash, driverId, now, expiresAt) => void st.insertSession.run(tokenHash, driverId, now, expiresAt),
    driverForSession: (tokenHash, now) => st.sessionDriver.get(tokenHash, now) || null,
    deleteSession: (tokenHash) => void st.deleteSession.run(tokenHash),
    purgeSessions: (now) => void st.deleteExpiredSessions.run(now),

    // Courses
    insertRide(r, now) {
      st.insertRide.run(r.id, r.pickup, r.destination, r.distanceKm, r.durationMin, r.passengers, r.departureAt, r.clientPriceTtcCents, r.status || 'open', r.closesAt ?? null, r.winnerId ?? null, r.paidCents ?? null, now, r.partnerId ?? null, r.externalId ?? null);
    },
    ridesForDriver: (driverId, now) => st.ridesForDriver.all(now, driverId, driverId, now - 6 * 3600 * 1000).map((r) => r.id),
    allRideIds: () => st.allRideIds.all().map((r) => r.id),
    rideIdByExternal: (partnerId, externalId) => st.rideIdByExternal.get(partnerId, externalId) || null,
    cancelRide: (id) => Number(st.cancelRide.run(id).changes) > 0,
    cancelExpiredRides: (now) => void st.cancelExpired.run(now),

    // Donneurs d'ordre
    createPartner: (name, keyHash, now) => Number(st.insertPartner.run(name, keyHash, now).lastInsertRowid),
    partnerByKeyHash: (keyHash) => st.partnerByKeyHash.get(keyHash) || null,
    getPartner: (id) => st.partnerById.get(id) || null,
    recentRideIds: (limit) => st.recentRideIds.all(limit).map((r) => r.id),
    findPartnerByName: (name) => st.partnerByName.get(name) || null,
    listPartners: () => st.listPartners.all(),
    createContact: (c, now) => Number(st.insertContact.run(c.kind, c.name, c.company, c.email, c.phone, c.message, now).lastInsertRowid),
    recentContacts: (limit) => st.listContacts.all(limit),
    setPartnerActive: (id, active) => void st.setPartnerActive.run(active ? 1 : 0, id),
    getRide: (id) => rowToRide(st.rideById.get(id)),
    saveRide(ride) {
      st.updateRide.run(ride.status, ride.closesAt, ride.winnerId, ride.paidCents, ride.id);
      for (const b of ride.bids) st.upsertBid.run(ride.id, b.driverId, b.cents, b.at);
      for (const a of ride.attempts) st.upsertAttempt.run(ride.id, a.driverId, a.count);
    },
    dueRideIds: (now) => st.dueRides.all(now).map((r) => r.id),
    deleteRide: (id) => void st.deleteRide.run(id),
  };
}

module.exports = { createRepo };
