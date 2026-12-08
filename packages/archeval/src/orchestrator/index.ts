import { ArchSpec, ArchitectureAlternative } from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";
import { ArchitectureFinding, runFitnessTests, RunFitnessOptions } from "@archbench/fitness-tests";
import { analyzeJustEnough } from "../just-enough/index.js";
import {
  EvaluationResult,
  AlternativeEvaluation,
  EvaluationStatus,
  EvaluationSummary,
  JustEnoughAssessment,
  RequirementCoverageSummary,
} from "../types.js";

export interface OrchestratorOptions extends RunFitnessOptions {
  profile?: string;
  alternativeId?: string;
  /** ISO timestamp override so tests can freeze the report clock. */
  evaluatedAt?: string;
}

const EMPTY_JUST_ENOUGH: JustEnoughAssessment = {
  complexityVector: {
    componentCount: 0,
    deployableCount: 0,
    networkBoundaryCount: 0,
    statefulStoreCount: 0,
    externalDependencyCount: 0,
  },
  componentJustifications: [],
  evolutionTriggers: [],
  summary: {
    justifiedCount: 0,
    conditionalCount: 0,
    prematureCount: 0,
    duplicativeCount: 0,
    unclearCount: 0,
  },
};

export function deriveEvaluationStatus(input: {
  criticalCount: number;
  errorCount: number;
  score: number;
}): EvaluationStatus {
  if (input.criticalCount > 0 || input.errorCount > 0 || input.score < 70) return "failed";
  if (input.score < 90) return "warning";
  return "passed";
}

function emptySummary(coverage: RequirementCoverageSummary): EvaluationSummary {
  return {
    score: 0,
    totalFindings: 0,
    criticalCount: 0,
    errorCount: 0,
    warningCount: 0,
    infoCount: 0,
    unknownCount: 0,
    requirementCoverage: coverage,
  };
}

function tallyFindings(findings: ArchitectureFinding[]): {
  criticalCount: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  unknownCount: number;
} {
  let criticalCount = 0;
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  let unknownCount = 0;

  for (const f of findings) {
    if (f.status === "unknown") {
      unknownCount++;
      continue;
    }
    if (f.severity === "critical") criticalCount++;
    else if (f.severity === "error") errorCount++;
    else if (f.severity === "warning") warningCount++;
    else if (f.severity === "info") infoCount++;
  }

  return { criticalCount, errorCount, warningCount, infoCount, unknownCount };
}

function structuralFindings(graph: ArchitectureGraph): ArchitectureFinding[] {
  const findings: ArchitectureFinding[] = [];

  for (const cycle of graph.findSynchronousCycles()) {
    const label = cycle.join(" -> ");
    findings.push({
      id: `finding-sync-cycle-${label}`,
      testId: "GRAPH-001",
      category: "structure",
      status: "fail",
      severity: "critical",
      title: `Synchronous cycle detected: ${label}`,
      summary: `Synchronous cycle detected: ${label} (temporal coupling deadlock risk).`,
      evidence: [{ type: "graph_path", id: label, details: "protocol: synchronous" }],
      affectedComponents: cycle,
      suggestedActions: [
        "Break the cycle by making one edge asynchronous, or collapse the participants into one deployable.",
      ],
      learningConcept: "Synchronous Cycles & Temporal Coupling",
    });
  }

  for (const node of graph.findOrphanedNodes()) {
    findings.push({
      id: `finding-orphan-${node.id}`,
      testId: "GRAPH-002",
      category: "structure",
      status: "warning",
      severity: "warning",
      title: `Orphaned component "${node.id}"`,
      summary: `Orphaned component "${node.id}" has no incoming or outgoing connections.`,
      evidence: [{ type: "component", id: node.id }],
      affectedComponents: [node.id],
      suggestedActions: [`Connect "${node.id}" to the components that use it, or remove it.`],
    });
  }

  return findings;
}

