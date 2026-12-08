import * as fs from "node:fs/promises";
import * as path from "node:path";
import pc from "picocolors";
import { evaluateArchSpecFile, generateSarifReport } from "@archbench/core";

export interface EvaluateCliOptions {
  alternative?: string;
  category?: string;
  format?: string;
  output?: string;
  failOn?: "critical" | "warning";
  pack?: string;
}

export async function evaluateCommand(filePath: string, options: EvaluateCliOptions = {}) {
  const baseDir = process.env.INIT_CWD || process.cwd();
  const resolvedPath = path.resolve(baseDir, filePath);

  try {
    await fs.access(resolvedPath);
  } catch {
    console.error(pc.red(`Error: File not found: ${filePath}`));
    process.exitCode = 1;
    return;
  }

  try {
    const categories = options.category
      ? options.category.split(",").map((c) => c.trim())
      : undefined;

    const packs = options.pack
      ? options.pack.split(",").map((name) => name.trim()).filter(Boolean)
      : undefined;
    const evaluated = await evaluateArchSpecFile(resolvedPath, {
      alternativeId: options.alternative,
      categories,
      packs,
    });

    const { validation, evaluation, markdownReport, jsonReport } = evaluated;

    if (!validation.valid) {
      console.error(pc.red(`✖ Cannot evaluate invalid specification. Schema errors:`));
      for (const err of validation.errors) {
        console.error(pc.red(`  • ${err.message}`));
      }
      process.exitCode = 1;
      return;
    }

    const format = (options.format || "markdown").toLowerCase();
    if (!["markdown", "json", "summary", "sarif"].includes(format)) {
      console.error(pc.red(`✖ Unsupported format "${format}". Supported formats: markdown, json, summary, sarif.`));
      process.exitCode = 1;
      return;
    }

    const sourceText = format === "sarif" ? await fs.readFile(resolvedPath, "utf8") : "";
    const sarifReport = format === "sarif"
      ? generateSarifReport(evaluation, { filePath, sourceText })
      : "";
    const content = format === "json" ? jsonReport : format === "sarif" ? sarifReport : markdownReport;

    if (options.output) {
      const outputPath = path.resolve(baseDir, options.output);
      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.writeFile(outputPath, content, "utf-8");
      console.log(pc.green(`✔ Wrote evaluation report to ${outputPath}`));
    } else if (format === "summary") {
      printConsoleSummary(evaluation);
    } else {
      console.log(content);
    }

    const failOn = options.failOn || "critical";
    const shouldFail =
      evaluation.status === "failed" ||
      (failOn === "warning" && evaluation.status === "warning") ||
      (evaluation.errors?.length ?? 0) > 0;

    if (shouldFail) {
      process.exitCode = 1;
    }
  } catch (error: any) {
    console.error(pc.red(`✖ Evaluation error: ${error.message}`));
    process.exitCode = 1;
  }
}

function printConsoleSummary(evaluation: any): void {
  console.log(pc.bold(`\nArchBench Evaluation Summary: ${evaluation.metadata.project}`));
  console.log(pc.dim(`Profile: ${evaluation.metadata.profile} | Date: ${evaluation.metadata.evaluatedAt}\n`));

  for (const altId of Object.keys(evaluation.alternatives)) {
    const alt = evaluation.alternatives[altId];
    const statusText =
      alt.status === "passed"
        ? pc.green("PASSED")
        : alt.status === "warning"
          ? pc.yellow("WARNING")
          : pc.red("FAILED");
    console.log(pc.bold(`Alternative [${altId}]: ${statusText} | Health Score: ${alt.score}/100`));
    console.log(`  Requirements: ${alt.summary.requirementCoverage.mapped}/${alt.summary.requirementCoverage.total} (${alt.summary.requirementCoverage.percentage}%)`);
    console.log(`  Findings: ${alt.summary.totalFindings} total (` +
      pc.red(`${alt.summary.criticalCount} critical, ${alt.summary.errorCount} error`) + `, ` +
      pc.yellow(`${alt.summary.warningCount} warning`) + `, ` +
      pc.cyan(`${alt.summary.unknownCount} unknown`) + `)`
    );
    console.log(`  Complexity Vector: ${alt.justEnough.complexityVector.componentCount} comps, ${alt.justEnough.complexityVector.deployableCount} deployables, ${alt.justEnough.complexityVector.statefulStoreCount} stateful stores\n`);
  }
}

