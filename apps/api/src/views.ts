import { driverInstructions, RANGE_INFO, rangeOf, type Details } from "./partner-ranges";
import { partnerLabelForDriver } from "./trip";
import { Booking, Driver, Ride, Vehicle } from "@prisma/client";
import { euros } from "./http";
import { effectivePickup, noShowAllowedAt, noShowMinProofs } from "./metrics";
import { swapMinHours } from "./swap-rules";
import { carbonFactors, rideCarbon } from "./carbon";

export type RideFull = Ride & { booking: Booking; driver: Driver | null; vehicle: Vehicle | null };

/** Vue partenaire d'une réservation (ne divulgue que l'utile : prénom, téléphone, véhicule). */
export function bookingView(r: RideFull) {
  return {
    id: r.booking.id,
    rideId: r.id,
    ref: r.ref,
    reference: `R-${r.ref}`,
    status: r.status,
    externalReference: r.booking.externalReference,
    category: r.category,
    pickupAt: r.pickupAt.toISOString(),
    effectivePickupAt: effectivePickup(r.pickupAt, r.flightDelayMin).toISOString(),
    signText: r.booking.signText ?? `${r.booking.passengerFirstName} ${r.booking.passengerLastName}`,
    notes: r.booking.notes,
    needs: r.needs,
    payOnBoard: r.payOnBoard,
    // Encaissement à bord confirmé par le chauffeur (PAID) ou problème signalé (ISSUE) ; null tant que la course n'est pas terminée.
    onBoardPayment: r.payOnBoard && r.onBoardPayment ? { status: r.onBoardPayment, reason: r.onBoardPaymentReason, resolved: !!r.onBoardPaymentResolvedAt } : null,
    flight: r.booking.flightNumber
      ? {
          number: r.booking.flightNumber,
          status: r.flightStatus ?? "SCHEDULED",
          delayMin: r.flightDelayMin,
          earlyMin: r.flightEarlyMin,
          estimatedArrivalAt: r.flightEstimatedAt?.toISOString() ?? null,
          bufferMin: r.flightBufferMin,
          scheduledArrivalAt: new Date(r.pickupAt.getTime() - r.flightBufferMin * 60_000).toISOString(),
        }
      : null,
    pickup: { address: r.pickupAddress, lat: r.pickupLat, lng: r.pickupLng },
    dropoff: { address: r.dropoffAddress, lat: r.dropoffLat, lng: r.dropoffLng },
    flightNumber: r.booking.flightNumber,
    total: euros(r.priceCents),
    currency: "EUR",
    // Bilan carbone de la course terminée ; null tant que les facteurs ADEME ne sont pas renseignés.
    carbon: rideCarbon(r, r.vehicle?.fuel, carbonFactors()),
    // Lien de suivi à transmettre au voyageur (page publique, sans compte) ; null pour les anciennes réservations.
    trackingUrl: r.booking.trackingToken ? `${(process.env.TRACKING_BASE_URL ?? "http://localhost:3002").replace(/\/$/, "")}/suivi/${r.booking.trackingToken}` : null,
    driver: r.driver
      ? {
          firstName: r.driver.firstName,
          phone: r.driver.phone,
          vehicle: r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : null,
          plate: r.vehicle?.plate ?? null,
          // Photo du chauffeur, seulement s'il y a consenti, montrée au voyageur pendant sa course (GET avec la clé du partenaire ; 404 tant qu'aucune photo n'est validée).
          photoUrl: r.driver.photoConsentAt ? `/v1/bookings/${r.booking.id}/driver-photo` : null,
        }
      : null,
  };
}

export const WEBHOOK_BY_STATUS: Record<string, string | undefined> = {
  CONFIRMED: "booking.confirmed",
  ASSIGNED: "driver.assigned",
  EN_ROUTE: "driver.en_route",
  ARRIVED: "driver.arrived",
  IN_PROGRESS: "ride.started",
  COMPLETED: "ride.completed",
  CANCELLED_BY_CLIENT: "booking.cancelled",
  CANCELLED_BY_PARTNER: "booking.cancelled",
};

/** Vue chauffeur d'une mission attribuée (passager, pancarte, vol, attente). */
export function driverRideView(r: RideFull & { booking: Booking & { partner?: { name: string; range?: string | null } | null } }, arrivedAt: Date | null) {
  const eff = effectivePickup(r.pickupAt, r.flightDelayMin);
  const name = `${r.booking.passengerFirstName} ${r.booking.passengerLastName}`;
  return {
    rideId: r.id, ref: r.ref, reference: `R-${r.ref}`, status: r.status, category: r.category,
    pickupAt: r.pickupAt, effectivePickupAt: eff,
    compensationCents: r.driverCompensationCents,
    rideType: r.flatRateId ? "FORFAIT" : "COMPTEUR",
    partner: partnerLabelForDriver(r, r.booking.partner?.name),
    trip: Boolean((r as any).trip),
    // Gamme du donneur d'ordre et consignes propres (dossier, service, assistance…).
    range: rangeOf(r.booking.partner?.range) ? RANGE_INFO[rangeOf(r.booking.partner?.range)!].label : null,
    instructions: driverInstructions(rangeOf(r.booking.partner?.range), r.booking.details as Details | null),
    pickup: { address: r.pickupAddress, lat: r.pickupLat, lng: r.pickupLng },
    dropoff: { address: r.dropoffAddress, lat: r.dropoffLat, lng: r.dropoffLng },
    passenger: { name, phone: r.booking.passengerPhone, language: r.booking.passengerLanguage },
    signText: r.booking.signText ?? name,
    notes: r.booking.notes,
    flight: r.booking.flightNumber
      ? {
          number: r.booking.flightNumber, status: r.flightStatus ?? "SCHEDULED", delayMin: r.flightDelayMin, earlyMin: r.flightEarlyMin, estimatedArrivalAt: r.flightEstimatedAt,
          bufferMin: r.flightBufferMin, scheduledArrivalAt: new Date(r.pickupAt.getTime() - r.flightBufferMin * 60_000),
        }
      : null,
    durationMin: Math.round(r.durationMin),
    needs: r.needs,
    // Paiement à bord par carte : montant à encaisser auprès du voyageur (prix client), commission HopCab retenue ensuite.
    payOnBoard: r.payOnBoard ? { collectCents: r.priceCents, commissionCents: r.commissionCents, status: r.onBoardPayment ?? null } : null,
    swapOfferedAt: r.swapOfferedAt,
    // Limite pour mettre la mission à l'échange (sans pénalité) ; au-delà, rendre ou appeler un sauveteur.
    swapDeadline: new Date(effectivePickup(r.pickupAt, r.flightDelayMin).getTime() - swapMinHours() * 3600_000),
    passengers: r.passengers, luggage: r.luggage, netCents: r.driverNetCents, ecoBonusCents: r.ecoBonusCents ?? 0,
    vehicle: r.vehicle ? { plate: r.vehicle.plate, model: `${r.vehicle.make} ${r.vehicle.model}` } : null,
    arrivedAt,
    // Client déclarable absent : même règle que le serveur (45 min après l'atterrissage annoncé si vol, sinon 15 min).
    noShowAllowedAt: arrivedAt ? noShowAllowedAt({ pickupAt: r.pickupAt, flightDelayMin: r.flightDelayMin, flightBufferMin: r.flightBufferMin, hasFlight: !!r.booking.flightNumber }, arrivedAt) : null,
    // Photos « Client absent » exigées avant de le déclarer (prises sur place avec la caméra de l'application).
    noShowProofsRequired: noShowMinProofs(),
  };
}
