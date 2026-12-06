import type { FirstRoundRow, SecondRoundRow } from "./parse-polls";
import { createRandom } from "./random";

/** Le Pen's candidacy was confirmed on this day, after her ineligibility was reduced on appeal. */
export const ELIGIBILITY_DATE = "2026-07-08";
export const LE_PEN = "Le Pen";
export const HALF_LIFE_DAYS = 30;
export const DEGREES_OF_FREEDOM = 5;
/** First round of the 2027 election, set by the Conseil des ministres on 1 July 2026. */
export const ELECTION_DATE = "2027-04-18";
/** Polling error and consolidation are specified at this distance from the first round, and scale with it. */
export const REFERENCE_HORIZON_MONTHS = 6;
const MINIMUM_HORIZON_MONTHS = 1;
const MAXIMUM_HORIZON_MONTHS = 24;
const DAYS_PER_MONTH = 30.44;
/**
 * First-round error, as a fraction of sqrt(share * (1 - share)), at the reference horizon. Chosen so the
 * 5-95% band of a candidate's share holds the real result about nine times in ten when replayed on 2017
 * and 2022 at 3, 6 and 12 months out (`bun run election:backtest`); 0.10 held it two times in three.
 */
export const CENTRAL_ERROR_SCALE = 0.25;
/**
 * Exponent added to every share (share ** (1 + c), renormalised) at the reference horizon: fragmented
 * fields consolidate behind the leaders as the campaign narrows, so small candidates fade.
 */
export const CONSOLIDATION = 0.15;
/** Points, runoff share at the reference horizon. */
export const RUNOFF_ERROR_STANDARD_DEVIATION = 4.5;
/** A runoff pairing no poll covers is estimated through common opponents, with this much extra uncertainty. */
export const IMPUTED_RUNOFF_ERROR_MULTIPLIER = 1.5;
export const RUNOFF_CORRELATION_WITH_LE_PEN = 0.5;
/** Pairings with fewer runoff polls are estimated through common opponents instead of averaged directly. */
export const MINIMUM_RUNOFF_POLLS = 3;
export const SIMULATIONS = 200_000;
export const SEED = 2027;
/** Le Pen polled around 34% when the model was built; scales her first-round surprise into runoff points. */
const LE_PEN_REFERENCE_SHARE = 0.34;
const DAY_IN_MILLISECONDS = 86_400_000;

export interface SimulationSettings {
  asOf: string;
  /** First poll date taken into account; defaults to the day Le Pen's candidacy was confirmed. */
  windowStart?: string;
  /** First round the forecast looks towards; sets how far out `asOf` is. */
  electionDate?: string;
  errorScale?: number;
  consolidation?: number;
  runoffErrorStandardDeviation?: number;
  /** Points by which the first-round polls are assumed to overstate Le Pen. */
  lePenFirstRoundBias?: number;
  /** Points by which the runoff polls are assumed to overstate Le Pen. */
  lePenRunoffBias?: number;
  simulations?: number;
}

export interface CandidateResult {
  candidate: string;
  /** Mean first-round share, in points, over the runs where the candidate is on the ballot. */
  firstRoundMean: number;
  firstRoundLow: number;
  firstRoundHigh: number;
  shareOfScenariosRunning: number;
  qualifyProbability: number;
  winProbability: number;
}

export interface DuelResult {
  candidates: [string, string];
  probability: number;
  /** Probability that `candidates[0]` wins when this duel happens. */
  firstCandidateWinProbability: number;
}

export interface SimulationResult {
  candidates: CandidateResult[];
  duels: DuelResult[];
  runoffAverages: Map<string, number>;
  /** Share of runs with no estimate at all for their runoff pairing, which are left out. */
  droppedShare: number;
  /** Share of the kept runs whose runoff pairing was estimated through common opponents. */
  imputedShare: number;
  waveCount: number;
  scenarioCount: number;
}

export function recencyWeight(date: string, asOf: string): number {
  const ageDays = (Date.parse(asOf) - Date.parse(date)) / DAY_IN_MILLISECONDS;
  return 0.5 ** (ageDays / HALF_LIFE_DAYS);
}

const isInWindow = (date: string, asOf: string, windowStart: string) =>
  date >= windowStart && date <= asOf;
export const pairingKey = (candidateA: string, candidateB: string) => `${candidateA}|${candidateB}`;

/**
 * One row per first-round scenario, shares normalised to 1. A poll wave (one pollster, one date) is
 * weighted by recency and split evenly between its scenarios, so a firm testing six lists does not
 * count six times.
 */
