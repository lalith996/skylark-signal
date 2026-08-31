import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createQueryPlan } from "../lib/agent";
import { analyze } from "../lib/metrics";
import { isMondayConfigError, readDatasets } from "../lib/monday";
import { normalizeDatasets } from "../lib/normalize";

const port = Number(process.env.PORT || 10000);
const allowedOrigins = new Set(
  [process.env.FRONTEND_ORIGIN, "http://localhost:3000"]
    .filter((origin): origin is string => Boolean(origin))
    .map((origin) => origin.replace(/\/$/, "")),
);

function setCors(request: IncomingMessage, response: ServerResponse) {
  const origin = request.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function health(response: ServerResponse) {
  try {
    const normalized = normalizeDatasets(await readDatasets());
    sendJson(response, 200, {
      ok: true,
      deals: normalized.deals.length,
      workOrders: normalized.workOrders.length,
      fetchedAt: normalized.fetchedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to connect to monday.com.";
    sendJson(response, 200, { ok: false, configured: !isMondayConfigError(error), message });
  }
}

async function chat(request: IncomingMessage, response: ServerResponse) {
  try {
    const body = (await readJson(request)) as { question?: unknown };
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question) return sendJson(response, 400, { error: "Ask a business question to get started." });
    if (question.length > 500) return sendJson(response, 400, { error: "Please keep the question under 500 characters." });

    const data = normalizeDatasets(await readDatasets());
    const plan = await createQueryPlan(question, data);
    sendJson(response, 200, analyze(plan, data));
  } catch (error) {
    const message = error instanceof Error ? error.message : "The agent could not complete that request.";
    sendJson(response, 502, { error: message });
  }
}

const server = createServer(async (request, response) => {
  setCors(request, response);
  if (request.method === "OPTIONS") return sendJson(response, 204, null);

  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  if (request.method === "GET" && url.pathname === "/") {
    return sendJson(response, 200, { service: "Skylark Signal API", status: "running" });
  }
  if (request.method === "GET" && ["/health", "/api/health"].includes(url.pathname)) return health(response);
  if (request.method === "POST" && ["/chat", "/api/chat"].includes(url.pathname)) return chat(request, response);
  return sendJson(response, 404, { error: "Route not found." });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Skylark Signal API listening on port ${port}`);
});
