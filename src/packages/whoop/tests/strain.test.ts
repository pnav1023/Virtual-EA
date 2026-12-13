import { describe, expect, it } from "vitest";
import {
  cycleDate,
  estimateStrainTarget,
  parseStrainTarget,
  strainGoalMet,
  strainNeeded,
  strainTarget,
} from "../strain.js";

describe("estimated strain target", () => {
  it.each([
    // Worked from WHOOP's bands: red is light (0-9), yellow moderate
    // (10-13), green high (14-17).
    [0, 6],
    [20, 8.2],
    [33, 9.6],
    [50, 11.5],
    [66, 13.3],
    [80, 14.8],
    [100, 17],
  ])("is %d%% recovery → %d", (recovery, target) => {
    expect(estimateStrainTarget(recovery)).toBe(target);
  });
});

describe("strain target", () => {
  it("uses his number from the WHOOP app when he gave one", () => {
    expect(strainTarget({ userTarget: 12.4, recoveryScore: 80 })).toEqual({
      value: 12.4,
      source: "whoop_app",
      recoveryScore: null,
    });
  });

  it("falls back to an estimate from recovery", () => {
    expect(strainTarget({ userTarget: null, recoveryScore: 50 })).toEqual({
      value: 11.5,
      source: "estimated",
      recoveryScore: 50,
    });
  });

  it("has no target without either", () => {
    expect(strainTarget({ userTarget: null, recoveryScore: null })).toBeNull();
  });
});

describe("strain goal", () => {
  it.each([
    // target, needed
    [12.4, 9.3],
    [14, 10.5],
    [10, 7.5],
    [13.3, 10],
    [9.6, 7.2],
    [11.5, 8.7], // 8.625 rounds up
  ])("needs 75%% of %d: %d", (target, needed) => {
    expect(strainNeeded(target)).toBe(needed);
  });

  it.each([
    [9.3, 12.4, true],
    [9.25, 12.4, true], // WHOOP shows 9.3
    [9.24, 12.4, false], // WHOOP shows 9.2
    [15, 12.4, true],
    [8.6, 11.5, false],
    [8.7, 11.5, true],
  ])("Day Strain %d against target %d: met is %s", (strain, target, met) => {
    expect(strainGoalMet(strain, target)).toBe(met);
  });
});

describe("cycle date", () => {
  it("is the day he woke up when he fell asleep before midnight", () => {
    // 23:30 in New York on Dec 13.
    expect(cycleDate(new Date("2026-12-14T04:30:00Z"), "-05:00")).toBe(
      "2026-12-14"
    );
  });

  it("is the same day when he fell asleep after midnight", () => {
    // 01:15 in India on Dec 14.
    expect(cycleDate(new Date("2026-12-13T19:45:00Z"), "+05:30")).toBe(
      "2026-12-14"
    );
  });
});

describe("his reply", () => {
  it.each([
    ["12.4", 12.4],
    [" 9 ", 9],
    ["13,5", 13.5],
    ["21", 21],
  ])("reads %s as %d", (text, value) => {
    expect(parseStrainTarget(text)).toBe(value);
  });

  it.each(["0", "22", "12.4 today", "hello", "", "1.2.3"])(
    "ignores %j",
    (text) => {
      expect(parseStrainTarget(text)).toBeNull();
    }
  );
});
