import { NextResponse } from "next/server";
import { createQueryPlan } from "@/lib/agent";
import { readDatasets } from "@/lib/monday";
import { analyze } from "@/lib/metrics";
import { normalizeDatasets } from "@/lib/normalize";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { question?: string };
    const question = body.question?.trim();
    if (!question) return NextResponse.json({ error: "Ask a business question to get started." }, { status: 400 });
    if (question.length > 500) return NextResponse.json({ error: "Please keep the question under 500 characters." }, { status: 400 });

    const data = normalizeDatasets(await readDatasets());
    const plan = await createQueryPlan(question, data);
    return NextResponse.json(analyze(plan, data));
  } catch (error) {
    const message = error instanceof Error ? error.message : "The agent could not complete that request.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
