import type { PastElection } from "./backtest-elections";
import { pairingKey, type SimulationResult } from "./simulate";

const NAME_PARTICLES = new Set(["de", "du", "la", "le"]);

/** "Marine Le Pen" -> "Le Pen"; "Jean-Luc Mélenchon" -> "Mélenchon". Older pages give full names. */
export function familyName(fullName: string): string {
  const words = fullName.trim().split(/\s+/);
  const lastTwo = words.slice(-2);
  const [first = ""] = lastTwo;
  return lastTwo.length === 2 && NAME_PARTICLES.has(first.toLowerCase())
    ? lastTwo.join(" ")
    : (words.at(-1) ?? "");
}

export interface CandidateScore {
  candidate: string;
  actual: number;
  /** Share the model expects: its mean over the runs where the candidate runs, times how often that is. */
  expected: number;
  /** Mean share over the runs where the candidate is on the ballot. */
  meanWhenRunning: number;
  low: number;
  high: number;
  shareOfScenariosRunning: number;
  /** Whether the actual result falls inside the model's 5-95% band for the runs where the candidate runs. */
  insideBand: boolean;
  qualifyProbability: number;
  winProbability: number;
}

export interface BacktestScore {
  candidates: CandidateScore[];
  /** Mean of |expected - actual| over the candidates who actually ran, in points. */
  meanAbsoluteGap: number;
  /** Expected share the model gave to names that never ran, in points. */
  phantomShare: number;
  phantoms: { candidate: string; expected: number }[];
  winnerProbability: number;
  favourite: { candidate: string; probability: number };
  /** Probability the model gave to the actual runoff pairing. */
  actualPairingProbability: number;
  droppedShare: number;
  imputedShare: number;
  runoff: { actualWinnerShare: number; modelWinnerShare: number | undefined };
}

const expectedShare = (entry: SimulationResult["candidates"][number]) =>
  entry.firstRoundMean * entry.shareOfScenariosRunning;

export function scoreForecast(result: SimulationResult, election: PastElection): BacktestScore {
  const byName = new Map(result.candidates.map((entry) => [entry.candidate, entry]));
  const candidates = Object.entries(election.firstRound).map(([candidate, actual]) => {
    const entry = byName.get(candidate);
    const meanWhenRunning = entry?.firstRoundMean ?? 0;
    const low = entry?.firstRoundLow ?? 0;
    const high = entry?.firstRoundHigh ?? 0;
    return {
      candidate,
      actual,
      expected: entry ? expectedShare(entry) : 0,
      meanWhenRunning,
      low,
      high,
      shareOfScenariosRunning: entry?.shareOfScenariosRunning ?? 0,
      insideBand: entry !== undefined && actual >= low && actual <= high,
      qualifyProbability: entry?.qualifyProbability ?? 0,
      winProbability: entry?.winProbability ?? 0,
    };
  });

  const phantoms = result.candidates
    .filter((entry) => !(entry.candidate in election.firstRound))
    .map((entry) => ({ candidate: entry.candidate, expected: expectedShare(entry) }))
    .sort((left, right) => right.expected - left.expected);

  const [first = "", second = ""] = [election.runoff.winner, election.runoff.loser].sort();
  const actualDuel = result.duels.find(
    (duel) => duel.candidates[0] === first && duel.candidates[1] === second,
  );
  const favourite = [...result.candidates].sort(
    (left, right) => right.winProbability - left.winProbability,
  )[0];

  return {
    candidates,
    meanAbsoluteGap:
      candidates.reduce((sum, entry) => sum + Math.abs(entry.expected - entry.actual), 0) /
      candidates.length,
    phantomShare: phantoms.reduce((sum, entry) => sum + entry.expected, 0),
    phantoms,
    winnerProbability: byName.get(election.runoff.winner)?.winProbability ?? 0,
    favourite: {
      candidate: favourite?.candidate ?? "",
      probability: favourite?.winProbability ?? 0,
    },
    actualPairingProbability: actualDuel?.probability ?? 0,
    droppedShare: result.droppedShare,
    imputedShare: result.imputedShare,
    runoff: {
      actualWinnerShare: election.runoff.winnerShare,
      modelWinnerShare: result.runoffAverages.get(
        pairingKey(election.runoff.winner, election.runoff.loser),
      ),
    },
  };
}
