import { describe, it, expect } from "vitest";
import { evaluateArchitecture } from "../src/orchestrator/index.js";
import { ArchSpec } from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";

describe("ArchEval Orchestrator & JustEnough Architecture", () => {
  const spec: ArchSpec = {
    archbench: {
      spec_version: "0.1",
      project: "order-management",
    },
    system: {
      requirements: [
        {
          id: "REQ-01",
          category: "functional",
          priority: "must",
          statement: "Create orders.",
        },
      ],
      constraints: [
        {
          id: "CON-01",
          category: "team",
          statement: "Small team of 2 engineers.",
        },
      ],
    },
    architecture: {
      alternatives: [
        {
          id: "monolith",
          name: "Monolith Alternative",
          components: [
            {
              id: "app",
              type: "application",
              responsibility: "API and business logic",
              requirements: ["REQ-01"],
            },
            {
              id: "db",
              type: "relational_database",
              responsibility: "Persistent state",
              requirements: ["REQ-01"],
              data: { ownership: "order-domain" },
            },
          ],
          connections: [
            {
              id: "c1",
              from: "app",
              to: "db",
              protocol: "synchronous",
            },
          ],
          decisions: [
            {
              id: "ADR-01",
              title: "Use PostgreSQL",
              status: "accepted",
              context: "Store order records in PostgreSQL db",
              choice: "PostgreSQL",
              requirements: ["REQ-01"],
              evolution_triggers: [
                {
                  id: "TRIG-01",
                  metric: "write_iops",
                  threshold: "> 5000",
                  action: "Sharding",
                },
              ],
            },
          ],
        },
      ],
    },
  };

  const graph = new ArchitectureGraph(spec.architecture.alternatives[0]);
  const graphs = new Map([["monolith", graph]]);

  it("should evaluate architecture and compute complexity vector", () => {
    const result = evaluateArchitecture(spec, spec, graphs);
    expect(result.metadata.project).toBe("order-management");
    expect(result.alternatives["monolith"]).toBeDefined();

    const altEval = result.alternatives["monolith"];
    expect(altEval.summary.requirementCoverage.percentage).toBe(100);
    expect(altEval.justEnough.complexityVector.componentCount).toBe(2);
    expect(altEval.justEnough.complexityVector.deployableCount).toBe(1);
    expect(altEval.justEnough.complexityVector.statefulStoreCount).toBe(1);
    expect(altEval.justEnough.evolutionTriggers).toHaveLength(1);
    expect(altEval.justEnough.evolutionTriggers[0].id).toBe("TRIG-01");
    expect(altEval.status).toBe("passed");
    expect(result.passed).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("fails when the requested alternative id does not exist", () => {
    const result = evaluateArchitecture(spec, spec, graphs, { alternativeId: "does-not-exist" });
    expect(result.status).toBe("failed");
    expect(result.passed).toBe(false);
    expect(result.errors[0]).toContain("does-not-exist");
    expect(result.alternatives).toEqual({});
  });

  it("fails a synchronous cycle as a critical finding", () => {
    const cyclic = structuredClone(spec);
    const alt = cyclic.architecture.alternatives[0];
    alt.components.push({
      id: "worker",
      type: "service",
      responsibility: "Calls back into the app",
      requirements: ["REQ-01"],
      deployment: { replicas: 2 },
    });
    alt.components[0].deployment = { replicas: 2 };
    alt.components[1].deployment = { replicas: 2 };
    alt.connections.push(
      { id: "c2", from: "db", to: "worker", protocol: "synchronous" },
      { id: "c3", from: "worker", to: "app", protocol: "synchronous" }
    );
    const g = new ArchitectureGraph(alt);
    const result = evaluateArchitecture(cyclic, cyclic, new Map([["monolith", g]]), {
      evaluatedAt: "2026-01-01T00:00:00.000Z",
    });
    const altEval = result.alternatives["monolith"];
    expect(altEval.findings.some((f) => f.testId === "GRAPH-001" && f.severity === "critical")).toBe(true);
    expect(altEval.status).toBe("failed");
    expect(result.metadata.evaluatedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("warns when the score is between 70 and 89 and fails below 70", () => {
    const warned = structuredClone(spec);
    warned.system.requirements = [
      { id: "REQ-01", category: "functional", priority: "must", statement: "Create orders." },
      { id: "REQ-S1", category: "functional", priority: "should", statement: "Export." },
      { id: "REQ-S2", category: "functional", priority: "should", statement: "Audit." },
    ];
    warned.architecture.alternatives[0].connections[0].retry_policy = {
      max_attempts: 3,
      backoff: "exponential",
      jitter: true,
    };
    const g1 = new ArchitectureGraph(warned.architecture.alternatives[0]);
    const warningResult = evaluateArchitecture(warned, warned, new Map([["monolith", g1]]));
    expect(warningResult.alternatives["monolith"].status).toBe("warning");
    expect(warningResult.passed).toBe(false);

    const failed = structuredClone(spec);
    failed.system.requirements = [
      { id: "REQ-01", category: "functional", priority: "must", statement: "Create orders." },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `REQ-S${i}`,
        category: "functional" as const,
        priority: "should" as const,
        statement: `Optional ${i}`,
      })),
    ];
    const g2 = new ArchitectureGraph(failed.architecture.alternatives[0]);
    const failedResult = evaluateArchitecture(failed, failed, new Map([["monolith", g2]]));
    expect(failedResult.alternatives["monolith"].score).toBeLessThan(70);
    expect(failedResult.alternatives["monolith"].status).toBe("failed");
  });

  it("ignores unknown requirement IDs when computing requirement coverage", () => {
    const specWithTwoReqs: ArchSpec = {
      ...spec,
      system: {
        ...spec.system,
        requirements: [
          { id: "REQ-01", category: "functional", priority: "must", statement: "Create orders." },
          { id: "REQ-02", category: "reliability", priority: "must", statement: "Handle retries." },
        ],
      },
      architecture: {
        alternatives: [
          {
            ...spec.architecture.alternatives[0],
            components: [
              {
                id: "app",
                type: "application",
                responsibility: "API",
                requirements: ["REQ-01", "REQ-TYPO-DOES-NOT-EXIST"],
              },
              {
                id: "db",
                type: "relational_database",
                responsibility: "DB",
                requirements: ["REQ-01"],
                data: { ownership: "order-domain" },
              },
            ],
            decisions: [],
          },
        ],
      },
    };
    const g = new ArchitectureGraph(specWithTwoReqs.architecture.alternatives[0]);
    const res = evaluateArchitecture(specWithTwoReqs, specWithTwoReqs, new Map([["monolith", g]]));
    const cov = res.alternatives["monolith"].summary.requirementCoverage;
    expect(cov.total).toBe(2);
    expect(cov.mapped).toBe(1);
    expect(cov.unmappedMust).toBe(1);
    expect(cov.percentage).toBe(50);
  });
});

