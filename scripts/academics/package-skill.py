"""Rebuild the public skill and standalone upload from the app's shared schema."""
import json
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[2]
skill = root / "skills" / "extract-syllabus-grades"
public = root / "public" / "academics"
public.mkdir(exist_ok=True)
script = """
import { z } from "zod";
import { outlineSchema } from "./src/lib/academics-grading.ts";
console.log(JSON.stringify(z.toJSONSchema(outlineSchema), null, 2));
"""
schema = subprocess.check_output(["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
                                  "--input-type=module", "-e", script], cwd=root).decode("utf8")
(skill / "references/schema.json").write_text(schema, encoding="utf8", newline="\n")
subprocess.run([sys.executable, "scripts/validate.py", "references/example.json"], cwd=skill, check=True)
files = ["SKILL.md", "agents/openai.yaml", "references/schema.json", "references/example.json",
         "references/example-syllabus.txt", "scripts/validate.py"]
with ZipFile(public / (skill.name + ".zip"), "w") as archive:
    for name in files:
        entry = ZipInfo(f"{skill.name}/{name}", (2026, 1, 1, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        archive.writestr(entry, (skill / name).read_text("utf8").encode("utf8"))

prompt = ("Convert the syllabus I supply in this conversation into a Committed grading JSON file. "
          "Use the following instructions and embedded references. The fictional example is never my source. "
          "If I did not supply an outline, ask for one. No external access or installation is needed.\n\n")
for name in ("SKILL.md", "references/example-syllabus.txt", "references/example.json", "references/schema.json"):
    content = (skill / name).read_text("utf8")
    if name.endswith(".json"):
        content = json.dumps(json.loads(content), ensure_ascii=False, separators=(",", ":"))
    prompt += f"--- {name} ---\n{content}\n\n"
(public / "syllabus-instructions.txt").write_text(prompt.rstrip() + "\n", encoding="utf8", newline="\n")
