import fs from "node:fs/promises";
import path from "node:path";
import type { RuntimeEnv } from "../runtime.js";
import { VERSION } from "../version.js";
import { buildBootstrapLintReport } from "./bootstrap-lint.analyze.js";
import { renderBootstrapLintJson, renderBootstrapLintText } from "./bootstrap-lint.render.js";
import type { BootstrapLintFileName } from "./bootstrap-lint.types.js";
import { BOOTSTRAP_LINT_FILE_NAMES } from "./bootstrap-lint.types.js";

type BootstrapLintCommandOptions = {
  json?: boolean;
  strict?: boolean;
  config?: string;
  file?: string;
  verbose?: boolean;
  suggest?: boolean;
  out?: string;
  tokenEstimator?: string;
};

function isBootstrapLintFileName(value: string): value is BootstrapLintFileName {
  return BOOTSTRAP_LINT_FILE_NAMES.includes(value as BootstrapLintFileName);
}

function resolveExitCode(params: { strict: boolean; hasHighSeverity: boolean }): number {
  if (!params.strict) {
    return 0;
  }
  return params.hasHighSeverity ? 2 : 0;
}

export async function bootstrapLintCommand(
  workspaceArg: string | undefined,
  opts: BootstrapLintCommandOptions,
  runtime: RuntimeEnv,
): Promise<void> {
  if (opts.tokenEstimator && opts.tokenEstimator !== "simple") {
    runtime.error('--token-estimator only supports "simple" in v1');
    runtime.exit(1);
    return;
  }

  if (opts.file && !isBootstrapLintFileName(opts.file)) {
    runtime.error(`--file must be one of: ${BOOTSTRAP_LINT_FILE_NAMES.join(", ")}`);
    runtime.exit(1);
    return;
  }

  const workspaceRoot = path.resolve(workspaceArg ?? process.cwd());
  const report = await buildBootstrapLintReport({
    workspaceRoot,
    configPath: opts.config,
    file: opts.file,
    verbose: Boolean(opts.verbose),
    suggest: Boolean(opts.suggest),
    version: VERSION,
  });

  const output = opts.json ? renderBootstrapLintJson(report) : renderBootstrapLintText(report);
  if (opts.out) {
    const outPath = path.resolve(opts.out);
    await fs.writeFile(outPath, output, "utf8");
    runtime.error(`Wrote bootstrap-lint report to ${outPath}`);
  } else {
    runtime.log(output.trimEnd());
  }

  runtime.exit(
    resolveExitCode({
      strict: Boolean(opts.strict),
      hasHighSeverity:
        report.summary.overallSeverity === "high" ||
        report.findings.some((finding) => finding.severity === "high"),
    }),
  );
}
