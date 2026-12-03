"""tools/audit_orphaned_params.py reads ALWAYS_ALLOWED from the shared contract
fixture rather than a hardcoded, driftable copy (#531).

This does not import app.py directly -- app.py pulls WeasyPrint/Firebase at
import time, which is not available in this environment (see
test_chart_param_contracts.py for the backend-side proof). Instead this test
asserts the tool's set equals the fixture's `alwaysAllowed` list; that fixture
is what test_chart_param_contracts.py::test_always_allowed_matches proves is
identical to app.py's ALWAYS_ALLOWED_PARAMS, so equality here transitively
pins the tool to app.py.
"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

FIXTURE = Path(__file__).parent.parent / 'tests' / 'fixtures' / 'chart-param-contracts.json'


class TestAuditOrphanedParamsAlwaysAllowed(unittest.TestCase):
    def test_tool_always_allowed_matches_contract_fixture(self):
        from tools import audit_orphaned_params

        with open(FIXTURE, encoding='utf-8') as f:
            fixture = json.load(f)

        self.assertEqual(
            audit_orphaned_params.ALWAYS_ALLOWED,
            set(fixture['alwaysAllowed']),
            'audit_orphaned_params.ALWAYS_ALLOWED drifted from the shared '
            'contract fixture (which test_chart_param_contracts.py pins to '
            "app.py's ALWAYS_ALLOWED_PARAMS)",
        )


if __name__ == '__main__':
    unittest.main()
