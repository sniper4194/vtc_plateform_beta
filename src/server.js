'use strict';
// Serveur Hopcab (beta) : sans dépendance. Le prix client, le seuil et la marge
// restent côté serveur : l'API chauffeur ne renvoie jamais ces valeurs.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const pricing = require('./pricing');

const PORT = Number(process.env.PORT) || 3000;
const DEMO = process.env.DEMO === '1'; // active la remise à zéro de la course d'exemple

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

// Stockage en mémoire (beta) : une seule course d'exemple.
let ride = { ...SAMPLE_RIDE, status: 'open', paidCents: null };

const INDEX_HTML = path.join(__dirname, '..', 'public', 'index.html');

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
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

function publicRide() {
  return {
    id: ride.id,
    status: ride.status,
    pickup: ride.pickup,
    destination: ride.destination,
    distanceKm: ride.distanceKm,
    durationMin: ride.durationMin,
    passengers: ride.passengers,
    departureInMin: ride.departureInMin,
    offerCents: pricing.startCents(ride.clientPriceTtcCents),
    demo: DEMO,
  };
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/ride') {
    return sendJson(res, 200, publicRide());
  }

  if (req.method === 'POST' && pathname === '/api/ride/accept') {
    if (ride.status !== 'open') return sendJson(res, 409, { error: 'already_taken' });
    ride.status = 'assigned';
    ride.paidCents = pricing.startCents(ride.clientPriceTtcCents);
    console.log(`[accept] ${ride.id} au prix affiché ${ride.paidCents} c, marge ${pricing.marginPercent(ride.clientPriceTtcCents, ride.paidCents).toFixed(1)} %`);
    return sendJson(res, 200, { result: 'accepted', priceCents: ride.paidCents });
  }

  if (req.method === 'POST' && pathname === '/api/ride/bid') {
    let body;
    try {
      body = await readJson(req);
    } catch {
      return sendJson(res, 400, { error: 'bad_request' });
    }
    if (ride.status !== 'open') return sendJson(res, 409, { error: 'already_taken' });
    const bid = pricing.parseEuros(body.amount);
    if (bid === null) return sendJson(res, 400, { error: 'invalid_amount' });

    const decision = pricing.evaluateBid(ride.clientPriceTtcCents, bid);
    const margin = pricing.marginPercent(ride.clientPriceTtcCents, bid).toFixed(1);
    console.log(`[bid] ${ride.id} enchère ${bid} c -> ${decision.result}, marge ${margin} %`);

    if (decision.result === 'accepted') {
      ride.status = 'assigned';
      ride.paidCents = bid;
      return sendJson(res, 200, { result: 'accepted', priceCents: bid });
    }
    if (decision.result === 'not_a_bid') {
      return sendJson(res, 200, { result: 'not_a_bid', offerCents: decision.priceCents });
    }
    // Refus : aucune indication sur le seuil, aucune contre-offre.
    return sendJson(res, 200, { result: 'refused' });
  }

  if (DEMO && req.method === 'POST' && pathname === '/api/ride/reset') {
    ride = { ...SAMPLE_RIDE, status: 'open', paidCents: null };
    return sendJson(res, 200, publicRide());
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

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    fs.readFile(INDEX_HTML, (err, data) => {
      if (err) return sendJson(res, 500, { error: 'server_error' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
    return;
  }

  sendJson(res, 404, { error: 'not_found' });
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`Hopcab : http://localhost:${PORT}${DEMO ? ' (mode démo)' : ''}`));
}

module.exports = server;
