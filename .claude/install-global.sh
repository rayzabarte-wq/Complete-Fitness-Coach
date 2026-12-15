#!/usr/bin/env bash
# Installs the copied-material-check skill and its reminder hook into your
# personal Claude Code settings (~/.claude), so they apply in every project.
# Safe to re-run: existing settings are kept and the hook is added only once.
set -euo pipefail

REPO_CLAUDE="$(cd "$(dirname "$0")" && pwd)"
USER_CLAUDE="$HOME/.claude"

mkdir -p "$USER_CLAUDE/skills"
rm -rf "$USER_CLAUDE/skills/copied-material-check"
cp -R "$REPO_CLAUDE/skills/copied-material-check" "$USER_CLAUDE/skills/"
echo "Installed skill to $USER_CLAUDE/skills/copied-material-check"

python3 - "$REPO_CLAUDE/settings.json" "$USER_CLAUDE/settings.json" <<'PY'
import json, os, shutil, sys
src, dst = sys.argv[1], sys.argv[2]
new_hook = json.load(open(src))["hooks"]["UserPromptSubmit"][0]
settings = {}
if os.path.exists(dst):
    shutil.copy(dst, dst + ".bak")
    with open(dst) as f:
        settings = json.load(f)
groups = settings.setdefault("hooks", {}).setdefault("UserPromptSubmit", [])
cmd = new_hook["hooks"][0]["command"]
if any(h.get("command") == cmd for g in groups for h in g.get("hooks", [])):
    print("Reminder hook already present in", dst)
else:
    groups.append(new_hook)
    with open(dst, "w") as f:
        json.dump(settings, f, indent=2)
        f.write("\n")
    print("Added reminder hook to", dst, "(backup: settings.json.bak)" if os.path.exists(dst + ".bak") else "")
PY
