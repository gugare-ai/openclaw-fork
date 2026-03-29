import { renderTable } from "../terminal/table.js";
import type { BootstrapLintReport } from "./bootstrap-lint.types.js";

function formatInt(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.max(0, Math.floor(value)));
}

export function renderBootstrapLintJson(report: BootstrapLintReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function renderBootstrapLintText(report: BootstrapLintReport): string {
  const lines: string[] = [];
  lines.push("Bootstrap Lint");
  lines.push(`Workspace: ${report.workspaceRoot}`);
  lines.push(
    `Config: ${report.config.source}${report.config.path ? ` (${report.config.path})` : ""} · max/file ${formatInt(report.config.bootstrapMaxChars)} · max/total ${formatInt(report.config.bootstrapTotalMaxChars)}`,
  );
  lines.push(
    `Summary: ${report.summary.filesPresent} files present · ${formatInt(report.summary.totalRawChars)} raw chars · ${formatInt(report.summary.totalEstimatedTokens)} estimated tokens · ${formatInt(report.summary.totalInjectedCharsEstimate)} injected-char estimate · severity ${report.summary.overallSeverity}`,
  );
  if (report.summary.topDrivers.length > 0) {
    lines.push(`Top drivers: ${report.summary.topDrivers.join(" | ")}`);
  }
  if (report.config.warnings.length > 0) {
    lines.push(`Config warnings: ${report.config.warnings.join(" | ")}`);
  }
  lines.push("");
  lines.push(
    renderTable({
      columns: [
        { key: "file", header: "File" },
        { key: "present", header: "Present" },
        { key: "raw", header: "Raw chars", align: "right" },
        { key: "tokens", header: "Tok est", align: "right" },
        { key: "inject", header: "Injected", align: "right" },
        { key: "trunc", header: "Trunc" },
        { key: "severity", header: "Severity" },
      ],
      rows: report.files.map((file) => ({
        file: file.name,
        present: file.present ? "yes" : "no",
        raw: formatInt(file.rawChars),
        tokens: formatInt(file.estimatedTokens),
        inject: formatInt(file.injectedCharsEstimate),
        trunc: file.wouldTruncate ? "yes" : "no",
        severity: file.severity,
      })),
    }),
  );

  if (report.findings.length > 0) {
    lines.push("");
    lines.push("Findings:");
    for (const finding of report.findings) {
      lines.push(`- [${finding.severity}] ${finding.title}`);
      if (finding.evidence && finding.evidence.length > 0) {
        for (const evidence of finding.evidence) {
          lines.push(`  evidence: ${evidence}`);
        }
      }
    }
  }

  if (report.suggestions.length > 0) {
    lines.push("");
    lines.push(`Recommended first fix: ${report.suggestions[0]?.title}`);
    for (const suggestion of report.suggestions) {
      lines.push(`- [p${suggestion.priority}] ${suggestion.title}: ${suggestion.rationale}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
