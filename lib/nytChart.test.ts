import { describe, expect, it } from "vitest";
import {
  isIsoDate,
  linesFromText,
  matchBook,
  parseChart,
  skippedWeeks,
} from "./nytChart";

const ENTRIES: [string, string, string][] = [
  ["55 weeks on the list", "THEO OF GOLDEN", "by Allen Levi"],
  ["50 weeks on the list", "DUNGEON CRAWLER CARL", "by Matt Dinniman"],
  ["33 weeks on the list", "THE CALAMITY CLUB", "by Kathryn Stockett"],
  ["16 weeks on the list", "MAD MABEL", "by Sally Hepworth"],
  ["69 weeks on the list", "PROJECT HAIL MARY", "by Andy Weir"],
  ["8 weeks on the list", "A COURT OF SPLINTERED HARMONY", "by Sarah J. Maas"],
  ["5 weeks on the list", "WHALE HARBOR", "by Mary Beth Keane"],
  ["5 weeks on the list", "RED RISING", "by Pierce Brown"],
  ["12 weeks on the list", "THE FRENCH ILLUSION", "by John Grisham"],
  ["22 weeks on the list", "WHISTLER", "by Ann Patchett"],
  ["5 weeks on the list", "THE PIRATE QUEEN", "by Ariel Lawhon"],
  ["93 weeks on the list", "THE NIGHTINGALE", "by Kristin Hannah"],
  ["11 weeks on the list", "CARL'S DOOMSDAY SCENARIO", "by Matt Dinniman"],
  ["31 weeks on the list", "YESTERYEAR", "by Caro Claire Burke"],
  ["10 weeks on the list", "THRESHING DAY", "by Rebecca Yarros"],
];

// Laid out like a real copy of the page, with the blurbs replaced
function page({
  entries = ENTRIES,
  title = "Combined Print & E-Book Fiction- January 03, 2027",
  date = "January 3, 2027",
  name = "Combined Print & E-Book Fiction",
} = {}) {
  return [
    "Skip to content",
    "Books|Best Sellers",
    title,
    "",
    "Best Sellers Lists Navigation",
    "See previous Best Seller list",
    date,
    "See next Best Seller list",
    name,
    "When you purchase an independently ranked book through our site, we earn an affiliate commission.",
    ...entries.flatMap(([weeks, bookTitle, author], i) => [
      `${i + 1}. ${weeks}`,
      bookTitle,
      author,
      "Publisher",
      "A blurb written by somebody.",
      "Buy ▾",
      `Ranked ${i + 1} last week`,
    ]),
    "Related Coverage",
    "A version of this list appears in the January 3, 2027 issue. Rankings reflect sales for the week ending December 19, 2026.",
    "Combined Print & E-Book Fiction",
    "Hardcover Fiction",
  ].join("\n");
}

const parse = (text: string) => parseChart(linesFromText(text));

describe("parseChart", () => {
  it("reads the date and all 15 books in order", () => {
    const chart = parse(page());
    expect(chart.date).toBe("2027-01-03");
    expect(chart.books.map((b) => [`${b.weeks} weeks on the list`, b.title, `by ${b.author}`])).toEqual(ENTRIES);
  });

  it("counts a new book as one week", () => {
    const entries = ENTRIES.with(3, ["New this week", "MAD MABEL", "by Sally Hepworth"]);
    expect(parse(page({ entries })).books[3].weeks).toBe(1);
    const singular = ENTRIES.with(3, ["1 week on the list", "MAD MABEL", "by Sally Hepworth"]);
    expect(parse(page({ entries: singular })).books[3].weeks).toBe(1);
  });

  it("isn't confused by a title containing 'by' or made of digits", () => {
    const entries = ENTRIES.with(0, ["2 weeks on the list", "STAND BY ME", "by A. Writer"]).with(1, [
      "3 weeks on the list", "1984", "by George Orwell",
    ]);
    const { books } = parse(page({ entries }));
    expect(books[0]).toMatchObject({ title: "STAND BY ME", author: "A. Writer" });
    expect(books[1]).toMatchObject({ title: "1984", author: "George Orwell" });
  });

  it("falls back to the date in the page title", () => {
    expect(parse(page({ date: "" })).date).toBe("2027-01-03");
  });

  it("rejects another list, even though its footer names this one", () => {
    const other = page({
      title: "Combined Print & E-Book Nonfiction- January 03, 2027",
      name: "Combined Print & E-Book Nonfiction",
    });
    expect(() => parse(other)).toThrow("isn't the Combined Print & E-Book Fiction list");
  });

  it("rejects an incomplete or unrelated paste", () => {
    expect(() => parse(page({ entries: ENTRIES.slice(0, 10) }))).toThrow("found 10");
    expect(() => parse(page({ title: "", date: "" }))).toThrow("No list date");
    expect(() => parse("hello")).toThrow("No books found");
  });
});

describe("matchBook", () => {
  const library = [
    { id: 1, name: "CARL'S DOOMSDAY SCENARIO", author: "Matt Dinniman" },
    { id: 2, name: "THE WOMEN", author: "Kristin Hannah" },
  ];

  it("ignores punctuation differences", () => {
    expect(matchBook({ title: "CARL’S DOOMSDAY SCENARIO", author: "Matt Dinniman" }, library)).toEqual({
      kind: "existing",
      book: library[0],
    });
  });

  it("asks about the same title by a different author", () => {
    expect(matchBook({ title: "THE WOMEN", author: "K. Hannah" }, library)).toEqual({
      kind: "similar",
      candidates: [library[1]],
    });
  });

  it("treats an unknown title as new", () => {
    expect(matchBook({ title: "WHISTLER", author: "Ann Patchett" }, library)).toEqual({ kind: "new" });
  });
});

describe("dates", () => {
  it("lists the weeks between two charts", () => {
    expect(skippedWeeks("2026-12-27", "2027-01-03")).toEqual([]);
    expect(skippedWeeks("2026-12-13", "2027-01-03")).toEqual(["2026-12-20", "2026-12-27"]);
    expect(skippedWeeks(null, "2027-01-03")).toEqual([]);
  });

  it("only accepts real dates", () => {
    expect(isIsoDate("2027-01-03")).toBe(true);
    expect(isIsoDate("2027-02-30")).toBe(false);
    expect(isIsoDate("January 3, 2027")).toBe(false);
  });
});
