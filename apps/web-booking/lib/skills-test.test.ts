import { describe, expect, it } from "vitest";
import { answeredCount, clock, firstUnanswered, tokenFromHash } from "./skills-test";

describe("test de candidature : affichage", () => {
  it("lit le jeton dans le fragment", () => {
    const t = "abcdefghijklmnopqrstuvwxyz012345";
    expect(tokenFromHash(`#t=${t}`)).toBe(t);
    expect(tokenFromHash(`#x=1&t=${t}`)).toBe(t);
    expect(tokenFromHash("#t=court")).toBeNull();
    expect(tokenFromHash("")).toBeNull();
  });
  it("affiche le chrono", () => {
    expect(clock(1500)).toBe("25:00");
    expect(clock(61.9)).toBe("1:01");
    expect(clock(-5)).toBe("0:00");
  });
  it("compte les réponses et trouve la première question oubliée", () => {
    expect(answeredCount({ "0": 1, "2": 0 })).toBe(2);
    expect(firstUnanswered(3, { "0": 1, "2": 0 })).toBe(1);
    expect(firstUnanswered(2, { "0": 1, "1": 0 })).toBe(-1);
  });
});
