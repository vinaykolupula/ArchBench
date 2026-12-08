import { FitnessTest, ArchitectureFinding } from "../../types.js";

const STATEFUL_TYPES = new Set([
  "relational_database",
  "document_database",
  "key_value_store",
  "search_engine",
  "object_storage",
  "cache",
]);

const WRITER_TYPES = new Set(["application", "service", "background_worker"]);

function isReadOnlyPurpose(purpose?: string): boolean {
  if (!purpose) return false;
  const text = purpose.toLowerCase();
  const mentionsRead = /\bread(s|ing)?\b/.test(text);
  const mentionsWrite = /\b(write|mutat|persist|insert|update|upsert|delete|publish)\b/.test(text);
  return mentionsRead && !mentionsWrite;
}

export const statefulOwnershipTest: FitnessTest = {
  id: "STRUC-002",
  version: "1.1",
  title: "Stateful Resource Ownership and Isolation",
  category: "structure",
  description: "Ensures every stateful storage resource declares clear domain ownership and a single writer.",
  contract: {
    severity: "warning",
    invariant: "A shared store, including a cache, warns when more than one application, service, or worker writes it. A purpose that only says read is not a write. Missing data.ownership is a separate warning.",
  },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { alternative, graph } = context;

    for (const comp of alternative.components) {
      if (!STATEFUL_TYPES.has(comp.type)) continue;

      if (!comp.data?.ownership) {
        findings.push({
          id: `finding-${comp.id}-missing-ownership`,
          testId: "STRUC-002",
          category: "structure",
          status: "warning",
          severity: "warning",
          title: `Datastore "${comp.id}" lacks declared domain ownership`,
          summary: `Stateful component "${comp.id}" (${comp.type}) does not declare data.ownership.`,
          evidence: [{ type: "component", id: comp.id, details: `Component type: ${comp.type}` }],
          affectedComponents: [comp.id],
          suggestedActions: [
            `Set data.ownership on "${comp.id}" to the domain that owns the schema.`,
          ],
          learningConcept: "Bounded Contexts & Data Ownership",
        });
      }

      const writers = graph
        .getAllEdges()
        .filter((e) => e.to === comp.id && !isReadOnlyPurpose(e.purpose))
        .map((e) => graph.getNode(e.from))
        .filter((n) => n?.kind === "component" && n.componentType && WRITER_TYPES.has(n.componentType));

      if (writers.length > 1) {
        const serviceIds = writers.map((n) => n!.id);
        findings.push({
          id: `finding-${comp.id}-shared-database`,
          testId: "STRUC-002",
          category: "structure",
          status: "warning",
          severity: "warning",
          title: `Shared database anti-pattern on "${comp.id}"`,
          summary: `Multiple writers (${serviceIds.join(", ")}) connect directly to "${comp.id}".`,
          evidence: [{ type: "component", id: comp.id, details: `Writers: ${serviceIds.join(", ")}` }],
          affectedComponents: [comp.id, ...serviceIds],
          suggestedActions: [
            `Encapsulate writes to "${comp.id}" behind one service.`,
            `Mark read-only edges with a purpose that says read and does not say write.`,
          ],
          learningConcept: "Shared Database Anti-Pattern",
        });
      }
    }

    return findings;
  },
};
