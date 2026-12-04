'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/auth');

test('mot de passe : empreinte salée, vérification juste et fausse', () => {
  const h1 = a.hashPassword('un-mot-de-passe-long');
  const h2 = a.hashPassword('un-mot-de-passe-long');
  assert.notEqual(h1, h2);
  assert.ok(!h1.includes('un-mot-de-passe-long'));
  assert.equal(a.verifyPassword('un-mot-de-passe-long', h1), true);
  assert.equal(a.verifyPassword('autre-mot-de-passe', h1), false);
  assert.equal(a.verifyPassword('x', 'format-invalide'), false);
});

test("jeton : unique, et seule l'empreinte est stockée", () => {
  const t1 = a.newToken();
  assert.notEqual(t1, a.newToken());
  assert.equal(a.hashToken(t1).length, 64);
  assert.notEqual(a.hashToken(t1), t1);
});

const GOOD = { email: ' Karim@Example.com ', password: 'mot-de-passe-solide', name: 'Karim B.', phone: '06 12 34 56 78', vtcCardNumber: 'VTC-123456' };

test('inscription valide : e-mail normalisé', () => {
  const v = a.validateRegistration(GOOD);
  assert.equal(v.value.email, 'karim@example.com');
});

test('inscription invalide : chaque champ est contrôlé', () => {
  assert.equal(a.validateRegistration({ ...GOOD, email: 'pas-un-email' }).error, 'invalid_email');
  assert.equal(a.validateRegistration({ ...GOOD, password: 'court' }).error, 'invalid_password');
  assert.equal(a.validateRegistration({ ...GOOD, name: 'K' }).error, 'invalid_name');
  assert.equal(a.validateRegistration({ ...GOOD, phone: 'abc' }).error, 'invalid_phone');
  assert.equal(a.validateRegistration({ ...GOOD, vtcCardNumber: '<>' }).error, 'invalid_vtc_card');
  assert.equal(a.validateRegistration(null).error, 'invalid_email');
  assert.equal(a.validateRegistration({ ...GOOD, password: 12345678901 }).error, 'invalid_password');
});

test('limite de tentatives : blocage après 5 échecs, levé après la fenêtre', () => {
  const l = new a.LoginLimiter({ max: 5, windowMs: 1000 });
  for (let i = 0; i < 5; i++) { assert.equal(l.blocked('k', 0), false); l.fail('k', 0); }
  assert.equal(l.blocked('k', 500), true);
  assert.equal(l.blocked('autre', 500), false);
  assert.equal(l.blocked('k', 1000), false);
});
