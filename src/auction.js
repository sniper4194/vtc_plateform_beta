'use strict';
// Attribution d'une course entre plusieurs chauffeurs.
//
// - Un chauffeur qui accepte le prix affiché obtient la course tout de suite.
// - Une enchère valide (supérieure au prix affiché, marge d'au moins 24 %) est enregistrée.
//   La première enchère valide ouvre une fenêtre ; à sa clôture, l'enchère la plus basse gagne
//   (à prix égal, la plus ancienne). Un chauffeur n'a qu'une enchère : la nouvelle remplace l'ancienne.
// - Les montants des autres chauffeurs ne sont jamais communiqués.
// - Un chauffeur a un nombre limité de propositions par course (3 par défaut), pour l'empêcher de
//   deviner le seuil par tâtonnement. Un montant trop bas (pas une enchère) ne compte pas.

const pricing = require('./pricing');

const DEFAULT_MAX_ATTEMPTS = 3;

function newRide(sample) {
  return { ...sample, status: 'open', bids: [], attempts: [], closesAt: null, winnerId: null, paidCents: null };
}

function resolveIfDue(ride, now) {
  if (ride.status !== 'open' || ride.closesAt === null || now < ride.closesAt) return false;
  const best = [...ride.bids].sort((a, b) => a.cents - b.cents || a.at - b.at)[0];
  ride.status = 'assigned';
  ride.winnerId = best.driverId;
  ride.paidCents = best.cents;
  return true;
}

function acceptAtOffer(ride, driverId, now) {
  resolveIfDue(ride, now);
  if (ride.status !== 'open') return { result: 'taken' };
  ride.status = 'assigned';
  ride.winnerId = driverId;
  ride.paidCents = pricing.startCents(ride.clientPriceTtcCents);
  return { result: 'accepted', priceCents: ride.paidCents };
}

function attemptsUsed(ride, driverId) {
  const a = (ride.attempts || []).find((x) => x.driverId === driverId);
  return a ? a.count : 0;
}

function placeBid(ride, driverId, bidCents, now, windowMs, maxAttempts = DEFAULT_MAX_ATTEMPTS) {
  resolveIfDue(ride, now);
  if (ride.status !== 'open') return { result: 'taken' };
  const decision = pricing.evaluateBid(ride.clientPriceTtcCents, bidCents);
  if (decision.result === 'not_a_bid') return { result: 'not_a_bid', offerCents: decision.priceCents };

  if (attemptsUsed(ride, driverId) >= maxAttempts) return { result: 'limit', attemptsLeft: 0 };
  ride.attempts = ride.attempts || [];
  let attempt = ride.attempts.find((x) => x.driverId === driverId);
  if (!attempt) {
    attempt = { driverId, count: 0 };
    ride.attempts.push(attempt);
  }
  attempt.count += 1;
  const attemptsLeft = maxAttempts - attempt.count;

  if (decision.result === 'refused') return { result: 'refused', attemptsLeft };
  const existing = ride.bids.find((b) => b.driverId === driverId);
  if (existing) {
    existing.cents = bidCents;
    existing.at = now;
  } else {
    ride.bids.push({ driverId, cents: bidCents, at: now });
  }
  if (ride.closesAt === null) ride.closesAt = now + windowMs;
  return { result: 'recorded', priceCents: bidCents, closesInSec: secondsLeft(ride, now), attemptsLeft };
}

function secondsLeft(ride, now) {
  return ride.closesAt === null ? null : Math.max(0, Math.ceil((ride.closesAt - now) / 1000));
}

// Ce que voit un chauffeur : jamais le prix client, le seuil, la marge ni les autres enchères.
function viewFor(ride, driverId, now, maxAttempts = DEFAULT_MAX_ATTEMPTS) {
  resolveIfDue(ride, now);
  const mine = ride.bids.find((b) => b.driverId === driverId);
  let state = 'open';
  if (ride.status === 'cancelled') {
    state = 'cancelled';
  } else if (ride.status === 'assigned') {
    if (ride.winnerId === driverId) state = 'won';
    else state = mine ? 'lost' : 'taken';
  } else if (mine) {
    state = 'bid_pending';
  }
  return {
    id: ride.id,
    state,
    pickup: ride.pickup,
    destination: ride.destination,
    distanceKm: ride.distanceKm,
    durationMin: ride.durationMin,
    passengers: ride.passengers,
    departureAt: ride.departureAt,
    departureInMin: Math.max(0, Math.round((ride.departureAt - now) / 60000)),
    offerCents: pricing.startCents(ride.clientPriceTtcCents),
    myBidCents: mine ? mine.cents : null,
    attemptsLeft: Math.max(0, maxAttempts - attemptsUsed(ride, driverId)),
    priceCents: state === 'won' ? ride.paidCents : null,
    windowEndsInSec: ride.status === 'open' ? secondsLeft(ride, now) : null,
  };
}

module.exports = { DEFAULT_MAX_ATTEMPTS, newRide, resolveIfDue, acceptAtOffer, placeBid, viewFor, secondsLeft };
