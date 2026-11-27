# Lets `pytest` find the `backend` package from any folder (owner: M2)
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))
