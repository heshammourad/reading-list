/**
 * Reads the NYT Combined Print & E-Book Fiction list out of a copy of its page,
 * and matches the books on it to the ones already in the library. Everything
 * here is pure apart from linesFromHtml, which needs a browser's DOMParser.
 */

export const CHART_SIZE = 15;

export interface PageLine {
  text: string;
  /** Cover for the list entry this line belongs to, set on its "weeks" line. */
  coverUrl?: string | null;
}

export interface ChartBook {
  title: string;
  author: string;
  weeks: number;
  coverUrl: string | null;
}

export interface Chart {
  /** YYYY-MM-DD */
  date: string;
  books: ChartBook[];
}

export interface LibraryBook {
  id: number;
  name: string;
  author: string;
}

export type BookMatch =
  | { kind: "existing"; book: LibraryBook }
  | { kind: "similar"; candidates: LibraryBook[] }
  | { kind: "new" };

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const DATE = `(${MONTHS.join("|")})\\s+(\\d{1,2}),\\s+(\\d{4})`;
const DATE_LINE = new RegExp(`^${DATE}$`, "i");
const LIST_NAME = /^combined print (?:&|and) e-?book fiction\b/i;
const PAGE_TITLE = new RegExp(`${LIST_NAME.source}\\s*[-–—]\\s*${DATE}$`, "i");
const WEEKS_LINE = /^(?:\d+\.\s*)?(?:(\d+)\s+weeks?\s+on\s+the\s+list|new\s+this\s+week)$/i;
const WEEKS_ANYWHERE = /\d+\s+weeks?\s+on\s+the\s+list|new\s+this\s+week/gi;
const AUTHOR_LINE = /^(?:[a-z]+\s+){0,4}by\s+\S/i;

const cleanLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Takes a match whose last three groups are DATE's month, day and year. */
function toIsoDate(match: RegExpMatchArray): string {
  const [month, day, year] = match.slice(-3);
  const monthNumber = MONTHS.indexOf(month.toLowerCase()) + 1;
  return `${year}-${String(monthNumber).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export function linesFromText(text: string): PageLine[] {
  return text
    .split(/\r?\n/)
    .map((line) => ({ text: cleanLine(line) }))
    .filter((line) => line.text);
}

export function parseChart(lines: PageLine[]): Chart {
  const starts = lines.flatMap((line, i) => (WEEKS_LINE.test(line.text) ? [i] : []));
  if (starts.length === 0) {
    throw new Error("No books found. Copy the whole best-seller page and paste it again.");
  }

  // The list's name is also in the footer of every other list's page, so it
  // only counts above the first book.
  const heading = lines.slice(0, starts[0]).map((line) => line.text);
  const titleMatch = heading.map((text) => text.match(PAGE_TITLE)).find(Boolean);
  const dateIndex = heading.findLastIndex((text) => DATE_LINE.test(text));
  const dateMatch = dateIndex >= 0 ? heading[dateIndex].match(DATE_LINE) : titleMatch;
  if (!dateMatch) {
    throw new Error("No list date found. Copy the whole page, including the top of it.");
  }
  if (!titleMatch && !heading.slice(dateIndex).some((text) => LIST_NAME.test(text))) {
    throw new Error("This isn't the Combined Print & E-Book Fiction list.");
  }

  const books = starts.map((start, i): ChartBook => {
    const end = Math.min(starts[i + 1] ?? lines.length, start + 6);
    // Start past the title, so that a title like STAND BY ME isn't read as one
    const authorIndex = lines.findIndex(
      (line, j) => j >= start + 2 && j < end && AUTHOR_LINE.test(line.text)
    );
    if (authorIndex < 0) {
      throw new Error(`Couldn't read the title and author of number ${i + 1} on the list.`);
    }
    return {
      title: lines[authorIndex - 1].text.toUpperCase(),
      author: lines[authorIndex].text.replace(/^by\s+/i, ""),
      weeks: Number(lines[start].text.match(WEEKS_LINE)?.[1] ?? 1),
      coverUrl: lines[start].coverUrl ?? null,
    };
  });

  if (books.length !== CHART_SIZE) {
    throw new Error(`Expected ${CHART_SIZE} books but found ${books.length}. Copy the whole page and try again.`);
  }

  return { date: toIsoDate(dateMatch), books };
}

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"]);
const INLINE_TAGS = new Set(["A", "ABBR", "B", "EM", "FONT", "I", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "U"]);

/** The biggest element around `el` that still holds only one book. */
function findEntry(el: Element): Element {
  let entry = el;
  while (
    entry.parentElement &&
    (entry.parentElement.textContent?.match(WEEKS_ANYWHERE)?.length ?? 0) <= 1
  ) {
    entry = entry.parentElement;
  }
  return entry;
}

function findCover(el: Element): string | null {
  for (const img of findEntry(el).querySelectorAll("img")) {
    const src = img.getAttribute("src")?.trim().replace(/^http:/, "https:");
    if (src?.startsWith("https://")) return src;
  }
  return null;
}

export function linesFromHtml(html: string): PageLine[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const lines: PageLine[] = [];
  let buffer = "";
  let bufferParent: Element | null = null;

  const flush = () => {
    const text = cleanLine(buffer);
    if (text) {
      lines.push(
        WEEKS_LINE.test(text) && bufferParent
          ? { text, coverUrl: findCover(bufferParent) }
          : { text }
      );
    }
    buffer = "";
    bufferParent = null;
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent?.trim()) bufferParent ??= node.parentElement;
      buffer += node.textContent ?? "";
      return;
    }
    if (!(node instanceof Element) || SKIPPED_TAGS.has(node.tagName.toUpperCase())) return;
    const isBlock = !INLINE_TAGS.has(node.tagName);
    if (isBlock) flush();
    node.childNodes.forEach(walk);
    if (isBlock) flush();
  };

  walk(doc.body);
  flush();
  return lines;
}

/** Same letters and digits means the same book, whatever the punctuation. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function matchBook(
  { title, author }: Pick<ChartBook, "title" | "author">,
  library: LibraryBook[]
): BookMatch {
  const exact = library.find((b) => b.name === title && b.author === author);
  if (exact) return { kind: "existing", book: exact };

  const sameTitle = library.filter((b) => normalize(b.name) === normalize(title));
  const sameBook = sameTitle.find((b) => normalize(b.author) === normalize(author));
  if (sameBook) return { kind: "existing", book: sameBook };

  return sameTitle.length > 0 ? { kind: "similar", candidates: sameTitle } : { kind: "new" };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Weekly chart dates strictly between two saved charts. */
export function skippedWeeks(previous: string | null, date: string): string[] {
  if (!previous) return [];
  const skipped: string[] = [];
  const end = Date.parse(date);
  for (let t = Date.parse(previous) + 7 * DAY_MS; t < end; t += 7 * DAY_MS) {
    skipped.push(new Date(t).toISOString().slice(0, 10));
  }
  return skipped;
}

export function isIsoDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value)
  );
}

export function formatChartDate(date: string): string {
  return new Date(date).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export const NYT_CURRENT_LIST_URL =
  "https://www.nytimes.com/books/best-sellers/combined-print-and-e-book-fiction/";

export function nytListUrl(date: string): string {
  return `https://www.nytimes.com/books/best-sellers/${date.replaceAll("-", "/")}/combined-print-and-e-book-fiction/`;
}
