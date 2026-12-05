import { Body, Controller, Get, HttpException, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { SlidingLimiter } from "./hardening";
import { parse } from "./http";
import { LEVELS } from "./recruitment";
import { RecruitmentService } from "./recruitment.service";
import { SkillsTestService } from "./skills-test.service";
import { phoneField } from "./schemas";
import { AdminGuard, AdminOnly, DriverGuard } from "./security";
import { RequireService } from "./services";

const ApplySchema = z.object({
  firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80),
  phone: phoneField, email: z.string().trim().email().max(200),
  yearsExperience: z.number().int().min(0).max(60),
  otherPlatforms: z.array(z.object({ name: z.string().trim().min(1).max(60), rating: z.number().min(0).max(5).optional() })).max(6).optional(),
  referralCode: z.string().trim().min(6).max(30),
  consent: z.literal(true, { errorMap: () => ({ message: "Le consentement est nécessaire pour traiter votre candidature" }) }),
});

/** Dépôt de candidature : public, donc limité par adresse IP (5 par heure) et sans aucune information sur les codes existants. */
@Controller("apply")
@RequireService("DRIVER_OPEN_SIGNUP", { writesOnly: true })
export class ApplyController {
  constructor(@Inject(RecruitmentService) private svc: RecruitmentService, @Inject(SkillsTestService) private skills: SkillsTestService) {}
  private limiter = new SlidingLimiter();
  private testLimiter = new SlidingLimiter();
  /** Test en ligne : jeton dans le corps (pas dans l'adresse, donc pas dans les journaux). Limite large : ~30 appels par test. */
  private test(req: any, body: unknown) {
    if (!this.testLimiter.allow(req.ip ?? "?", Number(process.env.SKILLS_TEST_IP_PER_HOUR) || 300, 3_600_000)) throw new HttpException("Trop de requêtes, réessayez plus tard", 429);
    return parse(z.object({ token: z.string().trim().min(20).max(64) }).passthrough(), body);
  }
  @Post("test/state") testState(@Req() req: any, @Body() body: unknown) { return this.skills.state(this.test(req, body).token); }
  @Post("test/start") testStart(@Req() req: any, @Body() body: unknown) { return this.skills.start(this.test(req, body).token); }
  @Post("test/answer") testAnswer(@Req() req: any, @Body() body: unknown) {
    this.test(req, body);
    const b = parse(z.object({ token: z.string().trim().min(20).max(64), index: z.number().int().min(0).max(999), choice: z.number().int().min(0).max(9) }), body);
    return this.skills.answer(b.token, b.index, b.choice);
  }
  @Post("test/finish") testFinish(@Req() req: any, @Body() body: unknown) { return this.skills.finish(this.test(req, body).token); }
  @Post()
  apply(@Req() req: any, @Body() body: unknown) {
    const max = Number(process.env.APPLY_IP_PER_HOUR) || 5;
    if (!this.limiter.allow(req.ip ?? "?", max, 3_600_000)) throw new HttpException("Trop de tentatives, réessayez plus tard", 429);
    return this.svc.apply(parse(ApplySchema, body));
  }
}

const ChecksSchema = z.object({
  cardProValidUntil: z.coerce.date().optional(),
  licencePoints: z.number().int().min(0).max(12).optional(),
  licenceNoSuspension: z.boolean().optional(),
  honorStatement: z.boolean().optional(),
});
const TestsSchema = z.object({
  frenchScore: z.number().int().min(0).max(100).optional(), englishLevel: z.enum(LEVELS).optional(), ethicsScore: z.number().int().min(0).max(100).optional(),
}).refine((v) => Object.keys(v).length > 0, "Aucun résultat fourni");

@Controller("admin/applications")
@UseGuards(AdminGuard)
@AdminOnly() // données personnelles : réservé aux administrateurs
export class AdminRecruitmentController {
  constructor(@Inject(RecruitmentService) private svc: RecruitmentService, @Inject(SkillsTestService) private skills: SkillsTestService) {}
  // Banque de questions du test (avant « :id » : sinon « test-bank » serait pris pour un identifiant).
  @Get("test-bank") bankInfo() { return this.skills.bankInfo(); }
  @Get("test-bank/template") bankTemplate() { return this.skills.template(); }
  @Post("test-bank") bankImport(@Req() req: any, @Body() body: unknown) { return this.skills.importBank((body as any)?.questions ?? body, req.admin.actor); }
  @Post("test-bank/reset") bankReset(@Req() req: any) { return this.skills.resetBank(req.admin.actor); }
  @Get() list(@Query("status") status?: string) { return this.svc.list(status); }
  @Get("codes") codes() { return this.svc.adminCodes(); }
  @Get("tree") tree() { return this.svc.tree(); }
  @Post("codes") @RequireService("LOYALTY") founder(@Req() req: any, @Body() body: unknown) {
    const b = parse(z.object({ label: z.string().trim().min(2).max(80), count: z.number().int().min(1).max(50).default(1), maxUses: z.number().int().min(1).max(20).default(1) }), body);
    return this.svc.createFounderCodes(req.admin.actor, b.label, b.count, b.maxUses);
  }
  @Post("codes/:id/revoke") revoke(@Req() req: any, @Param("id") id: string) { return this.svc.revokeCode(id, req.admin.actor); }
  @Get(":id") get(@Param("id") id: string) { return this.svc.get(id); }
  @Post(":id/checks") checks(@Req() req: any, @Param("id") id: string, @Body() body: unknown) { return this.svc.setChecks(id, req.admin.actor, parse(ChecksSchema, body)); }
  @Post(":id/tests") tests(@Req() req: any, @Param("id") id: string, @Body() body: unknown) { return this.svc.setTests(id, req.admin.actor, parse(TestsSchema, body)); }
  @Post(":id/skill-test/renew") renewTest(@Req() req: any, @Param("id") id: string) { return this.svc.renewSkillTest(id, req.admin.actor); }
  @Post(":id/interview") interview(@Req() req: any, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.setInterview(id, req.admin.actor, parse(z.object({ notes: z.string().trim().min(3).max(2000) }), body).notes);
  }
  @Post(":id/accept") accept(@Req() req: any, @Param("id") id: string) { return this.svc.accept(id, req.admin.actor); }
  @Post(":id/reject") reject(@Req() req: any, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.reject(id, req.admin.actor, parse(z.object({ reason: z.string().trim().min(5).max(500) }), body).reason);
  }
  @Post(":id/anonymize") anonymize(@Req() req: any, @Param("id") id: string) { return this.svc.anonymize(id, req.admin.actor).then(() => ({ ok: true })); }
}

@Controller("driver/referral")
@UseGuards(DriverGuard)
@RequireService("LOYALTY", { writesOnly: true })
export class DriverReferralController {
  constructor(@Inject(RecruitmentService) private svc: RecruitmentService) {}
  @Get() mine(@Req() req: any) { return this.svc.driverCodes(req.driverId); }
  @Post() create(@Req() req: any) { return this.svc.createDriverCode(req.driverId); }
}
