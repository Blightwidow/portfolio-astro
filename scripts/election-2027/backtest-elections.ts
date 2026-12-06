/** Past presidential elections the model is replayed on, with the official first-round and runoff results. */
export interface PastElection {
  year: number;
  /** ISO date of the first round. */
  firstRoundDate: string;
  /** Share of expressed votes per candidate, as proclaimed by the Conseil constitutionnel. */
  firstRound: Record<string, number>;
  runoff: { winner: string; loser: string; winnerShare: number };
}

export const PAST_ELECTIONS: PastElection[] = [
  {
    year: 2017,
    firstRoundDate: "2017-04-23",
    firstRound: {
      Macron: 24.01,
      "Le Pen": 21.3,
      Fillon: 20.01,
      Mélenchon: 19.58,
      Hamon: 6.36,
      "Dupont-Aignan": 4.7,
      Lassalle: 1.21,
      Poutou: 1.09,
      Asselineau: 0.92,
      Arthaud: 0.64,
      Cheminade: 0.18,
    },
    runoff: { winner: "Macron", loser: "Le Pen", winnerShare: 66.1 },
  },
  {
    year: 2022,
    firstRoundDate: "2022-04-10",
    firstRound: {
      Macron: 27.85,
      "Le Pen": 23.15,
      Mélenchon: 21.95,
      Zemmour: 7.07,
      Pécresse: 4.78,
      Jadot: 4.63,
      Lassalle: 3.13,
      Roussel: 2.28,
      "Dupont-Aignan": 2.06,
      Hidalgo: 1.75,
      Poutou: 0.77,
      Arthaud: 0.56,
    },
    runoff: { winner: "Macron", loser: "Le Pen", winnerShare: 58.55 },
  },
];
