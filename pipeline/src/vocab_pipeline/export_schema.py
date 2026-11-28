"""Export JSON Schemas from the Pydantic models into /schemas."""

import json
from pathlib import Path

from .models import ContentIndex, ContentPack

ROOT = Path(__file__).resolve().parents[3]


def main() -> None:
    out = ROOT / "schemas"
    out.mkdir(exist_ok=True)
    for model, name in ((ContentPack, "content.schema.json"), (ContentIndex, "content-index.schema.json")):
        schema = model.model_json_schema(by_alias=True, mode="serialization")
        (out / name).write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n")
        print(f"wrote schemas/{name}")


if __name__ == "__main__":
    main()
