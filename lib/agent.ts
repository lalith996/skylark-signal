import type { Intent, NormalizedDatasets, QueryPlan } from "@/lib/types";

const intentKeywords: Array<[Intent, string[]]> = [
  ["crossBoard", ["cross board", "both boards", "deal and work", "pipeline and operations", "across deals"]],
  ["leadership", ["leadership", "executive update", "exec update", "board update", "brief"]],
  ["operations", ["work order", "workorder", "operations", "operational", "execution", "delivery", "project status"]],
  ["pipeline", ["pipeline", "deal", "sales", "funnel", "forecast"]],
  ["revenue", ["revenue", "billing", "invoice", "receivable", "collection", "cash"]],
  ["sector", ["sector", "industry", "performance by"]],
];

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function quarterRange(date: Date, offset = 0) {
  const month = date.getUTCMonth();
  const quarterStartMonth = Math.floor(month / 3) * 3 + offset * 3;
  const start = new Date(Date.UTC(date.getUTCFullYear(), quarterStartMonth, 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), quarterStartMonth + 3, 0));
  return { from: isoDate(start), to: isoDate(end) };
}

function availableSectors(data: NormalizedDatasets) {
  return [...new Set([...data.deals.map((row) => row.sector), ...data.workOrders.map((row) => row.sector)].filter(Boolean) as string[])];
}

export function deterministicPlan(question: string, data: NormalizedDatasets): QueryPlan {
  const text = question.toLowerCase().trim();
  let intent: Intent | null = null;
  for (const [candidate, keywords] of intentKeywords) {
    if (keywords.some((keyword) => text.includes(keyword))) {
      intent = candidate;
      break;
    }
  }

  const sectors = availableSectors(data);
  const matchedSector = sectors.find((sector) => text.includes(sector.toLowerCase()));
  const sectorValues = matchedSector ? [matchedSector] : text.includes("energy") ? ["Renewables", "Powerline"] : [];
  const sector = matchedSector ?? (text.includes("energy") ? "Energy (Renewables + Powerline)" : null);
  const groupBy = /\b(by|across|per)\s+(the\s+)?sectors?\b|\bsector (breakdown|comparison)\b/.test(text) ? "sector" : null;
  const assumptions: string[] = [];
  if (text.includes("energy")) assumptions.push("Energy is treated as Renewables plus Powerline because those are the closest available sector labels.");

  let dateFrom: string | null = null;
  let dateTo: string | null = null;
  let dateLabel: string | null = null;
  const now = new Date();
  if (text.includes("this quarter")) {
    const range = quarterRange(now);
    dateFrom = range.from;
    dateTo = range.to;
    dateLabel = "this calendar quarter";
  } else if (text.includes("last quarter")) {
    const range = quarterRange(now, -1);
    dateFrom = range.from;
    dateTo = range.to;
    dateLabel = "last calendar quarter";
  } else if (text.includes("this month")) {
    dateFrom = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    dateTo = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)));
    dateLabel = "this calendar month";
  }

  if (intent === "crossBoard" || intent === "leadership") assumptions.push("Cross-board analysis is aggregate-only; no reliable record-level join key was found between the imported boards.");
  if (intent === "pipeline") assumptions.push("Weighted pipeline uses High 75%, Medium 50%, and Low 25% when probability is present.");

  const genericSectorRequest = /\b(by|across|per|which|top|best|all)\s+(the\s+)?sectors?\b|\bsector (performance|breakdown|comparison|view|summary)\b|\bsectors\b/.test(text);
  const unknownSector = /\bsector\b|\bindustry\b|\benergy\b/.test(text) && !matchedSector && !text.includes("energy") && !genericSectorRequest;
  const needsClarification = !intent || unknownSector;
  const clarification = !intent
    ? "I can answer pipeline, revenue and receivables, sector performance, operational status, or aggregate cross-board questions. Which view would you like?"
    : unknownSector
      ? `I couldn't match that sector. Available examples are ${sectors.slice(0, 7).join(", ")}. Which one should I use?`
      : null;

  return { intent, groupBy, sector, sectorValues, dateFrom, dateTo, dateLabel, needsClarification, clarification, assumptions };
}

