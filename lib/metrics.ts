import type { AnalysisResult, DealRecord, Metric, NormalizedDatasets, QueryPlan, WorkOrderRecord } from "@/lib/types";

const money = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;
const count = (value: number) => value.toLocaleString("en-IN");
const pct = (value: number) => `${Math.round(value * 100)}%`;
const canonical = (value: string | null) => value?.toLowerCase().trim() ?? "";

function inRange(value: string | null, plan: QueryPlan) {
  if (!plan.dateFrom && !plan.dateTo) return true;
  if (!value) return false;
  return (!plan.dateFrom || value >= plan.dateFrom) && (!plan.dateTo || value <= plan.dateTo);
}

function sectorMatch(value: string | null, plan: QueryPlan) {
  return !plan.sectorValues.length || plan.sectorValues.some((candidate) => canonical(candidate) === canonical(value));
}

function filterDeals(rows: DealRecord[], plan: QueryPlan) {
  return rows.filter((row) => sectorMatch(row.sector, plan) && inRange(row.tentativeCloseDate ?? row.createdDate, plan));
}

function filterWorkOrders(rows: WorkOrderRecord[], plan: QueryPlan) {
  return rows.filter((row) => sectorMatch(row.sector, plan) && inRange(row.poDate ?? row.probableStartDate, plan));
}

function qualityCaveats(data: NormalizedDatasets, includeDeals = true, includeWorkOrders = true): string[] {
  const caveats: string[] = [];
  const deals = data.quality.find((report) => report.dataset === "Deals");
  const work = data.quality.find((report) => report.dataset === "Work Orders");
  if (deals && includeDeals) {
    const missingValue = deals.missingByField.value ?? 0;
    const missingProbability = deals.missingByField.probability ?? 0;
    if (missingValue) caveats.push(`${count(missingValue)} Deals records have no deal value; value totals exclude them.`);
    if (missingProbability) caveats.push(`${count(missingProbability)} Deals records have no closure probability; weighted pipeline excludes them.`);
    if (deals.filteredHeaderRows) caveats.push(`${count(deals.filteredHeaderRows)} embedded header-like Deals rows were excluded.`);
  }
  if (work && includeWorkOrders) {
    if (work.negativeReceivables) caveats.push(`${count(work.negativeReceivables)} Work Orders have negative receivables; they are preserved and flagged.`);
    if (work.filteredHeaderRows) caveats.push(`${count(work.filteredHeaderRows)} embedded header-like Work Order rows were excluded.`);
  }
  return caveats;
}

