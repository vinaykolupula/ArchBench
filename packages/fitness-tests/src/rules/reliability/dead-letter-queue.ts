import { FitnessTest, ArchitectureFinding } from "../../types.js";

const QUEUE_TYPES = new Set(["message_queue", "event_stream"]);

export const deadLetterQueueTest: FitnessTest = {
  id: "REL-003",
  version: "1.1",
  title: "Dead Letter Queue for Exhausted Failures",
  category: "reliability",
  description:
    "Requires background workers and queue consumers to name a dead-letter queue, and checks that any declared target is a queue or stream.",
  contract: {
    severity: "warning",
    invariant: "Background workers and consumers of a queue or stream need a dead_letter_target that resolves to a message queue or event stream in the same alternative. A purely synchronous service with no retry policy does not.",
  },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { alternative, graph } = context;
    const byId = new Map(alternative.components.map((c) => [c.id, c]));

    for (const comp of alternative.components) {
      const incoming = graph.getAllEdges().filter((e) => e.to === comp.id);
      const consumesQueue = incoming.some((e) => {
        const from = graph.getNode(e.from);
        return from?.componentType !== undefined && QUEUE_TYPES.has(from.componentType);
      });
      const isWorker = comp.type === "background_worker";
      const retry = comp.behavior?.retry_policy;
      const needsDlq = isWorker || consumesQueue || Boolean(retry);
      if (!needsDlq) continue;
      if (!isWorker && !consumesQueue && !retry) continue;

      const targetId = retry?.dead_letter_target;
      if (!targetId) {
        findings.push({
          id: `finding-${comp.id}-missing-dlq`,
          testId: "REL-003",
          category: "reliability",
          status: "warning",
          severity: "warning",
          title: `Worker "${comp.id}" lacks a dead-letter target for exhausted retries`,
          summary: `"${comp.id}" handles work that can fail permanently and does not name a dead_letter_target.`,
          evidence: [{ type: "component", id: comp.id, details: "retry_policy.dead_letter_target is omitted" }],
          affectedComponents: [comp.id],
          suggestedActions: [
            `Set dead_letter_target to a message_queue in this alternative, for example "${comp.id}-dlq".`,
          ],
          learningConcept: "Dead-Letter Queues & Poison Message Handling",
        });
        continue;
      }

      const target = byId.get(targetId);
      if (!target || !QUEUE_TYPES.has(target.type)) {
        findings.push({
          id: `finding-${comp.id}-invalid-dlq`,
          testId: "REL-003",
          category: "reliability",
          status: "warning",
          severity: "warning",
          title: `Dead-letter target "${targetId}" is not a queue`,
          summary: `"${comp.id}" names dead_letter_target "${targetId}", which is not a message_queue or event_stream in this alternative.`,
          evidence: [{ type: "component", id: comp.id, details: `dead_letter_target: ${targetId}` }],
          affectedComponents: [comp.id, targetId],
          suggestedActions: [`Point dead_letter_target at a message_queue or event_stream component.`],
          learningConcept: "Dead-Letter Queues & Poison Message Handling",
        });
      }
    }

    return findings;
  },
};
