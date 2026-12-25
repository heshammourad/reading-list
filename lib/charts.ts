import { prisma } from "@/lib/db";
import {
  CHART_SIZE,
  isIsoDate,
  matchBook,
  skippedWeeks,
  type BookMatch,
  type Chart,
} from "@/lib/nytChart";

const REPORT_SIZE = 15;

const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);

/** The preview's answer for a "similar" match: a library book's id, or "new". */
export type Choice = number | "new" | null;

export interface ImportPreview {
  matches: BookMatch[];
  alreadySaved: boolean;
}

export interface ChartReport {
  date: string;
  skipped: string[];
  chart: {
    rank: number;
    weeksOnList: number;
    name: string;
    author: string;
    status: string;
    unreadRank: number | null;
  }[];
  topUnread: {
    name: string;
    author: string;
    status: string;
    points: number;
    weeks: number;
  }[];
}

/** Server actions can be called with anything, so check before using it. */
export function assertChart(chart: Chart): void {
  const valid =
    isIsoDate(chart?.date) &&
    Array.isArray(chart.books) &&
    chart.books.length === CHART_SIZE &&
    chart.books.every(
      (b) =>
        typeof b?.title === "string" && b.title.trim() &&
        typeof b.author === "string" && b.author.trim() &&
        Number.isInteger(b.weeks) && b.weeks > 0 &&
        (b.coverUrl === null || (typeof b.coverUrl === "string" && b.coverUrl.startsWith("https://")))
    );
  if (!valid) throw new Error("Invalid chart");
}

export async function previewChart(chart: Chart): Promise<ImportPreview> {
  const [library, saved] = await Promise.all([
    prisma.books.findMany({ select: { id: true, name: true, author: true } }),
    prisma.charts.count({ where: { date: new Date(chart.date) } }),
  ]);
  return {
    matches: chart.books.map((book) => matchBook(book, library)),
    alreadySaved: saved > 0,
  };
}

/** Returns an error message for the user, or null once the chart is saved. */
export async function saveChart(chart: Chart, choices: Choice[]): Promise<string | null> {
  const date = new Date(chart.date);

  return prisma.$transaction(
    async (tx) => {
      if ((await tx.charts.count({ where: { date } })) > 0) {
        return "This chart is already saved.";
      }

      const library = await tx.books.findMany({
        select: { id: true, name: true, author: true, cover_image_url: true },
      });
      const hasCover = new Set(library.filter((b) => b.cover_image_url).map((b) => b.id));

      // Settle every book before writing any: returning early doesn't roll back
      const targets: (number | null)[] = [];
      for (const [i, book] of chart.books.entries()) {
        const match = matchBook(book, library);
        const choice = choices[i];
        if (match.kind === "existing") {
          targets.push(match.book.id);
        } else if (match.kind === "new" || choice === "new") {
          targets.push(null);
        } else if (match.candidates.some((c) => c.id === choice)) {
          targets.push(choice);
        } else {
          return `Choose which book ${book.title} is.`;
        }
      }

      const bookIds: number[] = [];
      for (const [i, book] of chart.books.entries()) {
        const target = targets[i];
        if (target === null) {
          const created = await tx.books.create({
            data: { name: book.title, author: book.author, cover_image_url: book.coverUrl },
          });
          bookIds.push(created.id);
          continue;
        }
        if (book.coverUrl && !hasCover.has(target)) {
          await tx.books.update({
            where: { id: target },
            data: { cover_image_url: book.coverUrl },
          });
        }
        bookIds.push(target);
      }

      if (new Set(bookIds).size !== CHART_SIZE) {
        throw new Error("Two entries on the chart matched the same book");
      }

      await tx.charts.createMany({
        data: chart.books.map((book, i) => ({
          book_id: bookIds[i],
          rank: i + 1,
          weeks_on_list: book.weeks,
          date,
        })),
      });
      return null;
    },
    // Neon may need to wake up first
    { maxWait: 15_000, timeout: 30_000 }
  );
}

/** The report for one chart, or for the latest if no date is given. */
export async function getChartReport(requestedDate?: string): Promise<ChartReport | null> {
  const newest = await prisma.charts.findFirst({
    where: requestedDate ? { date: new Date(requestedDate) } : undefined,
    orderBy: { date: "desc" },
    select: { date: true },
  });
  if (!newest) return null;
  const date = toIsoDate(newest.date);

  const [chart, unread, previous] = await Promise.all([
    prisma.$queryRaw<
      { name: string; author: string; status: string | null; weeks_on_list: number; rank: number }[]
    >`
      SELECT b.name, b.author, b.status, c.weeks_on_list, c.rank
      FROM books b
      JOIN charts c ON b.id = c.book_id
      WHERE c.date = ${date}::date
      ORDER BY c.rank
    `,
    prisma.$queryRaw<
      { name: string; author: string; status: string | null; points: number; weeks: number }[]
    >`
      SELECT name, author, status, points::float8 AS points, weeks::int AS weeks
      FROM book_rank_summary
      WHERE status IS NULL OR status IN ('Unread', 'On Hold', 'Available', 'Unavailable')
      ORDER BY points DESC, weeks DESC, high ASC, last ASC, name ASC
    `,
    prisma.charts.findFirst({
      where: { date: { lt: newest.date } },
      orderBy: { date: "desc" },
      select: { date: true },
    }),
  ]);

  const key = (book: { name: string; author: string }) => JSON.stringify([book.name, book.author]);
  const unreadRanks = new Map(unread.map((book, i) => [key(book), i + 1]));

  return {
    date,
    skipped: skippedWeeks(previous && toIsoDate(previous.date), date),
    chart: chart.map((book) => ({
      rank: book.rank,
      weeksOnList: book.weeks_on_list,
      name: book.name,
      author: book.author,
      status: book.status ?? "Unread",
      unreadRank: unreadRanks.get(key(book)) ?? null,
    })),
    topUnread: unread.slice(0, REPORT_SIZE).map((book) => ({ ...book, status: book.status ?? "Unread" })),
  };
}
