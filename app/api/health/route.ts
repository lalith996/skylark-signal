import { NextResponse } from "next/server";
import { isMondayConfigError, readDatasets } from "@/lib/monday";
import { normalizeDatasets } from "@/lib/normalize";

export const runtime = "nodejs";

export async function GET() {
  try {
    const normalized = normalizeDatasets(await readDatasets());
    return NextResponse.json({ ok: true, deals: normalized.deals.length, workOrders: normalized.workOrders.length, fetchedAt: normalized.fetchedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to connect to monday.com.";
    return NextResponse.json({ ok: false, configured: !isMondayConfigError(error), message }, { status: 200 });
  }
}
