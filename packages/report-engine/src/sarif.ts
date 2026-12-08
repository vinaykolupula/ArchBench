import { EvaluationResult } from "@archbench/archeval";
import { redactSecrets } from "./redact.js";

export interface SarifOptions {
  filePath: string;
  sourceText?: string;
}

function lineForId(source: string, id: string): number {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`\\bid:\\s*["']?${escaped}["']?\\s*(#.*)?$`);
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    if (pattern.test(lines[index])) return index + 1;
  }
  return 1;
}

function sarifLevel(severity: string): "error" | "warning" | "note" {
  if (severity === "critical" || severity === "error") return "error";
  if (severity === "warning") return "warning";
  return "note";
}

export function generateSarifReport(result: EvaluationResult, options: SarifOptions): string {
  const source = options.sourceText || "";
  const rules = new Map<string, { id: string; shortDescription: { text: string } }>();
  const sarifResults: unknown[] = [];

  for (const alt of Object.values(result.alternatives)) {
    for (const finding of alt.findings) {
      if (!rules.has(finding.testId)) {
        rules.set(finding.testId, {
          id: finding.testId,
          shortDescription: { text: finding.title },
        });
      }
      const anchor = finding.affectedComponents?.[0] || finding.evidence[0]?.id || finding.id;
      sarifResults.push({
        ruleId: finding.testId,
        level: sarifLevel(finding.severity),
        message: { text: `[${alt.alternativeId}] ${finding.summary}` },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: options.filePath },
              region: { startLine: lineForId(source, anchor) },
            },
          },
        ],
      });
    }
  }

  return redactSecrets(JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "archbench",
              informationUri: "https://github.com/vishwa98/ArchBench",
              rules: [...rules.values()],
            },
          },
          results: sarifResults,
        },
      ],
    },
    null,
    2
  ));
}
