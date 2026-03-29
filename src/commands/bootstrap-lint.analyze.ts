import fs from "node:fs/promises";
import path from "node:path";
import {
  buildBootstrapInjectionStats,
  analyzeBootstrapBudget,
} from "../agents/bootstrap-budget.js";
import { buildBootstrapContextFiles } from "../agents/pi-embedded-helpers.js";
import {
  DEFAULT_BOOTSTRAP_MAX_CHARS,
  DEFAULT_BOOTSTRAP_TOTAL_MAX_CHARS,
} from "../agents/pi-embedded-helpers/bootstrap.js";
import {
  DEFAULT_AGENTS_FILENAME,
  DEFAULT_BOOTSTRAP_FILENAME,
  DEFAULT_HEARTBEAT_FILENAME,
  DEFAULT_IDENTITY_FILENAME,
  DEFAULT_SOUL_FILENAME,
  DEFAULT_TOOLS_FILENAME,
  DEFAULT_USER_FILENAME,
  loadWorkspaceBootstrapFiles,
  type WorkspaceBootstrapFile,
} from "../agents/workspace.js";
import { parseConfigJson5 } from "../config/config.js";
import type {
  BootstrapFileReport,
  BootstrapLintFileName,
  BootstrapLintFindingCategory,
  BootstrapLintOptions,
  BootstrapLintReport,
  BootstrapLintSeverity,
  Finding,
  Suggestion,
} from "./bootstrap-lint.types.js";

const FILE_ORDER: BootstrapLintFileName[] = new Set([
  DEFAULT_AGENTS_FILENAME,
  DEFAULT_SOUL_FILENAME,
  DEFAULT_TOOLS_FILENAME,
  DEFAULT_IDENTITY_FILENAME,
  DEFAULT_USER_FILENAME,
  DEFAULT_HEARTBEAT_FILENAME,
  DEFAULT_BOOTSTRAP_FILENAME,
]);

type ResolvedConfig = BootstrapLintReport["config"];

type AnalyzedFile = {
  report: BootstrapFileReport;
  score: number;
  duplicateKeys: string[];
};

type DuplicateOccurrence = {
  key: string;
  text: string;
  files: string[];
  count: number;
};

function estimateTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) / 4);
}

function severityFromScore(score: number): BootstrapLintSeverity {
  if (score >= 55) {
    return "high";
  }
  if (score >= 30) {
    return "medium";
  }
  if (score >= 15) {
    return "low";
  }
  return "none";
}

function findingSeverityRank(value: BootstrapLintSeverity): number {
  switch (value) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 0;
  }
}

function maxSeverity(values: BootstrapLintSeverity[]): BootstrapLintSeverity {
  return values.reduce<BootstrapLintSeverity>(
    (current, next) => (findingSeverityRank(next) > findingSeverityRank(current) ? next : current),
    "none",
  );
}

function formatInt(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.max(0, Math.floor(value)));
}

