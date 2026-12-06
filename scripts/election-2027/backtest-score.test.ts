import { describe, expect, test } from "bun:test";

import type { PastElection } from "./backtest-elections";
import { familyName, scoreForecast } from "./backtest-score";
import type { CandidateResult, SimulationResult } from "./simulate";

const candidateResult = (
  candidate: string,
  overrides: Partial<CandidateResult> = {},
): CandidateResult => ({
  candidate,
  firstRoundMean: 0,
  firstRoundLow: 0,
  firstRoundHigh: 0,
  shareOfScenariosRunning: 1,
  qualifyProbability: 0,
  winProbability: 0,
  ...overrides,
});

const election: PastElection = {
  year: 2000,
  firstRoundDate: "2000-04-01",
  firstRound: { Macron: 60, "Le Pen": 40 },
  runoff: { winner: "Macron", loser: "Le Pen", winnerShare: 70 },
};

const result: SimulationResult = {
  candidates: [
    candidateResult("Macron", {
      firstRoundMean: 50,
      firstRoundLow: 45,
      firstRoundHigh: 55,
      shareOfScenariosRunning: 0.5,
      winProbability: 0.3,
    }),
    candidateResult("Le Pen", { firstRoundMean: 30, firstRoundLow: 20, firstRoundHigh: 45 }),
    candidateResult("Juppé", {
      firstRoundMean: 20,
      shareOfScenariosRunning: 0.5,
      winProbability: 0.6,
    }),
  ],
  duels: [
    { candidates: ["Juppé", "Le Pen"], probability: 0.6, firstCandidateWinProbability: 0.7 },
    { candidates: ["Le Pen", "Macron"], probability: 0.4, firstCandidateWinProbability: 0.2 },
  ],
  runoffAverages: new Map([["Macron|Le Pen", 62]]),
  droppedShare: 0.1,
  imputedShare: 0,
  waveCount: 3,
  scenarioCount: 3,
};
const score = scoreForecast(result, election);

describe("familyName", () => {
  test("drops first names", () => {
    expect(familyName("Jean-Luc Mélenchon")).toBe("Mélenchon");
  });

  test("keeps a particle with the name", () => {
    expect(familyName("Marine Le Pen")).toBe("Le Pen");
  });

  test("leaves a bare family name alone", () => {
    expect(familyName("Le Pen")).toBe("Le Pen");
  });
});

describe("scoreForecast", () => {
  test("expects a share scaled by how often the candidate runs", () => {
    expect(score.candidates[0]?.expected).toBeCloseTo(25, 10);
  });

  test("averages the absolute gap over the real field", () => {
    expect(score.meanAbsoluteGap).toBeCloseTo((35 + 10) / 2, 10);
  });

  test("counts a candidate missing from the model as zero", () => {
    const missing = scoreForecast({ ...result, candidates: [] }, election);
    expect(missing.meanAbsoluteGap).toBe(50);
  });

  test("flags a result outside the model band", () => {
    expect(score.candidates.map((entry) => entry.insideBand)).toEqual([false, true]);
  });

  test("totals the share given to names that never ran", () => {
    expect(score.phantomShare).toBeCloseTo(10, 10);
  });

  test("reads the probability of the actual runoff pairing whichever way round it is stored", () => {
    expect(score.actualPairingProbability).toBe(0.4);
  });

  test("names the model favourite", () => {
    expect(score.favourite).toEqual({ candidate: "Juppé", probability: 0.6 });
  });

  test("reports the gap against the poll average for the actual pairing", () => {
    expect(score.runoff).toEqual({ actualWinnerShare: 70, modelWinnerShare: 62 });
  });

  test("leaves the runoff average undefined when the pairing was not polled enough", () => {
    const unpolled = scoreForecast({ ...result, runoffAverages: new Map() }, election);
    expect(unpolled.runoff.modelWinnerShare).toBeUndefined();
  });
});