export function loadScenarios(
  firstRound: FirstRoundRow[],
  asOf: string,
  windowStart = ELIGIBILITY_DATE,
) {
  const scenarioRows = new Map<
    string,
    { wave: string; date: string; shares: Map<string, number> }
  >();
  for (const row of firstRound) {
    if (!isInWindow(row.date, asOf, windowStart)) continue;
    const scenario = scenarioRows.get(row.poll) ?? {
      wave: `${row.pollster} ${row.date}`,
      date: row.date,
      shares: new Map<string, number>(),
    };
    scenario.shares.set(row.candidate, (scenario.shares.get(row.candidate) ?? 0) + row.value);
    scenarioRows.set(row.poll, scenario);
  }

  const scenarios = [...scenarioRows.values()];
  const candidates = [
    ...new Set(scenarios.flatMap((scenario) => [...scenario.shares.keys()])),
  ].sort();
  const scenariosPerWave = new Map<string, number>();
  for (const scenario of scenarios)
    scenariosPerWave.set(scenario.wave, (scenariosPerWave.get(scenario.wave) ?? 0) + 1);

  const shares = scenarios.map((scenario) => {
    const total = [...scenario.shares.values()].reduce((sum, value) => sum + value, 0);
    return Float64Array.from(
      candidates,
      (candidate) => (scenario.shares.get(candidate) ?? 0) / total,
    );
  });
  const weights = scenarios.map(
    (scenario) => recencyWeight(scenario.date, asOf) / (scenariosPerWave.get(scenario.wave) ?? 1),
  );
  return { candidates, shares, weights, waveCount: scenariosPerWave.size };
}

export interface RunoffEvidence {
  /** Recency-weighted share of the first candidate of the key, in points. */
  share: number;
  pollCount: number;
}