export async function createQueryPlan(question: string, data: NormalizedDatasets): Promise<QueryPlan> {
  const fallback = deterministicPlan(question, data);
  const groqApiKey = process.env.GROQ_API_KEY;
  const openAiApiKey = process.env.OPENAI_API_KEY;
  const apiKey = groqApiKey ?? openAiApiKey;
  if (!apiKey) return fallback;

  const provider = groqApiKey
    ? {
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        model: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
      }
    : {
        endpoint: "https://api.openai.com/v1/chat/completions",
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      };

  const sectors = availableSectors(data);
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      intent: { anyOf: [{ type: "string", enum: ["pipeline", "revenue", "sector", "operations", "crossBoard", "leadership"] }, { type: "null" }] },
      groupBy: { anyOf: [{ type: "string", enum: ["sector"] }, { type: "null" }] },
      sector: { anyOf: [{ type: "string", enum: sectors }, { type: "null" }] },
      needsClarification: { type: "boolean" },
      clarification: { anyOf: [{ type: "string" }, { type: "null" }] },
    },
    required: ["intent", "groupBy", "sector", "needsClarification", "clarification"],
  };

  try {
    const response = await fetch(provider.endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: provider.model,
        temperature: 0,
        max_tokens: 300,
        response_format: { type: "json_schema", json_schema: { name: "bi_query_plan", strict: true, schema } },
        messages: [
          {
            role: "system",
            content: `Classify one founder-level BI question into a small supported schema. Supported intents: pipeline for Deals; revenue for Work Order billing, collections, or receivables; sector for comparative sector performance; operations for execution and delivery; crossBoard for aggregate comparison of both boards; leadership for a concise executive update. Never calculate metrics. Use an exact available sector label or null. Available sectors: ${sectors.join(", ")}. Ask for clarification when the request is unsupported or a named sector is not available.`,
          },
          { role: "user", content: question },
        ],
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return fallback;
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) return fallback;
    const candidate = JSON.parse(content) as {
      intent: Intent | null;
      groupBy: "sector" | null;
      sector: string | null;
      needsClarification: boolean;
      clarification: string | null;
    };
    const allowedIntents: Array<Intent | null> = ["pipeline", "revenue", "sector", "operations", "crossBoard", "leadership", null];
    if (!allowedIntents.includes(candidate.intent) || !["sector", null].includes(candidate.groupBy)) return fallback;
    const matchedSector = candidate.sector ? sectors.find((sector) => sector.toLowerCase() === candidate.sector?.toLowerCase()) ?? null : null;
    if (candidate.sector && !matchedSector) return fallback;

    const selectedSector = matchedSector ?? fallback.sector;
    const selectedSectorValues = matchedSector ? [matchedSector] : fallback.sectorValues;
    const assumptions = fallback.assumptions.filter((value) => value.startsWith("Energy is treated"));
    if ((candidate.intent === "crossBoard" || candidate.intent === "leadership") && !assumptions.some((value) => value.startsWith("Cross-board"))) {
      assumptions.push("Cross-board analysis is aggregate-only; no reliable record-level join key was found between the imported boards.");
    }
    if (candidate.intent === "pipeline" && !assumptions.some((value) => value.startsWith("Weighted pipeline"))) {
      assumptions.push("Weighted pipeline uses High 75%, Medium 50%, and Low 25% when probability is present.");
    }
    return {
      ...fallback,
      intent: candidate.intent,
      groupBy: candidate.groupBy,
      sector: selectedSector,
      sectorValues: selectedSectorValues,
      needsClarification: candidate.needsClarification || !candidate.intent,
      clarification: candidate.clarification?.slice(0, 240) ?? (!candidate.intent ? fallback.clarification : null),
      assumptions,
    };
  } catch {
    return fallback;
  }
}