export function evaluateArchitecture(
  spec: ArchSpec,
  normalizedSpec: ArchSpec,
  graphs: Map<string, ArchitectureGraph>,
  options: OrchestratorOptions = {}
): EvaluationResult {
  const profile = options.profile || "core-hld-v1";
  const alternativesMap: Record<string, AlternativeEvaluation> = {};
  const errors: string[] = [];
  const evaluatedAt = options.evaluatedAt || new Date().toISOString();

  const altsToEvaluate = normalizedSpec.architecture.alternatives.filter((alt) => {
    if (options.alternativeId) return alt.id === options.alternativeId;
    return true;
  });

  if (options.alternativeId && altsToEvaluate.length === 0) {
    errors.push(`Alternative "${options.alternativeId}" was not found in the specification.`);
  }

  for (const alt of altsToEvaluate) {
    const graph = graphs.get(alt.id);
    const reqCoverage = calculateRequirementCoverage(spec, alt);

    if (!graph) {
      errors.push(`Alternative "${alt.id}" has no architecture graph.`);
      const summary = emptySummary(reqCoverage);
      summary.score = 0;
      alternativesMap[alt.id] = {
        alternativeId: alt.id,
        alternativeName: alt.name,
        status: "failed",
        passed: false,
        score: 0,
        summary,
        findings: [],
        justEnough: EMPTY_JUST_ENOUGH,
      };
      continue;
    }

    const context = { spec, normalizedSpec, alternative: alt, graph };
    const findings = [...structuralFindings(graph), ...runFitnessTests(context, options)];
    const justEnough = analyzeJustEnough(spec, alt, graph);
    const counts = tallyFindings(findings);

    const rawScore =
      100 -
      counts.criticalCount * 25 -
      counts.errorCount * 15 -
      counts.warningCount * 5 -
      Math.round((100 - reqCoverage.percentage) * 0.25);
    const score = Math.max(0, Math.min(100, rawScore));
    const status = deriveEvaluationStatus({ ...counts, score });

    const summary: EvaluationSummary = {
      score,
      totalFindings: findings.length,
      ...counts,
      requirementCoverage: reqCoverage,
    };

    alternativesMap[alt.id] = {
      alternativeId: alt.id,
      alternativeName: alt.name,
      status,
      passed: status === "passed",
      score,
      summary,
      findings,
      justEnough,
    };
  }

  const statuses = Object.values(alternativesMap).map((alt) => alt.status);
  const status: EvaluationStatus =
    errors.length > 0 || statuses.length === 0 || statuses.some((s) => s === "failed")
      ? "failed"
      : statuses.some((s) => s === "warning")
        ? "warning"
        : "passed";

  return {
    metadata: {
      project: spec.archbench.project,
      specVersion: spec.archbench.spec_version,
      evaluatedAt,
      profile,
    },
    status,
    passed: status === "passed",
    errors,
    alternatives: alternativesMap,
  };
}

function calculateRequirementCoverage(
  spec: ArchSpec,
  alt: ArchitectureAlternative
): RequirementCoverageSummary {
  const allReqs = spec.system.requirements || [];
  const total = allReqs.length;

  const mappedReqIds = new Set<string>();
  for (const comp of alt.components) {
    for (const rId of comp.requirements || []) {
      mappedReqIds.add(rId);
    }
  }

  let unmappedMust = 0;
  let unmappedShould = 0;

  for (const r of allReqs) {
    if (!mappedReqIds.has(r.id)) {
      if (r.priority === "must") unmappedMust++;
      else if (r.priority === "should") unmappedShould++;
    }
  }

  const mapped = allReqs.filter((r) => mappedReqIds.has(r.id)).length;
  const percentage = total > 0 ? Math.round((mapped / total) * 100) : 100;

  return {
    total,
    mapped,
    unmappedMust,
    unmappedShould,
    percentage,
  };
}
