"""Immutability guard for published rule versions. `python -m app.rules_lock --write` regenerates rules.lock.json
(only do this when ADDING a new version; changing the hash of an existing version must never be committed)."""

import hashlib
import json
import sys
from pathlib import Path

from .rules import RULES

LOCK = Path(__file__).resolve().parent.parent / "rules.lock.json"


def digest(version: str) -> str:
    return hashlib.sha256(repr(RULES[version]).encode()).hexdigest()


def current() -> dict:
    return {v: digest(v) for v in sorted(RULES)}


if __name__ == "__main__":
    if "--write" in sys.argv:
        locked = json.loads(LOCK.read_text()) if LOCK.exists() else {}
        for v, h in current().items():
            if v in locked and locked[v] != h:
                sys.exit(f"REFUSED: published rule version {v} was modified. Create a NEW version instead.")
            locked[v] = h
        LOCK.write_text(json.dumps(locked, indent=2) + "\n")
        print("rules.lock.json updated:", list(locked))
