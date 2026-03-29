---
summary: "Inspect workspace bootstrap files for always-on context waste before prompt injection"
title: "bootstrap-lint"
---

# `openclaw bootstrap-lint`

`openclaw bootstrap-lint` is a read-only CLI that inspects workspace bootstrap files and reports likely always-on context waste before those files are injected into model context.

## What it checks

- Which bootstrap files are present in the workspace root
- Raw character count and estimated token count (`ceil(chars / 4)`)
- Estimated injected chars after OpenClaw per-file and total bootstrap caps
- Likely low-value always-on content such as long prose, tutorial/example-heavy text, repeated paragraphs, and narrative profile text
- Which file is the smallest high-impact cleanup target

Scanned files:

- `AGENTS.md`
- `SOUL.md`
- `TOOLS.md`
- `IDENTITY.md`
- `USER.md`
- `HEARTBEAT.md`
- `BOOTSTRAP.md`

`memory/*.md` is intentionally out of scope in v1.

## Usage

```bash
openclaw bootstrap-lint [path]
```

Options:

- `--json`: emit JSON only
- `--strict`: exit `2` when any high-severity finding exists
- `--config <path>`: read caps from an explicit `openclaw.json`
- `--file <name>`: inspect one bootstrap file only
- `--verbose`: include rule-level evidence
- `--suggest`: include ranked rewrite suggestions
- `--out <path>`: write the rendered report to disk
- `--token-estimator simple`: v1 estimator only

## Examples

Inspect the current workspace:

```bash
openclaw bootstrap-lint
```

Emit JSON:

```bash
openclaw bootstrap-lint --json
```

Fail CI on high-severity findings:

```bash
openclaw bootstrap-lint --strict
```

Inspect one file with evidence:

```bash
openclaw bootstrap-lint --file AGENTS.md --verbose
```

Write JSON to disk:

```bash
openclaw bootstrap-lint --json --out bootstrap-report.json
```

## This VPS

This deployment is containerized. The live workspace and the live config are different host paths:

- workspace: `/var/lib/docker/volumes/openclaw_clawdbot_workspace/_data`
- config: `/var/lib/docker/volumes/openclaw_clawdbot_config/_data/openclaw.json`

Use both paths to lint the live main workspace with the real configured caps:

```bash
openclaw bootstrap-lint /var/lib/docker/volumes/openclaw_clawdbot_workspace/_data \
  --config /var/lib/docker/volumes/openclaw_clawdbot_config/_data/openclaw.json
```

Important: this command checks `BOOTSTRAP.md`, not `BOOT.md`.
