'use strict';
// Comptes chauffeurs : mots de passe (scrypt), sessions, validation, limite de tentatives.

const crypto = require('node:crypto');

const SCRYPT = { N: 16384, r: 8, p: 1 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt1') return false;
  const salt = Buffer.from(parts[1], 'base64');
  const expected = Buffer.from(parts[2], 'base64');
  const actual = crypto.scryptSync(password, salt, expected.length, SCRYPT);
  return crypto.timingSafeEqual(actual, expected);
}

// Pour garder un temps de réponse comparable quand l'e-mail n'existe pas.
const DUMMY_HASH = hashPassword('mot-de-passe-factice');

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// Seul l'empreinte du jeton est stockée : une fuite de la base ne donne pas de sessions valides.
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function validateRegistration(body) {
  const b = body && typeof body === 'object' ? body : {};
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const email = str(b.email).toLowerCase();
  const name = str(b.name);
  const phone = str(b.phone);
  const vtcCardNumber = str(b.vtcCardNumber);
  const password = typeof b.password === 'string' ? b.password : '';

  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'invalid_email' };
  if (password.length < 10 || password.length > 200) return { error: 'invalid_password' };
  if (name.length < 2 || name.length > 80) return { error: 'invalid_name' };
  if (!/^\+?[0-9 .-]{8,20}$/.test(phone)) return { error: 'invalid_phone' };
  if (!/^[A-Za-z0-9 -]{4,30}$/.test(vtcCardNumber)) return { error: 'invalid_vtc_card' };
  return { value: { email, password, name, phone, vtcCardNumber } };
}

// 5 échecs par e-mail et par adresse IP sur 15 minutes.
class LoginLimiter {
  constructor({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.entries = new Map();
  }
  blocked(key, now) {
    const e = this.entries.get(key);
    if (!e) return false;
    if (now >= e.resetAt) { this.entries.delete(key); return false; }
    return e.count >= this.max;
  }
  fail(key, now) {
    const e = this.entries.get(key);
    if (!e || now >= e.resetAt) this.entries.set(key, { count: 1, resetAt: now + this.windowMs });
    else e.count += 1;
  }
  clear(key) { this.entries.delete(key); }
}

module.exports = { hashPassword, verifyPassword, DUMMY_HASH, newToken, hashToken, validateRegistration, LoginLimiter };
