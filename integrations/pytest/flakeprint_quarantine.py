"""Flakeprint quarantine plugin for pytest.

Quarantined tests still run. A failure is reported as XFAIL (non-strict), a pass as XPASS, so the
result is never hidden: JUnit XML keeps it as skipped/xfail with the message, and Flakeprint keeps
recording it. Only entries that are active (not expired) apply.

Usage:
    flakeprint quarantine export --format json > .flakeprint/quarantine.json
    pytest -p flakeprint_quarantine          # with this file on PYTHONPATH (or copy it to conftest.py)

The plugin reads FLAKEPRINT_QUARANTINE (default .flakeprint/quarantine.json): a list of
{"test": "<file>::<class>::<name>", "expires": "YYYY-MM-DD"} as written by the CLI.
"""
import datetime
import fnmatch
import json
import os

import pytest


def _load(root):
    path = os.environ.get("FLAKEPRINT_QUARANTINE", os.path.join(str(root), ".flakeprint", "quarantine.json"))
    try:
        with open(path, encoding="utf-8") as f:
            entries = json.load(f)
    except (OSError, ValueError):
        return []
    today = datetime.date.today().isoformat()
    return [e for e in entries if isinstance(e, dict) and e.get("test") and str(e.get("expires", "9999")) >= today]


def _matches(entry_test, nodeid):
    # Flakeprint IDs are file::class::name; pytest node ids are file::[Class::]name.
    file_part, _, rest = entry_test.partition("::")
    name = rest.split("::")[-1] if rest else ""
    node_file, _, node_rest = nodeid.partition("::")
    node_name = node_rest.split("::")[-1]
    return fnmatch.fnmatchcase(node_file, file_part) and fnmatch.fnmatchcase(node_name, name or "*")


def pytest_collection_modifyitems(config, items):
    entries = _load(config.rootpath)
    if not entries:
        return
    for item in items:
        for e in entries:
            if _matches(e["test"], item.nodeid):
                reason = "flakeprint quarantine until %s: %s" % (e.get("expires", "?"), e["test"])
                item.add_marker(pytest.mark.xfail(reason=reason, strict=False, run=True))
                break
