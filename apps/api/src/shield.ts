import { Inject, Injectable, Logger } from "@nestjs/common";
import { DispatchService } from "./dispatch.service";
import { fmtTime } from "./notifications";
import { PrismaService } from "./prisma";
import { SmsService } from "./sms";
import { haversineKm } from "./zones";

/**
 * HopCab Shield (document 04 du porteur de projet, priorité P0) : continuité du dispatch.
 *  - accusés de réception : offre affichée dans le Radar (DispatchOffer.seenAt), mission vue par le chauffeur (Ride.driverAckAt) ;
 *  - secours par SMS : mission attribuée encore jamais vue à l'approche du rendez-vous ; course immédiate toujours sans chauffeur
 *    après l'alerte (aux chauffeurs en ligne les plus proches, nombre limité) ;
 *  - intervention du dispatcheur : alertes « mission non confirmée » et « chauffeur pas en route » dans l'onglet Alertes.
 * Délais proposés par Claude, à confirmer (0 = désactivé). Aucune sanction automatique : la tour décide.
 */
const env = (name: string, fallback: number) => {
  const v = Number(process.env[name] ?? fallback);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
};
export const shieldConfig = () => ({
  ackSmsMin: env("SHIELD_ACK_SMS_MIN", 90),
  ackAlertMin: env("SHIELD_ACK_ALERT_MIN", 45),
  enRouteAlertMin: env("SHIELD_ENROUTE_ALERT_MIN", 15),
  immediateSmsAfterMin: env("SHIELD_IMMEDIATE_SMS_AFTER_MIN", 3),
  smsMax: env("SHIELD_SMS_MAX", 5),
});

@Injectable()
export class ShieldService {
  private log = new Logger("shield");
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(SmsService) private sms: SmsService,
    @Inject(DispatchService) private dispatch: DispatchService,
  ) {}

  /** Une fois par course et par motif (événement dans l'historique de la course). */
  private async once(rideId: string, type: string, payload: object) {
    const done = await this.prisma.rideEvent.findFirst({ where: { rideId, type }, select: { id: true } });
    if (done) return false;
    await this.prisma.rideEvent.create({ data: { rideId, type, actor: "system", payload } });
    return true;
  }

  private async send(phone: string, text: string) {
    if (!this.sms.provider) return false;
    try { await this.sms.provider.send(phone, text); return true; }
    catch (e: any) { this.log.warn(`SMS de secours : ${e?.message ?? e}`); return false; }
  }

  async sweep(now = new Date()) {
    const cfg = shieldConfig();
    let sent = 0;
    // 1. Mission attribuée (par la tour ou une société) que le chauffeur n'a jamais vue : SMS de secours.
    if (cfg.ackSmsMin > 0) {
      const rides = await this.prisma.ride.findMany({
        where: { status: "ASSIGNED", driverAckAt: null, pickupAt: { gt: now, lte: new Date(now.getTime() + cfg.ackSmsMin * 60_000) }, events: { none: { type: "shield.ack_sms" } } },
        include: { driver: { select: { phone: true } } },
      });
      for (const r of rides) {
        if (!r.driver || !(await this.once(r.id, "shield.ack_sms", { minutesBefore: Math.round((r.pickupAt.getTime() - now.getTime()) / 60_000) }))) continue;
        if (await this.send(r.driver.phone, `HopCab : mission R-${r.ref} à ${fmtTime(r.pickupAt)} (${r.pickupAddress}). Ouvrez l'application pour la confirmer.`)) sent++;
      }
    }
    // 2. Course immédiate toujours sans chauffeur quelques minutes après l'alerte : SMS aux chauffeurs en ligne les plus proches.
    if (cfg.immediateSmsAfterMin > 0 && cfg.smsMax > 0) {
      const rides = await this.prisma.ride.findMany({
        where: {
          status: "DISPATCHING", driverId: null, pickupAt: { gt: new Date(now.getTime() - 15 * 60_000) },
          AND: [
            { events: { some: { type: "dispatch.immediate", createdAt: { lte: new Date(now.getTime() - cfg.immediateSmsAfterMin * 60_000) } } } },
            { events: { none: { type: "shield.immediate_sms" } } },
          ],
        },
      });
      for (const r of rides) {
        const { rested } = await this.dispatch.eligibleDrivers(r, { requireAvailable: true });
        const dist = (d: (typeof rested)[number]) => (d.lastLat != null && d.lastLng != null ? haversineKm({ lat: d.lastLat, lng: d.lastLng }, { lat: r.pickupLat, lng: r.pickupLng }) : Infinity);
        const nearest = [...rested].sort((a, b) => dist(a) - dist(b)).slice(0, cfg.smsMax);
        if (!(await this.once(r.id, "shield.immediate_sms", { drivers: nearest.map((d) => d.id) }))) continue;
        for (const d of nearest) {
          if (await this.send(d.phone, `HopCab : course immédiate sans chauffeur, prise en charge à ${fmtTime(r.pickupAt)} (${r.pickupAddress}). Ouvrez le Radar pour la prendre.`)) sent++;
        }
      }
    }
    return sent;
  }

  /** Alertes de la tour : missions non confirmées par le chauffeur, et chauffeurs pas encore en route à l'approche du rendez-vous. */
  async alerts(now = new Date()) {
    const cfg = shieldConfig();
    const out: any[] = [];
    const include = { booking: { include: { partner: true } }, driver: true } as const;
    if (cfg.ackAlertMin > 0) {
      const rides = await this.prisma.ride.findMany({ where: { status: "ASSIGNED", driverAckAt: null, pickupAt: { gt: new Date(now.getTime() - 60 * 60_000), lte: new Date(now.getTime() + cfg.ackAlertMin * 60_000) } }, include, orderBy: { pickupAt: "asc" } });
      for (const r of rides) out.push({ reason: "NO_ACK", rideId: r.id, ref: r.ref, pickupAt: r.pickupAt, pickup: r.pickupAddress, partner: r.booking.partner?.name, driver: r.driver ? `${r.driver.firstName} ${r.driver.lastName}` : null, phone: r.driver?.phone ?? null });
    }
    if (cfg.enRouteAlertMin > 0) {
      const rides = await this.prisma.ride.findMany({ where: { status: "ASSIGNED", driverAckAt: { not: null }, pickupAt: { gt: new Date(now.getTime() - 60 * 60_000), lte: new Date(now.getTime() + cfg.enRouteAlertMin * 60_000) } }, include, orderBy: { pickupAt: "asc" } });
      for (const r of rides) out.push({ reason: "NOT_EN_ROUTE", rideId: r.id, ref: r.ref, pickupAt: r.pickupAt, pickup: r.pickupAddress, partner: r.booking.partner?.name, driver: r.driver ? `${r.driver.firstName} ${r.driver.lastName}` : null, phone: r.driver?.phone ?? null });
    }
    return out;
  }

  /** Pour la tour : combien de chauffeurs ont vu l'offre d'une course (accusés de réception). */
  async offerReceipts(rideId: string) {
    const offers = await this.prisma.dispatchOffer.findMany({ where: { rideId }, select: { seenAt: true } });
    return { offered: offers.length, seen: offers.filter((o) => o.seenAt).length };
  }
}
