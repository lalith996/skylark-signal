#!/usr/bin/env python3
"""Create and seed the two monday.com boards used by the Skylark assignment.

This utility is intentionally separate from the application runtime. It performs
the one-time setup requested by the assignment; the deployed app only reads data.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import re
import sys
import time
from datetime import date, datetime
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import pandas as pd


API_URL = "https://api.monday.com/v2"
BOARD_NAMES = {
    "deals": "Skylark Assignment - Deals",
    "work_orders": "Skylark Assignment - Work Orders",
}


def monday_request(token: str, query: str, variables: dict[str, Any] | None = None) -> dict[str, Any]:
    body = json.dumps({"query": query, "variables": variables or {}}).encode("utf-8")
    request = Request(
        API_URL,
        data=body,
        headers={
            "Authorization": token,
            "Content-Type": "application/json",
            "API-Version": "2024-10",
        },
        method="POST",
    )
    for attempt in range(4):
        try:
            with urlopen(request, timeout=45) as response:
                payload = json.loads(response.read().decode("utf-8"))
            if payload.get("errors"):
                raise RuntimeError(json.dumps(payload["errors"]))
            return payload["data"]
        except HTTPError as exc:
            if exc.code == 429:
                time.sleep(8 * (attempt + 1))
            elif attempt < 3:
                time.sleep(2 * (attempt + 1))
            else:
                raise RuntimeError(f"monday.com request failed: {exc}") from exc
        except (URLError, TimeoutError, OSError) as exc:
            if attempt == 3:
                raise RuntimeError(f"monday.com request failed: {exc}") from exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError("monday.com request failed")


def clean_text(value: Any) -> str | None:
    if value is None or pd.isna(value):
        return None
    text = str(value).strip()
    return text or None


def is_date_column(title: str) -> bool:
    lower = title.lower()
    if "month" in lower and "date" not in lower:
        return False
    if "quantity" in lower:
        return False
    return bool(re.search(r"\bdate\b", lower))


def is_number_column(title: str) -> bool:
    lower = title.lower()
    return any(word in lower for word in ("amount", "value"))


def column_type(title: str) -> str:
    if is_date_column(title):
        return "date"
    if is_number_column(title):
        return "numbers"
    return "text"


def parse_date(value: Any) -> str | None:
    if value is None or pd.isna(value):
        return None
    parsed = pd.to_datetime(value, errors="coerce")
    if pd.isna(parsed):
        return None
    if isinstance(parsed, pd.Timestamp):
        return parsed.date().isoformat()
    if isinstance(parsed, (datetime, date)):
        return parsed.date().isoformat() if isinstance(parsed, datetime) else parsed.isoformat()
    return None


def parse_number(value: Any) -> float | None:
    if value is None or pd.isna(value):
        return None
    if isinstance(value, str):
        value = re.sub(r"[^0-9.\-]", "", value)
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if pd.notna(number) else None


def read_source(path: str, kind: str) -> tuple[pd.DataFrame, list[str]]:
    header_row = 1 if kind == "work_orders" else 0
    frame = pd.read_excel(path, header=header_row, dtype=object)
    frame.columns = [clean_text(column) or f"Unnamed column {index + 1}" for index, column in enumerate(frame.columns)]
    item_column = frame.columns[0]

    # The supplied workbooks contain formatting/header artifacts inside the data.
    frame = frame[frame[item_column].map(clean_text).notna()].copy()
    if kind == "deals":
        frame = frame[~frame[item_column].map(lambda value: clean_text(value) == "Deal Name")]
        frame = frame[~frame.get("Deal Status", pd.Series(index=frame.index)).map(lambda value: clean_text(value) == "Deal Status")]

    return frame.reset_index(drop=True), list(frame.columns[1:])


def ensure_board(token: str, name: str) -> str:
    existing = monday_request(token, "query { boards(limit: 100) { id name state } }")
    for board in existing.get("boards", []):
        if board.get("name") == name:
            print(f"Using existing board: {name} ({board['id']})")
            return str(board["id"])
    data = monday_request(
        token,
        "mutation($name: String!) { create_board(board_name: $name, board_kind: private) { id name } }",
        {"name": name},
    )
    board = data["create_board"]
    print(f"Created board: {board['name']} ({board['id']})")
    return str(board["id"])


def ensure_columns(token: str, board_id: str, titles: list[str]) -> dict[str, str]:
    metadata = monday_request(
        token,
        "query($id: ID!) { boards(ids: [$id]) { columns { id title type } } }",
        {"id": board_id},
    )
    existing = {column["title"]: str(column["id"]) for column in metadata["boards"][0]["columns"]}
    mapping: dict[str, str] = {}
    for title in titles:
        if title in existing:
            mapping[title] = existing[title]
            continue
        data = monday_request(
            token,
            "mutation($boardId: ID!, $title: String!, $type: ColumnType!) { create_column(board_id: $boardId, title: $title, column_type: $type) { id title } }",
            {"boardId": board_id, "title": title, "type": column_type(title)},
        )
        created = data["create_column"]
        mapping[title] = str(created["id"])
        print(f"  Added column: {title} ({column_type(title)})")
    return mapping


def source_key(kind: str, row: dict[str, Any], item_column: str) -> str:
    preferred = (
        [item_column, "Client Code", "Created Date", "Masked Deal value"]
        if kind == "deals"
        else [item_column, "Customer Name Code", "Serial #", "Date of PO/LOI"]
    )
    parts = []
    for title in preferred:
        value = clean_text(row.get(title))
        if value is not None:
            if is_date_column(title):
                value = parse_date(value) or value
            elif is_number_column(title):
                number = parse_number(value)
                value = str(number) if number is not None else value
            parts.append(re.sub(r"\s+", " ", value).strip().casefold())
    if not parts:
        parts = [f"{title}={clean_text(row.get(title)) or ''}" for title in sorted(row)]
    digest = hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:16]
    return f"{kind}:{digest}"


def existing_items(token: str, board_id: str) -> list[dict[str, Any]]:
    data = monday_request(
        token,
        "query($id: ID!) { boards(ids: [$id]) { items_page(limit: 500) { items { id name column_values { id text } } } } }",
        {"id": board_id},
    )
    return data["boards"][0]["items_page"]["items"]


def monday_value(title: str, value: Any) -> Any | None:
    if is_date_column(title):
        parsed = parse_date(value)
        return {"date": parsed} if parsed else None
    if is_number_column(title):
        return parse_number(value)
    return clean_text(value)


def create_item(
    token: str,
    board_id: str,
    row: dict[str, Any],
    item_column: str,
    mapping: dict[str, str],
    kind: str,
) -> str:
    item_name = clean_text(row.get(item_column)) or "Unnamed record"
    values: dict[str, Any] = {}
    for title, column_id in mapping.items():
        value = monday_value(title, row.get(title))
        if value is not None:
            values[column_id] = value
    values[mapping["Source Row Key"]] = source_key(kind, row, item_column)
    data = monday_request(
        token,
        "mutation($boardId: ID!, $itemName: String!, $values: JSON!) { create_item(board_id: $boardId, item_name: $itemName, column_values: $values) { id } }",
        {"boardId": board_id, "itemName": item_name, "values": json.dumps(values)},
    )
    return str(data["create_item"]["id"])


def seed_board(token: str, board_id: str, frame: pd.DataFrame, titles: list[str], kind: str) -> int:
    item_column = str(frame.columns[0])
    all_titles = titles + ([] if "Source Row Key" in titles else ["Source Row Key"])
    mapping = ensure_columns(token, board_id, all_titles)
    rows = frame.to_dict(orient="records")
    existing = existing_items(token, board_id)
    title_by_id = {column_id: title for title, column_id in mapping.items()}
    existing_keys = set()
    for item in existing:
        values_by_title = {
            title_by_id.get(value["id"], value["id"]): value.get("text")
            for value in item.get("column_values", [])
        }
        stored_key = clean_text(values_by_title.get("Source Row Key"))
        if stored_key:
            existing_keys.add(stored_key)
        else:
            existing_keys.add(source_key(kind, {item_column: item.get("name"), **values_by_title}, item_column))
    pending = [row for row in rows if source_key(kind, row, item_column) not in existing_keys]
    skipped = len(rows) - len(pending)
    if skipped:
        print(f"  Skipping {skipped} rows already present")
    if not pending:
        return 0
    completed = 0
    failures: list[str] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(create_item, token, board_id, row, item_column, mapping, kind) for row in pending]
        for index, future in enumerate(concurrent.futures.as_completed(futures), start=1):
            try:
                future.result()
                completed += 1
            except Exception as exc:  # noqa: BLE001 - preserve all row failures for diagnosis
                failures.append(str(exc))
            if index % 25 == 0 or index == len(pending):
                print(f"  Imported {index}/{len(pending)} pending rows")
    if failures:
        print(f"  Warning: {len(failures)} rows failed. First error: {failures[0]}", file=sys.stderr)
    return completed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--deals", required=True, help="Path to Deal funnel Data.xlsx")
    parser.add_argument("--work-orders", required=True, help="Path to Work_Order_Tracker Data.xlsx")
    args = parser.parse_args()

    token = os.environ.get("MONDAY_API_TOKEN")
    if not token:
        print("MONDAY_API_TOKEN is required", file=sys.stderr)
        return 2

    sources = {
        "deals": (args.deals, BOARD_NAMES["deals"]),
        "work_orders": (args.work_orders, BOARD_NAMES["work_orders"]),
    }
    results: dict[str, Any] = {}
    for kind, (path, board_name) in sources.items():
        frame, titles = read_source(path, kind)
        board_id = ensure_board(token, board_name)
        print(f"Seeding {board_name}: {len(frame)} valid rows")
        imported = seed_board(token, board_id, frame, titles, kind)
        results[kind] = {"board_id": board_id, "rows": len(frame), "imported": imported}

    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
