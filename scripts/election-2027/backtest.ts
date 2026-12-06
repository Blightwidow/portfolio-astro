/**
 * Replay the forecast model on past presidential elections: run it on the polls published up to N
 * months before the first round (default 6), then compare with the official results.
 *
 *   bun run election:backtest                       stored polls, 6 months ahead
 *   bun run election:backtest --refresh             fetch the polls from Wikipedia first
 *   bun run election:backtest --months-ahead 12     cut the polls 12 months before the first round
 *   bun run election:backtest --window-days 90      only use polls from the last 90 days before the cut
 *   bun run election:backtest --error-scale 0.2 --consolidation 0.3 --le-pen-first-round-bias 2
 *                                                   try other model settings (default: the model's own)
 *
 * Nothing after the cut is read: `simulate` ignores polls dated after `asOf`.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { PAST_ELECTIONS, type PastElection } from "./backtest-elections";
import { familyName, scoreForecast, type BacktestScore } from "./backtest-score";
import { parsePolls, type FirstRoundRow, type SecondRoundRow } from "./parse-polls";
import { simulate, type SimulationSettings } from "./simulate";

const DATA_DIRECTORY = join(import.meta.dir, "..", "..", "src", "data", "election-backtest");
const DAY_IN_MILLISECONDS = 86_400_000;
/**
 * Roughly the span of the 2027 model's poll window (candidacy confirmed to today), so the replay
 * feeds the model about as much history as it has now. The model has no such anchor date in 2017
 * and 2022, hence a fixed length.
 */
const DEFAULT_WINDOW_DAYS = 150;
const DEFAULT_MONTHS_AHEAD = 6;
/** Older polls are not stored: the longest cut offered is 18 months, plus the window. */
const STORED_YEARS_BEFORE_ELECTION = 2;

interface StoredPolls {
  firstRound: FirstRoundRow[];
  secondRound: SecondRoundRow[];
}

const pagePath = (year: number) =>
  `https://fr.wikipedia.org/w/index.php?title=Liste_de_sondages_sur_l%27%C3%A9lection_pr%C3%A9sidentielle_fran%C3%A7aise_de_${year}&action=render`;
const storagePath = (year: number) => join(DATA_DIRECTORY, `polls-${year}.json`);

