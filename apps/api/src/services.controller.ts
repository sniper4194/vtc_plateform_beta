import { Controller, Get, UseGuards } from "@nestjs/common";
import { AdminGuard, AnyStaff } from "./security";
import { SERVICES, serviceEnabled, servicesState, type ServiceKey } from "./services";

/** Écran « Modules gelés » de la tour : lecture seule. Aucune route ne change l'état d'un service (réglage dans l'hébergeur). */
@Controller("admin/services")
@UseGuards(AdminGuard)
@AnyStaff()
export class AdminServicesController {
  @Get() list() { return servicesState(); }
}

/** Pour les écrans (espace société, pages voyageur, application) : quels services sont ouverts. Rien de sensible. */
@Controller("public/services")
export class PublicServicesController {
  @Get() list() { return Object.fromEntries((Object.keys(SERVICES) as ServiceKey[]).map((k) => [k, serviceEnabled(k)])); }
}
