import { describe, it, expect } from "vitest";
import { FITNESS_PACKS, registerFitnessTests, runFitnessTests } from "../src/index.js";
import { ArchSpec, ArchitectureAlternative } from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";

describe("Deterministic Fitness Tests", () => {
  const baseSpec: ArchSpec = {
    archbench: {
      spec_version: "0.1",
      project: "test-eval",
    },
    system: {
      context: {
        users: [{ id: "client" }],
      },
      requirements: [
        {
          id: "REQ-01",
          category: "functional",
          priority: "must",
          statement: "Process notifications.",
        },
        {
          id: "REQ-02",
          category: "functional",
          priority: "must",
          statement: "Unmapped must-have requirement.",
        },
        {
          id: "NFR-01",
          category: "availability",
          priority: "must",
          statement: "99.9% uptime target.",
          target: { availability_percent: 99.9 },
          verification: "slo_review",
        },
      ],
    },
    architecture: {
      alternatives: [],
    },
  };

  const sampleAlt: ArchitectureAlternative = {
    id: "alt-1",
    name: "Sample Alternative",
    components: [
      {
        id: "api",
        type: "application",
        responsibility: "API Gateway",
        requirements: ["REQ-01"],
        deployment: { replicas: 1 }, // Articulation point with 1 replica
      },
      {
        id: "queue",
        type: "message_queue",
        responsibility: "Queue",
        messaging: {
          delivery_semantics: "at_least_once",
          // overload_policy missing
        },
      },
      {
        id: "worker",
        type: "background_worker",
        responsibility: "Worker",
        behavior: {
          idempotent: false, // violates REL-002 under at_least_once queue
          retry_policy: {
            max_attempts: 15, // violates REL-001 excessive retries
            backoff: "exponential",
            // dead_letter_target missing -> violates REL-003
          },
        },
      },
    ],
    connections: [
      {
        id: "c0",
        from: "client",
        to: "api",
        protocol: "synchronous",
      },
      {
        id: "c1",
        from: "api",
        to: "queue",
        protocol: "asynchronous",
      },
      {
        id: "c2",
        from: "queue",
        to: "worker",
        protocol: "asynchronous",
      },
    ],
  };

  const graph = new ArchitectureGraph(sampleAlt, baseSpec.system.context);
  const context = {
    spec: baseSpec,
    normalizedSpec: baseSpec,
    alternative: sampleAlt,
    graph,
  };

  it("should flag unmapped must-have requirement REQ-02", () => {
    const findings = runFitnessTests(context, { categories: ["requirement_coverage"] });
    const unmapped = findings.find((f) => f.testId === "REQ-COV-001" && f.relatedRequirements?.includes("REQ-02"));
    expect(unmapped).toBeDefined();
    expect(unmapped?.severity).toBe("error");
  });

  it("should flag queue missing overload policy SCAL-001", () => {
    const findings = runFitnessTests(context, { categories: ["scalability"] });
    const queuePolicy = findings.find((f) => f.testId === "SCAL-001");
    expect(queuePolicy).toBeDefined();
    expect(queuePolicy?.affectedComponents).toContain("queue");
  });

  it("should flag worker with excessive retries REL-001", () => {
    const findings = runFitnessTests(context, { categories: ["reliability"] });
    const retryFinding = findings.find((f) => f.testId === "REL-001" && f.affectedComponents?.includes("worker"));
    expect(retryFinding).toBeDefined();
    expect(retryFinding?.title).toContain("high retry attempts");
  });

  it("should flag non-idempotent worker under at-least-once queue REL-002", () => {
    const findings = runFitnessTests(context, { categories: ["reliability"] });
    const idempotencyFinding = findings.find((f) => f.testId === "REL-002");
    expect(idempotencyFinding).toBeDefined();
    expect(idempotencyFinding?.severity).toBe("critical");
  });

  it("should flag worker missing dead-letter target REL-003", () => {
    const findings = runFitnessTests(context, { categories: ["reliability"] });
    const dlqFinding = findings.find((f) => f.testId === "REL-003");
    expect(dlqFinding).toBeDefined();
    expect(dlqFinding?.title).toContain("lacks a dead-letter target");
  });

  it("should flag articulation point with single replica as SPOF REL-004", () => {
    const findings = runFitnessTests(context, { categories: ["reliability"] });
    const spofFinding = findings.find((f) => f.testId === "REL-004" && f.affectedComponents?.includes("api"));
    expect(spofFinding).toBeDefined();
    expect(spofFinding?.severity).toBe("critical");
  });

  it("flags a single-replica database sink even when it is not an articulation point", () => {
    const alt: ArchitectureAlternative = {
      id: "db-spof",
      name: "DB SPOF",
      components: [
        {
          id: "api",
          type: "service",
          responsibility: "API",
          requirements: ["REQ-01"],
          deployment: { replicas: 3 },
        },
        {
          id: "db",
          type: "relational_database",
          responsibility: "Primary",
          data: { ownership: "orders" },
          deployment: { replicas: 1 },
        },
      ],
      connections: [
        { id: "c-user", from: "client", to: "api", protocol: "synchronous", retry_policy: { max_attempts: 2, backoff: "fixed" } },
        { id: "c-db", from: "api", to: "db", protocol: "synchronous", purpose: "write orders", retry_policy: { max_attempts: 2, backoff: "fixed" } },
      ],
    };
    const g = new ArchitectureGraph(alt, baseSpec.system.context);
    const findings = runFitnessTests(
      { spec: baseSpec, normalizedSpec: baseSpec, alternative: alt, graph: g },
      { testIds: ["REL-004"] }
    );
    expect(findings.some((f) => f.affectedComponents?.includes("db") && f.severity === "critical")).toBe(true);
    expect(findings.some((f) => f.affectedComponents?.includes("api"))).toBe(false);
  });

  it("treats a decision-only must requirement as a warning", () => {
    const spec = structuredClone(baseSpec);
    spec.architecture = { alternatives: [] };
    const alt: ArchitectureAlternative = {
      ...sampleAlt,
      components: sampleAlt.components.map((c) =>
        c.id === "api" ? { ...c, requirements: ["REQ-01"], deployment: { replicas: 3 } } : { ...c, deployment: { replicas: 2 } }
      ),
      decisions: [
        {
          id: "ADR-1",
          title: "Cover REQ-02",
          status: "accepted",
          context: "Noted",
          choice: "Later",
          requirements: ["REQ-02"],
        },
      ],
    };
    const g = new ArchitectureGraph(alt, spec.system.context);
    const findings = runFitnessTests(
      { spec, normalizedSpec: spec, alternative: alt, graph: g },
      { testIds: ["REQ-COV-001"] }
    );
    const finding = findings.find((f) => f.relatedRequirements?.includes("REQ-02"));
    expect(finding?.severity).toBe("warning");
  });

  it("warns when two services write one cache and when ownership is missing", () => {
    const alt: ArchitectureAlternative = {
      id: "shared",
      name: "Shared cache",
      components: [
        { id: "a", type: "service", responsibility: "Writer A", deployment: { replicas: 2 } },
        { id: "b", type: "service", responsibility: "Writer B", deployment: { replicas: 2 } },
        { id: "hot", type: "cache", responsibility: "Shared cache" },
      ],
      connections: [
        { id: "w1", from: "a", to: "hot", protocol: "synchronous", purpose: "write session", retry_policy: { max_attempts: 2, backoff: "fixed" } },
        { id: "w2", from: "b", to: "hot", protocol: "synchronous", purpose: "write session", retry_policy: { max_attempts: 2, backoff: "fixed" } },
      ],
    };
    const g = new ArchitectureGraph(alt, baseSpec.system.context);
    const findings = runFitnessTests(
      { spec: baseSpec, normalizedSpec: baseSpec, alternative: alt, graph: g },
      { testIds: ["STRUC-002"] }
    );
    expect(findings.some((f) => f.id.includes("shared-database"))).toBe(true);
    expect(findings.some((f) => f.id.includes("missing-ownership"))).toBe(true);
  });

  it("warns on a dual write that an unrelated outbox decision does not suppress", () => {
    const alt: ArchitectureAlternative = {
      id: "dual",
      name: "Dual",
      components: [
        { id: "api", type: "service", responsibility: "API", deployment: { replicas: 2 } },
        { id: "other", type: "service", responsibility: "Other", deployment: { replicas: 2 } },
        { id: "db", type: "relational_database", responsibility: "DB", data: { ownership: "orders" }, deployment: { replicas: 2 } },
        { id: "bus", type: "message_queue", responsibility: "Bus", deployment: { replicas: 2 }, messaging: { overload_policy: "drop" } },
      ],
      connections: [
        { id: "w", from: "api", to: "db", protocol: "synchronous", purpose: "write orders", retry_policy: { max_attempts: 2, backoff: "fixed" } },
        { id: "p", from: "api", to: "bus", protocol: "asynchronous", purpose: "Publish events" },
      ],
      decisions: [
        { id: "ADR-1", title: "Outbox for other", status: "accepted", context: "other uses an outbox", choice: "outbox on other" },
      ],
    };
    const g = new ArchitectureGraph(alt);
    const findings = runFitnessTests(
      { spec: baseSpec, normalizedSpec: baseSpec, alternative: alt, graph: g },
      { testIds: ["DATA-001"] }
    );
    expect(findings.some((f) => f.affectedComponents?.includes("api"))).toBe(true);
  });

  it("warns when a security requirement has no target", () => {
    const spec = structuredClone(baseSpec);
    spec.system.requirements = [
      { id: "SEC-1", category: "security", priority: "must", statement: "Encrypt data." },
    ];
    const alt: ArchitectureAlternative = {
      ...sampleAlt,
      components: [{ id: "api", type: "service", responsibility: "API", requirements: ["SEC-1"], deployment: { replicas: 2 } }],
      connections: [],
    };
    const g = new ArchitectureGraph(alt, spec.system.context);
    const findings = runFitnessTests(
      { spec, normalizedSpec: spec, alternative: alt, graph: g },
      { testIds: ["REQ-COV-002"] }
    );
    const finding = findings.find((f) => f.id.includes("no-target"));
    expect(finding?.severity).toBe("warning");
    expect(finding?.status).toBe("warning");
  });

  it("warns on a sync edge with no retry, missing backoff, and exponential backoff without jitter", () => {
    const alt: ArchitectureAlternative = {
      id: "retry",
      name: "Retry",
      components: [
        { id: "a", type: "service", responsibility: "A", deployment: { replicas: 2 } },
        { id: "b", type: "service", responsibility: "B", deployment: { replicas: 2 } },
        { id: "c", type: "service", responsibility: "C", deployment: { replicas: 2 } },
        { id: "d", type: "service", responsibility: "D", deployment: { replicas: 2 } },
      ],
      connections: [
        { id: "none", from: "a", to: "b", protocol: "synchronous" },
        { id: "nobackoff", from: "b", to: "c", protocol: "synchronous", retry_policy: { max_attempts: 2 } as any },
        { id: "nojitter", from: "c", to: "d", protocol: "synchronous", retry_policy: { max_attempts: 2, backoff: "exponential" } },
      ],
    };
    const g = new ArchitectureGraph(alt);
    const findings = runFitnessTests(
      { spec: baseSpec, normalizedSpec: baseSpec, alternative: alt, graph: g },
      { testIds: ["REL-001"] }
    );
    expect(findings.some((f) => f.id.includes("none-missing-retry"))).toBe(true);
    expect(findings.some((f) => f.id.includes("nobackoff-missing-backoff"))).toBe(true);
    expect(findings.some((f) => f.id.includes("nojitter-missing-jitter"))).toBe(true);
  });

  it("runs an optional pack only when requested", () => {
    const alt: ArchitectureAlternative = {
      id: "pack",
      name: "Pack",
      components: [
        { id: "a", type: "service", responsibility: "A", deployment: { replicas: 2 } },
        { id: "b", type: "service", responsibility: "B", deployment: { replicas: 2 } },
      ],
      connections: [{ id: "edge", from: "a", to: "b", protocol: "synchronous", retry_policy: { max_attempts: 2, backoff: "fixed" } }],
    };
    const g = new ArchitectureGraph(alt);
    const context = { spec: baseSpec, normalizedSpec: baseSpec, alternative: alt, graph: g };
    expect(runFitnessTests(context, { testIds: ["REL-005"] })).toHaveLength(0);
    registerFitnessTests(FITNESS_PACKS.delivery);
    const packed = runFitnessTests(context, { testIds: ["REL-005"], includeRegistered: true });
    expect(packed.some((f) => f.testId === "REL-005")).toBe(true);
  });
});

