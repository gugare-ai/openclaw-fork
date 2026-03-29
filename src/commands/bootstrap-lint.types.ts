export const BOOTSTRAP_LINT_FILE_NAMES = [
  "AGENTS.md",
  "SOUL.md",
  "TOOLS.md",
  "IDENTITY.md",
  "USER.md",
  "HEARTBEAT.md",
  "BOOTSTRAP.md",
] as const;

export type BootstrapLintFileName = (typeof BOOTSTRAP_LINT_FILE_NAMES)[number];

export type BootstrapLintSeverity = "none" | "low" | "medium" | "high";

export type BootstrapLintFindingCategory =
  | "size"
  | "structure"
  | "duplication"
  | "always_on_low_value"
  | "formatting"
  | "instruction_density"
  | "config"
  | "other";

export interface Finding {
  id: string;
  severity: Exclude<BootstrapLintSeverity, "none">;
  category: BootstrapLintFindingCategory;
  title: string;
  evidence?: string[];
  metrics?: Record<string, number | string | boolean>;
}

export interface Suggestion {
  id: string;
  priority: 1 | 2 | 3;
  title: string;
  rationale: string;
  action: string;
  targetFiles?: string[];
}

export interface BootstrapFileReport {
  name: BootstrapLintFileName;
  path: string;
  present: boolean;
  rawChars: number;
  estimatedTokens: number;
  injectedCharsEstimate: number;
  wouldTruncate: boolean;
  overPerFileCapByChars: number;
  severity: BootstrapLintSeverity;
  findings: Finding[];
  suggestions: Suggestion[];
}

export interface BootstrapLintReport {
  tool: {
    name: "bootstrap-lint";
    version: string;
  };
  workspaceRoot: string;
  analyzedAt: string;
  config: {
    source: "explicit" | "workspace" | "default";
    path?: string;
    bootstrapMaxChars: number;
    bootstrapTotalMaxChars: number;
    warnings: string[];
  };
  summary: {
    filesPresent: number;
    totalRawChars: number;
    totalEstimatedTokens: number;
    totalInjectedCharsEstimate: number;
    totalWouldExceedCap: boolean;
    overallSeverity: BootstrapLintSeverity;
    topDrivers: string[];
  };
  files: BootstrapFileReport[];
  findings: Finding[];
  suggestions: Suggestion[];
}

export interface BootstrapLintOptions {
  workspaceRoot: string;
  configPath?: string;
  file?: BootstrapLintFileName;
  verbose?: boolean;
  suggest?: boolean;
}
