# Decision log

## What I optimized for

I treated the assignment as a six-hour prototype, not a small analytics platform. The success criterion was a complete path from a founder’s question to a defensible answer based on live monday.com data. I spent the first part of the implementation validating API access, board IDs, schemas, record counts, and the relationship between the boards. That removed the highest-risk unknown before UI work began.

The deployed runtime is read-only. The supplied workbooks were imported into separate monday.com boards during setup, but the application never reads local workbook rows and never writes to monday.com.

## Architecture decision

I chose a single Next.js/TypeScript application. Server routes keep the monday.com token private and let the UI, data model, and calculation engine share types. A database would add deployment and synchronization work without improving this dataset’s core demonstration, so each question reads the current boards and calculates the response in memory.

The workflow has four boundaries:

1. A monday.com client retrieves metadata and every item page.
2. A normalization layer converts title-matched fields into typed Deals and Work Orders and records quality issues.
3. A constrained planner maps language to a supported intent, sector filter, grouping, and date range.
4. A deterministic metric engine calculates the answer and adds context, assumptions, and caveats.

This separation is deliberate. A language model may classify the request when an OpenAI key is present, but strict structured output limits it to six intents and live sector labels. It does not calculate revenue or pipeline values. A deterministic parser provides a reliable fallback and keeps the hosted prototype usable without a second external dependency.

## Messy data decisions

Missing monetary values are `null`, not zero, because zero would falsely imply knowledge. Totals exclude missing values and the response states the resulting coverage. Imported header-like records are filtered. Currency symbols and separators are removed before number parsing. Dates are normalized to ISO format. Negative receivables are preserved and flagged rather than silently clamped; they may represent credits or over-collection.

For weighted pipeline, I assumed `High = 75%`, `Medium = 50%`, and `Low = 25%`. The UI states this assumption. Rows without a supported probability label do not contribute to the weighted value.

“Energy” is not a source label. I interpret it as `Renewables + Powerline`, the two closest available sectors, and show that interpretation with the result. Relative periods mean calendar periods. Pipeline filtering uses tentative close date, falling back to created date; Work Order filtering uses PO/LOI date, falling back to probable start date.

## Cross-board relationship

I did not create a record-level join. Although 53 masked names appear in both datasets, names repeat and are not safe identifiers. Client codes and customer codes have no intersection, and the Work Order serial values do not map to a Deals field. Joining on those fields would create false precision. Cross-board and leadership answers instead compare aggregate pipeline, contract, billed value, work-order volume, and sector mix. The product says this explicitly.

## Leadership updates

I interpreted the optional leadership requirement as a concise, on-demand aggregate brief: open commercial demand, active delivery volume, contract value, and billed value, followed by the most important data limitation. I did not add scheduled emails or slide generation because they would consume time without strengthening the core analysis path.

## Deliberate omissions

I left out charts, saved chats, authentication, a warehouse, general SQL generation, exports, and an autonomous agent loop. The interface uses a small set of tested questions and clear metric cards. This is less flexible than a general analytics assistant, but it is easier to explain, verify, and trust during an evaluation.

## What I would do next

First, I would add a stable shared customer/deal key to both boards and have a human review historical mappings before enabling conversion or fulfillment analysis. Next, I would add fixture-based tests for all calculations, custom date ranges, freshness-aware caching, and request-level observability. For a production deployment, I would add authentication, tenant isolation, audit logs, rate limiting, token rotation, and a documented semantic layer so business definitions can change without editing application code.
