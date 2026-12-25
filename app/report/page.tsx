import type { Metadata } from "next";
import Link from "next/link";
import PageShell from "@/app/components/PageShell";
import { getChartReport, type ChartReport } from "@/lib/charts";
import { formatChartDate, isIsoDate, nytListUrl } from "@/lib/nytChart";

export const metadata: Metadata = { title: "Chart Report · My Reading List" };
export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ date?: string | string[] }>;
}

const linkClass = "underline underline-offset-2 hover:text-white";

function BookRow({
  rank,
  name,
  author,
  detail,
  label,
}: {
  rank: number;
  name: string;
  author: string;
  detail: string;
  label: string;
}) {
  return (
    <li className="flex items-baseline gap-4 py-2.5">
      <span className="w-7 shrink-0 text-right font-mono font-bold text-zinc-500">{rank}</span>
      <div className="min-w-0 flex-grow">
        <p className="text-sm font-bold font-serif">{name}</p>
        <p className="text-xs text-zinc-400">by {author}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-xs font-semibold text-zinc-200">{label}</p>
        <p className="text-xs text-zinc-400">{detail}</p>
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

      <div className="grid gap-10 md:grid-cols-2">
        <section>
          <h2 className="text-lg font-bold font-serif mb-2">On the chart</h2>
          <ol className="divide-y divide-zinc-900">
            {report.chart.map((book) => (
              <BookRow key={book.rank} {...book} detail={weeks(book.weeksOnList)} label={chartLabel(book)} />
            ))}
          </ol>
        </section>
        <section>
          <h2 className="text-lg font-bold font-serif mb-2">Top unread books</h2>
          <ol className="divide-y divide-zinc-900">
            {report.topUnread.map((book, i) => (
              <BookRow
                key={i}
                rank={i + 1}
                name={book.name}
                author={book.author}
                detail={`${book.points} pts · ${weeks(book.weeks)}`}
                label={book.status}
              />
            ))}
          </ol>
        </section>
      </div>
    </PageShell>
  );
}