/** Recency-weighted share of the first-named candidate, keyed both ways round, for every polled pairing. */
export function runoffEvidence(
  secondRound: SecondRoundRow[],
  asOf: string,
  windowStart = ELIGIBILITY_DATE,
): Map<string, RunoffEvidence> {
  const groups = new Map<string, SecondRoundRow[]>();
  for (const row of secondRound) {
    if (!isInWindow(row.date, asOf, windowStart)) continue;
    const key = pairingKey(row.candidateA, row.candidateB);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const evidence = new Map<string, RunoffEvidence>();
  for (const rows of groups.values()) {
    const first = rows[0];
    if (!first) continue;
    let weightedShare = 0;
    let totalWeight = 0;
    for (const row of rows) {
      const weight = recencyWeight(row.date, asOf);
      weightedShare += (row.valueA / (row.valueA + row.valueB)) * weight;
      totalWeight += weight;
    }
    const share = (weightedShare / totalWeight) * 100;
    const pollCount = rows.length;
    evidence.set(pairingKey(first.candidateA, first.candidateB), { share, pollCount });
    evidence.set(pairingKey(first.candidateB, first.candidateA), { share: 100 - share, pollCount });
  }
  return evidence;
}

/** Recency-weighted share of the first-named candidate, keyed both ways round, for pairings with enough polls. */
export function runoffAverages(
  secondRound: SecondRoundRow[],
  asOf: string,
  windowStart = ELIGIBILITY_DATE,
): Map<string, number> {
  const averages = new Map<string, number>();
  for (const [key, { share, pollCount }] of runoffEvidence(secondRound, asOf, windowStart))
    if (pollCount >= MINIMUM_RUNOFF_POLLS) averages.set(key, share);
  return averages;
}

const logit = (share: number) => {
  const bounded = Math.min(Math.max(share, 1), 99);
  return Math.log(bounded / (100 - bounded));
};
const inverseLogit = (value: number) => 100 / (1 + Math.exp(-value));

/**
 * Share of `candidateA` against `candidateB` when no pairing average exists, from the polls that do
 * exist. Odds multiply through a common opponent (A beats C by x, B beats C by y, so A beats B by
 * x / y), and every such path is averaged, weighted by its thinner leg. A poll or two on the pairing
 * itself counts as one more path.
 */
export function imputeRunoffShare(
  candidateA: string,
  candidateB: string,
  evidence: Map<string, RunoffEvidence>,
): number | undefined {
  const opponentsOf = (candidate: string) =>
    [...evidence.keys()]
      .filter((key) => key.startsWith(`${candidate}|`))
      .map((key) => key.slice(candidate.length + 1));
  const opponentsOfB = new Set(opponentsOf(candidateB));
  let weightedLogit = 0;
  let totalWeight = 0;

  for (const opponent of opponentsOf(candidateA)) {
    if (opponent === candidateB || !opponentsOfB.has(opponent)) continue;
    const againstA = evidence.get(pairingKey(candidateA, opponent));
    const againstB = evidence.get(pairingKey(candidateB, opponent));
    if (!againstA || !againstB) continue;
    const weight = Math.min(againstA.pollCount, againstB.pollCount);
    weightedLogit += (logit(againstA.share) - logit(againstB.share)) * weight;
    totalWeight += weight;
  }
  const direct = evidence.get(pairingKey(candidateA, candidateB));
  if (direct) {
    weightedLogit += logit(direct.share) * direct.pollCount;
    totalWeight += direct.pollCount;
  }
  return totalWeight === 0 ? undefined : inverseLogit(weightedLogit / totalWeight);
}

/** sqrt of the distance to the first round over the reference distance: error grows with the time left. */
export function horizonScale(asOf: string, electionDate: string): number {
  const months =
    (Date.parse(electionDate) - Date.parse(asOf)) / DAY_IN_MILLISECONDS / DAYS_PER_MONTH;
  const clamped = Math.min(Math.max(months, MINIMUM_HORIZON_MONTHS), MAXIMUM_HORIZON_MONTHS);
  return Math.sqrt(clamped / REFERENCE_HORIZON_MONTHS);
}

/**
 * Scenario shares after the two systematic adjustments, before any noise: the polls' assumed Le Pen
 * overstatement comes off her share, then consolidation squeezes small candidates, and each row is
 * renormalised.
 */
export function adjustShares(
  shares: Float64Array[],
  lePenIndex: number,
  lePenFirstRoundBias: number,
  consolidationExponent: number,
): Float64Array[] {
  return shares.map((row) => {
    const adjusted = Float64Array.from(row, (share, index) => {
      const debiased =
        index === lePenIndex ? Math.max(share - lePenFirstRoundBias / 100, 0) : share;
      return debiased ** (1 + consolidationExponent);
    });
    const total = adjusted.reduce((sum, share) => sum + share, 0);
    return total > 0 ? adjusted.map((share) => share / total) : adjusted;
  });
}

/** Linear interpolation between closest ranks, as numpy does by default. */
function percentile(sortedValues: Float64Array, quantile: number): number {
  if (sortedValues.length === 0) return 0;
  const position = (quantile / 100) * (sortedValues.length - 1);
  const lower = Math.floor(position);
  const upper = Math.min(lower + 1, sortedValues.length - 1);
  const lowerValue = sortedValues[lower] ?? 0;
  return lowerValue + ((sortedValues[upper] ?? 0) - lowerValue) * (position - lower);
}

export function simulate(
  firstRound: FirstRoundRow[],
  secondRound: SecondRoundRow[],
  settings: SimulationSettings,
): SimulationResult {
  const {
    asOf,
    windowStart = ELIGIBILITY_DATE,
    electionDate = ELECTION_DATE,
    errorScale: referenceErrorScale = CENTRAL_ERROR_SCALE,
    consolidation = CONSOLIDATION,
    runoffErrorStandardDeviation:
      referenceRunoffErrorStandardDeviation = RUNOFF_ERROR_STANDARD_DEVIATION,
    lePenFirstRoundBias = 0,
    lePenRunoffBias = 0,
    simulations = SIMULATIONS,
  } = settings;
  // A fresh generator per run: every setting sees the same draws, so differences come from the setting alone.
  const random = createRandom(SEED, DEGREES_OF_FREEDOM);
  const loaded = loadScenarios(firstRound, asOf, windowStart);
  const { candidates, weights, waveCount } = loaded;
  const lePenIndex = candidates.indexOf(LE_PEN);
  if (lePenIndex === -1) throw new Error(`No first-round scenario includes ${LE_PEN} by ${asOf}`);
  const scale = horizonScale(asOf, electionDate);
  const errorScale = referenceErrorScale * scale;
  const runoffErrorStandardDeviation = referenceRunoffErrorStandardDeviation * scale;
  const shares = adjustShares(
    loaded.shares,
    lePenIndex,
    lePenFirstRoundBias,
    consolidation * scale ** 2,
  );
  const evidence = runoffEvidence(secondRound, asOf, windowStart);
  const averages = runoffAverages(secondRound, asOf, windowStart);
  const imputedAverages = new Map<string, number | undefined>();

  const candidateCount = candidates.length;
  const cumulativeWeights = new Float64Array(weights.length);
  weights.reduce((sum, weight, index) => (cumulativeWeights[index] = sum + weight), 0);

  const lePenFirstRoundStandardDeviation =
    errorScale * Math.sqrt(LE_PEN_REFERENCE_SHARE * (1 - LE_PEN_REFERENCE_SHARE)) * 100;

  const runningShares = candidates.map(() => [] as number[]);
  const presentCounts = new Float64Array(candidateCount);
  const qualifyCounts = new Float64Array(candidateCount);
  const winCounts = new Float64Array(candidateCount);
  const duelCounts = new Map<
    string,
    { candidates: [string, string]; count: number; firstWins: number }
  >();
  const noisy = new Float64Array(candidateCount);
  let dropped = 0;
  let imputed = 0;

  for (let simulation = 0; simulation < simulations; simulation += 1) {
    const base = shares[random.pick(cumulativeWeights)];
    if (!base) continue;

    let total = 0;
    for (let index = 0; index < candidateCount; index += 1) {
      const share = base[index] ?? 0;
      const draw = random.studentT();
      noisy[index] =
        share > 0 ? Math.max(share + draw * errorScale * Math.sqrt(share * (1 - share)), 0) : 0;
      total += noisy[index] ?? 0;
    }
    let firstIndex = -1;
    let secondIndex = -1;
    for (let index = 0; index < candidateCount; index += 1) {
      noisy[index] = (noisy[index] ?? 0) / total;
      const value = noisy[index] ?? 0;
      if (firstIndex === -1 || value > (noisy[firstIndex] ?? 0)) {
        secondIndex = firstIndex;
        firstIndex = index;
      } else if (secondIndex === -1 || value > (noisy[secondIndex] ?? 0)) {
        secondIndex = index;
      }
    }
    const rawRunoffNoise = random.studentT();

    const candidateA = candidates[firstIndex] ?? "";
    const candidateB = candidates[secondIndex] ?? "";
    const key = pairingKey(candidateA, candidateB);
    let meanA = averages.get(key);
    let uncertaintyMultiplier = 1;
    if (meanA === undefined) {
      if (!imputedAverages.has(key))
        imputedAverages.set(key, imputeRunoffShare(candidateA, candidateB, evidence));
      meanA = imputedAverages.get(key);
      if (meanA === undefined) {
        dropped += 1; // no poll links the pairing to anything
        continue;
      }
      imputed += 1;
      uncertaintyMultiplier = IMPUTED_RUNOFF_ERROR_MULTIPLIER;
    }
    const runoffDeviation = runoffErrorStandardDeviation * uncertaintyMultiplier;

    let shift =
      rawRunoffNoise * runoffDeviation * Math.sqrt(1 - RUNOFF_CORRELATION_WITH_LE_PEN ** 2);
    if (candidateA === LE_PEN || candidateB === LE_PEN) {
      const lePenSurprisePoints = ((noisy[lePenIndex] ?? 0) - (base[lePenIndex] ?? 0)) * 100;
      const correlated =
        (RUNOFF_CORRELATION_WITH_LE_PEN * runoffDeviation * lePenSurprisePoints) /
        lePenFirstRoundStandardDeviation;
      const towardsA =
        candidateB === LE_PEN ? -correlated + lePenRunoffBias : correlated - lePenRunoffBias;
      shift += towardsA;
    } else {
      shift += random.studentT() * runoffDeviation * RUNOFF_CORRELATION_WITH_LE_PEN;
    }
    const aWins = meanA + shift > 50;

    for (let index = 0; index < candidateCount; index += 1) {
      if ((base[index] ?? 0) <= 0) continue;
      presentCounts[index] = (presentCounts[index] ?? 0) + 1;
      runningShares[index]?.push((noisy[index] ?? 0) * 100);
    }
    qualifyCounts[firstIndex] = (qualifyCounts[firstIndex] ?? 0) + 1;
    qualifyCounts[secondIndex] = (qualifyCounts[secondIndex] ?? 0) + 1;
    const winnerIndex = aWins ? firstIndex : secondIndex;
    winCounts[winnerIndex] = (winCounts[winnerIndex] ?? 0) + 1;

    const pair = [candidateA, candidateB].sort() as [string, string];
    const duelKey = pairingKey(...pair);
    const duel = duelCounts.get(duelKey) ?? { candidates: pair, count: 0, firstWins: 0 };
    duel.count += 1;
    if ((aWins ? candidateA : candidateB) === pair[0]) duel.firstWins += 1;
    duelCounts.set(duelKey, duel);
  }

  const kept = simulations - dropped;
  const candidateResults = candidates.map((candidate, index): CandidateResult => {
    const values = Float64Array.from(runningShares[index] ?? []).sort();
    const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    return {
      candidate,
      firstRoundMean: mean,
      firstRoundLow: percentile(values, 5),
      firstRoundHigh: percentile(values, 95),
      shareOfScenariosRunning: (presentCounts[index] ?? 0) / kept,
      qualifyProbability: (qualifyCounts[index] ?? 0) / kept,
      winProbability: (winCounts[index] ?? 0) / kept,
    };
  });
  const duels = [...duelCounts.values()]
    .map((duel) => ({
      candidates: duel.candidates,
      probability: duel.count / kept,
      firstCandidateWinProbability: duel.firstWins / duel.count,
    }))
    .sort((left, right) => right.probability - left.probability);

  return {
    candidates: candidateResults,
    duels,
    runoffAverages: averages,
    droppedShare: dropped / simulations,
    imputedShare: imputed / kept,
    waveCount,
    scenarioCount: shares.length,
  };
}