function normalizeParagraph(value: string): string {
  return value
    .toLowerCase()
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isHeadingLine(line: string): boolean {
  return /^\s{0,3}#{1,6}\s+/.test(line);
}

function isListLine(line: string): boolean {
  return /^\s*(?:[-*+]|\d+\.)\s+/.test(line);
}

function isFenceLine(line: string): boolean {
  return /^\s*```/.test(line);
}

function fileNameAllowed(name: string): name is BootstrapLintFileName {
  return FILE_ORDER.has(name as BootstrapLintFileName);
}

function hasLongProseRun(content: string): {
  matched: boolean;
  lines: number;
  maxParagraphChars: number;
} {
  const paragraphs = content
    .split(/\n\s*\n/g)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const maxParagraphChars = paragraphs.reduce(
    (max, paragraph) => Math.max(max, paragraph.length),
    0,
  );
  const lines = content.split(/\r?\n/);
  let inFence = false;
  let currentRun = 0;
  let maxRun = 0;
  for (const line of lines) {
    if (isFenceLine(line)) {
      inFence = !inFence;
      currentRun = 0;
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || inFence || isHeadingLine(line) || isListLine(line)) {
      currentRun = 0;
      continue;
    }
    currentRun += 1;
    maxRun = Math.max(maxRun, currentRun);
  }
  return {
    matched: maxParagraphChars > 1200 || maxRun >= 8,
    lines: maxRun,
    maxParagraphChars,
  };
}

function paragraphStats(content: string): {
  paragraphCount: number;
  paragraphChars: number;
  lineCount: number;
  listLines: number;
  codeFenceCount: number;
  proseLines: number;
  imperativeHits: number;
  exampleMarkerHits: number;
  firstPersonHits: number;
} {
  const paragraphs = content
    .split(/\n\s*\n/g)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const paragraphChars = paragraphs.reduce((sum, paragraph) => sum + paragraph.length, 0);
  const lines = content.split(/\r?\n/);
  const listLines = lines.filter(isListLine).length;
  const codeFenceCount = lines.filter(isFenceLine).length;
  const proseLines = lines.filter((line) => {
    const trimmed = line.trim();
    return Boolean(trimmed) && !isHeadingLine(line) && !isListLine(line) && !isFenceLine(line);
  }).length;
  const imperativeHits = (
    content.match(/\b(must|always|never|do not|required|should|only|avoid|keep|strictly)\b/gi) ?? []
  ).length;
  const exampleMarkerHits = (
    content.match(/\b(example|for example|walkthrough|tutorial|step-by-step)\b/gi) ?? []
  ).length;
  const firstPersonHits = (content.match(/\b(i|i'm|i’ve|my|me|personally|about me)\b/gi) ?? [])
    .length;
  return {
    paragraphCount: paragraphs.length,
    paragraphChars,
    lineCount: lines.length,
    listLines,
    codeFenceCount,
    proseLines,
    imperativeHits,
    exampleMarkerHits,
    firstPersonHits,
  };
}

function buildFinding(params: {
  id: string;
  severity: Exclude<BootstrapLintSeverity, "none">;
  category: BootstrapLintFindingCategory;
  title: string;
  verbose?: boolean;
  evidence?: string[];
  metrics?: Record<string, number | string | boolean>;
}): Finding {
  return {
    id: params.id,
    severity: params.severity,
    category: params.category,
    title: params.title,
    evidence:
      params.verbose && params.evidence && params.evidence.length > 0 ? params.evidence : undefined,
    metrics: params.metrics,
  };
}

async function resolveConfig(params: {
  workspaceRoot: string;
  explicitPath?: string;
}): Promise<ResolvedConfig> {
  const warnings: string[] = [];
  const workspaceConfigPath = path.join(params.workspaceRoot, ".openclaw", "openclaw.json");
  const candidates = params.explicitPath
    ? [{ source: "explicit" as const, filePath: path.resolve(params.explicitPath) }]
    : [{ source: "workspace" as const, filePath: workspaceConfigPath }];

  for (const candidate of candidates) {
    try {
      const raw = await fs.readFile(candidate.filePath, "utf8");
      const parsed = parseConfigJson5(raw);
      if (!parsed.ok || !parsed.parsed || typeof parsed.parsed !== "object") {
        warnings.push(
          `${candidate.source === "explicit" ? "Explicit" : "Workspace"} config is invalid; using defaults.`,
        );
        break;
      }
      const obj = parsed.parsed as {
        agents?: { defaults?: { bootstrapMaxChars?: unknown; bootstrapTotalMaxChars?: unknown } };
      };
      const rawMax = obj.agents?.defaults?.bootstrapMaxChars;
      const rawTotal = obj.agents?.defaults?.bootstrapTotalMaxChars;
      const bootstrapMaxChars =
        typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax > 0
          ? Math.floor(rawMax)
          : DEFAULT_BOOTSTRAP_MAX_CHARS;
      const bootstrapTotalMaxChars =
        typeof rawTotal === "number" && Number.isFinite(rawTotal) && rawTotal > 0
          ? Math.floor(rawTotal)
          : DEFAULT_BOOTSTRAP_TOTAL_MAX_CHARS;
      if (rawMax !== undefined && bootstrapMaxChars === DEFAULT_BOOTSTRAP_MAX_CHARS) {
        warnings.push(`Invalid bootstrapMaxChars in ${candidate.filePath}; using default.`);
      }
      if (rawTotal !== undefined && bootstrapTotalMaxChars === DEFAULT_BOOTSTRAP_TOTAL_MAX_CHARS) {
        warnings.push(`Invalid bootstrapTotalMaxChars in ${candidate.filePath}; using default.`);
      }
      return {
        source: candidate.source,
        path: candidate.filePath,
        bootstrapMaxChars,
        bootstrapTotalMaxChars,
        warnings,
      };
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      if (candidate.source === "explicit") {
        warnings.push(
          `Could not read explicit config ${candidate.filePath} (${code || "error"}); using defaults.`,
        );
      }
    }
  }

  return {
    source: "default",
    bootstrapMaxChars: DEFAULT_BOOTSTRAP_MAX_CHARS,
    bootstrapTotalMaxChars: DEFAULT_BOOTSTRAP_TOTAL_MAX_CHARS,
    warnings,
  };
}

function collectDuplicateParagraphs(
  files: WorkspaceBootstrapFile[],
): Map<string, DuplicateOccurrence> {
  const occurrences = new Map<string, DuplicateOccurrence>();
  for (const file of files) {
    if (file.missing || !file.content) {
      continue;
    }
    const seenInFile = new Set<string>();
    for (const paragraph of file.content.split(/\n\s*\n/g)) {
      const normalized = normalizeParagraph(paragraph);
      if (normalized.length < 160) {
        continue;
      }
      const existing = occurrences.get(normalized);
      if (!existing) {
        occurrences.set(normalized, {
          key: normalized,
          text: paragraph.trim(),
          files: [file.name],
          count: 1,
        });
        seenInFile.add(normalized);
        continue;
      }
      existing.count += 1;
      if (!seenInFile.has(normalized)) {
        existing.files.push(file.name);
        seenInFile.add(normalized);
      }
    }
  }
  return new Map([...occurrences.entries()].filter(([, occurrence]) => occurrence.count >= 2));
}

function buildSuggestions(params: {
  files: AnalyzedFile[];
  findings: Finding[];
  totalRawChars: number;
  config: ResolvedConfig;
  include: boolean;
}): Suggestion[] {
  if (!params.include) {
    return [];
  }
  const suggestions = new Map<string, Suggestion>();
  const insert = (suggestion: Suggestion) => {
    const current = suggestions.get(suggestion.id);
    if (!current || suggestion.priority < current.priority) {
      suggestions.set(suggestion.id, suggestion);
    }
  };

  const sortedFiles = [...params.files]
    .filter((file) => file.report.present)
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        b.report.rawChars - a.report.rawChars ||
        a.report.name.localeCompare(b.report.name),
    );

  for (const file of sortedFiles.slice(0, 3)) {
    if (file.report.overPerFileCapByChars > 0) {
      insert({
        id: `trim-${file.report.name}`,
        priority: 1,
        title: `Trim ${file.report.name} first`,
        rationale: `${file.report.name} is ${formatInt(file.report.rawChars)} chars, exceeding the per-file cap by ${formatInt(file.report.overPerFileCapByChars)} chars.`,
        action: `Move narrative, tutorials, or examples out of ${file.report.name} into on-demand workspace docs or memory files.`,
        targetFiles: [file.report.name],
      });
    }
    if (
      file.report.name === "AGENTS.md" &&
      file.report.findings.some((finding) => finding.id.includes("agents-structure"))
    ) {
      insert({
        id: "agents-project-map",
        priority: 1,
        title: "Restructure AGENTS.md into a project map",
        rationale:
          "AGENTS.md is long enough to be expensive but lacks obvious project-map headings.",
        action:
          "Replace long prose with a short repo map covering directories, services, and module responsibilities.",
        targetFiles: ["AGENTS.md"],
      });
    }
    if (
      (file.report.name === "USER.md" || file.report.name === "IDENTITY.md") &&
      file.report.findings.some((finding) => finding.id.includes("narrative-profile"))
    ) {
      insert({
        id: `move-profile-${file.report.name}`,
        priority: 1,
        title: `Move narrative profile text out of ${file.report.name}`,
        rationale: `${file.report.name} is carrying profile-style prose that stays always-on but is usually low-value at run time.`,
        action: `Keep only stable operating constraints in ${file.report.name}; move biography and narrative preferences into workspace notes.`,
        targetFiles: [file.report.name],
      });
    }
    if (
      file.report.name === "TOOLS.md" &&
      file.report.findings.some((finding) => finding.id.includes("tools-overload"))
    ) {
      insert({
        id: "trim-tools",
        priority: 1,
        title: "Trim TOOLS.md",
        rationale:
          "TOOLS.md is prose-heavy and consumes always-on context better spent on concise capability rules.",
        action: "Reduce TOOLS.md to short behavioral rules and move tutorials/examples elsewhere.",
        targetFiles: ["TOOLS.md"],
      });
    }
  }

  const duplicateFinding = params.findings.find(
    (finding) => finding.id === "duplicate-paragraph-reuse",
  );
  if (duplicateFinding) {
    insert({
      id: "dedupe-bootstrap",
      priority: 2,
      title: "Deduplicate repeated bootstrap paragraphs",
      rationale: "Repeated paragraphs are consuming always-on context across bootstrap files.",
      action:
        "Keep one canonical version of shared rules and replace copies with short cross-references or a single shared file.",
    });
  }

  if (params.totalRawChars > params.config.bootstrapTotalMaxChars) {
    insert({
      id: "reduce-total-bootstrap",
      priority: 1,
      title: "Reduce total bootstrap size",
      rationale: `Bootstrap raw chars total ${formatInt(params.totalRawChars)}, above the configured total cap of ${formatInt(params.config.bootstrapTotalMaxChars)}.`,
      action:
        "Trim the largest bootstrap files first so the total injected context fits without truncation pressure.",
      targetFiles: sortedFiles.slice(0, 3).map((file) => file.report.name),
    });
  }

  return [...suggestions.values()].toSorted(
    (a, b) =>
      a.priority - b.priority ||
      a.title.localeCompare(b.title) ||
      (a.targetFiles?.join(",") ?? "").localeCompare(b.targetFiles?.join(",") ?? ""),
  );
}

export async function buildBootstrapLintReport(
  options: BootstrapLintOptions & { version: string },
): Promise<BootstrapLintReport> {
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const config = await resolveConfig({
    workspaceRoot,
    explicitPath: options.configPath,
  });

  const loaded = await loadWorkspaceBootstrapFiles(workspaceRoot);
  const bootstrapFiles = loaded
    .filter((file) => fileNameAllowed(file.name))
    .filter((file) => (options.file ? file.name === options.file : true));

  const injectedFiles = buildBootstrapContextFiles(
    bootstrapFiles.filter(
      (file): file is WorkspaceBootstrapFile & { missing: false; content: string } =>
        !file.missing && typeof file.content === "string",
    ),
    {
      maxChars: config.bootstrapMaxChars,
      totalMaxChars: config.bootstrapTotalMaxChars,
    },
  );

  const stats = buildBootstrapInjectionStats({
    bootstrapFiles,
    injectedFiles,
  });
  const budget = analyzeBootstrapBudget({
    files: stats,
    bootstrapMaxChars: config.bootstrapMaxChars,
    bootstrapTotalMaxChars: config.bootstrapTotalMaxChars,
  });
  const duplicates = collectDuplicateParagraphs(bootstrapFiles);

  const analyzedFiles: AnalyzedFile[] = bootstrapFiles.map((file) => {
    const stat = budget.files.find((entry) => entry.name === file.name);
    const rawChars = stat?.rawChars ?? 0;
    const statsSummary = file.content ? paragraphStats(file.content) : paragraphStats("");
    const prose = file.content
      ? hasLongProseRun(file.content)
      : { matched: false, lines: 0, maxParagraphChars: 0 };
    let score = 0;
    const findings: Finding[] = [];
    const duplicateKeys = [...duplicates.values()]
      .filter((occurrence) => occurrence.files.includes(file.name))
      .map((occurrence) => occurrence.key);
    const overPerFileCapByChars = Math.max(0, rawChars - config.bootstrapMaxChars);
    const near80 = rawChars >= Math.ceil(config.bootstrapMaxChars * 0.8);
    const near50 = rawChars >= Math.ceil(config.bootstrapMaxChars * 0.5);

    if (overPerFileCapByChars > 0) {
      score += 40;
      findings.push(
        buildFinding({
          id: `per-file-cap-${file.name}`,
          severity: "high",
          category: "size",
          title: `${file.name} exceeds the per-file bootstrap cap`,
          verbose: options.verbose,
          evidence: [
            `${file.name} is ${formatInt(rawChars)} chars; cap is ${formatInt(config.bootstrapMaxChars)} chars.`,
          ],
          metrics: {
            rawChars,
            bootstrapMaxChars: config.bootstrapMaxChars,
            overPerFileCapByChars,
          },
        }),
      );
    } else if (near80) {
      score += 25;
    } else if (near50) {
      score += 15;
    }

    if (rawChars >= 80 && prose.matched) {
      score += 20;
      findings.push(
        buildFinding({
          id: `long-prose-${file.name}`,
          severity: "medium",
          category: "always_on_low_value",
          title: `${file.name} contains long prose blocks`,
          verbose: options.verbose,
          evidence: [
            `Longest paragraph: ${formatInt(prose.maxParagraphChars)} chars.`,
            `Longest prose run: ${formatInt(prose.lines)} consecutive non-list, non-heading lines.`,
          ],
          metrics: {
            maxParagraphChars: prose.maxParagraphChars,
            longestProseRunLines: prose.lines,
          },
        }),
      );
    }

    if (
      rawChars >= 80 &&
      (statsSummary.exampleMarkerHits >= 2 || statsSummary.codeFenceCount >= 3)
    ) {
      score += 15;
      findings.push(
        buildFinding({
          id: `example-heavy-${file.name}`,
          severity: "medium",
          category: "always_on_low_value",
          title: `${file.name} looks tutorial/example heavy`,
          verbose: options.verbose,
          evidence: [
            `Example/tutorial markers: ${formatInt(statsSummary.exampleMarkerHits)}.`,
            `Code fences: ${formatInt(statsSummary.codeFenceCount)}.`,
          ],
          metrics: {
            exampleMarkerHits: statsSummary.exampleMarkerHits,
            codeFenceCount: statsSummary.codeFenceCount,
          },
        }),
      );
    }

    const paragraphHeavy =
      statsSummary.paragraphChars > 0 &&
      statsSummary.proseLines >= Math.max(6, statsSummary.listLines * 2) &&
      statsSummary.listLines <= Math.max(1, Math.floor(statsSummary.lineCount * 0.15));
    if (rawChars >= 80 && paragraphHeavy) {
      score += 10;
    }

    if (
      file.name === "AGENTS.md" &&
      rawChars > 3000 &&
      !/(^|\n)\s{0,3}#{1,6}\s+(project map|repo map|structure|modules|services|directories)\b/i.test(
        file.content ?? "",
      )
    ) {
      score += 10;
      findings.push(
        buildFinding({
          id: `agents-structure-${file.name}`,
          severity: "medium",
          category: "structure",
          title: "AGENTS.md is long but lacks an obvious project map",
          verbose: options.verbose,
          evidence: [
            `AGENTS.md is ${formatInt(rawChars)} chars and does not expose headings like “Project map”, “Modules”, or “Services”.`,
          ],
          metrics: { rawChars },
        }),
      );
    }

    if (
      (file.name === "USER.md" || file.name === "IDENTITY.md") &&
      rawChars > 1200 &&
      paragraphHeavy &&
      statsSummary.firstPersonHits >= 6
    ) {
      score += 10;
      findings.push(
        buildFinding({
          id: `narrative-profile-${file.name}`,
          severity: "medium",
          category: "always_on_low_value",
          title: `${file.name} contains narrative profile text`,
          verbose: options.verbose,
          evidence: [`First-person/profile markers: ${formatInt(statsSummary.firstPersonHits)}.`],
          metrics: {
            rawChars,
            firstPersonHits: statsSummary.firstPersonHits,
          },
        }),
      );
    }

    if (file.name === "TOOLS.md" && rawChars > 4000 && paragraphHeavy) {
      score += 10;
      findings.push(
        buildFinding({
          id: `tools-overload-${file.name}`,
          severity: "medium",
          category: "always_on_low_value",
          title: "TOOLS.md is long and prose-heavy",
          verbose: options.verbose,
          evidence: [
            `TOOLS.md is ${formatInt(rawChars)} chars with ${formatInt(statsSummary.proseLines)} prose lines and only ${formatInt(statsSummary.listLines)} list lines.`,
          ],
          metrics: {
            rawChars,
            proseLines: statsSummary.proseLines,
            listLines: statsSummary.listLines,
          },
        }),
      );
    }

    const imperativeDensity =
      rawChars > 0 ? statsSummary.imperativeHits / Math.max(1, estimateTokens(rawChars)) : 0;
    if (rawChars > 2500 && imperativeDensity >= 0.03) {
      score += 10;
      findings.push(
        buildFinding({
          id: `constraint-overload-${file.name}`,
          severity: "medium",
          category: "instruction_density",
          title: `${file.name} has high policy/constraint density`,
          verbose: options.verbose,
          evidence: [`Constraint marker hits: ${formatInt(statsSummary.imperativeHits)}.`],
          metrics: {
            imperativeHits: statsSummary.imperativeHits,
            imperativeDensity: Number(imperativeDensity.toFixed(4)),
          },
        }),
      );
    }

    if (duplicateKeys.length > 0) {
      score += 15;
    }

    const report: BootstrapFileReport = {
      name: file.name,
      path: file.path,
      present: !file.missing,
      rawChars,
      estimatedTokens: estimateTokens(rawChars),
      injectedCharsEstimate: stat?.injectedChars ?? 0,
      wouldTruncate: Boolean(stat?.truncated),
      overPerFileCapByChars,
      severity: severityFromScore(score),
      findings,
      suggestions: [],
    };

    return { report, score, duplicateKeys };
  });

  const aggregateFindings: Finding[] = [];
  if (budget.totals.rawChars > config.bootstrapTotalMaxChars) {
    aggregateFindings.push(
      buildFinding({
        id: "aggregate-cap-risk",
        severity: "high",
        category: "size",
        title: "Total bootstrap raw chars exceed the configured aggregate cap",
        verbose: options.verbose,
        evidence: [
          `Total raw chars: ${formatInt(budget.totals.rawChars)}.`,
          `Aggregate cap: ${formatInt(config.bootstrapTotalMaxChars)}.`,
        ],
        metrics: {
          totalRawChars: budget.totals.rawChars,
          bootstrapTotalMaxChars: config.bootstrapTotalMaxChars,
          overByChars: Math.max(0, budget.totals.rawChars - config.bootstrapTotalMaxChars),
        },
      }),
    );
  }

  if (duplicates.size > 0) {
    const files = [
      ...new Set([...duplicates.values()].flatMap((occurrence) => occurrence.files)),
    ].toSorted();
    aggregateFindings.push(
      buildFinding({
        id: "duplicate-paragraph-reuse",
        severity: "medium",
        category: "duplication",
        title: "Repeated normalized paragraphs appear across bootstrap files",
        verbose: options.verbose,
        evidence: [...duplicates.values()].slice(0, 3).map((occurrence) => {
          const sample = occurrence.text.replace(/\s+/g, " ").trim().slice(0, 120);
          return `${occurrence.files.join(", ")}: "${sample}${occurrence.text.length > 120 ? "…" : ""}"`;
        }),
        metrics: {
          duplicateParagraphs: duplicates.size,
          filesAffected: files.join(", "),
        },
      }),
    );
  }

  if (config.warnings.length > 0) {
    aggregateFindings.push(
      buildFinding({
        id: "config-warning",
        severity: "low",
        category: "config",
        title: "Config warnings caused defaults to be used for some bootstrap limits",
        verbose: options.verbose,
        evidence: config.warnings,
      }),
    );
  }

  if (budget.totals.rawChars > Math.ceil(config.bootstrapTotalMaxChars * 0.8)) {
    const contributors = [...analyzedFiles]
      .filter((file) => file.report.present)
      .toSorted(
        (a, b) =>
          b.report.rawChars - a.report.rawChars || a.report.name.localeCompare(b.report.name),
      )
      .slice(0, 3);
    const bonus = budget.totals.rawChars > config.bootstrapTotalMaxChars ? 15 : 10;
    for (const contributor of contributors) {
      contributor.score += bonus;
      contributor.report.severity = severityFromScore(contributor.score);
    }
  }

  const allFindings = [
    ...aggregateFindings,
    ...analyzedFiles.flatMap((file) => file.report.findings),
  ];
  const suggestions = buildSuggestions({
    files: analyzedFiles,
    findings: allFindings,
    totalRawChars: budget.totals.rawChars,
    config,
    include: Boolean(options.suggest),
  });

  for (const file of analyzedFiles) {
    file.report.suggestions = suggestions.filter((suggestion) =>
      suggestion.targetFiles?.includes(file.report.name),
    );
  }

  const sortedDrivers = [...analyzedFiles]
    .filter((file) => file.score > 0)
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        b.report.rawChars - a.report.rawChars ||
        a.report.name.localeCompare(b.report.name),
    )
    .slice(0, 3)
    .map(
      (file) =>
        `${file.report.name}: ${file.report.severity} (${formatInt(file.report.rawChars)} chars)`,
    );
  const overallSeverity = maxSeverity([
    ...analyzedFiles.map((file) => file.report.severity),
    ...aggregateFindings.map((finding) => finding.severity),
  ]);

  return {
    tool: {
      name: "bootstrap-lint",
      version: options.version,
    },
    workspaceRoot,
    analyzedAt: new Date().toISOString(),
    config,
    summary: {
      filesPresent: analyzedFiles.filter((file) => file.report.present).length,
      totalRawChars: budget.totals.rawChars,
      totalEstimatedTokens: estimateTokens(budget.totals.rawChars),
      totalInjectedCharsEstimate: budget.totals.injectedChars,
      totalWouldExceedCap: budget.totals.rawChars > config.bootstrapTotalMaxChars,
      overallSeverity,
      topDrivers: sortedDrivers,
    },
    files: analyzedFiles.map((file) => file.report),
    findings: allFindings.toSorted((a, b) => {
      const severityCmp = findingSeverityRank(b.severity) - findingSeverityRank(a.severity);
      if (severityCmp !== 0) {
        return severityCmp;
      }
      return a.title.localeCompare(b.title);
    }),
    suggestions,
  };
}
