'use strict';
// Serveur Hopcab (beta) : sans dépendance. Le prix client, le seuil et la marge
// restent côté serveur : l'API chauffeur ne renvoie jamais ces valeurs.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const pricing = require('./pricing');
const auction = require('./auction');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DRIVER_ID = /^[A-Za-z0-9_-]{1,40}$/;

const SAMPLE_RIDE = {
  id: 'ride-demo-1',
  pickup: 'Gare de Lyon, Paris 12e',
  destination: 'Aéroport Roissy-CDG, Terminal 2',
  distanceKm: 34,
  durationMin: 42,
  passengers: 3,
  departureInMin: 25,
  clientPriceTtcCents: 6130, // jamais exposé aux chauffeurs
};

function createServer({ demo = false, windowMs = 60000, log = console.log } = {}) {
  // Stockage en mémoire (beta) : une seule course d'exemple.
  let ride = auction.newRide(SAMPLE_RIDE);
  let timer = null;

  function scheduleClose() {
    clearTimeout(timer);
    if (ride.status !== 'open' || ride.closesAt === null) return;
    timer = setTimeout(() => {
      if (auction.resolveIfDue(ride, Date.now())) {
        log(`[attribution] ${ride.id} -> ${ride.winnerId} à ${ride.paidCents} c, marge ${pricing.marginPercent(ride.clientPriceTtcCents, ride.paidCents).toFixed(1)} %`);
      }
    }, Math.max(0, ride.closesAt - Date.now()) + 5);
    timer.unref();
  }

  function sendJson(res, status, body) {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(data),
    });
    res.end(data);
  }

  function sendFile(res, name) {
    fs.readFile(path.join(PUBLIC_DIR, name), (err, data) => {
      if (err) return sendJson(res, 500, { error: 'server_error' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 1024) {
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

  async function handleApi(req, res, pathname) {
    // Beta : identifiant de chauffeur fourni par le client. À remplacer par une vraie authentification.
    const driverId = req.headers['x-driver-id'];
    const now = Date.now();

    if (demo && req.method === 'GET' && pathname === '/api/demo/state') {
      auction.resolveIfDue(ride, now);
      const ttc = ride.clientPriceTtcCents;
      return sendJson(res, 200, {
        status: ride.status,
        clientTtcCents: ttc,
        clientHtCents: pricing.htCents(ttc),
        offerCents: pricing.startCents(ttc),
        maxCents: pricing.maxCents(ttc),
        windowEndsInSec: ride.status === 'open' ? auction.secondsLeft(ride, now) : null,
        winnerId: ride.winnerId,
        paidCents: ride.paidCents,
        marginPercent: ride.paidCents === null ? null : pricing.marginPercent(ttc, ride.paidCents),
        bids: ride.bids.map((b) => ({ driverId: b.driverId, cents: b.cents, marginPercent: pricing.marginPercent(ttc, b.cents) })),
      });
    }

    if (demo && req.method === 'POST' && pathname === '/api/ride/reset') {
      clearTimeout(timer);
      ride = auction.newRide(SAMPLE_RIDE);
      return sendJson(res, 200, { ok: true });
    }

    if (typeof driverId !== 'string' || !DRIVER_ID.test(driverId)) {
      return sendJson(res, 400, { error: 'driver_required' });
    }

    if (req.method === 'GET' && pathname === '/api/ride') {
      return sendJson(res, 200, { ...auction.viewFor(ride, driverId, now), demo });
    }

    if (req.method === 'POST' && pathname === '/api/ride/accept') {
      const r = auction.acceptAtOffer(ride, driverId, now);
      if (r.result === 'taken') return sendJson(res, 409, { error: 'already_taken' });
      log(`[accept] ${ride.id} ${driverId} au prix affiché ${r.priceCents} c`);
      return sendJson(res, 200, r);
    }

    if (req.method === 'POST' && pathname === '/api/ride/bid') {
      let body;
      try {
        body = await readJson(req);
      } catch {
        return sendJson(res, 400, { error: 'bad_request' });
      }
      const bid = pricing.parseEuros(body.amount);
      if (bid === null) return sendJson(res, 400, { error: 'invalid_amount' });
      const r = auction.placeBid(ride, driverId, bid, now, windowMs);
      log(`[bid] ${ride.id} ${driverId} ${bid} c -> ${r.result}, marge ${pricing.marginPercent(ride.clientPriceTtcCents, bid).toFixed(1)} %`);
      if (r.result === 'taken') return sendJson(res, 409, { error: 'already_taken' });
      if (r.result === 'recorded') scheduleClose();
      return sendJson(res, 200, r); // un refus ne contient aucune indication sur le seuil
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
  server.on('close', () => clearTimeout(timer));
  return server;
}

if (require.main === module) {
  const demo = process.env.DEMO === '1';
  const windowSec = Number(process.env.BID_WINDOW_SEC) || 60;
  const port = Number(process.env.PORT) || 3000;
  createServer({ demo, windowMs: windowSec * 1000 }).listen(port, () => {
    console.log(`Hopcab : http://localhost:${port} (fenêtre d'enchères : ${windowSec} s)`);
    if (demo) console.log(`Mode démo : http://localhost:${port}/admin`);
  });
}

module.exports = { createServer };
