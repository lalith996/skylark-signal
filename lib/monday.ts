import type { BoardColumn, BoardItem, BoardSnapshot, RawDatasets } from "@/lib/types";

const API_URL = "https://api.monday.com/v2";

type GraphQLResponse<T> = { data?: T; errors?: Array<{ message: string }> };

class MondayConfigError extends Error {
  code = "MISSING_CONFIGURATION";
}

export class MondayApiError extends Error {
  code = "MONDAY_API_ERROR";
}

async function request<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const token = process.env.MONDAY_API_TOKEN;
  if (!token) throw new MondayConfigError("MONDAY_API_TOKEN is not configured.");

  let response: Response;
  try {
    response = await fetch(API_URL, {
      method: "POST",
      headers: {
        Authorization: token,
        "Content-Type": "application/json",
        "API-Version": "2024-10",
      },
      body: JSON.stringify({ query, variables: variables ?? {} }),
      cache: "no-store",
    });
  } catch (error) {
    throw new MondayApiError(`Could not reach monday.com: ${error instanceof Error ? error.message : "network error"}`);
  }

  const payload = (await response.json()) as GraphQLResponse<T>;
  if (!response.ok || payload.errors?.length) {
    throw new MondayApiError(payload.errors?.map((error) => error.message).join("; ") ?? `monday.com returned ${response.status}`);
  }
  if (!payload.data) throw new MondayApiError("monday.com returned no data.");
  return payload.data;
}

type BoardPage = {
  boards: Array<{
    id: string;
    name: string;
    columns: BoardColumn[];
    items_page: { cursor: string | null; items: Array<{ id: string; name: string; column_values: Array<{ id: string; text: string | null; value: string | null }> }> };
  }>;
};

type NextItemsPage = {
  next_items_page: { cursor: string | null; items: Array<{ id: string; name: string; column_values: Array<{ id: string; text: string | null; value: string | null }> }> };
};

const itemFields = `items { id name column_values { id text value } }`;

async function fetchBoard(boardId: string, expectedName: string): Promise<BoardSnapshot> {
  if (!boardId) throw new MondayConfigError(`${expectedName} board ID is not configured.`);
  const first = await request<BoardPage>(
    `query($id: ID!) { boards(ids: [$id]) { id name columns { id title type } items_page(limit: 500) { cursor ${itemFields} } } }`,
    { id: boardId },
  );
  const board = first.boards[0];
  if (!board) throw new MondayApiError(`Board ${boardId} could not be found or is not accessible.`);

  const items = [...board.items_page.items];
  let cursor = board.items_page.cursor;
  while (cursor) {
    const next = await request<NextItemsPage>(
      `query($cursor: String!) { next_items_page(cursor: $cursor, limit: 500) { cursor ${itemFields} } }`,
      { cursor },
    );
    items.push(...next.next_items_page.items);
    cursor = next.next_items_page.cursor;
  }

  const normalizedItems: BoardItem[] = items.map((item) => ({
    id: item.id,
    name: item.name,
    values: Object.fromEntries(item.column_values.map((column) => [column.id, column.text ?? column.value ?? ""])),
  }));

  return { id: board.id, name: board.name || expectedName, columns: board.columns, items: normalizedItems };
}

export async function readDatasets(): Promise<RawDatasets> {
  const [deals, workOrders] = await Promise.all([
    fetchBoard(process.env.MONDAY_DEALS_BOARD_ID ?? "", "Deals"),
    fetchBoard(process.env.MONDAY_WORK_ORDERS_BOARD_ID ?? "", "Work Orders"),
  ]);
  return { deals, workOrders };
}

export function isMondayConfigError(error: unknown): boolean {
  return error instanceof MondayConfigError;
}

