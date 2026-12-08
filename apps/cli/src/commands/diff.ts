import * as path from "node:path";
import pc from "picocolors";
import { evaluateArchSpecFile } from "@archbench/core";

export async function diffCommand(basePath: string, headPath: string) {
  const baseDir = process.env.INIT_CWD || process.cwd();
  try {
    const base = await evaluateArchSpecFile(path.resolve(baseDir, basePath));
    const head = await evaluateArchSpecFile(path.resolve(baseDir, headPath));
    if (!base.validation.valid || !head.validation.valid) {
      console.error(pc.red("Both specifications must be schema-valid before a diff."));
      process.exitCode = 1;
      return;
    }

    const baseIds = findingKeys(base.evaluation.alternatives);
    const headIds = findingKeys(head.evaluation.alternatives);
    const added = [...headIds].filter((id) => !baseIds.has(id));
    const removed = [...baseIds].filter((id) => !headIds.has(id));

    console.log(pc.bold(`Architecture diff: ${basePath} -> ${headPath}`));
    console.log(`Base status: ${base.evaluation.status} | Head status: ${head.evaluation.status}`);
    console.log(pc.red(`Added findings: ${added.length}`));
    for (const id of added) console.log(pc.red(`  + ${id}`));
    console.log(pc.green(`Removed findings: ${removed.length}`));
    for (const id of removed) console.log(pc.green(`  - ${id}`));
    if (added.length > 0) process.exitCode = 1;
  } catch (error: any) {
    console.error(pc.red(`✖ Diff error: ${error.message}`));
    process.exitCode = 1;
  }
}

function findingKeys(alternatives: Record<string, { findings: Array<{ id: string; testId: string }> }>): Set<string> {
  const keys = new Set<string>();
  for (const [altId, alt] of Object.entries(alternatives)) {
    for (const finding of alt.findings) keys.add(`${altId}:${finding.testId}:${finding.id}`);
  }
  return keys;
}
