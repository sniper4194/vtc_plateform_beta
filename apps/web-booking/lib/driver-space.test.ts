import { describe, expect, it } from "vitest";
import { apiMessage, eur, parisWhen, parseEuros, remainingLabel, takePath, untilLabel } from "./driver-space";

describe("espace chauffeur web", () => {
  it("lit une proposition en euros comme l'application", () => {
    expect(parseEuros("38,50")).toBe(3850);
    expect(parseEuros("38.5 €")).toBe(3850);
    expect(parseEuros("0")).toBeNull();
    expect(parseEuros("abc")).toBeNull();
    expect(parseEuros("12,345")).toBeNull();
  });

  it("accepte une offre encore valable, sinon prend la course dans la liste", () => {
    expect(takePath({ rideId: "r1", offerId: "o1", secondsLeft: 30 })).toBe("/driver/offers/o1/accept");
    expect(takePath({ rideId: "r1", offerId: "o1", secondsLeft: 0 })).toBe("/driver/open-rides/r1/take");
    expect(takePath({ rideId: "r1", offerId: null, secondsLeft: null })).toBe("/driver/open-rides/r1/take");
  });

  it("affiche l'heure de Paris et le délai", () => {
    const now = new Date("2026-12-05T10:00:00Z");
    expect(parisWhen("2026-12-05T14:30:00Z", now)).toBe("Aujourd'hui 15:30");
    expect(parisWhen("2026-12-06T07:05:00Z", now)).toBe("Demain 08:05");
    expect(untilLabel(25)).toBe("dans 25 min");
    expect(untilLabel(135)).toBe("dans 2 h 15");
    expect(untilLabel(3000)).toBe("dans 2 jours");
  });

  it("formule les messages", () => {
    expect(eur(3340)).toMatch(/33,40/);
    expect(remainingLabel(2, 3)).toBe("2 propositions restantes sur 3");
    expect(remainingLabel(0, 3)).toMatch(/accepter le prix affiché/);
    expect(apiMessage(401, null)).toMatch(/reconnectez/);
    expect(apiMessage(401, { message: "Unauthorized" }, false)).toBe("Numéro ou mot de passe incorrect.");
    expect(apiMessage(401, { message: "Identifiants invalides" }, false)).toBe("Identifiants invalides");
    expect(apiMessage(409, { message: "Course déjà prise" })).toBe("Course déjà prise");
    expect(apiMessage(400, { errors: { fieldErrors: { phone: ["Numéro invalide"] } } })).toBe("Numéro invalide");
  });
});
