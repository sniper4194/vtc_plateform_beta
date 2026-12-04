'use strict';

// Règles tarifaires Hopcab. Tous les montants sont en centimes (entiers)
// pour éviter les erreurs d'arrondi. Ce module ne doit tourner que côté serveur :
// le seuil et la marge ne sont jamais envoyés aux chauffeurs.

const VAT_PERCENT = 10; // TVA sur le transport de personnes
const START_PERCENT = 60; // prix de départ proposé au chauffeur, en % du prix client HT
const TARGET_MARGIN_PERCENT = 25; // objectif de marge (information)
const MIN_MARGIN_PERCENT = 24; // marge minimale acceptée sur une enchère
const MAX_PERCENT = 100 - MIN_MARGIN_PERCENT; // seuil chauffeur, en % du prix client HT

function htCents(ttcCents) {
  return Math.round((ttcCents * 100) / (100 + VAT_PERCENT));
}

// Prix de départ, arrondi à 10 centimes.
function startCents(ttcCents) {
  return Math.round((htCents(ttcCents) * START_PERCENT) / 100 / 10) * 10;
}

// Prix maximum payable au chauffeur : la marge reste d'au moins MIN_MARGIN_PERCENT.
function maxCents(ttcCents) {
  return Math.floor((htCents(ttcCents) * MAX_PERCENT) / 100);
}

function marginPercent(ttcCents, priceCents) {
  const ht = htCents(ttcCents);
  return ((ht - priceCents) / ht) * 100;
}

// "38,50" ou "38.5" -> 3850. Retourne null si le montant est invalide.
function parseEuros(input) {
  if (typeof input !== 'string') return null;
  const m = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  const cents = parseInt(m[1], 10) * 100 + parseInt((m[2] || '').padEnd(2, '0') || '0', 10);
  return cents > 0 ? cents : null;
}

// Décision du système sur une enchère du chauffeur.
//   not_a_bid : montant inférieur ou égal au prix de départ (le chauffeur doit accepter)
//   accepted  : la marge reste d'au moins MIN_MARGIN_PERCENT
//   refused   : la marge serait trop faible
function evaluateBid(ttcCents, bidCents) {
  const start = startCents(ttcCents);
  if (bidCents <= start) return { result: 'not_a_bid', priceCents: start };
  if (bidCents <= maxCents(ttcCents)) return { result: 'accepted', priceCents: bidCents };
  return { result: 'refused', priceCents: bidCents };
}

module.exports = {
  VAT_PERCENT,
  START_PERCENT,
  TARGET_MARGIN_PERCENT,
  MIN_MARGIN_PERCENT,
  MAX_PERCENT,
  htCents,
  startCents,
  maxCents,
  marginPercent,
  parseEuros,
  evaluateBid,
};
