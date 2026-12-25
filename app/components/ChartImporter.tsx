"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { importChart, previewImport } from "@/app/import/actions";
import type { Choice, ImportPreview } from "@/lib/charts";
import {
  formatChartDate,
  linesFromHtml,
  linesFromText,
  NYT_CURRENT_LIST_URL,
  parseChart,
  type BookMatch,
  type Chart,
} from "@/lib/nytChart";

const buttonClass =
  "px-4 py-2 bg-zinc-100 hover:bg-white text-zinc-950 rounded text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
const linkClass = "text-zinc-100 underline underline-offset-2 hover:text-white";

/** The HTML version has the covers; plain text and page source work too. */
function readPaste(html: string, text: string): Chart {
  if (html) {
    try {
      return parseChart(linesFromHtml(html));
    } catch (err) {
      if (!text) throw err;
    }
  }
  const isSource = /^\s*<(?:!doctype|html|body|main|div|ol|section)\b/i.test(text);
  return parseChart(isSource ? linesFromHtml(text) : linesFromText(text));
}

function MatchBadge({ match }: { match: BookMatch }) {
  const [label, colors] = {
    existing: ["In library", "bg-zinc-800/40 text-zinc-400 border-zinc-700/50"],
    new: ["New", "bg-emerald-950/40 text-emerald-400 border-emerald-900/50"],
    similar: ["Check", "bg-amber-950/40 text-amber-400 border-amber-900/50"],
  }[match.kind];
  return (
    <span className={`shrink-0 border px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${colors}`}>
      {label}
    </span>
  );
}

export default function ChartImporter() {
  const router = useRouter();
  const [chart, setChart] = useState<Chart | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const reset = () => {
    setChart(null);
    setPreview(null);
    setError(null);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    setError(null);

    let parsed: Chart;
    try {
      parsed = readPaste(e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that.");
      return;
    }

    startTransition(async () => {
      try {
        const result = await previewImport(parsed);
        setChart(parsed);
        setPreview(result);
        setChoices(parsed.books.map(() => null));
      } catch (err) {
        console.error("Preview failed:", err);
        setError("Couldn't check the list against your library. Paste it again to retry.");
      }
    });
  };

  const handleSave = () => {
    if (!chart) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await importChart(chart, choices);
        if (result.error) {
          setError(result.error);
          return;
        }
        router.push(`/report?date=${chart.date}`);
      } catch (err) {
        console.error("Import failed:", err);
        setError("Couldn't save the chart. Nothing was changed, so you can try again.");
      }
    });
  };

  const errorMessage = error && (
    <p role="alert" className="border border-rose-900/50 bg-rose-950/30 text-rose-300 rounded px-4 py-3 text-sm">
      {error}
    </p>
  );

  if (!chart || !preview) {
    return (
      <div className="space-y-6">
        <ol className="list-decimal pl-5 space-y-2 text-sm text-zinc-300">
          <li>
            Open the{" "}
            <a href={NYT_CURRENT_LIST_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
              current list
            </a>
            , or an older one to fill in a missed week.
          </li>
          <li>Scroll to the bottom so that every cover loads.</li>
          <li>Press Ctrl+A, then Ctrl+C.</li>
          <li>Click the box below and press Ctrl+V.</li>
        </ol>
        {errorMessage}
        <textarea
          aria-label="Paste the best-seller page here"
          placeholder={isPending ? "Checking your library…" : "Paste here"}
          value=""
          onChange={() => {}}
          onPaste={handlePaste}
          disabled={isPending}
          autoFocus
          className="block w-full h-40 resize-none rounded-lg border border-dashed border-zinc-700 bg-zinc-900/40 p-4 text-center text-sm text-zinc-200 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400"
        />
      </div>
    );
  }

  const unanswered = preview.matches.some((match, i) => match.kind === "similar" && choices[i] === null);
  const newCount = preview.matches.filter((match) => match.kind === "new").length;
  const coverCount = chart.books.filter((book) => book.coverUrl).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold font-serif">{formatChartDate(chart.date)}</h2>
          <p className="text-sm text-zinc-400">
            {newCount} new to your library · {coverCount} of {chart.books.length} covers found
          </p>
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={reset}
            disabled={isPending}
            className="text-xs text-zinc-400 hover:text-zinc-200 font-semibold uppercase tracking-wider cursor-pointer"
          >
            Start over
          </button>
          {preview.alreadySaved ? (
            <Link href={`/report?date=${chart.date}`} className={buttonClass}>
              View report
            </Link>
          ) : (
            <button type="button" onClick={handleSave} disabled={isPending || unanswered} className={buttonClass}>
              {isPending ? "Saving…" : "Save chart"}
            </button>
          )}
        </div>
      </div>

      {preview.alreadySaved && (
        <p className="border border-zinc-800 bg-zinc-900/40 rounded px-4 py-3 text-sm text-zinc-300">
          This chart is already saved, so there&apos;s nothing to import.
        </p>
      )}
      {errorMessage}

      <ol className="divide-y divide-zinc-900">
        {chart.books.map((book, i) => {
          const match = preview.matches[i];
          return (
            <li key={i} className="flex items-start gap-4 py-3">
              <span className="w-7 shrink-0 text-right font-mono font-bold text-zinc-500">{i + 1}</span>
              {book.coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={book.coverUrl} alt="" className="w-10 h-15 shrink-0 object-cover rounded border border-zinc-800" />
              ) : (
                <span className="w-10 h-15 shrink-0 flex items-center justify-center text-center text-[9px] leading-tight text-zinc-400 rounded border border-dashed border-zinc-700">
                  No cover
                </span>
              )}
              <div className="min-w-0 flex-grow">
                <p className="text-sm font-bold font-serif">{book.title}</p>
                <p className="text-xs text-zinc-400">
                  by {book.author} · {book.weeks} {book.weeks === 1 ? "week" : "weeks"}
                </p>
                {match.kind === "similar" && !preview.alreadySaved && (
                  <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-300">
                    Your library has this title by a different author.
                    <select
                      value={choices[i] ?? ""}
                      onChange={(e) => {
                        const value = e.target.value;
                        setChoices(choices.with(i, value === "" ? null : value === "new" ? "new" : Number(value)));
                      }}
                      disabled={isPending}
                      className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-200"
                    >
                      <option value="">Choose…</option>
                      {match.candidates.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          Same book as the one by {candidate.author}
                        </option>
                      ))}
                      <option value="new">A different book</option>
                    </select>
                  </label>
                )}
              </div>
              <MatchBadge match={match} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
