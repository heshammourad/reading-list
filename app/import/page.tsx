import type { Metadata } from "next";
import ChartImporter from "@/app/components/ChartImporter";
import PageShell from "@/app/components/PageShell";

export const metadata: Metadata = { title: "Import Chart · My Reading List" };

export default function ImportPage() {
  return (
    <PageShell title="Import Chart" subtitle="NYTimes Combined Print & E-Book Fiction">
      <ChartImporter />
    </PageShell>
  );
}
