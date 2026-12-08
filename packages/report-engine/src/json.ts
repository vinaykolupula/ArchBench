import { EvaluationResult } from "@archbench/archeval";
import { redactSecrets } from "./redact.js";

export function generateJsonReport(result: EvaluationResult): string {
  return redactSecrets(JSON.stringify(result, null, 2));
}

