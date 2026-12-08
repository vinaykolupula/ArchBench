import { FitnessTest, ArchitectureFinding } from "../../types.js";
import { findArticulationPoints, getReachableNodes } from "@archbench/graph-engine";

const STATEFUL_TYPES = new Set([
  "relational_database",
  "document_database",
  "key_value_store",
  "cache",
  "object_storage",
  "search_engine",
  "message_queue",
  "event_stream",
]);

const COMPUTE_TYPES = new Set([
  "application",
  "service",
  "api_gateway",
  "load_balancer",
  "background_worker",
]);

const MAX_HOPS = 50;

export const singlePointOfFailureTest: FitnessTest = {
  id: "REL-004",
  version: "1.1",
  title: "Single Point of Failure (SPOF) on Critical Path",
  category: "reliability",
  contract: {
    severity: "critical",
    invariant: "A stateful node reachable from a user, API gateway, or load balancer with replicas omitted or at most 1 is a critical single point of failure. A compute node is critical when it is an articulation point of that subgraph and has at most one replica.",
  },
  description:
    "Flags single-replica stateful stores reachable from ingress, and single-replica compute nodes that are articulation points of that subgraph.",
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { graph } = context;
    const nodes = graph.getAllNodes();
    const edges = graph.getAllEdges();

    const ingress = nodes.filter(
      (n) =>
        n.kind === "user" ||
        n.componentType === "api_gateway" ||
        n.componentType === "load_balancer"
    );

    const reachable = new Set<string>();
    for (const entry of ingress) {
      for (const id of getReachableNodes(entry.id, edges, MAX_HOPS)) {
        reachable.add(id);
      }
    }

    const subgraphNodes = new Map(
      nodes.filter((n) => reachable.has(n.id)).map((n) => [n.id, n])
    );
    const subgraphEdges = edges.filter((e) => reachable.has(e.from) && reachable.has(e.to));
    const cutVertices = new Set(findArticulationPoints(subgraphNodes, subgraphEdges));

    for (const compId of reachable) {
      const node = graph.getNode(compId);
      const comp = node?.rawComponent;
      if (!comp || node?.kind !== "component") continue;

      const replicas = comp.deployment?.replicas ?? 1;
      if (replicas > 1) continue;

      const isStateful = STATEFUL_TYPES.has(comp.type);
      const isComputeCut = COMPUTE_TYPES.has(comp.type) && cutVertices.has(comp.id);
      if (!isStateful && !isComputeCut) continue;

      findings.push({
        id: `finding-${comp.id}-spof`,
        testId: "REL-004",
        category: "reliability",
        status: "fail",
        severity: "critical",
        title: `Component "${comp.id}" is a single point of failure with ${replicas} replica`,
        summary: isStateful
          ? `Stateful component "${comp.id}" (${comp.type}) is reachable from ingress and declares ${replicas} replica. Losing that instance drops the data or buffer it owns.`
          : `Component "${comp.id}" is an articulation point on the ingress-reachable graph and declares ${replicas} replica. An instance crash disconnects paths that depend on it.`,
        evidence: [
          {
            type: "component",
            id: comp.id,
            details: `replicas: ${replicas}; ${isStateful ? "stateful sink" : "articulation point"}`,
          },
        ],
        affectedComponents: [comp.id],
        suggestedActions: [
          `Increase deployment.replicas of "${comp.id}" to at least 2.`,
          `Place stateful nodes behind a failover or replicated deployment.`,
        ],
        learningConcept: "High Availability & Articulation Points",
      });
    }

    return findings;
  },
};
