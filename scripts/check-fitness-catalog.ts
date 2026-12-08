import * as fs from "node:fs";
import * as path from "node:path";
import { BUILTIN_FITNESS_TESTS, FITNESS_PACKS } from "../packages/fitness-tests/src/index.ts";

const root = process.env.INIT_CWD || process.cwd();
const doc = fs.readFileSync(path.join(root, "docs/fitness-tests.md"), "utf8");
const tests = [
  ...BUILTIN_FITNESS_TESTS,
  ...Object.values(FITNESS_PACKS).flat(),
];
const missing = tests.filter((test) => !doc.includes(test.contract.invariant) || !doc.includes(test.id));
if (missing.length > 0) {
  for (const test of missing) {
    console.error(`docs/fitness-tests.md is missing the contract for ${test.id}`);
    console.error(test.contract.invariant);
  }
  process.exit(1);
}
console.log(`Fitness catalog matches ${tests.length} rules.`);
