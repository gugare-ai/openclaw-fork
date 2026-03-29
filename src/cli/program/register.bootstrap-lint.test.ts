import { Command } from "commander";
import { describe, expect, it } from "vitest";
import { registerBootstrapLintCommand } from "./register.bootstrap-lint.js";

describe("registerBootstrapLintCommand", () => {
  it("registers the bootstrap-lint command", () => {
    const program = new Command();
    registerBootstrapLintCommand(program);
    expect(program.commands.map((command) => command.name())).toContain("bootstrap-lint");
  });
});
