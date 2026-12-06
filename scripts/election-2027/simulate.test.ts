import { describe, expect, test } from "bun:test";

import type { FirstRoundRow, SecondRoundRow } from "./parse-polls";
import {
  adjustShares,
  horizonScale,
  imputeRunoffShare,
  loadScenarios,
  recencyWeight,
  runoffAverages,
  runoffEvidence,
  simulate,
} from "./simulate";

const firstRoundRow = (
  poll: string,
  date: string,
  candidate: string,
  value: number,
): FirstRoundRow => ({
  table: 0,
  poll,
  pollster: "Ifop",
  date,
  sample: 1000,
  candidate,
  value,
});
const runoffRow = (date: string, valueA: number): SecondRoundRow => ({
  matchup: "Hypothèse Mélenchon – Le Pen",
  pollster: "Ifop",
  date,
  sample: 1000,
  candidateA: "Mélenchon",
  valueA,
  candidateB: "Le Pen",
  valueB: 100 - valueA,
});

const firstRound = [
  firstRoundRow("0-1", "2026-09-01", "Le Pen", 40),
  firstRoundRow("0-1", "2026-09-01", "Mélenchon", 30),
  firstRoundRow("0-1", "2026-09-01", "Attal", 10),
  firstRoundRow("0-2", "2026-09-01", "Le Pen", 40),
  firstRoundRow("0-2", "2026-09-01", "Mélenchon", 30),
  firstRoundRow("0-3", "2026-06-01", "Le Pen", 20),
];
const secondRound = [
  runoffRow("2026-09-01", 30),
  runoffRow("2026-09-02", 30),
  runoffRow("2026-09-03", 30),
];

describe("recencyWeight", () => {
  test("halves every 30 days", () => {
    expect(recencyWeight("2026-09-01", "2026-10-01")).toBeCloseTo(0.5, 5);
  });
});

describe("loadScenarios", () => {
  const { shares, weights } = loadScenarios(firstRound, "2026-10-01");

  test("ignores polls from before the candidacy was confirmed", () => {
    expect(shares).toHaveLength(2);
  });

  test("splits a wave's weight between its scenarios", () => {
    expect(weights[0]).toBeCloseTo(weights[1] ?? 0, 10);
  });
});

describe("windowStart", () => {
  test("lets a replay of an older election take polls from before the 2027 candidacy date", () => {
    expect(loadScenarios(firstRound, "2026-10-01", "2026-05-01").shares).toHaveLength(3);
  });
});

describe("runoffAverages", () => {
  test("stores each pairing both ways round", () => {
    expect(runoffAverages(secondRound, "2026-10-01").get("Le Pen|Mélenchon")).toBeCloseTo(70, 5);
  });

  test("leaves out pairings with fewer than three polls", () => {
    expect(runoffAverages(secondRound.slice(0, 2), "2026-10-01").size).toBe(0);
  });
});

describe("simulate", () => {
  const result = simulate(firstRound, secondRound, { asOf: "2026-10-01", simulations: 20_000 });
  const lePen = result.candidates.find((candidate) => candidate.candidate === "Le Pen");

  test("gives the clear runoff favourite most wins", () => {
    expect(lePen?.winProbability).toBeGreaterThan(0.9);
  });

  test("is reproducible for the same inputs", () => {
    const again = simulate(firstRound, secondRound, { asOf: "2026-10-01", simulations: 20_000 });
    expect(again.candidates).toEqual(result.candidates);
  });
});

describe("horizonScale", () => {
  test("is 1 six months before the vote", () => {
    expect(horizonScale("2026-10-18", "2027-04-18")).toBeCloseTo(1, 1);
  });

  test("doubles the error at 24 months and no further", () => {
    expect(horizonScale("2024-04-18", "2027-04-18")).toBeCloseTo(2, 5);
  });

  test("keeps a floor in the last weeks", () => {
    expect(horizonScale("2027-04-10", "2027-04-18")).toBeCloseTo(Math.sqrt(1 / 6), 5);
  });
});

describe("adjustShares", () => {
  const row = [Float64Array.from([0.5, 0.3, 0.2])];

  test("takes the assumed overstatement off the Le Pen column", () => {
    const [adjusted] = adjustShares(row, 0, 10, 0);
    expect(adjusted?.[0]).toBeCloseTo(0.4 / 0.9, 10);
  });

  test("squeezes the smallest candidate with consolidation", () => {
    const [adjusted] = adjustShares(row, 0, 0, 1);
    expect(adjusted?.[2]).toBeLessThan(0.2);
  });

  test("keeps every row summing to one", () => {
    const [adjusted] = adjustShares(row, 0, 5, 0.5);
    expect(adjusted?.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 10);
  });
});

describe("imputeRunoffShare", () => {
  const pollRows = (candidateA: string, candidateB: string, valueA: number, count: number) =>
    Array.from({ length: count }, () => ({
      ...runoffRow("2026-09-01", valueA),
      candidateA,
      candidateB,
      valueB: 100 - valueA,
    }));
  const evidence = runoffEvidence(
    [...pollRows("Attal", "Le Pen", 60, 3), ...pollRows("Mélenchon", "Le Pen", 55, 3)],
    "2026-10-01",
  );

  test("multiplies the odds through a common opponent", () => {
    expect(imputeRunoffShare("Attal", "Mélenchon", evidence)).toBeCloseTo(55.1, 0);
  });

  test("is the mirror image the other way round", () => {
    const forward = imputeRunoffShare("Attal", "Mélenchon", evidence) ?? 0;
    expect(imputeRunoffShare("Mélenchon", "Attal", evidence)).toBeCloseTo(100 - forward, 5);
  });

  test("gives up when no opponent links the two", () => {
    expect(imputeRunoffShare("Attal", "Zemmour", evidence)).toBeUndefined();
  });

  test("uses a pairing's own one or two polls", () => {
    const sparse = runoffEvidence(pollRows("Attal", "Mélenchon", 40, 2), "2026-10-01");
    expect(imputeRunoffShare("Attal", "Mélenchon", sparse)).toBeCloseTo(40, 5);
  });
});

describe("simulate with sparse runoff polls", () => {
  const sparseRunoffs = secondRound.slice(0, 2);
  const result = simulate(firstRound, sparseRunoffs, { asOf: "2026-10-01", simulations: 20_000 });

  test("estimates a pairing with too few polls instead of dropping its runs", () => {
    expect(result.imputedShare).toBeGreaterThan(0.9);
    expect(result.droppedShare).toBeLessThan(0.1);
  });

  test("has nothing to impute from without any runoff poll", () => {
    expect(simulate(firstRound, [], { asOf: "2026-10-01", simulations: 2_000 }).droppedShare).toBe(
      1,
    );
  });
});

describe("lePenFirstRoundBias", () => {
  const find = (settings: { lePenFirstRoundBias?: number }) =>
    simulate(firstRound, secondRound, {
      asOf: "2026-10-01",
      simulations: 20_000,
      ...settings,
    }).candidates.find((candidate) => candidate.candidate === "Le Pen")?.firstRoundMean ?? 0;

  test("lowers her expected first-round share", () => {
    expect(find({ lePenFirstRoundBias: 5 })).toBeLessThan(find({}));
  });
});
