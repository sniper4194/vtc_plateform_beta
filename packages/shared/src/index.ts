import { z } from "zod";

export const VehicleCategorySchema = z.enum(["BERLINE", "BUSINESS", "VAN", "GREEN", "PRESTIGE"]);

export const RideStatusSchema = z.enum([
  "CREATED", "QUOTED", "CONFIRMED", "DISPATCHING", "ASSIGNED", "EN_ROUTE",
  "ARRIVED", "IN_PROGRESS", "COMPLETED",
  "CANCELLED_BY_CLIENT", "CANCELLED_BY_PARTNER", "NO_SHOW", "DISPUTED", "REFUNDED",
]);
export type RideStatus = z.infer<typeof RideStatusSchema>;

/** Transitions autorisées de la machine à états d'une course. */
export const RIDE_TRANSITIONS: Record<RideStatus, RideStatus[]> = {
  CREATED: ["QUOTED", "CONFIRMED", "CANCELLED_BY_CLIENT"],
  QUOTED: ["CONFIRMED", "CANCELLED_BY_CLIENT"],
  CONFIRMED: ["DISPATCHING", "CANCELLED_BY_CLIENT", "CANCELLED_BY_PARTNER"],
  DISPATCHING: ["ASSIGNED", "CANCELLED_BY_CLIENT", "CANCELLED_BY_PARTNER"],
  // annulation chauffeur => retour en DISPATCHING
  ASSIGNED: ["EN_ROUTE", "DISPATCHING", "CANCELLED_BY_CLIENT", "CANCELLED_BY_PARTNER"],
  EN_ROUTE: ["ARRIVED", "DISPATCHING", "CANCELLED_BY_CLIENT", "CANCELLED_BY_PARTNER"],
  ARRIVED: ["IN_PROGRESS", "NO_SHOW", "CANCELLED_BY_CLIENT"],
  IN_PROGRESS: ["COMPLETED", "DISPUTED"],
  COMPLETED: ["DISPUTED"],
  CANCELLED_BY_CLIENT: ["REFUNDED"],
  CANCELLED_BY_PARTNER: ["REFUNDED"],
  NO_SHOW: ["DISPUTED"],
  DISPUTED: ["REFUNDED", "COMPLETED"],
  REFUNDED: [],
};

export function canTransition(from: RideStatus, to: RideStatus): boolean {
  return RIDE_TRANSITIONS[from].includes(to);
}

export const LocationSchema = z.object({
  address: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const QuoteRequestSchema = z.object({
  pickup: LocationSchema,
  dropoff: LocationSchema,
  pickupAt: z.string().datetime(),
  category: VehicleCategorySchema,
  passengers: z.number().int().min(1).max(8),
  luggage: z.number().int().min(0).max(12).default(0),
  flightNumber: z.string().regex(/^[A-Z0-9]{2}\d{1,4}$/).optional(),
});
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>;

/** Besoins particuliers du voyageur : la mission n'est proposée qu'aux véhicules équipés en conséquence. */
/** WHEELCHAIR : fauteuil pliable rangé dans le coffre. TPMR : véhicule adapté (rampe ou élévateur, le passager reste dans son fauteuil), validé par la tour. */
/** WOMEN_DRIVER (CliCab Women) : une conductrice est demandée ; seules les conductrices validées par la tour reçoivent la course. */
export const NEEDS = ["CHILD_SEAT", "BOOSTER", "WHEELCHAIR", "PET", "TPMR", "WOMEN_DRIVER"] as const;
/** Besoins liés au véhicule (équipements) ; WOMEN_DRIVER concerne la personne, pas le véhicule. */
export const VEHICLE_NEEDS = ["CHILD_SEAT", "BOOSTER", "WHEELCHAIR", "PET", "TPMR"] as const;
export const NeedSchema = z.enum(NEEDS);
export type Need = z.infer<typeof NeedSchema>;

export const BookingRequestSchema = z.object({
  quoteId: z.string().uuid(),
  externalReference: z.string().max(100).optional(),
  /** Texte de la pancarte d'accueil (par défaut : nom du passager). */
  signText: z.string().max(100).optional(),
  /** Consignes de rendez-vous (terminal, porte, étage…). */
  notes: z.string().max(500).optional(),
  /** Délai (min) entre l'atterrissage prévu et la prise en charge ; le retard de vol se mesure sur l'atterrissage. */
  flightBufferMin: z.number().int().min(0).max(180).optional(),
  /** Besoins particuliers (siège enfant, rehausseur, fauteuil roulant, animal). */
  needs: z.array(NeedSchema).max(NEEDS.length).optional(),
  /** Paiement à bord par carte : le voyageur paie le chauffeur, équipé d'un terminal ; seuls ces chauffeurs reçoivent la course. */
  payOnBoard: z.boolean().optional(),
  passenger: z.object({
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    phone: z.string().min(6),
    email: z.string().email().optional(),
    language: z.string().length(2).default("fr"),
  }),
});
export type BookingRequest = z.infer<typeof BookingRequestSchema>;

export const WEBHOOK_EVENTS = [
  "booking.confirmed", "driver.assigned", "driver.en_route", "driver.arrived",
  "ride.started", "ride.completed", "booking.cancelled", "flight.delayed", "flight.updated", "booking.at_risk", "ride.proof_added", "ride.status_corrected",
] as const;
