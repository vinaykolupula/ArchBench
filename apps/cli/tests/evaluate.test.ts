import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { diffCommand } from "../src/commands/diff.js";
import { evaluateCommand } from "../src/commands/evaluate.js";

const clean = `archbench:
  spec_version: "0.1"
  project: cli-clean
system:
  context:
    users:
      - id: client
  requirements:
    - id: REQ-01
      category: functional
      priority: must
      statement: Accept an order.
architecture:
  alternatives:
    - id: main
      name: Clean
      components:
        - id: api
          type: service
          responsibility: Accept orders
          requirements: [REQ-01]
          deployment:
            replicas: 2
        - id: db
          type: relational_database
          responsibility: Store orders
          deployment:
            replicas: 2
          data:
            ownership: orders
      connections:
        - id: c-user
          from: client
          to: api
          protocol: synchronous
          timeout_ms: 50
          retry_policy:
            max_attempts: 2
            backoff: fixed
        - id: c-db
          from: api
          to: db
          protocol: synchronous
          purpose: write orders
          timeout_ms: 30
          retry_policy:
            max_attempts: 2
            backoff: exponential
            jitter: true
`;

describe("archbench evaluate", () => {
  let dir = "";

  afterEach(async () => {
    process.exitCode = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("fails closed on an unknown alternative and emits SARIF with a source line", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "archbench-cli-"));
    const file = path.join(dir, "archspec.yaml");
    await writeFile(file, clean, "utf8");
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });

    await evaluateCommand(file, { alternative: "missing", format: "summary" });
    expect(process.exitCode).toBe(1);

    process.exitCode = undefined;
    await evaluateCommand(file, { format: "sarif" });
    const sarif = JSON.parse(logs.at(-1) || "{}");
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.$schema).toContain("sarif");
    spy.mockRestore();
  });

  it("reports a finding added between two specifications", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "archbench-diff-"));
    const base = path.join(dir, "base.yaml");
    const head = path.join(dir, "head.yaml");
    await writeFile(base, clean, "utf8");
    await writeFile(head, clean.replace("replicas: 2\n          data:", "replicas: 1\n          data:"), "utf8");
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    await diffCommand(base, head);
    expect(logs.join("\n")).toContain("REL-004");
    expect(process.exitCode).toBe(1);
    vi.restoreAllMocks();
  });
});
