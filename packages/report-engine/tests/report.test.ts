import { describe, it, expect } from "vitest";
import { generateJsonReport, generateMarkdownReport, generateSarifReport } from "../src/index.js";
import { EvaluationResult } from "@archbench/archeval";
import { ArchitectureGraph } from "@archbench/graph-engine";

describe("Report Engine", () => {
  const sampleResult: EvaluationResult = {
    metadata: {
      project: "notification-platform",
      specVersion: "0.1",
      evaluatedAt: "2026-11-10T12:00:00Z",
      profile: "core-hld-v1",
    },
    status: "passed",
    passed: true,
    errors: [],
    alternatives: {
      "modular-monolith": {
        alternativeId: "modular-monolith",
        alternativeName: "Modular Monolith",
        status: "passed",
        passed: true,
        score: 95,
        summary: {
          totalFindings: 1,
          criticalCount: 0,
          errorCount: 0,
          warningCount: 1,
          infoCount: 0,
          unknownCount: 0,
          requirementCoverage: {
            total: 5,
            mapped: 5,
            unmappedMust: 0,
            unmappedShould: 0,
            percentage: 100,
          },
        },
        findings: [
          {
            id: "f1",
            testId: "DATA-001",
            category: "data_consistency",
            status: "warning",
            severity: "warning",
            title: "Potential dual-write hazard",
            summary: "Direct write to DB and Queue without Outbox",
            evidence: [{ type: "component", id: "api-service" }],
            suggestedActions: ["Use Transactional Outbox Pattern"],
          },
        ],
        justEnough: {
          complexityVector: {
            componentCount: 4,
            deployableCount: 2,
            networkBoundaryCount: 3,
            statefulStoreCount: 2,
            externalDependencyCount: 2,
          },
          componentJustifications: [
            {
              componentId: "api-service",
              componentType: "application",
              status: "justified",
              reason: "Mapped to REQ-001",
              mappedRequirements: ["REQ-001"],
              mappedDecisions: [],
            },
          ],
          evolutionTriggers: [],
          summary: {
            justifiedCount: 1,
            conditionalCount: 0,
            prematureCount: 0,
            duplicativeCount: 0,
            unclearCount: 0,
          },
        },
      },
    },
  };

  it("labels the timestamp as run time and embeds a mermaid diagram", () => {
    const graph = new ArchitectureGraph({
      id: "modular-monolith",
      name: "Modular Monolith",
      components: [
        { id: "api", type: "service", responsibility: "API" },
        { id: "db", type: "relational_database", responsibility: "DB" },
      ],
      connections: [{ id: "c1", from: "api", to: "db", protocol: "synchronous" }],
    });
    const md = generateMarkdownReport(sampleResult, {
      graphs: new Map([["modular-monolith", graph]]),
    });
    expect(md).toContain("run time, not a content hash");
    expect(md).toContain("```mermaid");
    expect(md).toContain("flowchart TD");
    expect(md).toContain("api");
  });

  it("should generate a structured Markdown report", () => {
    const md = generateMarkdownReport(sampleResult);
    expect(md).toContain("# ArchBench Architecture Evaluation Report");
    expect(md).toContain("`notification-platform`");
    expect(md).toContain("PASS");
    expect(md).toContain("Modular Monolith");
    expect(md).toContain("DATA-001");
    expect(md).toContain("Transactional Outbox Pattern");
  });

  it("redacts bearer tokens and AWS access-key prefixes", () => {
    const leaked = structuredClone(sampleResult);
    leaked.alternatives["modular-monolith"].alternativeName =
      "Bearer abc.def.ghi AKIAIOSFODNN7EXAMPLE";
    const md = generateMarkdownReport(leaked);
    const json = generateJsonReport(leaked);
    expect(md).not.toContain("abc.def.ghi");
    expect(md).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(md).toContain("[REDACTED]");
    expect(json).not.toContain("AKIA");
    expect(json).toContain("[REDACTED]");
  });

  it("emits SARIF 2.1.0 and points at the component line", () => {
    const source = "components:\n  - id: api-service\n    type: service\n";
    const sarif = JSON.parse(
      generateSarifReport(sampleResult, { filePath: "archspec.yaml", sourceText: source })
    );
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine).toBe(2);
  });

  it("should generate a valid JSON report", () => {
    const jsonStr = generateJsonReport(sampleResult);
    const parsed = JSON.parse(jsonStr);
    expect(parsed.metadata.project).toBe("notification-platform");
    expect(parsed.passed).toBe(true);
    expect(parsed.alternatives["modular-monolith"]).toBeDefined();
  });
});

