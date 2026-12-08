import { ArchSpec, ArchitectureAlternative } from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";
import { ComponentJustification, JustificationStatus } from "../types.js";

const SOPHISTICATED_TYPES = new Set(["message_queue", "event_stream", "cache", "search_engine"]);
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

export function evaluateComponentJustifications(
  spec: ArchSpec,
  alternative: ArchitectureAlternative,
  graph?: ArchitectureGraph
): ComponentJustification[] {
  const justifications: ComponentJustification[] = [];

  // Map decisions referencing components
  const decisionsByComponent = new Map<string, string[]>();
  for (const dec of alternative.decisions || []) {
    // If decision mentions component ID in context or choice
    for (const comp of alternative.components) {
      if (
        dec.choice.toLowerCase().includes(comp.id.toLowerCase()) ||
        dec.context.toLowerCase().includes(comp.id.toLowerCase()) ||
        dec.title.toLowerCase().includes(comp.id.toLowerCase())
      ) {
        if (!decisionsByComponent.has(comp.id)) {
          decisionsByComponent.set(comp.id, []);
        }
        decisionsByComponent.get(comp.id)!.push(dec.id);
      }
    }
  }

  const ingressReachable = reachableFromIngress(graph);
  const nfrJustifiesInfrastructure = hasJustifyingNfr(spec);
  const hasTeamConstraint = (spec.system.constraints || []).some((c) => c.category === "team");

  for (const comp of alternative.components) {
    const mappedReqs = comp.requirements || [];
    const mappedDecs = decisionsByComponent.get(comp.id) || [];

    let status: JustificationStatus = "unclear";
    let reason = "";

    const duplicate = alternative.components.find(
      (other) =>
        other.id !== comp.id &&
        other.type === comp.type &&
        (other.technology || "") === (comp.technology || "") &&
        sameRequirementIds(other.requirements || [], mappedReqs) &&
        alternative.components.indexOf(other) < alternative.components.indexOf(comp)
    );
    const replicas = comp.deployment?.replicas;
    const singleReplica = replicas === undefined || replicas <= 1;

    if (duplicate && mappedReqs.length > 0) {
      status = "duplicative";
      reason = `"${comp.id}" duplicates ${duplicate.id}: same type, technology, and requirement ids (${mappedReqs.join(", ")}).`;
    } else if (
      SOPHISTICATED_TYPES.has(comp.type) &&
      mappedReqs.length === 0 &&
      !nfrJustifiesInfrastructure
    ) {
      status = "premature";
      reason = `${comp.type} "${comp.id}" has no mapped requirement, and the spec has no throughput target of at least 500 RPS or latency target that justifies it.${
        hasTeamConstraint ? " A team-size constraint is also present." : ""
      }`;
    } else if (STATEFUL_TYPES.has(comp.type) && ingressReachable.has(comp.id) && singleReplica) {
      status = "potentially_insufficient";
      reason = `"${comp.id}" is a ${comp.type} on the ingress path with ${replicas ?? "unspecified"} replica(s).`;
    } else if (mappedReqs.length > 0 && mappedDecs.length > 0) {
      status = "justified";
      reason = `Explicitly mapped to ${mappedReqs.length} requirement(s) and documented in decision(s) ${mappedDecs.join(", ")}.`;
    } else if (mappedReqs.length > 0) {
      status = "justified";
      reason = `Directly serves requirement(s): ${mappedReqs.join(", ")}.`;
    } else if (mappedDecs.length > 0) {
      status = "conditionally_justified";
      reason = `Supported by architectural decision ${mappedDecs.join(", ")}, but lacks direct requirement mapping.`;
    } else {
      status = "unclear";
      reason = `Component has no direct requirement mappings or architectural decision records justifying its existence.`;
    }

    justifications.push({
      componentId: comp.id,
      componentType: comp.type,
      status,
      reason,
      mappedRequirements: mappedReqs,
      mappedDecisions: mappedDecs,
    });
  }

  return justifications;
}

function sameRequirementIds(left: string[], right: string[]): boolean {
  if (left.length === 0 || left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((id, index) => id === b[index]);
}

function hasJustifyingNfr(spec: ArchSpec): boolean {
  for (const req of spec.system.requirements || []) {
    const target = req.target || {};
    if (req.category === "throughput") {
      const rps = Number(target.rps ?? target.requests_per_second ?? target.peak_rps);
      if (Number.isFinite(rps) && rps >= 500) return true;
    }
    if (req.category === "latency") {
      const latency = Number(target.p99_latency_ms ?? target.latency_ms ?? target.p99LatencyMs);
      if (Number.isFinite(latency) && latency > 0) return true;
    }
  }
  return false;
}

function reachableFromIngress(graph: ArchitectureGraph | undefined): Set<string> {
  const reachable = new Set<string>();
  if (!graph) return reachable;
  for (const node of graph.getAllNodes()) {
    if (node.kind !== "user" && node.componentType !== "api_gateway" && node.componentType !== "load_balancer") {
      continue;
    }
    for (const id of graph.getReachableNodes(node.id, 50)) reachable.add(id);
  }
  return reachable;
}