function pipeline(data: NormalizedDatasets, plan: QueryPlan): Omit<AnalysisResult, "plan" | "dataSummary"> {
  const rows = filterDeals(data.deals, plan);
  const open = rows.filter((row) => !["won", "dead"].includes(canonical(row.status)));
  const valued = open.filter((row) => row.value !== null);
  const total = valued.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const weights: Record<string, number> = { high: 0.75, medium: 0.5, low: 0.25 };
  const weightedRows = valued.filter((row) => weights[canonical(row.probability)] !== undefined);
  const weighted = weightedRows.reduce((sum, row) => sum + (row.value ?? 0) * weights[canonical(row.probability)], 0);
  const stageCounts = new Map<string, number>();
  for (const row of open) if (row.stage) stageCounts.set(row.stage, (stageCounts.get(row.stage) ?? 0) + 1);
  const topStage = [...stageCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const metrics: Metric[] = [
    { label: "Open opportunities", value: count(open.length), detail: `${count(rows.length)} records after filters` },
    { label: "Open pipeline", value: money(total), detail: `${count(valued.length)} records with value` },
    { label: "Weighted pipeline", value: money(weighted), detail: `${count(weightedRows.length)} records with probability` },
    { label: "Value coverage", value: pct(rows.length ? valued.length / rows.length : 0), detail: "deal values present" },
  ];
  const insights = [
    topStage ? `${topStage[0]} is the largest visible stage with ${count(topStage[1])} opportunities.` : "Stage information is not available for the filtered records.",
    weightedRows.length ? `Weighted pipeline is based only on rows with High, Medium, or Low probability.` : "A weighted pipeline cannot be calculated reliably because probability is missing.",
  ];
  return { title: "Pipeline health", answer: `There are ${count(open.length)} open or on-hold opportunities${plan.sector ? ` for ${plan.sector}` : ""}${plan.dateLabel ? ` in ${plan.dateLabel}` : ""}, representing ${money(total)} of visible pipeline value.`, metrics, insights, caveats: qualityCaveats(data, true, false) };
}

function revenue(data: NormalizedDatasets, plan: QueryPlan): Omit<AnalysisResult, "plan" | "dataSummary"> {
  const rows = filterWorkOrders(data.workOrders, plan);
  const contract = rows.reduce((sum, row) => sum + (row.amountExcl ?? 0), 0);
  const billed = rows.reduce((sum, row) => sum + (row.billedExcl ?? 0), 0);
  const collected = rows.reduce((sum, row) => sum + (row.collectedIncl ?? 0), 0);
  const receivable = rows.reduce((sum, row) => sum + (row.receivable ?? 0), 0);
  const metrics: Metric[] = [
    { label: "Work orders", value: count(rows.length) },
    { label: "Contract value (excl. GST)", value: money(contract) },
    { label: "Billed value (excl. GST)", value: money(billed) },
    { label: "Amount receivable", value: money(receivable) },
  ];
  const insights = [
    contract ? `${pct(billed / contract)} of visible contract value is billed.` : "Contract value is unavailable for the filtered records.",
    `Collected amount reported in the source is ${money(collected)} inclusive of GST.`,
  ];
  return { title: "Revenue and receivables", answer: `Across ${count(rows.length)} matching Work Orders${plan.sector ? ` in ${plan.sector}` : ""}, the source shows ${money(contract)} in contract value and ${money(receivable)} receivable.`, metrics, insights, caveats: qualityCaveats(data, false, true) };
}

function sector(data: NormalizedDatasets, plan: QueryPlan): Omit<AnalysisResult, "plan" | "dataSummary"> {
  const grouped = new Map<string, { deals: number; openValue: number; workOrders: number; contract: number }>();
  for (const row of filterDeals(data.deals, { ...plan, sectorValues: [] })) {
    const key = row.sector ?? "Unknown";
    const current = grouped.get(key) ?? { deals: 0, openValue: 0, workOrders: 0, contract: 0 };
    current.deals += 1;
    if (!["won", "dead"].includes(canonical(row.status))) current.openValue += row.value ?? 0;
    grouped.set(key, current);
  }
  for (const row of filterWorkOrders(data.workOrders, { ...plan, sectorValues: [] })) {
    const key = row.sector ?? "Unknown";
    const current = grouped.get(key) ?? { deals: 0, openValue: 0, workOrders: 0, contract: 0 };
    current.workOrders += 1;
    current.contract += row.amountExcl ?? 0;
    grouped.set(key, current);
  }
  const ranked = [...grouped.entries()].sort((a, b) => b[1].openValue - a[1].openValue);
  const selected = plan.sectorValues.length ? ranked.filter(([key]) => plan.sectorValues.some((candidate) => canonical(candidate) === canonical(key))) : ranked.slice(0, 5);
  const metrics = selected.flatMap(([key, value]) => [
    { label: `${key} open pipeline`, value: money(value.openValue), detail: `${count(value.deals)} deals` },
    { label: `${key} work orders`, value: count(value.workOrders), detail: money(value.contract) + " contract value" },
  ]);
  const top = ranked[0];
  const insights = [top ? `${top[0]} leads visible open pipeline at ${money(top[1].openValue)}.` : "No sector data matched the request.", "Deals and Work Orders are compared at sector aggregate level; they are not joined record by record."];
  return { title: "Sector performance", answer: plan.sector ? `Here is the aggregate view for ${plan.sector}.` : "Here are the leading sectors across the two boards.", metrics, insights, caveats: qualityCaveats(data) };
}

function operations(data: NormalizedDatasets, plan: QueryPlan): Omit<AnalysisResult, "plan" | "dataSummary"> {
  const rows = filterWorkOrders(data.workOrders, plan);
  const statuses = new Map<string, number>();
  for (const row of rows) {
    const key = row.executionStatus ?? "Unknown";
    statuses.set(key, (statuses.get(key) ?? 0) + 1);
  }
  const completed = [...statuses.entries()].filter(([key]) => canonical(key).includes("completed")).reduce((sum, [, value]) => sum + value, 0);
  let metrics: Metric[];
  if (plan.groupBy === "sector" && !plan.sectorValues.length) {
    const sectors = new Map<string, { total: number; completed: number }>();
    for (const row of rows) {
      const key = row.sector ?? "Unknown";
      const current = sectors.get(key) ?? { total: 0, completed: 0 };
      current.total += 1;
      if (canonical(row.executionStatus).includes("completed")) current.completed += 1;
      sectors.set(key, current);
    }
    metrics = [...sectors.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 8)
      .map(([key, value]) => ({ label: key, value: count(value.total), detail: `${pct(value.total ? value.completed / value.total : 0)} completed or partially completed` }));
  } else {
    metrics = [
      { label: "Work orders", value: count(rows.length) },
      { label: "Completed or partially completed", value: count(completed), detail: `${pct(rows.length ? completed / rows.length : 0)} of filtered records` },
      ...[...statuses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([key, value]) => ({ label: key, value: count(value) })),
    ];
  }
  const top = [...statuses.entries()].sort((a, b) => b[1] - a[1])[0];
  const sectorCount = new Set(rows.map((row) => row.sector).filter(Boolean)).size;
  const answer = plan.groupBy === "sector" && !plan.sectorValues.length
    ? `The Work Orders board contains ${count(rows.length)} records across ${count(sectorCount)} sectors; the largest sector groups are shown below.`
    : `The filtered Work Orders set contains ${count(rows.length)} records${plan.sector ? ` in ${plan.sector}` : ""}.`;
  return { title: "Operational status", answer, metrics, insights: [top ? `${top[0]} is the most common execution status.` : "Execution status is missing from the filtered records."], caveats: qualityCaveats(data, false, true) };
}

function crossBoard(data: NormalizedDatasets, plan: QueryPlan): Omit<AnalysisResult, "plan" | "dataSummary"> {
  const dealRows = filterDeals(data.deals, plan);
  const workRows = filterWorkOrders(data.workOrders, plan);
  const open = dealRows.filter((row) => !["won", "dead"].includes(canonical(row.status)));
  const metrics: Metric[] = [
    { label: "Open deals", value: count(open.length), detail: money(open.reduce((sum, row) => sum + (row.value ?? 0), 0)) + " visible value" },
    { label: "Work orders", value: count(workRows.length), detail: money(workRows.reduce((sum, row) => sum + (row.amountExcl ?? 0), 0)) + " contract value" },
    { label: "Billed work-order value", value: money(workRows.reduce((sum, row) => sum + (row.billedExcl ?? 0), 0)) },
  ];
  return { title: "Aggregate commercial and operational view", answer: `The boards show ${count(open.length)} open deals alongside ${count(workRows.length)} Work Orders. This is an aggregate comparison, not a record-level join.`, metrics, insights: ["Use this view to compare commercial demand with delivery and billing volume.", "The imported boards do not share a reliable customer, serial, or unique deal key."], caveats: qualityCaveats(data) };
}

export function analyze(plan: QueryPlan, data: NormalizedDatasets): AnalysisResult {
  if (plan.needsClarification) {
    return { plan, title: "Clarification needed", answer: plan.clarification ?? "Please clarify the question.", metrics: [], insights: [], caveats: [], dataSummary: { deals: data.deals.length, workOrders: data.workOrders.length, fetchedAt: data.fetchedAt } };
  }
  const result = plan.intent === "pipeline" ? pipeline(data, plan)
    : plan.intent === "revenue" ? revenue(data, plan)
      : plan.intent === "sector" ? sector(data, plan)
        : plan.intent === "operations" ? operations(data, plan)
          : plan.intent === "crossBoard" || plan.intent === "leadership" ? crossBoard(data, plan)
            : pipeline(data, plan);
  if (plan.intent === "leadership") {
    result.title = "Leadership update";
    result.answer = "Here is a concise aggregate leadership view across commercial and operational data.";
  }
  return { plan, ...result, dataSummary: { deals: data.deals.length, workOrders: data.workOrders.length, fetchedAt: data.fetchedAt } };
}
