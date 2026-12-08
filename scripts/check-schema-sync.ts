import * as fs from "node:fs";
import * as path from "node:path";
import { archSpecV01Schema } from "../packages/archspec/src/validator/schema.ts";

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => deepEqual(value, b[index]));
  }
  const aKeys = Object.keys(a as object);
  const bKeys = Object.keys(b as object);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => key in (b as object) && deepEqual((a as any)[key], (b as any)[key]));
}

const root = process.env.INIT_CWD || process.cwd();
const files = [
  "schemas/archspec/v0.1.schema.json",
  "schemas/archspec/v1.schema.json",
];
let failed = false;
for (const rel of files) {
  const full = path.join(root, rel);
  const disk = JSON.parse(fs.readFileSync(full, "utf8"));
  if (!deepEqual(disk, archSpecV01Schema)) {
    failed = true;
    console.error(`${rel} does not match packages/archspec/src/validator/schema.ts`);
  }
}
if (failed) process.exit(1);
console.log("ArchSpec schema files match the validator schema.");
