import { FitnessTest, ArchitectureFinding } from "../../types.js";

export const unmappedRequirementsTest: FitnessTest = {
  id: "REQ-COV-001",
  version: "1.0",
  title: "Unmapped Architecture Requirements",
  category: "requirement_coverage",
    description: "Ensures every must or should requirement is mapped to a component. A decision-only reference is a warning.",
    contract: {
      severity: "error for an unmapped must; warning for a decision-only must or an unmapped should",
      invariant: "A must requirement is covered only when a component lists it. A decision-only reference is a warning, not coverage.",
    },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { spec, alternative } = context;

    // Collect all mapped requirements from components and decisions
    const componentMapped = new Set<string>();
    for (const comp of alternative.components) {
      for (const reqId of comp.requirements || []) componentMapped.add(reqId);
    }
    const decisionOnly = new Set<string>();
    for (const dec of alternative.decisions || []) {
      for (const reqId of dec.requirements || []) {
        if (!componentMapped.has(reqId)) decisionOnly.add(reqId);
      }
    }

    const allRequirements = spec.system.requirements || [];
    for (const req of allRequirements) {
      if (componentMapped.has(req.id)) continue;
      const decisionReferenced = decisionOnly.has(req.id);
      const isMust = req.priority === "must";
      if (!decisionReferenced && !isMust && req.priority !== "should") continue;
      const severity = decisionReferenced || !isMust ? "warning" : "error";
        findings.push({
          id: `finding-${req.id}-unmapped`,
          testId: "REQ-COV-001",
          category: "requirement_coverage",
          status: severity === "error" ? "fail" : "warning",
          severity,
          title: decisionReferenced
            ? `Requirement "${req.id}" is referenced only by a decision`
            : `Requirement "${req.id}" is not mapped to any component`,
          summary: decisionReferenced
            ? `Requirement "${req.id}" is listed on a decision but not on a component in alternative "${alternative.id}".`
            : `Requirement "${req.id}" (${req.priority.toUpperCase()}: "${req.statement}") has no owning component in alternative "${alternative.id}".`,
          evidence: [
            {
              type: "requirement",
              id: req.id,
              details: `Category: ${req.category}, Priority: ${req.priority}`,
            },
          ],
          relatedRequirements: [req.id],
          suggestedActions: [
            `Add "${req.id}" to the requirements list of the component that services it. A decision does not count as coverage.`,
          ],
          learningConcept: "Requirement Traceability",
        });
    }

    return findings;
  },
};

