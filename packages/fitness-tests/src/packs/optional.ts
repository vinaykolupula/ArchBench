import { ArchitectureFinding, FitnessTest } from "../types.js";

const STATEFUL_TYPES = new Set([
  "relational_database",
  "document_database",
  "key_value_store",
  "cache",
  "object_storage",
  "search_engine",
]);

const INGRESS_TYPES = new Set(["api_gateway", "load_balancer"]);

export const syncTimeoutTest: FitnessTest = {
  id: "REL-005",
  version: "1.0",
  title: "Synchronous Call Timeout",
  category: "reliability",
  description: "Requires a timeout on every synchronous connection between two components.",
  contract: {
    severity: "warning",
    invariant: "A synchronous connection between two components must set timeout_ms.",
  },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const componentIds = new Set(context.alternative.components.map((c) => c.id));
    for (const conn of context.alternative.connections) {
      if (conn.protocol !== "synchronous") continue;
      if (!componentIds.has(conn.from) || !componentIds.has(conn.to)) continue;
      if (typeof conn.timeout_ms === "number" && conn.timeout_ms > 0) continue;
      findings.push({
        id: `finding-${conn.id}-missing-timeout`,
        testId: "REL-005",
        category: "reliability",
        status: "warning",
        severity: "warning",
        title: `Connection "${conn.id}" has no timeout`,
        summary: `Synchronous connection "${conn.id}" (${conn.from} -> ${conn.to}) does not set timeout_ms.`,
        evidence: [{ type: "connection", id: conn.id, details: `${conn.from} -> ${conn.to}` }],
        suggestedActions: [`Set timeout_ms on "${conn.id}" to the caller's latency budget.`],
        learningConcept: "Timeouts & Tail Latency",
      });
    }
    return findings;
  },
};

export const publicDatastoreTest: FitnessTest = {
  id: "SEC-001",
  version: "1.0",
  title: "Public Ingress without an Identity Boundary",
  category: "security",
  description: "Warns when a datastore is reachable from ingress and the alternative has no identity provider.",
  contract: {
    severity: "warning",
    invariant: "A stateful store reachable from a user, API gateway, or load balancer warns when the alternative contains no identity_provider.",
  },
  evaluate(context): ArchitectureFinding[] {
    const { alternative, graph } = context;
    const hasIdentity = alternative.components.some((c) => c.type === "identity_provider");
    if (hasIdentity) return [];

    const ingress = graph.getAllNodes().filter(
      (n) => n.kind === "user" || (n.componentType !== undefined && INGRESS_TYPES.has(n.componentType))
    );
    if (ingress.length === 0) return [];

    const reachable = new Set<string>();
    for (const start of ingress) {
      for (const id of graph.getReachableNodes(start.id, 50)) reachable.add(id);
    }

    const findings: ArchitectureFinding[] = [];
    for (const comp of alternative.components) {
      if (!STATEFUL_TYPES.has(comp.type) || !reachable.has(comp.id)) continue;
      findings.push({
        id: `finding-${comp.id}-no-identity-boundary`,
        testId: "SEC-001",
        category: "security",
        status: "warning",
        severity: "warning",
        title: `Datastore "${comp.id}" is reachable from ingress with no identity provider`,
        summary: `"${comp.id}" is reachable from ingress and this alternative does not declare an identity_provider.`,
        evidence: [{ type: "component", id: comp.id, details: comp.type }],
        affectedComponents: [comp.id],
        suggestedActions: [
          `Place an identity_provider on the ingress path in front of "${comp.id}", or document why the store is not public.`,
        ],
        learningConcept: "Trust Boundaries",
      });
    }
    return findings;
  },
};

export const cacheInvalidationTest: FitnessTest = {
  id: "DATA-002",
  version: "1.0",
  title: "Cache Invalidation",
  category: "data_consistency",
  description: "Warns when a cache is written without an invalidation note.",
  contract: {
    severity: "warning",
    invariant: "A cache with a write-like incoming edge warns when neither the edge purpose nor the cache responsibility mentions invalidation.",
  },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { alternative, graph } = context;
    for (const comp of alternative.components) {
      if (comp.type !== "cache") continue;
      const incoming = graph.getAllEdges().filter((e) => e.to === comp.id);
      const writeLike = incoming.filter((e) => {
        const purpose = (e.purpose || "").toLowerCase();
        if (/\bread(s|ing)?\b/.test(purpose) && !/\b(write|invalidat|updat|delet)\b/.test(purpose)) return false;
        return true;
      });
      if (writeLike.length === 0) continue;
      const notesInvalidation = [comp.responsibility || "", ...writeLike.map((e) => e.purpose || "")]
        .join(" ")
        .toLowerCase()
        .includes("invalidat");
      if (notesInvalidation) continue;
      findings.push({
        id: `finding-${comp.id}-cache-invalidation`,
        testId: "DATA-002",
        category: "data_consistency",
        status: "warning",
        severity: "warning",
        title: `Cache "${comp.id}" has no invalidation note`,
        summary: `"${comp.id}" is on a write path and neither its responsibility nor the incoming purpose mentions invalidation.`,
        evidence: [{ type: "component", id: comp.id }],
        affectedComponents: [comp.id],
        suggestedActions: [`State how "${comp.id}" is invalidated, or mark the edges as read-only.`],
        learningConcept: "Cache Invalidation",
      });
    }
    return findings;
  },
};

export const FITNESS_PACKS: Record<string, FitnessTest[]> = {
  delivery: [syncTimeoutTest],
  security: [publicDatastoreTest],
  consistency: [cacheInvalidationTest],
};
