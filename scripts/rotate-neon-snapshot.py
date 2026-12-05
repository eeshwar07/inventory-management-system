#!/usr/bin/env python3
"""Replace the project's single Neon snapshot with a fresh copy of live main.

Neon Free allows one manual snapshot, so this deletes the existing snapshot
and then creates a new one. Keep recover-november-17 as a separate frozen
branch; this script does not touch branches.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API = "https://console.neon.tech/api/v2"
PROJECT_ID = os.environ.get("NEON_PROJECT_ID", "gentle-union-44756674")
BRANCH_ID = os.environ.get("NEON_BRANCH_ID", "br-floral-cherry-be5cylbg")


def fail(message: str, code: int = 1) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(code)


def api_key() -> str:
    value = os.environ.get("NEON_API_KEY", "").strip()
    if not value:
        fail(
            "NEON_API_KEY is not set. Add it as a GitHub Actions secret, "
            "or export it locally."
        )
    return value


def request(method: str, path: str, query: dict[str, str] | None = None) -> object:
    url = f"{API}{path}"
    if query:
        url = f"{url}?{urllib.parse.urlencode(query)}"
    req = urllib.request.Request(
        url,
        method=method,
        headers={
            "Accept": "application/json",
            "Authorization": f"Bearer {api_key()}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            body = response.read().decode()
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as error:
        detail = error.read().decode()
        fail(f"{method} {path} failed ({error.code}): {detail}")


def snapshot_list(payload: object) -> list[dict]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if isinstance(payload, dict):
        snapshots = payload.get("snapshots", [])
        if isinstance(snapshots, list):
            return [item for item in snapshots if isinstance(item, dict)]
    return []


def snapshot_id(item: dict) -> str:
    value = item.get("id")
    if not isinstance(value, str) or not value:
        fail(f"Snapshot is missing an id: {item}")
    return value


def delete_existing(snapshots: list[dict]) -> None:
    if not snapshots:
        print("No existing snapshot to replace.")
        return
    for item in snapshots:
        sid = snapshot_id(item)
        name = item.get("name") or sid
        print(f"Deleting snapshot {name} ({sid})")
        request("DELETE", f"/projects/{PROJECT_ID}/snapshots/{sid}")
    # Neon can take a moment to free the Free-plan snapshot slot.
    time.sleep(2)


def create_today() -> dict:
    name = f"daily-{datetime.now(timezone.utc).date().isoformat()}"
    last_error = None
    for attempt in range(1, 6):
        try:
            created = request(
                "POST",
                f"/projects/{PROJECT_ID}/branches/{BRANCH_ID}/snapshot",
                {"name": name},
            )
            if isinstance(created, dict) and "snapshot" in created:
                created = created["snapshot"]
            if not isinstance(created, dict):
                fail(f"Unexpected create response: {created}")
            print(
                f"Created snapshot {created.get('name') or name} "
                f"({created.get('id', 'unknown')})"
            )
            return created
        except SystemExit as error:
            last_error = error
            print(f"Create attempt {attempt} failed; retrying...")
            time.sleep(attempt * 2)
    if last_error:
        raise last_error
    fail("Could not create snapshot.")


def main() -> None:
    snapshots = snapshot_list(request("GET", f"/projects/{PROJECT_ID}/snapshots"))
    print(f"Found {len(snapshots)} snapshot(s) before rotation.")
    delete_existing(snapshots)
    create_today()


if __name__ == "__main__":
    main()
