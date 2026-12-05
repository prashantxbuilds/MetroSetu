"""Load transit data directly from backend/data/transit.json without caching stale edits."""

import json
from pathlib import Path
from django.conf import settings


def load_transit_data() -> dict:
    """Read and return parsed JSON from TRANSIT_DATA_PATH."""
    data_path = Path(settings.TRANSIT_DATA_PATH)
    with data_path.open("r", encoding="utf-8") as fh:
        return json.load(fh)
