import * as fs from "node:fs";
import * as path from "node:path";
import { evaluateArchSpecFile } from "@archbench/core";

async function main() {
const root = process.env.INIT_CWD || process.cwd();
const expectedPath = path.join(root, "conformance/expected.json");
const expected = JSON.parse(fs.readFileSync(expectedPath, "utf8")) as Record<string, string[]>;

let failed = 0;
for (const [rel, want] of Object.entries(expected)) {
  const full = path.join(root, rel);
  const evaluated = await evaluateArchSpecFile(full);
  if (!evaluated.validation.valid) {
    failed++;
    console.error(`${rel} is not schema-valid`);
    for (const err of evaluated.validation.errors) console.error(`  ${err.message}`);
    continue;
  }
  const got = new Set<string>();
  for (const alt of Object.values(evaluated.evaluation.alternatives)) {
    for (const finding of alt.findings) got.add(finding.testId);
  }
  const actual = [...got].sort();
  const wanted = [...want].sort();
  if (actual.join(",") !== wanted.join(",")) {
    failed++;
    console.error(`${rel}`);
    console.error(`  expected ${wanted.join(", ") || "(none)"}`);
    console.error(`  actual   ${actual.join(", ") || "(none)"}`);
  }
}

if (failed > 0) {
  console.error(`Conformance failed: ${failed} case(s).`);
  process.exit(1);
}
console.log(`Conformance matched ${Object.keys(expected).length} specifications.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
