'use strict';
// Serveur Hopcab (beta) : sans dépendance. Le prix client, le seuil et la marge
// restent côté serveur : l'API chauffeur ne renvoie jamais ces valeurs.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const pricing = require('./pricing');
const auction = require('./auction');
const auth = require('./auth');
const { openDb } = require('./db');
const { createRepo } = require('./repo');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const COOKIE = 'hopcab_session';
const DEMO_RIDE_ID = 'ride-demo-1';

function demoRide(now) {
  return {
    id: DEMO_RIDE_ID,
    pickup: 'Gare de Lyon, Paris 12e',
    destination: 'Aéroport Roissy-CDG, Terminal 2',
    distanceKm: 34,
    durationMin: 42,
    passengers: 3,
    departureAt: now + 25 * 60000,
    clientPriceTtcCents: 6130, // jamais exposé aux chauffeurs
  };
}

function createServer({
  db = openDb(':memory:'),
  demo = false,
  autoApprove = demo, // en production, un chauffeur doit être validé avant de pouvoir enchérir
  windowMs = 60000,
  sessionDays = 30,
  secureCookies = false,
  log = console.log,
} = {}) {
  const repo = createRepo(db);
  const limiter = new auth.LoginLimiter();

  // ---------- Courses ----------
  function seedDemoRide() {
    repo.transaction(() => {
      repo.deleteRide(DEMO_RIDE_ID);
      repo.insertRide(demoRide(Date.now()), Date.now());
    });
  }
  if (demo && !repo.currentRideId()) seedDemoRide();

  // Charge la course courante, applique fn, enregistre : une transaction.
  function withCurrentRide(fn) {
    return repo.transaction(() => {
      const id = repo.currentRideId();
      if (!id) return null;
      const ride = repo.getRide(id);
      const result = fn(ride);
      repo.saveRide(ride);
      return result;
    });
  }

  // Clôture les fenêtres d'enchères échues (aussi après un redémarrage du serveur).
  function sweep() {
    const now = Date.now();
    for (const id of repo.dueRideIds(now)) {
      repo.transaction(() => {
        const ride = repo.getRide(id);
        if (auction.resolveIfDue(ride, now)) {
          repo.saveRide(ride);
          log(`[attribution] ${id} -> chauffeur ${ride.winnerId} à ${ride.paidCents} c, marge ${pricing.marginPercent(ride.clientPriceTtcCents, ride.paidCents).toFixed(1)} %`);
        }
      });
    }
    repo.purgeSessions(now);
  }
  sweep();
  const sweeper = setInterval(sweep, 1000);
  sweeper.unref();

  // ---------- HTTP ----------
  function sendJson(res, status, body, headers = {}) {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(data),
      ...headers,
    });
    res.end(data);
  }

  function sendFile(res, name) {
    fs.readFile(path.join(PUBLIC_DIR, name), (err, data) => {
      if (err) return sendJson(res, 500, { error: 'server_error' });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(data);
    });
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 4096) {
          reject(new Error('too_large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
        } catch {
          reject(new Error('bad_json'));
        }
      });
      req.on('error', reject);
    });
  }

  function cookieToken(req) {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  }

  function sessionCookie(token, maxAgeSec) {
    return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secureCookies ? '; Secure' : ''}`;
  }

  function currentDriver(req) {
    const token = cookieToken(req);
    return token ? repo.driverForSession(auth.hashToken(token), Date.now()) : null;
  }

  function publicDriver(d) {
    return { id: d.id, name: d.name, email: d.email, status: d.status };
  }

  function startSession(res, driver, status, now) {
    const token = auth.newToken();
    const ttlMs = sessionDays * 24 * 3600 * 1000;
    repo.createSession(auth.hashToken(token), driver.id, now, now + ttlMs);
    return sendJson(res, status, { driver: publicDriver(driver) }, { 'Set-Cookie': sessionCookie(token, Math.floor(ttlMs / 1000)) });
  }

  const driverName = (id) => (repo.getDriver(id) || {}).name || `chauffeur ${id}`;

  async function handleApi(req, res, pathname) {
    const now = Date.now();
    const isPost = req.method === 'POST';

    // Protection CSRF : cookie SameSite=Strict + JSON obligatoire + origine identique.
    if (isPost) {
      if (!/^application\/json/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'json_required' });
      const origin = req.headers.origin;
      if (origin) {
        let host = null;
        try { host = new URL(origin).host; } catch { /* origine invalide */ }
        if (host !== req.headers.host) return sendJson(res, 403, { error: 'bad_origin' });
      }
    }

    // ----- Démo (jamais actif en production) -----
    if (demo && req.method === 'GET' && pathname === '/api/demo/state') {
      const id = repo.currentRideId();
      if (!id) return sendJson(res, 200, { empty: true });
      return sendJson(res, 200, repo.transaction(() => {
        const ride = repo.getRide(id);
        auction.resolveIfDue(ride, now);
        repo.saveRide(ride);
        const ttc = ride.clientPriceTtcCents;
        return {
          status: ride.status,
          clientTtcCents: ttc,
          clientHtCents: pricing.htCents(ttc),
          offerCents: pricing.startCents(ttc),
          maxCents: pricing.maxCents(ttc),
          windowEndsInSec: ride.status === 'open' ? auction.secondsLeft(ride, now) : null,
          winnerId: ride.winnerId === null ? null : driverName(ride.winnerId),
          paidCents: ride.paidCents,
          marginPercent: ride.paidCents === null ? null : pricing.marginPercent(ttc, ride.paidCents),
          bids: ride.bids.map((b) => ({ driverId: driverName(b.driverId), cents: b.cents, marginPercent: pricing.marginPercent(ttc, b.cents) })),
        };
      }));
    }
    if (demo && isPost && pathname === '/api/ride/reset') {
      seedDemoRide();
      return sendJson(res, 200, { ok: true });
    }

    // ----- Comptes -----
    if (isPost && pathname === '/api/auth/register') {
      let body;
      try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
      const v = auth.validateRegistration(body);
      if (v.error) return sendJson(res, 400, { error: v.error });
      if (repo.findDriverByEmail(v.value.email)) return sendJson(res, 409, { error: 'email_taken' });
      const id = repo.createDriver({
        email: v.value.email,
        passwordHash: auth.hashPassword(v.value.password),
        name: v.value.name,
        phone: v.value.phone,
        vtcCardNumber: v.value.vtcCardNumber,
        status: autoApprove ? 'approved' : 'pending',
      }, now);
      log(`[compte] chauffeur ${id} inscrit (${autoApprove ? 'validé' : 'en attente de validation'})`);
      return startSession(res, repo.getDriver(id), 201, now);
    }

    if (isPost && pathname === '/api/auth/login') {
      let body;
      try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const key = `${req.socket.remoteAddress}|${email}`;
      if (limiter.blocked(key, now)) return sendJson(res, 429, { error: 'too_many_attempts' });
      const driver = email ? repo.findDriverByEmail(email) : null;
      const ok = auth.verifyPassword(password, driver ? driver.password_hash : auth.DUMMY_HASH) && driver !== null;
      if (!ok) {
        limiter.fail(key, now);
        return sendJson(res, 401, { error: 'invalid_credentials' });
      }
      if (driver.status === 'suspended') return sendJson(res, 403, { error: 'account_suspended' });
      limiter.clear(key);
      return startSession(res, driver, 200, now);
    }

    if (isPost && pathname === '/api/auth/logout') {
      const token = cookieToken(req);
      if (token) repo.deleteSession(auth.hashToken(token));
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }

    const driver = currentDriver(req);

    if (req.method === 'GET' && pathname === '/api/auth/me') {
      if (!driver) return sendJson(res, 401, { error: 'unauthenticated' });
      return sendJson(res, 200, { driver: publicDriver(driver), demo });
    }

    // ----- Course (chauffeur connecté et validé) -----
    if (pathname === '/api/ride' || pathname.startsWith('/api/ride/')) {
      if (!driver) return sendJson(res, 401, { error: 'unauthenticated' });
      if (driver.status !== 'approved') return sendJson(res, 403, { error: driver.status === 'pending' ? 'account_pending' : 'account_suspended' });

      if (req.method === 'GET' && pathname === '/api/ride') {
        const view = withCurrentRide((ride) => auction.viewFor(ride, driver.id, now));
        return sendJson(res, 200, view ? { ...view, demo } : { state: 'none', demo });
      }

      if (isPost && pathname === '/api/ride/accept') {
        const r = withCurrentRide((ride) => auction.acceptAtOffer(ride, driver.id, now));
        if (r === null) return sendJson(res, 404, { error: 'no_ride' });
        if (r.result === 'taken') return sendJson(res, 409, { error: 'already_taken' });
        log(`[accept] chauffeur ${driver.id} au prix affiché ${r.priceCents} c`);
        return sendJson(res, 200, r);
      }

      if (isPost && pathname === '/api/ride/bid') {
        let body;
        try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
        const bid = pricing.parseEuros(body.amount);
        if (bid === null) return sendJson(res, 400, { error: 'invalid_amount' });
        const r = withCurrentRide((ride) => {
          const out = auction.placeBid(ride, driver.id, bid, now, windowMs);
          log(`[bid] chauffeur ${driver.id} ${bid} c -> ${out.result}, marge ${pricing.marginPercent(ride.clientPriceTtcCents, bid).toFixed(1)} %`);
          return out;
        });
        if (r === null) return sendJson(res, 404, { error: 'no_ride' });
        if (r.result === 'taken') return sendJson(res, 409, { error: 'already_taken' });
        return sendJson(res, 200, r); // un refus ne contient aucune indication sur le seuil
      }
    }

    return sendJson(res, 404, { error: 'not_found' });
  }

  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname.startsWith('/api/')) {
      handleApi(req, res, pathname).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: 'server_error' });
      });
      return;
    }
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) return sendFile(res, 'index.html');
    if (demo && req.method === 'GET' && pathname === '/admin') return sendFile(res, 'admin.html');
    sendJson(res, 404, { error: 'not_found' });
  });
  server.sweep = sweep;
  server.repo = repo;
  server.on('close', () => clearInterval(sweeper));
  return server;
}

if (require.main === module) {
  const demo = process.env.DEMO === '1';
  const windowSec = Number(process.env.BID_WINDOW_SEC) || 60;
  const port = Number(process.env.PORT) || 3000;
  const dbFile = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hopcab.db');
  createServer({
    db: openDb(dbFile),
    demo,
    autoApprove: process.env.AUTO_APPROVE === '1' || demo,
    windowMs: windowSec * 1000,
    secureCookies: process.env.COOKIE_SECURE === '1',
  }).listen(port, () => {
    console.log(`Hopcab : http://localhost:${port} (fenêtre d'enchères : ${windowSec} s, base : ${dbFile})`);
    if (demo) console.log(`Mode démo : http://localhost:${port}/admin`);
  });
}

module.exports = { createServer };
