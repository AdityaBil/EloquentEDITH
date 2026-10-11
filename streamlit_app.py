"""
streamlit_app.py
================
Entry point alias for Streamlit Community Cloud.
Executes the main app logic defined in app.py.
"""

import runpy
from pathlib import Path

_app_path = Path(__file__).resolve().parent / "app.py"
runpy.run_path(str(_app_path), run_name="__main__")
