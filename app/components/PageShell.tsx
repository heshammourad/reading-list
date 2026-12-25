import Link from "next/link";

interface PageShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

export default function PageShell({ title, subtitle, children }: PageShellProps) {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 selection:bg-zinc-800 selection:text-white font-sans antialiased">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Link
          href="/"
          className="text-xs text-zinc-400 hover:text-zinc-200 font-semibold uppercase tracking-wider transition-colors"
        >
          ← Reading list
        </Link>
        <header className="text-center mt-6 mb-10 border-b border-zinc-800 pb-8">
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight font-serif text-zinc-50 uppercase mb-3">
            {title}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 uppercase tracking-widest font-semibold">{subtitle}</p>
        </header>
        {children}
      </div>
    </div>
  );
}
