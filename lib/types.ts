export type BoardKind = "deals" | "workOrders";

export type BoardColumn = {
  id: string;
  title: string;
  type: string;
};

export type BoardItem = {
  id: string;
  name: string;
  values: Record<string, string>;
};

export type BoardSnapshot = {
  id: string;
  name: string;
  columns: BoardColumn[];
  items: BoardItem[];
};

export type RawDatasets = {
  deals: BoardSnapshot;
  workOrders: BoardSnapshot;
};

export type DealRecord = {
  name: string;
  owner: string | null;
  clientCode: string | null;
  status: string | null;
  closeDate: string | null;
  probability: string | null;
  value: number | null;
  tentativeCloseDate: string | null;
  stage: string | null;
  product: string | null;
  sector: string | null;
  createdDate: string | null;
};

export type WorkOrderRecord = {
  name: string;
  customerCode: string | null;
  serial: string | null;
  natureOfWork: string | null;
  executionStatus: string | null;
  deliveryDate: string | null;
  poDate: string | null;
  probableStartDate: string | null;
  probableEndDate: string | null;
  sector: string | null;
  amountExcl: number | null;
  billedExcl: number | null;
  collectedIncl: number | null;
  receivable: number | null;
  invoiceStatus: string | null;
  woBilledStatus: string | null;
  billingStatus: string | null;
};

export type QualityReport = {
  dataset: string;
  sourceRows: number;
  validRows: number;
  filteredHeaderRows: number;
  missingByField: Record<string, number>;
  invalidDates: number;
  invalidNumbers: number;
  negativeReceivables: number;
};

export type NormalizedDatasets = {
  deals: DealRecord[];
  workOrders: WorkOrderRecord[];
  quality: QualityReport[];
  source: { deals: string; workOrders: string };
  fetchedAt: string;
};

export type Intent =
  | "pipeline"
  | "revenue"
  | "sector"
  | "operations"
  | "crossBoard"
  | "leadership";

export type QueryPlan = {
  intent: Intent | null;
  groupBy: "sector" | null;
  sector: string | null;
  sectorValues: string[];
  dateFrom: string | null;
  dateTo: string | null;
  dateLabel: string | null;
  needsClarification: boolean;
  clarification: string | null;
  assumptions: string[];
};

export type Metric = {
  label: string;
  value: string;
  detail?: string;
};

export type AnalysisResult = {
  plan: QueryPlan;
  title: string;
  answer: string;
  metrics: Metric[];
  insights: string[];
  caveats: string[];
  dataSummary: {
    deals: number;
    workOrders: number;
    fetchedAt: string;
  };
};
