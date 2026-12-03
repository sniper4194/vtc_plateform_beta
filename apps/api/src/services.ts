import { applyDecorators, CanActivate, ExecutionContext, HttpException, Injectable, Logger, UseGuards } from "@nestjs/common";

/**
 * Recentrage sur HopCab Trip (plan « HOPCAB_TRIP_FREEZE_PLAN », choix de l'utilisateur) : les services qui ne servent pas
 * HopCab Trip sont FIGÉS, pas supprimés. Code, tables, historiques et tests restent en place ; un réglage les rouvre.
 *
 * Règles du plan (§4.2) :
 *  - refus par défaut : variable absente ou invalide = service fermé (seuls « true » et « 1 » ouvrent) ;
 *  - lu par le serveur (garde Nest) et pas seulement par les écrans ;
 *  - toute tentative d'accès à un service figé est journalisée (sans corps de requête ni donnée personnelle) ;
 *  - aucun bouton ne rouvre un service : le réglage se fait dans l'hébergeur (hPanel), par la personne qui y a accès.
 */
export const SERVICES = {
  HOPCAB_TRIP: {
    env: "SERVICE_HOPCAB_TRIP_ENABLED",
    label: "HopCab Trip",
    detail: "Courses pré-réservées des plateformes de voyage (partenaires marqués « Trip ») : devis, réservation, import, dispatch, suivi.",
  },
  B2C: {
    env: "SERVICE_B2C_ENABLED",
    label: "Réservation hors HopCab Trip",
    detail: "Pages de réservation et QR code des hôtels, espace de commande /hotel (toutes gammes : Hôtel, Dépannage, Association, Care), devis et réservations des partenaires non marqués « Trip ».",
  },
  MARKETPLACE: {
    env: "SERVICE_MARKETPLACE_ENABLED",
    label: "Mise en commun entre sociétés",
    detail: "Publication libre de courses entre sociétés (espace société, onglet Mise en commun).",
  },
  DRIVER_OPEN_SIGNUP: {
    env: "SERVICE_DRIVER_OPEN_SIGNUP_ENABLED",
    label: "Candidature libre des chauffeurs",
    detail: "Formulaire public de candidature. Le traitement des candidatures déjà reçues reste ouvert à la tour.",
  },
  LOYALTY: {
    env: "SERVICE_LOYALTY_ENABLED",
    label: "Parrainage",
    detail: "Création de codes de parrainage (chauffeurs et codes fondateurs). La prime de parrainage était déjà désactivée.",
  },
  PROMOTIONS: {
    env: "SERVICE_PROMOTIONS_ENABLED",
    label: "Promotions",
    detail: "Aucun module de promotion n'existe dans HopCab : réglage réservé.",
  },
  BIDDING: {
    env: "SERVICE_BIDDING_ENABLED",
    label: "Enchères entre chauffeurs",
    detail: "Aucun module d'enchères n'existe dans HopCab : réglage réservé. Le prix chauffeur qui monte (échelle B2B) fait partie de la politique tarifaire et n'est pas touché.",
  },
  CRM: {
    env: "SERVICE_CRM_ENABLED",
    label: "CRM (prospection)",
    detail: "Fiches, échanges et affaires de prospection. Consultation conservée, modifications fermées.",
  },
  CARBON: {
    env: "SERVICE_CARBON_ENABLED",
    label: "Bilan carbone",
    detail: "Bilan carbone des partenaires (API v1/carbon et tour).",
  },
} as const;
export type ServiceKey = keyof typeof SERVICES;

export function serviceEnabled(key: ServiceKey, env: NodeJS.ProcessEnv = process.env): boolean {
  // Changement de nom (CliCab → HopCab) : l'ancien réglage reste lu tant que le nouveau n'est pas posé dans l'hébergeur.
  const legacy = key === "HOPCAB_TRIP" ? env.SERVICE_CLICAB_TRIP_ENABLED : undefined;
  const v = (env[SERVICES[key].env] ?? legacy ?? "").trim().toLowerCase();
  return v === "true" || v === "1";
}

export const FROZEN_CODE = "SERVICE_TEMPORARILY_DISABLED";
const log = new Logger("services-figes");

/** Erreur contrôlée : 503 + code métier, aucun détail technique. La tentative est journalisée. */
export function frozen(key: ServiceKey, where: string): HttpException {
  log.warn(`Accès refusé à un service figé : ${key} (${where})`);
  return new HttpException({ statusCode: 503, code: FROZEN_CODE, message: "Ce service est temporairement suspendu." }, 503);
}

export function assertService(key: ServiceKey, where: string) {
  if (!serviceEnabled(key)) throw frozen(key, where);
}

/**
 * Courses : un partenaire « Trip » relève de HopCab Trip, tout autre donneur d'ordre relève des services hors Trip (B2C).
 * Utilisé au devis, à la réservation, à l'import et à la publication d'une course importée.
 */
export function assertPartnerService(partner: { trip?: boolean | null }, where: string) {
  assertService(partner.trip ? "HOPCAB_TRIP" : "B2C", where);
}

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

@Injectable()
class ServiceGate implements CanActivate {
  constructor(private readonly key: ServiceKey, private readonly writesOnly: boolean) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    if (this.writesOnly && !WRITE.has(req.method)) return true; // consultation des données existantes conservée (§3.3, §13.1)
    if (!serviceEnabled(this.key)) throw frozen(this.key, `${req.method} ${req.route?.path ?? req.url?.split("?")[0]}`);
    return true;
  }
}

/**
 * Ferme un contrôleur ou une route quand le service est figé. `writesOnly` : seules les modifications sont fermées, la
 * consultation de l'historique reste possible pour qui y avait déjà droit.
 */
export function RequireService(key: ServiceKey, opts: { writesOnly?: boolean } = {}) {
  return applyDecorators(UseGuards(new ServiceGate(key, !!opts.writesOnly)));
}

/** État des services pour l'écran « Modules gelés » (lecture seule). */
export function servicesState(env: NodeJS.ProcessEnv = process.env) {
  return (Object.keys(SERVICES) as ServiceKey[]).map((k) => ({ key: k, ...SERVICES[k], enabled: serviceEnabled(k, env) }));
}
