"""Make the pure-Python `logic` package importable without Home Assistant.

Tests import `logic.*` directly so that `homeapi/__init__.py`, which imports `homeassistant`, is never executed.
Only the `logic` package is registered, not its parent folder on `sys.path`: that folder holds `calendar.py` (the
Home Assistant platform), which would shadow the standard library's `calendar` module.
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).parent
LOGIC = HERE.parent / "custom_components" / "homeapi" / "logic"

sys.path.insert(0, str(HERE))  # for `fakes`

spec = importlib.util.spec_from_file_location("logic", LOGIC / "__init__.py", submodule_search_locations=[str(LOGIC)])
module = importlib.util.module_from_spec(spec)
sys.modules["logic"] = module
spec.loader.exec_module(module)
