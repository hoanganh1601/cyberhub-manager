"""Export deterministic OpenAPI 3.1 schema for packages/api-contract."""

from __future__ import annotations

import json
from pathlib import Path

from cyberhub_manager.presentation.api.app import create_api_app


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    out = root / "packages" / "api-contract" / "openapi.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    app = create_api_app({"mode": "demo", "rate_limit_enabled": False})
    schema = app.openapi()
    out.write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Exported OpenAPI {schema.get('openapi')} ({len(schema.get('paths', {}))} paths) -> {out}")


if __name__ == "__main__":
    main()
