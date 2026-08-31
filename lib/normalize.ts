import type { BoardSnapshot, DealRecord, NormalizedDatasets, QualityReport, RawDatasets, WorkOrderRecord } from "@/lib/types";

const normalizeKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function fields(board: BoardSnapshot, item: { name: string; values: Record<string, string> }) {
  const values = Object.fromEntries(board.columns.map((column) => [normalizeKey(column.title), item.values[column.id] ?? ""]));
  values.name = item.name;
  return values;
}

function pick(source: Record<string, string>, ...names: string[]): string | null {
  for (const name of names) {
    const value = source[normalizeKey(name)]?.trim();
    if (value) return value;
  }
  return null;
}

function parseDate(value: string | null): { value: string | null; invalid: boolean } {
  if (!value) return { value: null, invalid: false };
  const cleaned = value.trim();
  if (!cleaned || /^(date|close date|created date)$/i.test(cleaned)) return { value: null, invalid: false };
  const iso = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return { value: `${iso[1]}-${iso[2]}-${iso[3]}`, invalid: false };
  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) return { value: null, invalid: true };
  return { value: parsed.toISOString().slice(0, 10), invalid: false };
}

function parseNumber(value: string | null): { value: number | null; invalid: boolean } {
  if (!value) return { value: null, invalid: false };
  const cleaned = value.replace(/[₹,$\s]/g, "").replace(/\(([^)]+)\)/, "-$1");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? { value: parsed, invalid: false } : { value: null, invalid: true };
}

function quality(dataset: string, sourceRows: number, validRows: number, filteredHeaderRows: number, rows: Record<string, string>[], invalidDates: number, invalidNumbers: number, negativeReceivables: number): QualityReport {
  const missingByField: Record<string, number> = {};
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (!value) missingByField[key] = (missingByField[key] ?? 0) + 1;
    }
  }
  return { dataset, sourceRows, validRows, filteredHeaderRows, missingByField, invalidDates, invalidNumbers, negativeReceivables };
}

export function normalizeDatasets(raw: RawDatasets): NormalizedDatasets {
  const dealRows = raw.deals.items.map((item) => fields(raw.deals, item));
  const workRows = raw.workOrders.items.map((item) => fields(raw.workOrders, item));

  const validDealRows = dealRows.filter((row) => row.name && row.name.toLowerCase() !== "deal name");
  const validWorkRows = workRows.filter((row) => row.name && row.name.toLowerCase() !== "deal name masked");
  let dealInvalidDates = 0;
  let dealInvalidNumbers = 0;
  let workInvalidDates = 0;
  let workInvalidNumbers = 0;
  let negativeReceivables = 0;

  const deals: DealRecord[] = validDealRows.map((row) => {
    const closeDate = parseDate(pick(row, "Close Date (A)"));
    const tentativeCloseDate = parseDate(pick(row, "Tentative Close Date"));
    const createdDate = parseDate(pick(row, "Created Date"));
    const value = parseNumber(pick(row, "Masked Deal value"));
    dealInvalidDates += Number(closeDate.invalid) + Number(tentativeCloseDate.invalid) + Number(createdDate.invalid);
    dealInvalidNumbers += Number(value.invalid);
    return {
      name: row.name,
      owner: pick(row, "Owner code"),
      clientCode: pick(row, "Client Code"),
      status: pick(row, "Deal Status"),
      closeDate: closeDate.value,
      probability: pick(row, "Closure Probability"),
      value: value.value,
      tentativeCloseDate: tentativeCloseDate.value,
      stage: pick(row, "Deal Stage"),
      product: pick(row, "Product deal"),
      sector: pick(row, "Sector/service"),
      createdDate: createdDate.value,
    };
  });

  const workOrders: WorkOrderRecord[] = validWorkRows.map((row) => {
    const dates = [
      parseDate(pick(row, "Data Delivery Date")),
      parseDate(pick(row, "Date of PO/LOI")),
      parseDate(pick(row, "Probable Start Date")),
      parseDate(pick(row, "Probable End Date")),
    ];
    const numbers = [
      parseNumber(pick(row, "Amount in Rupees (Excl of GST) (Masked)")),
      parseNumber(pick(row, "Billed Value in Rupees (Excl of GST.) (Masked)")),
      parseNumber(pick(row, "Collected Amount in Rupees (Incl of GST.) (Masked)")),
      parseNumber(pick(row, "Amount Receivable (Masked)")),
    ];
    workInvalidDates += dates.filter((date) => date.invalid).length;
    workInvalidNumbers += numbers.filter((number) => number.invalid).length;
    if ((numbers[3].value ?? 0) < 0) negativeReceivables += 1;
    return {
      name: row.name,
      customerCode: pick(row, "Customer Name Code"),
      serial: pick(row, "Serial #"),
      natureOfWork: pick(row, "Nature of Work"),
      executionStatus: pick(row, "Execution Status"),
      deliveryDate: dates[0].value,
      poDate: dates[1].value,
      probableStartDate: dates[2].value,
      probableEndDate: dates[3].value,
      sector: pick(row, "Sector"),
      amountExcl: numbers[0].value,
      billedExcl: numbers[1].value,
      collectedIncl: numbers[2].value,
      receivable: numbers[3].value,
      invoiceStatus: pick(row, "Invoice Status"),
      woBilledStatus: pick(row, "WO Status (billed)"),
      billingStatus: pick(row, "Billing Status"),
    };
  });

  const dealQualityRows = validDealRows.map((row) => ({ name: row.name, value: pick(row, "Masked Deal value") ?? "", probability: pick(row, "Closure Probability") ?? "", tentativeCloseDate: pick(row, "Tentative Close Date") ?? "" }));
  const workQualityRows = validWorkRows.map((row) => ({ name: row.name, sector: pick(row, "Sector") ?? "", amount: pick(row, "Amount in Rupees (Excl of GST) (Masked)") ?? "", receivable: pick(row, "Amount Receivable (Masked)") ?? "", executionStatus: pick(row, "Execution Status") ?? "" }));

  return {
    deals,
    workOrders,
    quality: [
      quality("Deals", raw.deals.items.length, deals.length, raw.deals.items.length - deals.length, dealQualityRows, dealInvalidDates, dealInvalidNumbers, 0),
      quality("Work Orders", raw.workOrders.items.length, workOrders.length, raw.workOrders.items.length - workOrders.length, workQualityRows, workInvalidDates, workInvalidNumbers, negativeReceivables),
    ],
    source: { deals: raw.deals.name, workOrders: raw.workOrders.name },
    fetchedAt: new Date().toISOString(),
  };
}
