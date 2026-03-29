import type { Command } from "commander";
import { bootstrapLintCommand } from "../../commands/bootstrap-lint.js";
import { defaultRuntime } from "../../runtime.js";
import { formatDocsLink } from "../../terminal/links.js";
import { theme } from "../../terminal/theme.js";
import { runCommandWithRuntime } from "../cli-utils.js";
import { formatHelpExamples } from "../help-format.js";

export function registerBootstrapLintCommand(program: Command) {
  program
    .command("bootstrap-lint")
    .description("Inspect workspace bootstrap files for always-on context waste")
    .argument("[path]", "Workspace root to inspect")
    .option("--json", "Output machine-readable JSON only", false)
    .option("--strict", "Exit 2 when any high-severity finding exists", false)
    .option("--config <path>", "Read bootstrap caps from an explicit openclaw.json path")
    .option("--file <name>", "Inspect only one bootstrap file")
    .option("--verbose", "Include rule-level evidence", false)
    .option("--suggest", "Include ranked rewrite suggestions", false)
    .option("--out <path>", "Write the rendered report to disk")
    .option("--token-estimator <mode>", "Token estimator to use (v1: simple)", "simple")
    .addHelpText(
      "after",
      () =>
        `\n${theme.heading("Examples:")}\n${formatHelpExamples([
          ["openclaw bootstrap-lint", "Inspect bootstrap files in the current workspace."],
          ["openclaw bootstrap-lint --json", "Emit JSON only."],
          ["openclaw bootstrap-lint --strict", "Fail with exit 2 on high-severity findings."],
          [
            "openclaw bootstrap-lint /var/lib/docker/volumes/openclaw_clawdbot_workspace/_data --config /var/lib/docker/volumes/openclaw_clawdbot_config/_data/openclaw.json",
            "Inspect the live workspace on this VPS with the live config caps.",
          ],
          ["openclaw bootstrap-lint --file AGENTS.md --verbose", "Explain one bootstrap file."],
          ["openclaw bootstrap-lint --json --out bootstrap-report.json", "Write JSON to disk."],
        ])}`,
    )
    .addHelpText(
      "after",
      () =>
        `\n${theme.muted("Docs:")} ${formatDocsLink("/cli/bootstrap-lint", "docs.openclaw.ai/cli/bootstrap-lint")}\n`,
    )
    .action(async (workspaceRoot, opts) => {
      await runCommandWithRuntime(defaultRuntime, async () => {
        await bootstrapLintCommand(
          typeof workspaceRoot === "string" ? workspaceRoot : undefined,
          {
            json: Boolean(opts.json),
            strict: Boolean(opts.strict),
            config: opts.config as string | undefined,
            file: opts.file as string | undefined,
            verbose: Boolean(opts.verbose),
            suggest: Boolean(opts.suggest),
            out: opts.out as string | undefined,
            tokenEstimator: opts.tokenEstimator as string | undefined,
          },
          defaultRuntime,
        );
      });
    });
}
