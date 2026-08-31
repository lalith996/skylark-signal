# Skylark Signal

Skylark Signal is a read-only conversational business intelligence prototype for Skylark Drones. It reads the Deals and Work Orders boards from monday.com at request time, normalizes the imported data, maps a question to a small supported BI intent, and calculates the answer with deterministic code.

**Live application:** [skylark-signal-lalith.vercel.app](https://skylark-signal-lalith.vercel.app)

## Problem understanding

The difficult part of the assignment is not drawing a chart. It is producing a defensible answer when the source data is incomplete and the two boards do not share a safe join key. This implementation keeps query interpretation separate from calculations: an optional language model may create a structured query plan, but it never calculates business metrics. The metric engine works from normalized monday.com records and exposes assumptions and data-quality caveats with the answer.

## Architecture

```mermaid
flowchart LR
    U[Founder question in Vercel UI] --> API[Render Node API]
    API --> M[monday.com GraphQL API]
    M --> N[Normalization and quality report]
    N --> P[Constrained query planner]
    P --> E[Deterministic metric engine]
    E --> R[Answer, metrics, insights, caveats]
    R --> U
```

The query planner supports six intents: `pipeline`, `revenue`, `sector`, `operations`, `crossBoard`, and `leadership`. When `GROQ_API_KEY` is configured, `openai/gpt-oss-20b` can only return a strict JSON classification using those intents and the sectors found in the live data. An OpenAI key is also supported as a fallback provider. Without either key, a deterministic parser provides the same workflow. In every case, `lib/metrics.ts` owns every calculation.

### Data flow

1. `lib/monday.ts` reads board metadata and all item pages using the monday.com GraphQL API. The API token is server-only.
2. `lib/normalize.ts` maps columns by normalized title rather than imported column ID, parses money and dates, removes embedded header-like rows, preserves negative receivables, and builds a quality report.
3. `lib/agent.ts` converts the question to a typed query plan. Ambiguous or unsupported questions return a clarification instead of a guessed answer.
4. `lib/metrics.ts` filters normalized records and calculates totals, weighted pipeline, billing, receivables, sector comparisons, and operational status.
5. `backend/server.ts` exposes the production API on Render. The equivalent Next.js routes remain available for simple local development and fallback deployments.
6. The Vercel frontend renders the structured result as an answer, metric cards, insights, assumptions, and caveats.

## What is completed

- Live, dynamic reads from both monday.com boards; no workbook rows are bundled into the application.
- Pagination and API/configuration error handling.
- Normalization for nulls, inconsistent column naming, dates, currency-like values, embedded headers, and negative receivables.
- Founder-level questions for pipeline, revenue/receivables, sector performance, operations, aggregate cross-board analysis, and leadership updates.
- Calendar month and quarter filters for phrases such as “this quarter” and “last quarter.”
- “Energy” interpretation as `Renewables + Powerline`, shown as an assumption.
- Explicit clarification for unsupported questions and unknown named sectors.
- Read-only runtime behavior.
- Responsive conversational UI with connection state and visible data-quality notes.
- Automated production build, type check, live API smoke test, and browser interaction verification.

## Intentionally not completed

- Record-level Deals-to-Work-Orders joins. The boards have overlapping masked deal names, but names are duplicated; client/customer codes do not intersect; and Work Order serials have no corresponding Deals key. Cross-board answers are therefore aggregate-level only.
- General-purpose SQL or an autonomous tool-using agent. A small intent vocabulary is safer and easier to test within the assignment window.
- Authentication, saved conversations, charts, exports, and scheduled reports. These do not prove the core monday.com-to-answer workflow.
- A database or data warehouse. The dataset is small enough to read and calculate in a server function.

## Metric definitions and assumptions

- **Open pipeline:** Deals whose status is neither `Won` nor `Dead`, summed where a deal value exists.
- **Weighted pipeline:** `High = 75%`, `Medium = 50%`, and `Low = 25%`. Rows without one of those probability labels are excluded and reported.
- **Pipeline date:** tentative close date, falling back to created date.
- **Work Order date:** PO/LOI date, falling back to probable start date.
- **Contract and billed values:** exclusive of GST, following the source column labels.
- **Collected amount:** inclusive of GST, so it is reported separately rather than compared as if it had the same tax basis.
- **Negative receivables:** preserved because they may represent credits or over-collection; the answer flags their presence.
- **Cross-board views:** comparisons of aggregate demand, contract value, billing, and sector mix—not claims that an individual deal produced an individual Work Order.

## Technology choices

- **Next.js and TypeScript:** one deployable codebase for UI and server routes, with shared typed domain models.
- **monday.com GraphQL API:** direct, read-only access with pagination and no dependency on a local MCP runtime in production.
- **Plain React and CSS:** enough for a clear prototype without spending the assignment window on a component system.
- **Groq structured output:** fast strict-schema interpretation through `openai/gpt-oss-20b`, constrained to classification. Deterministic calculations prevent model arithmetic errors.
- **Render:** a small standalone Node API with secrets kept server-side.
- **Vercel:** static frontend hosting with only the public Render API URL exposed to the browser.

## Major files

- `app/page.tsx` — conversational interface and answer rendering.
- `backend/server.ts` — standalone Render API, CORS policy, validation, and route handling.
- `app/api/chat/route.ts` — end-to-end question request.
- `app/api/health/route.ts` — live monday.com connectivity check.
- `lib/monday.ts` — GraphQL client, pagination, and board reads.
- `lib/normalize.ts` — normalization and data-quality reporting.
- `lib/agent.ts` — constrained query planning and optional structured AI classification.
- `lib/metrics.ts` — auditable business calculations and insights.
- `scripts/smoke-test.mjs` — end-to-end checks against a running application.
- `scripts/seed_monday.py` — optional one-time workbook import utility; it is not used by the deployed read-only runtime.
- `DECISION_LOG.md` — assumptions, trade-offs, and next steps.

## Local setup

Requirements: Node.js 20+ and pnpm.

```bash
pnpm install
cp .env.example .env.local
```

Configure `.env.local`:

```env
MONDAY_API_TOKEN=your_monday_api_token
MONDAY_DEALS_BOARD_ID=5030987364
MONDAY_WORK_ORDERS_BOARD_ID=5030987387

# Optional: enables the strict structured AI classifier.
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-20b

# Optional alternative provider.
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
```

The monday.com token must be able to read both private boards. Never expose it through a `NEXT_PUBLIC_` variable.

Start the app:

```bash
pnpm dev
```

Open `http://localhost:3000`.

## Verification

With the application running and configured:

```bash
pnpm typecheck
pnpm test:smoke
pnpm build
```

The smoke suite checks live board access and five conversational scenarios: pipeline, revenue, operations by sector, leadership, and an unsupported question that must ask for clarification.

## Deployment

The production setup separates the public UI from the data API:

1. Deploy the repository to Render as a Node web service with build command `corepack enable && pnpm install --frozen-lockfile && pnpm typecheck` and start command `pnpm backend:start`.
2. Configure `MONDAY_API_TOKEN`, both board IDs, `GROQ_API_KEY`, `GROQ_MODEL`, and `FRONTEND_ORIGIN` on Render.
3. Deploy the Next.js frontend to Vercel. The assignment deployment defaults to the public Render service URL; `NEXT_PUBLIC_API_BASE_URL` can override it for another environment.

`MONDAY_API_TOKEN` and AI provider keys are server-only secrets. `NEXT_PUBLIC_API_BASE_URL` is intentionally public. The application requires no database or background worker.

## Example questions

- How is our pipeline looking for Renewables?
- What is our revenue and receivables position?
- Show operational status by sector.
- How is the energy pipeline this quarter?
- Give me an aggregate leadership update.

## AI tools used

- **OpenAI Codex:** used during implementation to inspect the supplied workbooks and assignment, validate monday.com access, write the application, run build and live integration tests, and verify the rendered workflow in a browser. All business rules remain visible in source code.
- **Groq model at runtime:** classifies natural language into the strict BI query schema. It receives only the question and available sector labels—not the underlying board rows or responsibility for calculating metrics. The deterministic planner is the fallback.

## Challenges and what I would improve

The main challenge was the absent cross-board key. Treating similar masked names as identity would have produced convincing but unreliable analysis, so the product explicitly limits those answers. The second challenge was separating missing data from zero: null monetary values are excluded from totals and surfaced as coverage caveats.

With more time, I would add a reviewed mapping table or stable customer/deal key, use a short server-side cache with source freshness metadata, add fixture-based unit tests for every metric, support explicit custom date ranges, and add a downloadable leadership brief. I would also add authentication and usage controls before exposing real company data beyond an assignment environment.
