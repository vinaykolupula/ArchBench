import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as path from "node:path";
import type { Server } from "node:http";
import { startServer } from "../src/server/index.js";

describe("ArchBench Studio HTTP Server Security & API Contracts", () => {
  let server: Server;
  let baseUrl: string;
  const origInitCwd = process.env.INIT_CWD;

  beforeAll(async () => {
    process.env.INIT_CWD = path.resolve(__dirname, "../../..");
    const started = await startServer({
      port: 0,
      openBrowser: false,
      initialSpec: "examples/notification-platform/archspec.yaml",
    });
    server = started.server;
    baseUrl = started.url;
  });

  afterAll(async () => {
    process.env.INIT_CWD = origInitCwd;
    await new Promise<void>((resolve) => {
      if (server) server.close(() => resolve());
      else resolve();
    });
  });

  it("exposes initialSpecPath when configured on startup", async () => {
    const res = await fetch(`${baseUrl}/api/specs`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.initialSpecPath).toBe("examples/notification-platform/archspec.yaml");
    expect(Array.isArray(data.specs)).toBe(true);
    expect(data.specs.length).toBeGreaterThanOrEqual(5);
  });

  it("blocks path traversal on /api/spec, /api/evaluate, and /api/scenarios/run", async () => {
    const specRes = await fetch(`${baseUrl}/api/spec?path=../../package.json`);
    expect(specRes.status).toBe(403);

    const evalRes = await fetch(`${baseUrl}/api/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "../../package.json" }),
    });
    expect(evalRes.status).toBe(403);

    const scenRes = await fetch(`${baseUrl}/api/scenarios/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenarioPath: "../../package.json", surgeMultiplier: 5 }),
    });
    expect(scenRes.status).toBe(400);

    const scenYamlEscapeRes = await fetch(`${baseUrl}/api/scenarios/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenarioPath: "../../../etc/foo.yaml", surgeMultiplier: 5 }),
    });
    expect(scenYamlEscapeRes.status).toBe(403);
  });

  it("returns structured 400 validation payload on malformed YAML", async () => {
    const res = await fetch(`${baseUrl}/api/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yaml: "archbench: [unclosed" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.valid).toBe(false);
    expect(Array.isArray(body.errors)).toBe(true);
    expect(body.errors[0].path).toBe("yaml");
  });

  it("runs the scenario engine against the submitted spec and walks the blast radius", async () => {
    const yaml = `archbench:
  spec_version: "0.1"
  project: stress-lab
system:
  requirements:
    - id: REQ-01
      category: functional
      priority: must
      statement: Accept traffic.
architecture:
  alternatives:
    - id: alt-1
      name: Queue
      workload:
        baseline_rps: 2000
        buffer_capacity_messages: 10000000
      components:
        - id: api
          type: service
          responsibility: Accepts traffic
          requirements: [REQ-01]
        - id: bus
          type: message_queue
          responsibility: Buffers work
          messaging:
            overload_policy: drop_oldest
        - id: worker
          type: background_worker
          responsibility: Drains the queue
      connections:
        - id: c1
          from: api
          to: bus
          protocol: asynchronous
          transport: kafka
        - id: c2
          from: bus
          to: worker
          protocol: asynchronous
          transport: kafka`;
    const res = await fetch(`${baseUrl}/api/scenarios/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        yaml,
        alternativeId: "alt-1",
        scenarioPath: "packs/scenarios/scalability/traffic-burst.yaml",
        surgeMultiplier: 2,
        failureTarget: "api",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.simulatedOutput.projectedRps).toBe(4000);
    expect(body.simulatedOutput.blastRadiusNodes).toEqual(expect.arrayContaining(["api", "bus", "worker"]));
    expect(body.simulatedOutput.status).toBe("pass");
    expect(body.run.computedMetrics.surge_rps).toBe(4000);
  });

  it("rejects out-of-range surgeMultiplier values cleanly", async () => {
    const res = await fetch(`${baseUrl}/api/scenarios/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenarioPath: "packs/scenarios/scalability/traffic-burst.yaml",
        surgeMultiplier: -5,
      }),
    });
    expect(res.status).toBe(400);
  });

  it("binds to loopback, limits CORS to localhost, and ignores client API keys", async () => {
    const address = server.address();
    expect(address && typeof address === "object" ? address.address : "").toBe("127.0.0.1");

    const denied = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(denied.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");

    const allowed = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "http://127.0.0.1:3010" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:3010");

    const saved = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      OLLAMA_HOST: process.env.OLLAMA_HOST,
    };
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OLLAMA_HOST;
    try {
      const gen = await fetch(`${baseUrl}/api/synthesis/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brief: {
            name: "Loopback brief",
            description: "Local only",
            domain: "test",
            scaleTargets: { peakRps: 10, p99LatencyMs: 50, availabilityPercent: 99 },
            functionalRequirements: ["Accept a request"],
            constraints: {},
          },
          aiConfig: {
            provider: "openai",
            apiKey: "sk-client-secret",
            baseUrl: "https://evil.example",
          },
        }),
      });
      expect(gen.status).toBe(200);
      const body = await gen.json();
      expect(body.source).toBe("heuristic");
      expect(JSON.stringify(body)).not.toContain("sk-client-secret");
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("rejects cleanly on port conflict (EADDRINUSE) instead of crashing", async () => {
    const address = server.address();
    const busyPort = typeof address === "object" && address ? address.port : 0;
    await expect(
      startServer({ port: busyPort, openBrowser: false })
    ).rejects.toThrow(/already in use/i);
  });
});

