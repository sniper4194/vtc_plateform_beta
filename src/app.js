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
const importer = require('./importer');
const backup = require('./backup');
const crypto = require('node:crypto');
const { parseCsv } = require('./csv');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const COOKIE = 'hopcab_session';
// Courses d'exemple (mode démo uniquement).
function demoRides(now) {
  const min = 60000;
  const base = { passengers: 2 };
  return [
    { ...base, id: 'ride-demo-1', pickup: 'Gare de Lyon, Paris 12e', destination: 'Aéroport Roissy-CDG, Terminal 2', distanceKm: 34, durationMin: 42, passengers: 3, departureAt: now + 25 * min, clientPriceTtcCents: 6130 },
    { ...base, id: 'ride-demo-2', pickup: 'Gare Montparnasse, Paris 14e', destination: 'Aéroport Orly, Terminal 4', distanceKm: 16, durationMin: 28, departureAt: now + 90 * min, clientPriceTtcCents: 4850 },
    { ...base, id: 'ride-demo-3', pickup: 'Gare du Nord, Paris 10e', destination: 'Château de Versailles', distanceKm: 31, durationMin: 52, passengers: 4, departureAt: now + 180 * min, clientPriceTtcCents: 8900 },
  ];
}

function createServer({
  db = openDb(':memory:'),
  demo = false,
  autoApprove = demo, // en production, un chauffeur doit être validé avant de pouvoir enchérir
  windowMs = 60000,
  maxBidAttempts = auction.DEFAULT_MAX_ATTEMPTS,
  sessionDays = 30,
  secureCookies = false,
  adminToken = null, // active le back-office /gestion (au moins 24 caractères)
  trustProxy = false, // derrière le proxy de l'hébergeur : lire l'adresse du visiteur dans X-Forwarded-For
  backupDir = null, // sauvegarde quotidienne de la base
  log = console.log,
} = {}) {
  if (adminToken !== null && String(adminToken).length < 24) throw new Error('ADMIN_TOKEN doit contenir au moins 24 caractères');
  const adminHash = adminToken ? auth.hashToken(adminToken) : null;
  const repo = createRepo(db);
  const limiter = new auth.LoginLimiter();
  const adminLimiter = new auth.LoginLimiter({ max: 10 });
  const contactLimiter = new auth.LoginLimiter({ max: 5 });

  // Adresse du visiteur. Avec un proxy de confiance, c'est la dernière entrée de X-Forwarded-For
  // (celle ajoutée par le proxy ; les précédentes peuvent être falsifiées par le visiteur).
  function clientIp(req) {
    if (trustProxy) {
      const xff = req.headers['x-forwarded-for'];
      if (typeof xff === 'string' && xff.trim()) return xff.split(',').pop().trim();
    }
    return req.socket.remoteAddress;
  }

  // ---------- Courses ----------
  function seedDemoRides() {
    const now = Date.now();
    repo.transaction(() => {
      for (const r of demoRides(now)) {
        repo.deleteRide(r.id);
        repo.insertRide(r, now);
      }
    });
  }
  if (demo && repo.allRideIds().length === 0) seedDemoRides();

  // Charge une course, applique fn, enregistre : une transaction. Retourne null si la course n'existe pas.
  function withRide(id, fn) {
    return repo.transaction(() => {
      const ride = repo.getRide(id);
      if (!ride) return null;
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
    repo.cancelExpiredRides(now); // départ dépassé sans aucune enchère
    repo.purgeSessions(now);
  }
  sweep();
  const sweeper = setInterval(sweep, 1000);
  sweeper.unref();

  // Sauvegarde quotidienne (au démarrage si la dernière a plus de 20 h, puis toutes les 24 h).
  let backupTimer = null;
  if (backupDir) {
    const run = () => {
      try { log(`[sauvegarde] ${backup.backupDb(db, backupDir)}`); } catch (err) { console.error('Sauvegarde échouée :', err.message); }
    };
    const age = backup.latestAgeMs(backupDir);
    if (age === null || age > 20 * 3600 * 1000) run();
    backupTimer = setInterval(run, 24 * 3600 * 1000);
    backupTimer.unref();
  }

  // ---------- HTTP ----------
  function sendJson(res, status, body, headers = {}) {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': Buffer.byteLength(data),
      ...(secureCookies ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
      ...headers,
    });
    res.end(data);
  }

  const ASSET_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
  function sendFile(res, name) {
    fs.readFile(path.join(PUBLIC_DIR, name), (err, data) => {
      if (err) return sendJson(res, 500, { error: 'server_error' });
      res.writeHead(200, {
        'Content-Type': ASSET_TYPES[path.extname(name)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        ...(secureCookies ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
      });
      res.end(data);
    });
  }

  function readJson(req, limit = 4096) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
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

    // ----- Back-office (ADMIN_TOKEN) -----
    if (pathname.startsWith('/api/admin/')) {
      if (!adminHash) return sendJson(res, 404, { error: 'not_found' });
      const ip = clientIp(req);
      if (adminLimiter.blocked(ip, now)) return sendJson(res, 429, { error: 'too_many_attempts' });
      const m = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
      const given = Buffer.from(m ? auth.hashToken(m[1]) : '');
      if (!m || given.length !== adminHash.length || !crypto.timingSafeEqual(given, Buffer.from(adminHash))) {
        adminLimiter.fail(ip, now);
        return sendJson(res, 401, { error: 'invalid_admin_token' });
      }
      adminLimiter.clear(ip);
      const iso = (ms) => new Date(ms).toISOString();

      if (req.method === 'GET' && pathname === '/api/admin/drivers') {
        return sendJson(res, 200, { drivers: repo.listDrivers().map((d) => ({ id: d.id, name: d.name, email: d.email, phone: d.phone, vtcCardNumber: d.vtc_card_number, status: d.status, createdAt: iso(d.created_at) })) });
      }
      let am = /^\/api\/admin\/drivers\/(\d{1,12})\/status$/.exec(pathname);
      if (isPost && am) {
        let body;
        try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
        if (!['pending', 'approved', 'suspended'].includes(body.status)) return sendJson(res, 400, { error: 'invalid_status' });
        if (!repo.getDriver(Number(am[1]))) return sendJson(res, 404, { error: 'not_found' });
        repo.setDriverStatus(Number(am[1]), body.status);
        log(`[admin] chauffeur ${am[1]} -> ${body.status}`);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'GET' && pathname === '/api/admin/partners') {
        return sendJson(res, 200, { partners: repo.listPartners().map((p) => ({ id: p.id, name: p.name, active: !!p.active, createdAt: iso(p.created_at) })) });
      }
      if (isPost && pathname === '/api/admin/partners') {
        let body;
        try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (name.length < 2 || name.length > 80) return sendJson(res, 400, { error: 'invalid_name' });
        if (repo.findPartnerByName(name)) return sendJson(res, 409, { error: 'name_taken' });
        const apiKey = 'hpk_' + crypto.randomBytes(32).toString('base64url');
        const id = repo.createPartner(name, auth.hashToken(apiKey), now);
        log(`[admin] donneur d'ordre ${name} créé`);
        return sendJson(res, 201, { id, name, apiKey }); // la clé n'est affichée qu'une fois
      }
      am = /^\/api\/admin\/partners\/(\d{1,12})\/revoke$/.exec(pathname);
      if (isPost && am) {
        if (!repo.getPartner(Number(am[1]))) return sendJson(res, 404, { error: 'not_found' });
        repo.setPartnerActive(Number(am[1]), false);
        log(`[admin] donneur d'ordre ${am[1]} révoqué`);
        return sendJson(res, 200, { ok: true });
      }
      if (isPost && pathname === '/api/admin/rides/import') {
        let body;
        try { body = await readJson(req, 512 * 1024); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
        const partner = repo.getPartner(Number(body.partnerId));
        if (!partner || !partner.active) return sendJson(res, 404, { error: 'partner_not_found' });
        if (typeof body.csv !== 'string') return sendJson(res, 400, { error: 'csv_required' });
        const rows = parseCsv(body.csv);
        if (rows.length === 0 || rows.length > 500) return sendJson(res, 400, { error: 'between_1_and_500_rows' });
        const results = importer.importRides(repo, partner, rows, now);
        log(`[admin] import CSV ${partner.name} : ${results.filter((r) => r.status === 'created').length} créée(s)`);
        return sendJson(res, 200, { results });
      }
      if (req.method === 'GET' && pathname === '/api/admin/contacts') {
        return sendJson(res, 200, { contacts: repo.recentContacts(200).map((c) => ({ id: c.id, kind: c.kind, name: c.name, company: c.company, email: c.email, phone: c.phone, message: c.message, createdAt: iso(c.created_at) })) });
      }
      if (req.method === 'GET' && pathname === '/api/admin/rides') {
        sweep();
        const rides = repo.recentRideIds(200).map((id) => {
          const r = repo.getRide(id);
          const w = r.winnerId === null ? null : repo.getDriver(r.winnerId);
          return {
            id: r.id, pickup: r.pickup, destination: r.destination, departureAt: iso(r.departureAt), status: r.status,
            clientPriceTtcCents: r.clientPriceTtcCents, offerCents: pricing.startCents(r.clientPriceTtcCents),
            bids: r.bids.length, winner: w ? w.name : null, paidCents: r.paidCents,
            marginPercent: r.paidCents === null ? null : pricing.marginPercent(r.clientPriceTtcCents, r.paidCents),
          };
        });
        return sendJson(res, 200, { rides });
      }
      return sendJson(res, 404, { error: 'not_found' });
    }

    // ----- Démo (jamais actif en production) -----
    if (demo && req.method === 'GET' && pathname === '/api/demo/state') {
      sweep();
      const rides = repo.allRideIds().map((id) => {
        const ride = repo.getRide(id);
        const ttc = ride.clientPriceTtcCents;
        return {
          id: ride.id,
          pickup: ride.pickup,
          destination: ride.destination,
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
      });
      return sendJson(res, 200, { rides });
    }
    if (demo && isPost && pathname === '/api/demo/reset') {
      seedDemoRides();
      return sendJson(res, 200, { ok: true });
    }

    // ----- API des donneurs d'ordre (clé d'API) -----
    if (pathname === '/api/partner/rides' || pathname === '/api/partner/rides/cancel') {
      const m = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
      const partner = m ? repo.partnerByKeyHash(auth.hashToken(m[1])) : null;
      if (!partner) return sendJson(res, 401, { error: 'invalid_api_key' });
      if (!isPost) return sendJson(res, 405, { error: 'method_not_allowed' });
      let body;
      try { body = await readJson(req, 256 * 1024); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
      if (pathname === '/api/partner/rides/cancel') {
        const r = importer.cancelRide(repo, partner, body.externalId);
        log(`[partenaire ${partner.name}] annulation ${body.externalId} -> ${r.status}`);
        return sendJson(res, r.status === 'not_found' ? 404 : r.status === 'already_assigned' ? 409 : 200, r);
      }
      const items = Array.isArray(body.rides) ? body.rides : [body];
      if (items.length === 0 || items.length > 100) return sendJson(res, 400, { error: 'between_1_and_100_rides' });
      const results = importer.importRides(repo, partner, items, now);
      log(`[partenaire ${partner.name}] import : ${results.filter((r) => r.status === 'created').length} créée(s), ${results.filter((r) => r.status === 'duplicate').length} déjà connue(s), ${results.filter((r) => r.status === 'invalid').length} invalide(s)`);
      return sendJson(res, 200, { results });
    }

    // ----- Demandes de contact (partenaires, sociétés) -----
    if (isPost && pathname === '/api/contact') {
      let body;
      try { body = await readJson(req, 8192); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
      const key = clientIp(req);
      if (contactLimiter.blocked(key, now)) return sendJson(res, 429, { error: 'too_many_attempts' });
      const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
      if (text(body.website, 100)) return sendJson(res, 201, { ok: true }); // champ piège : on fait semblant
      const c = {
        kind: body.kind,
        name: text(body.name, 80),
        company: text(body.company, 100),
        email: text(body.email, 120).toLowerCase(),
        phone: text(body.phone, 30),
        message: text(body.message, 1000),
      };
      if (!['partenaire', 'societe'].includes(c.kind) || c.name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email) || c.message.length < 5) {
        return sendJson(res, 400, { error: 'invalid' });
      }
      contactLimiter.fail(key, now);
      const id = repo.createContact(c, now);
      log(`[contact] demande ${id} (${c.kind})`);
      return sendJson(res, 201, { ok: true });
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
      const key = `${clientIp(req)}|${email}`;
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

    // ----- Courses (chauffeur connecté et validé) -----
    if (pathname === '/api/rides' || pathname.startsWith('/api/rides/')) {
      if (!driver) return sendJson(res, 401, { error: 'unauthenticated' });
      if (driver.status !== 'approved') return sendJson(res, 403, { error: driver.status === 'pending' ? 'account_pending' : 'account_suspended' });

      if (req.method === 'GET' && pathname === '/api/rides') {
        sweep();
        const rides = repo.ridesForDriver(driver.id, now).map((id) => auction.viewFor(repo.getRide(id), driver.id, now, maxBidAttempts));
        return sendJson(res, 200, { rides, demo });
      }

      const m = /^\/api\/rides\/([A-Za-z0-9_-]{1,64})(?:\/(accept|bid))?$/.exec(pathname);
      if (!m) return sendJson(res, 404, { error: 'not_found' });
      const [, rideId, action] = m;
      const involved = (ride) => ride.status === 'open' || ride.winnerId === driver.id || ride.bids.some((b) => b.driverId === driver.id);

      if (req.method === 'GET' && !action) {
        sweep();
        const ride = repo.getRide(rideId);
        if (!ride) return sendJson(res, 404, { error: 'no_ride' });
        // Une course qui ne concerne plus ce chauffeur ne montre plus ses détails (adresses).
        if (!involved(ride)) return sendJson(res, 200, { id: ride.id, state: ride.status === 'cancelled' ? 'cancelled' : 'taken', demo });
        return sendJson(res, 200, { ...auction.viewFor(ride, driver.id, now, maxBidAttempts), demo });
      }

      if (isPost && action === 'accept') {
        const r = withRide(rideId, (ride) => auction.acceptAtOffer(ride, driver.id, now));
        if (r === null) return sendJson(res, 404, { error: 'no_ride' });
        if (r.result === 'taken') return sendJson(res, 409, { error: 'already_taken' });
        log(`[accept] chauffeur ${driver.id} ${rideId} au prix affiché ${r.priceCents} c`);
        return sendJson(res, 200, r);
      }

      if (isPost && action === 'bid') {
        let body;
        try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
        const bid = pricing.parseEuros(body.amount);
        if (bid === null) return sendJson(res, 400, { error: 'invalid_amount' });
        const r = withRide(rideId, (ride) => {
          const out = auction.placeBid(ride, driver.id, bid, now, windowMs, maxBidAttempts);
          log(`[bid] chauffeur ${driver.id} ${rideId} ${bid} c -> ${out.result}, marge ${pricing.marginPercent(ride.clientPriceTtcCents, bid).toFixed(1)} %`);
          return out;
        });
        if (r === null) return sendJson(res, 404, { error: 'no_ride' });
        if (r.result === 'taken') return sendJson(res, 409, { error: 'already_taken' });
        if (r.result === 'limit') return sendJson(res, 429, { error: 'too_many_bids', attemptsLeft: 0 });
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
    if (req.method === 'GET' && pathname === '/') return sendFile(res, 'accueil.html');
    const PAGES = { '/chauffeurs': 'chauffeurs.html', '/partenaires': 'partenaires.html', '/site.css': 'site.css', '/site.js': 'site.js' };
    if (req.method === 'GET' && pathname === '/societes') { res.writeHead(301, { Location: '/chauffeurs' }); return res.end(); }
    if (req.method === 'GET' && PAGES[pathname]) return sendFile(res, PAGES[pathname]);
    if (req.method === 'GET' && (pathname === '/chauffeur' || pathname === '/index.html')) return sendFile(res, 'index.html');
    if (demo && req.method === 'GET' && pathname === '/admin') return sendFile(res, 'admin.html');
    if (adminHash && req.method === 'GET' && pathname === '/gestion') return sendFile(res, 'gestion.html');
    if (req.method === 'GET' && pathname === '/healthz') {
      try { db.prepare('SELECT 1').get(); return sendJson(res, 200, { ok: true }); } catch { return sendJson(res, 503, { ok: false }); }
    }
    sendJson(res, 404, { error: 'not_found' });
  });
  server.sweep = sweep;
  server.repo = repo;
  server.on('close', () => { clearInterval(sweeper); if (backupTimer) clearInterval(backupTimer); });
  return server;
}

module.exports = { createServer };
