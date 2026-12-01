import json

from app.rules_lock import LOCK, current


def test_published_rule_versions_are_immutable():
    """Fails if any already-published rule version changes. To change rating, ADD a new version (reviewed by CODEOWNERS)."""
    locked = json.loads(LOCK.read_text())
    now = current()
    for version, h in locked.items():
        assert version in now, f"published rule version {version} was removed"
        assert now[version] == h, f"published rule version {version} was MODIFIED; create a new version instead"


def test_every_version_is_locked():
    locked = json.loads(LOCK.read_text())
    assert set(current()) == set(locked), "new rule version must be added to rules.lock.json (python -m app.rules_lock --write)"
