import { describe, it, expect } from "vitest";
import { ArchSpec, ArchitectureAlternative } from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";
import { analyzeJustEnough } from "../src/just-enough/index.js";

const spec: ArchSpec = {
  archbench: { spec_version: "0.1", project: "just-enough" },
  system: {
    context: { users: [{ id: "user", name: "User" }] },
    requirements: [
      { id: "REQ-01", category: "functional", priority: "must", statement: "Place an order." },
    ],
    constraints: [{ id: "C-TEAM", category: "team", statement: "Team of 4 engineers." }],
  },
  architecture: { alternatives: [] },
};

const alternative: ArchitectureAlternative = {
  id: "alt",
  name: "Alt",
  components: [
    {
      id: "api",
      type: "service",
      technology: "Go",
      responsibility: "Accepts orders",
      requirements: ["REQ-01"],
      deployment: { replicas: 2 },
    },
    {
      id: "api-copy",
      type: "service",
      technology: "Go",
      responsibility: "Also accepts orders",
      requirements: ["REQ-01"],
      deployment: { replicas: 2 },
    },
    {
      id: "orders-db",
      type: "relational_database",
      technology: "PostgreSQL",
      responsibility: "Stores orders",
      requirements: ["REQ-01"],
      deployment: { replicas: 1 },
    },
    {
      id: "bus",
      type: "message_queue",
      technology: "Kafka",
      responsibility: "Unused bus",
    },
  ],
  connections: [
    { id: "c1", from: "user", to: "api", protocol: "synchronous" },
    { id: "c2", from: "api", to: "orders-db", protocol: "synchronous" },
    { id: "c3", from: "api", to: "bus", protocol: "asynchronous" },
  ],
  decisions: [
    {
      id: "ADR-1",
      title: "Grow the team",
      status: "accepted",
      context: "Later",
      choice: "Add a service",
      evolution_triggers: [{ id: "T-1", metric: "   ", threshold: "later", action: "Split" }],
    },
  ],
};

describe("JustEnough traceability", () => {
  const graph = new ArchitectureGraph(alternative, spec.system.context);

  it("flags duplicative components, premature queues, single-replica stores, and unmonitored triggers", () => {
    const assessment = analyzeJustEnough(spec, alternative, graph);
    const byId = Object.fromEntries(assessment.componentJustifications.map((j) => [j.componentId, j.status]));
    expect(byId["api-copy"]).toBe("duplicative");
    expect(byId.bus).toBe("premature");
    expect(byId["orders-db"]).toBe("potentially_insufficient");
    expect(assessment.evolutionTriggers[0].status).toBe("unmonitored");
  });
});
