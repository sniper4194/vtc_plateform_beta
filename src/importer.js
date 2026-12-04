'use strict';
// Import des courses des donneurs d'ordre (API partenaire ou fichier CSV).
// Les données personnelles des passagers (nom, téléphone) ne sont volontairement pas importées.

const crypto = require('node:crypto');
const pricing = require('./pricing');

const MAX_AHEAD_MS = 366 * 24 * 3600 * 1000;

function parisOffsetMs(ts) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ts / 1000) * 1000;
}

// "2026-12-05T14:30:00+01:00", "2026-12-05T13:30:00Z" ou "05/12/2026 14:30" (heure de Paris).
function parseDeparture(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  const m = /^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m.map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const t = guess - parisOffsetMs(guess - parisOffsetMs(guess));
  return Number.isFinite(t) ? t : null;
}

function parsePriceCents(v) {
  if (typeof v === 'number') {
    const c = Math.round(v * 100);
    return Number.isFinite(v) && v > 0 && Math.abs(v * 100 - c) < 1e-6 ? c : null;
  }
  return pricing.parseEuros(v);
}

function parseNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\d+([.,]\d+)?$/.test(v.trim())) return Number(v.trim().replace(',', '.'));
  return null;
}

function validateRide(item, now) {
  const b = item && typeof item === 'object' ? item : {};
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const externalId = str(b.externalId);
  const pickup = str(b.pickup);
  const destination = str(b.destination);
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(externalId)) return { error: 'invalid_external_id' };
  if (pickup.length < 3 || pickup.length > 200) return { error: 'invalid_pickup' };
  if (destination.length < 3 || destination.length > 200) return { error: 'invalid_destination' };
  const distance = parseNumber(b.distanceKm);
  if (distance === null || distance <= 0 || distance > 2000) return { error: 'invalid_distance' };
  const duration = parseNumber(b.durationMin);
  if (duration === null || duration <= 0 || duration > 3000) return { error: 'invalid_duration' };
  const passengers = parseNumber(b.passengers);
  if (passengers === null || !Number.isInteger(passengers) || passengers < 1 || passengers > 8) return { error: 'invalid_passengers' };
  const departureAt = parseDeparture(b.departureAt);
  if (departureAt === null) return { error: 'invalid_departure' };
  if (departureAt <= now) return { error: 'departure_in_past' };
  if (departureAt > now + MAX_AHEAD_MS) return { error: 'departure_too_far' };
  const cents = parsePriceCents(b.clientPriceTtc);
  if (cents === null || cents > 1000000) return { error: 'invalid_price' };
  if (pricing.startCents(cents) <= 0) return { error: 'invalid_price' };
  return {
    value: {
      externalId, pickup, destination,
      distanceKm: Math.round(distance), durationMin: Math.round(duration), passengers,
      departureAt, clientPriceTtcCents: cents,
    },
  };
}

// Importe une liste de courses : idempotent (même donneur d'ordre + même externalId = course déjà connue).
function importRides(repo, partner, items, now) {
  return items.map((item) => {
    const externalId = item && typeof item.externalId === 'string' ? item.externalId : null;
    const v = validateRide(item, now);
    if (v.error) return { externalId, status: 'invalid', error: v.error };
    return repo.transaction(() => {
      if (repo.rideIdByExternal(partner.id, v.value.externalId)) return { externalId, status: 'duplicate' };
      const id = crypto.randomUUID();
      repo.insertRide({ id, partnerId: partner.id, ...v.value }, now);
      return { externalId, status: 'created', id };
    });
  });
}

// Annulation par le donneur d'ordre : possible tant que la course n'est pas attribuée.
function cancelRide(repo, partner, externalId) {
  const found = typeof externalId === 'string' ? repo.rideIdByExternal(partner.id, externalId) : null;
  if (!found) return { status: 'not_found' };
  if (found.status === 'cancelled') return { status: 'already_cancelled' };
  return repo.cancelRide(found.id) ? { status: 'cancelled' } : { status: 'already_assigned' };
}

module.exports = { validateRide, importRides, cancelRide, parseDeparture };
