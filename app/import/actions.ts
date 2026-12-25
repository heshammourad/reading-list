"use server";

import { revalidatePath } from "next/cache";
import { assertChart, previewChart, saveChart, type Choice, type ImportPreview } from "@/lib/charts";
import type { Chart } from "@/lib/nytChart";

export async function previewImport(chart: Chart): Promise<ImportPreview> {
  assertChart(chart);
  return previewChart(chart);
}

export async function importChart(chart: Chart, choices: Choice[]): Promise<{ error: string | null }> {
  assertChart(chart);
  const error = await saveChart(chart, Array.isArray(choices) ? choices : []);
  if (!error) revalidatePath("/", "layout");
  return { error };
}
