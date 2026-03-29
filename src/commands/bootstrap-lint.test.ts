import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildBootstrapLintReport } from "./bootstrap-lint.analyze.js";
import { renderBootstrapLintJson, renderBootstrapLintText } from "./bootstrap-lint.render.js";

const tempDirs: string[] = [];

async function makeWorkspace(files: Record<string, string>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bootstrap-lint-"));
  tempDirs.push(dir);
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(dir, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0, tempDirs.length).map(async (dir) => {
      await fs.rm(dir, { recursive: true, force: true });
    }),
  );
});

describe("bootstrap-lint", () => {
  it("falls back to defaults when workspace config is malformed", async () => {
    const workspace = await makeWorkspace({
      "AGENTS.md": "# AGENTS\n\nShort map.\n",
      ".openclaw/openclaw.json": "{ nope",
    });

    const report = await buildBootstrapLintReport({
      workspaceRoot: workspace,
      version: "test",
    });

    expect(report.config.source).toBe("default");
    expect(report.config.warnings).not.toHaveLength(0);
  });

  it("flags duplicate paragraphs and AGENTS structure weakness", async () => {
    const repeated = `${"This paragraph is intentionally repeated across bootstrap files so the duplicate detector has enough normalized content to trigger. ".repeat(4)}\n`;
    const workspace = await makeWorkspace({
      "AGENTS.md": `# AGENTS\n\n${repeated}\n${"This is a long prose block without headings. ".repeat(80)}\n`,
      "TOOLS.md": `# TOOLS\n\n${repeated}\n`,
    });

    const report = await buildBootstrapLintReport({
      workspaceRoot: workspace,
      version: "test",
      suggest: true,
      verbose: true,
    });

    expect(report.findings.map((finding) => finding.id)).toContain("duplicate-paragraph-reuse");
    expect(
      report.files
        .find((file) => file.name === "AGENTS.md")
        ?.findings.some((finding) => finding.id.includes("agents-structure")),
    ).toBe(true);
    expect(report.suggestions.map((suggestion) => suggestion.id)).toContain("dedupe-bootstrap");
  });

  it("renders stable JSON and text output", async () => {
    const workspace = await makeWorkspace({
      "AGENTS.md": "# Project map\n\n- src\n- docs\n",
      "USER.md": "# USER\n\nShort.\n",
    });
    const report = await buildBootstrapLintReport({
      workspaceRoot: workspace,
      version: "test",
      suggest: true,
    });

    const renderedJson = JSON.parse(renderBootstrapLintJson(report)) as typeof report;
    renderedJson.workspaceRoot = "__SNAPSHOT_REPLACED__";
    renderedJson.analyzedAt = "__SNAPSHOT_REPLACED__";
    renderedJson.files = renderedJson.files.map((file) => ({
      ...file,
      path: "__SNAPSHOT_REPLACED__",
    }));

    expect(renderedJson).toMatchObject({
      tool: {
        name: "bootstrap-lint",
        version: "test",
      },
      workspaceRoot: "__SNAPSHOT_REPLACED__",
      analyzedAt: "__SNAPSHOT_REPLACED__",
      config: {
        source: "default",
        bootstrapMaxChars: 20000,
        bootstrapTotalMaxChars: 150000,
        warnings: [],
      },
      summary: {
        filesPresent: 2,
        totalWouldExceedCap: false,
        overallSeverity: "none",
        topDrivers: [],
      },
      findings: [],
      suggestions: [],
    });
    expect(renderedJson.files.map((file) => file.name)).toEqual([
      "AGENTS.md",
      "SOUL.md",
      "TOOLS.md",
      "IDENTITY.md",
      "USER.md",
      "HEARTBEAT.md",
      "BOOTSTRAP.md",
    ]);

    const text = renderBootstrapLintText(report)
      .replaceAll(report.workspaceRoot, "__SNAPSHOT_REPLACED__")
      .trimEnd();
    expect(text).toMatchInlineSnapshot(`
      "Bootstrap Lint
      Workspace: __SNAPSHOT_REPLACED__
      Config: default · max/file 20,000 · max/total 150,000
      Summary: 2 files present · 41 raw chars · 11 estimated tokens · 41 injected-char estimate · severity none
      
      ┌──────────────┬─────────┬───────────┬─────────┬──────────┬───────┬──────────┐
      │ File         │ Present │ Raw chars │ Tok est │ Injected │ Trunc │ Severity │
      ├──────────────┼─────────┼───────────┼─────────┼──────────┼───────┼──────────┤
      │ AGENTS.md    │ yes     │        27 │       7 │       27 │ no    │ none     │
      │ SOUL.md      │ no      │         0 │       0 │        0 │ no    │ none     │
      │ TOOLS.md     │ no      │         0 │       0 │        0 │ no    │ none     │
      │ IDENTITY.md  │ no      │         0 │       0 │        0 │ no    │ none     │
      │ USER.md      │ yes     │        14 │       4 │       14 │ no    │ none     │
      │ HEARTBEAT.md │ no      │         0 │       0 │        0 │ no    │ none     │
      │ BOOTSTRAP.md │ no      │         0 │       0 │        0 │ no    │ none     │
      └──────────────┴─────────┴───────────┴─────────┴──────────┴───────┴──────────┘"
    `);
  });
});
