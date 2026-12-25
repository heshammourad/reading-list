import type { Metadata } from "next";
import Link from "next/link";
import BookCover from "@/app/components/BookCover";
import PageShell from "@/app/components/PageShell";
import { getChartReport, type ChartReport } from "@/lib/charts";
import { formatChartDate, isIsoDate, nytListUrl } from "@/lib/nytChart";

export const metadata: Metadata = { title: "Chart Report · My Reading List" };
export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ date?: string | string[] }>;
}

const linkClass = "underline underline-offset-2 hover:text-white";

// Every row is the same height, so the two columns line up
function BookRow({
  rank,
  book,
  label,
  detail,
}: {
  rank: number;
  book: ChartReport["chart"][number] | ChartReport["topUnread"][number];
  label: string;
  detail: string;
}) {
  return (
    <li className="flex items-center gap-3 h-26 sm:h-30">
      <span className="w-7 shrink-0 text-right font-mono font-bold text-zinc-500">{rank}</span>
      <BookCover title={book.name} author={book.author} initialCover={book.coverUrl} bookId={book.id} size="small" />
      <div className="min-w-0 flex-grow">
        <p className="text-sm font-bold font-serif line-clamp-2" title={book.name}>
          {book.name}
        </p>
        <p className="text-xs text-zinc-400 truncate" title={book.author}>
          by {book.author}
        </p>
        <p className="mt-1.5 text-xs text-zinc-400 truncate">
          <span className="font-semibold text-zinc-200">{label}</span> · {detail}
        </p>
      </div>
    </li>
  );
}

const weeks = (count: number) => `${count} ${count === 1 ? "week" : "weeks"}`;

function chartLabel({ status, unreadRank }: ChartReport["chart"][number]) {
  if (status === "Read" || status === "Reading") return status;
  return unreadRank ? `Unread #${unreadRank}` : status;
}

export default async function ReportPage({ searchParams }: PageProps) {
  const { date } = await searchParams;
  const report = date === undefined || isIsoDate(date) ? await getChartReport(date) : null;

  if (!report) {
    return (
      <PageShell title="Chart Report" subtitle="No chart found">
        <p className="text-center text-sm text-zinc-300">
          There&apos;s no saved chart for that date.{" "}
          <Link href="/import" className={linkClass}>
            Import one
          </Link>
        </p>
      </PageShell>
    );
  }

  return (
    <PageShell title="Chart Report" subtitle={formatChartDate(report.date)}>
      {report.skipped.length > 0 && (
        <p className="mb-8 border border-amber-900/50 bg-amber-950/30 text-amber-300 rounded px-4 py-3 text-sm">
          Missing before this chart:{" "}
          {report.skipped.map((skipped, i) => (
            <span key={skipped}>
              {i > 0 && ", "}
              <a href={nytListUrl(skipped)} target="_blank" rel="noopener noreferrer" className={linkClass}>
                {formatChartDate(skipped)}
              </a>
            </span>
          ))}
          . Open a week to copy it, then{" "}
          <Link href="/import" className={linkClass}>
            import it
          </Link>
          .
        </p>
      )}

      <div className="grid grid-cols-1 gap-10 md:grid-cols-2">
        <section>
          <h2 className="text-lg font-bold font-serif mb-2">On the chart</h2>
          <ol className="divide-y divide-zinc-900">
            {report.chart.map((book) => (
              <BookRow key={book.id} rank={book.rank} book={book} label={chartLabel(book)} detail={weeks(book.weeksOnList)} />
            ))}
          </ol>
        </section>
        <section>
          <h2 className="text-lg font-bold font-serif mb-2">Top unread books</h2>
          <ol className="divide-y divide-zinc-900">
            {report.topUnread.map((book, i) => (
              <BookRow
                key={book.id}
                rank={i + 1}
                book={book}
                label={book.status}
                detail={`${book.points} pts · ${weeks(book.weeks)}`}
              />
            ))}
          </ol>
        </section>
      </div>
    </PageShell>
  );
}
