import { describe, expect, test } from "bun:test";
import { parse } from "node-html-parser";

import {
  cleanText,
  expandGrid,
  parseDate,
  parsePolls,
  parseRowDate,
  parseValue,
  surname,
} from "./parse-polls";

describe("parseDate", () => {
  test("uses the last day of a fieldwork range", () => {
    expect(parseDate("25-29 septembre", 2026)).toBe("2026-09-29");
  });

  test("prefers a year written in the cell over the default", () => {
    expect(parseDate("26 - 28 août 2025", 2026)).toBe("2025-08-28");
  });

  test("takes the month written last when a range spans two months", () => {
    expect(parseDate("30 juin - 2 juillet", 2026)).toBe("2026-07-02");
  });

  test("falls back to mid-month when no day is given", () => {
    expect(parseDate("octobre", 2026)).toBe("2026-10-15");
  });

  test("rejects text without a month", () => {
    expect(parseDate("Ifop", 2026)).toBeUndefined();
  });

  test("rejects impossible days", () => {
    expect(parseDate("31 septembre", 2026)).toBeUndefined();
  });
});

describe("parseRowDate", () => {
  test("borrows the month and year from the caption when the row gives only days", () => {
    expect(parseRowDate("du 17 au 19", "Mars 2017", 2026)).toBe("2017-03-19");
  });

  test("borrows only the year when the row names the month", () => {
    expect(parseRowDate("28-31 décembre", "Décembre 2021", 2026)).toBe("2021-12-31");
  });

  test("falls back to the default year without a caption", () => {
    expect(parseRowDate("25-29 septembre", "", 2026)).toBe("2026-09-29");
  });

  test("rejects a row with no month and no caption", () => {
    expect(parseRowDate("du 17 au 19", "", 2026)).toBeUndefined();
  });
});

describe("parseValue", () => {
  test("reads a French decimal comma", () => {
    expect(parseValue("33,5 %")).toBe(33.5);
  });

  test("turns an upper bound into half of it", () => {
    expect(parseValue("< 1")).toBe(0.5);
  });

  test("returns undefined for an empty cell", () => {
    expect(parseValue("—")).toBeUndefined();
  });
});

describe("surname", () => {
  test("drops the party label", () => {
    expect(surname("Le Pen (RN)")).toBe("Le Pen");
  });

  test("keeps the first of two alternative names", () => {
    expect(surname("Attal / Darmanin (RE)")).toBe("Attal");
  });
});

describe("cleanText", () => {
  test("drops footnote markers", () => {
    expect(cleanText(parse("<td>Ifop<sup>[3]</sup></td>"))).toBe("Ifop");
  });
});

describe("expandGrid", () => {
  const table = parse(`<table>
    <tr><td rowspan="2">A</td><td colspan="2">B</td></tr>
    <tr><td>C</td><td>D</td></tr>
  </table>`);
  const texts = expandGrid(table).map((row) => row.map(cleanText));

  test("repeats a colspan cell across its columns", () => {
    expect(texts[0]).toEqual(["A", "B", "B"]);
  });

  test("carries a rowspan cell into the next row", () => {
    expect(texts[1]).toEqual(["A", "C", "D"]);
  });
});

describe("parsePolls", () => {
  const html = `
    <h2>Sondages premier tour</h2><h3>2026</h3>
    <table>
      <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Le Pen (RN)</th><th>Mélenchon (LFI)</th><th>Attal (RE)</th></tr>
      <tr><td>Harris Interactive</td><td>25-29 septembre</td><td>1 597</td><td>34</td><td>16</td><td>11 Darmanin</td></tr>
    </table>
    <h2>Sondages second tour</h2><h3>Hypothèse Attal – Le Pen</h3>
    <table>
      <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Attal (RE)</th><th>Le Pen (RN)</th></tr>
      <tr><td>Ifop</td><td>21 septembre</td><td>1 000</td><td>43</td><td>57</td></tr>
    </table>`;
  const { firstRound, secondRound } = parsePolls(html);

  test("reads one row per candidate in a first-round scenario", () => {
    expect(firstRound.map((row) => row.candidate)).toEqual(["Le Pen", "Mélenchon", "Darmanin"]);
  });

  test("skips a blank-vote column", () => {
    const withBlankVote = parsePolls(`
      <h2>Sondages premier tour</h2><h3>2026</h3>
      <table>
        <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Le Pen (RN)</th><th>Mélenchon (LFI)</th><th>Vote blanc</th></tr>
        <tr><td>Ifop</td><td>11 septembre</td><td>1 548</td><td>34</td><td>16</td><td>6</td></tr>
      </table>`);
    expect(withBlankVote.firstRound.map((row) => row.candidate)).toEqual(["Le Pen", "Mélenchon"]);
  });

  test("normalises pollster aliases", () => {
    expect(firstRound[0]?.pollster).toBe("Harris");
  });

  test("reads runoff pairings from the section heading table", () => {
    expect(secondRound[0]).toMatchObject({
      candidateA: "Attal",
      valueA: 43,
      candidateB: "Le Pen",
      valueB: 57,
    });
  });
});

describe("parsePolls on the page of a past election", () => {
  const html = `
    <h2>Sondages concernant le second tour</h2><h3>Sondages entre Emmanuel Macron et Marine Le Pen</h3>
    <h4>Sondages effectués avant le premier tour</h4>
    <table>
      <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Abstention</th><th></th><th></th></tr>
      <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Abstention</th><th>Emmanuel Macron</th><th>Marine Le Pen</th></tr>
      <tr><td>Ifop</td><td>7-8 avril 2017</td><td>1 800</td><td>25 %</td><td>60</td><td>40</td></tr>
    </table>
    <h4>Sondages effectués après le premier tour</h4>
    <table>
      <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Abstention</th><th>Emmanuel Macron</th><th>Marine Le Pen</th></tr>
      <tr><td>Ifop</td><td>25-26 avril 2017</td><td>1 800</td><td>25 %</td><td>62</td><td>38</td></tr>
    </table>
    <h2>Sondages concernant le premier tour</h2>
    <table>
      <caption>Mars 2017</caption>
      <tr><th>Sondeur</th><th>Date</th><th>Échantillon</th><th>Macron (EM)</th><th>Le Pen (FN)</th><th>Fillon (LR)</th></tr>
      <tr><td>Elabe</td><td>du 17 au 19</td><td>3 010</td><td>25</td><td>26</td><td>18</td></tr>
    </table>`;
  const { firstRound, secondRound } = parsePolls(html, { electionYear: 2017 });

  test("reads runoff candidates from the last two columns when headers carry no party", () => {
    expect(secondRound).toHaveLength(1);
    expect(secondRound[0]).toMatchObject({
      candidateA: "Emmanuel Macron",
      valueA: 60,
      candidateB: "Marine Le Pen",
      valueB: 40,
    });
  });

  test("skips runoff polls taken after the first round", () => {
    expect(secondRound.map((row) => row.date)).toEqual(["2017-04-08"]);
  });

  test("dates a first-round row from the caption month", () => {
    expect(firstRound[0]?.date).toBe("2017-03-19");
  });
});