function shiftMonths(isoDate: string, months: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function shiftDays(isoDate: string, days: number): string {
  return new Date(Date.parse(isoDate) + days * DAY_IN_MILLISECONDS).toISOString().slice(0, 10);
}

/** Older pages print full names and hypothetical "Candidat PS" columns; the model keys on family names. */
function normalizeCandidates<Row extends { candidate: string }>(rows: Row[]): Row[] {
  return rows
    .filter((row) => !row.candidate.toLowerCase().startsWith("candidat"))
    .map((row) => ({ ...row, candidate: familyName(row.candidate) }));
}

function normalizeRunoffs(rows: SecondRoundRow[]): SecondRoundRow[] {
  return rows
    .filter((row) => !`${row.candidateA}${row.candidateB}`.toLowerCase().includes("candidat"))
    .map((row) => ({
      ...row,
      candidateA: familyName(row.candidateA),
      candidateB: familyName(row.candidateB),
    }));
}

const rowLines = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join(",\n");

async function fetchPolls(election: PastElection): Promise<void> {
  const response = await fetch(pagePath(election.year), {
    headers: { "User-Agent": "dammaretz.fr election forecast" },
  });
  if (!response.ok) throw new Error(`Wikipedia answered ${response.status} for ${election.year}`);
  const parsed = parsePolls(await response.text(), { electionYear: election.year });
  const earliest = shiftMonths(election.firstRoundDate, -12 * STORED_YEARS_BEFORE_ELECTION);
  const isStored = (row: { date: string }) =>
    row.date >= earliest && row.date <= election.firstRoundDate;
  const firstRound = normalizeCandidates(parsed.firstRound.filter(isStored));
  const secondRound = normalizeRunoffs(parsed.secondRound.filter(isStored));
  if (firstRound.length === 0 || secondRound.length === 0)
    throw new Error(`No polls parsed for ${election.year}; did the page layout change?`);
  await mkdir(DATA_DIRECTORY, { recursive: true });
  await writeFile(
    storagePath(election.year),
    `{"firstRound":[\n${rowLines(firstRound)}\n],"secondRound":[\n${rowLines(secondRound)}\n]}\n`,
  );
  console.log(
    `${election.year}: stored ${firstRound.length} first-round and ${secondRound.length} runoff rows`,
  );
}

const points = (value: number) => value.toFixed(1).padStart(5);
const percent = (value: number) => `${(value * 100).toFixed(1)}%`.padStart(6);

function printReport(
  election: PastElection,
  asOf: string,
  windowStart: string,
  score: BacktestScore,
): void {
  console.log(`\n=== ${election.year} (first round ${election.firstRoundDate}) ===`);
  console.log(`polls ${windowStart} to ${asOf}`);
  console.log(
    `${percent(score.imputedShare).trim()} of runs had their runoff pairing estimated through common opponents, ${percent(score.droppedShare).trim()} had no estimate and were dropped\n`,
  );
  console.log("candidate        actual  expected   gap  running  5-95% band        qualify    win");
  for (const entry of score.candidates) {
    const band = `${points(entry.low)} - ${points(entry.high)} ${entry.insideBand ? "in " : "out"}`;
    console.log(
      `${entry.candidate.padEnd(16)} ${points(entry.actual)}   ${points(entry.expected)}  ${points(
        entry.expected - entry.actual,
      )}  ${percent(entry.shareOfScenariosRunning)}  ${band}  ${percent(entry.qualifyProbability)} ${percent(entry.winProbability)}`,
    );
  }
  console.log(`\nmean absolute gap on the real field: ${score.meanAbsoluteGap.toFixed(2)} points`);
  const phantomNames = score.phantoms
    .slice(0, 4)
    .map((entry) => `${entry.candidate} ${entry.expected.toFixed(1)}`)
    .join(", ");
  console.log(
    `share given to names that never ran: ${score.phantomShare.toFixed(1)} points (${phantomNames})`,
  );
  const { winner, loser } = election.runoff;
  console.log(
    `actual winner ${winner}: ${percent(score.winnerProbability).trim()}; model favourite ${score.favourite.candidate}: ${percent(score.favourite.probability).trim()}`,
  );
  console.log(
    `actual runoff ${winner} v ${loser}: ${percent(score.actualPairingProbability).trim()} of runs`,
  );
  const { actualWinnerShare, modelWinnerShare } = score.runoff;
  console.log(
    modelWinnerShare === undefined
      ? `runoff ${winner} ${actualWinnerShare}%: no poll average (fewer than 3 ${winner}-${loser} polls in the window)`
      : `runoff ${winner}: polls ${modelWinnerShare.toFixed(1)}% vs actual ${actualWinnerShare}% (gap ${(modelWinnerShare - actualWinnerShare).toFixed(1)})`,
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      refresh: { type: "boolean", default: false },
      "months-ahead": { type: "string", default: String(DEFAULT_MONTHS_AHEAD) },
      "window-days": { type: "string", default: String(DEFAULT_WINDOW_DAYS) },
      "error-scale": { type: "string" },
      consolidation: { type: "string" },
      "le-pen-first-round-bias": { type: "string" },
    },
  });
  const overrides: Partial<SimulationSettings> = {};
  const optionalNumber = (name: keyof typeof values) => {
    const text = values[name];
    if (typeof text !== "string") return undefined;
    const value = Number(text);
    if (!Number.isFinite(value)) throw new Error(`--${name} must be a number`);
    return value;
  };
  const errorScale = optionalNumber("error-scale");
  const consolidation = optionalNumber("consolidation");
  const lePenFirstRoundBias = optionalNumber("le-pen-first-round-bias");
  if (errorScale !== undefined) overrides.errorScale = errorScale;
  if (consolidation !== undefined) overrides.consolidation = consolidation;
  if (lePenFirstRoundBias !== undefined) overrides.lePenFirstRoundBias = lePenFirstRoundBias;
  const monthsAhead = Number(values["months-ahead"]);
  const windowDays = Number(values["window-days"]);
  if (!Number.isInteger(monthsAhead) || monthsAhead < 0 || monthsAhead > 18)
    throw new Error("--months-ahead must be a whole number from 0 to 18");
  if (!Number.isInteger(windowDays) || windowDays < 1)
    throw new Error("--window-days must be a positive whole number");

  for (const election of PAST_ELECTIONS) {
    if (values.refresh) await fetchPolls(election);
    const polls = JSON.parse(await readFile(storagePath(election.year), "utf8")) as StoredPolls;
    const asOf = shiftMonths(election.firstRoundDate, -monthsAhead);
    const windowStart = shiftDays(asOf, -windowDays);
    const result = simulate(polls.firstRound, polls.secondRound, {
      asOf,
      windowStart,
      electionDate: election.firstRoundDate,
      ...overrides,
    });
    printReport(election, asOf, windowStart, scoreForecast(result, election));
  }
}

await main();
