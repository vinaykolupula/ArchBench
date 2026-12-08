import { FitnessTest, ArchitectureFinding } from "../../types.js";

const DATA_TYPES = new Set([
  "relational_database",
  "document_database",
  "key_value_store",
  "cache",
  "object_storage",
  "search_engine",
]);

const CHANNEL_TYPES = new Set(["message_queue", "event_stream"]);

function isReadOnlyPurpose(purpose?: string): boolean {
  if (!purpose) return false;
  const text = purpose.toLowerCase();
  return /\bread(s|ing)?\b/.test(text) && !/\b(write|mutat|persist|insert|update|publish)\b/.test(text);
}

export const dualWriteCheckTest: FitnessTest = {
  id: "DATA-001",
  version: "1.1",
  title: "Dual-Write Distributed State Inconsistency Hazard",
  category: "data_consistency",
  description:
    "Detects a component that writes a datastore and publishes to a channel without an outbox scoped to that component.",
  contract: {
    severity: "warning",
    invariant: "A service, application, or worker that writes a datastore and publishes to a queue or stream warns unless a decision names that component and mentions outbox, saga, or dual-write, or an outgoing edge purpose contains outbox.",
  },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { alternative, graph } = context;

    for (const comp of alternative.components) {
      if (comp.type !== "application" && comp.type !== "service" && comp.type !== "background_worker") {
        continue;
      }

      const outgoing = graph.getAllEdges().filter((e) => e.from === comp.id);
      const dbEdge = outgoing.find((e) => {
        const target = graph.getNode(e.to);
        return target?.componentType && DATA_TYPES.has(target.componentType) && !isReadOnlyPurpose(e.purpose);
      });
      const queueEdge = outgoing.find((e) => {
        const target = graph.getNode(e.to);
        return target?.componentType && CHANNEL_TYPES.has(target.componentType);
      });
      if (!dbEdge || !queueEdge) continue;

      const edgeMentionsOutbox = outgoing.some((e) => (e.purpose || "").toLowerCase().includes("outbox"));
      const decisionMentionsOutbox = (alternative.decisions || []).some((d) => {
        const blob = `${d.title} ${d.context} ${d.choice}`.toLowerCase();
        const namesComponent = blob.includes(comp.id.toLowerCase());
        const mentionsPattern =
          blob.includes("outbox") || blob.includes("saga") || blob.includes("dual-write") || blob.includes("dual write");
        return namesComponent && mentionsPattern;
      });

      if (edgeMentionsOutbox || decisionMentionsOutbox) continue;

      findings.push({
        id: `finding-${comp.id}-dual-write`,
        testId: "DATA-001",
        category: "data_consistency",
        status: "warning",
        severity: "warning",
        title: `Potential dual-write inconsistency in "${comp.id}"`,
        summary: `"${comp.id}" writes "${dbEdge.to}" and publishes to "${queueEdge.to}" without an outbox scoped to this component.`,
        evidence: [
          {
            type: "component",
            id: comp.id,
            details: `Write to ${dbEdge.to} and publish to ${queueEdge.to}`,
          },
        ],
        affectedComponents: [comp.id, dbEdge.to, queueEdge.to],
        suggestedActions: [
          `Give the publish edge a purpose that says outbox, or record a decision that names "${comp.id}" and the outbox.`,
        ],
        learningConcept: "Transactional Outbox Pattern & Dual Writes",
      });
    }

    return findings;
  },
};
