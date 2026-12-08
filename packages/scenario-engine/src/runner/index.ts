import { ArchSpec, ArchitectureAlternative } from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";
import {
  ScenarioDefinition,
  ScenarioRunResult,
  ScenarioRunOptions,
  AssertionResult,
  ScenarioPackResult,
} from "../types.js";
import { evaluateSafeExpression } from "../expressions/evaluator.js";

const ARRIVAL_RATE_INPUTS = [
  "arrival_rate",
  "arrival_rate_per_sec",
  "baseline_rps",
  "baseline_peak_rps",
];

const BLAST_RADIUS_HOPS = 50;

export function runScenario(
  scenario: ScenarioDefinition,
  spec: ArchSpec,
  alternative: ArchitectureAlternative,
  graph: ArchitectureGraph,
  options: ScenarioRunOptions = {}
): ScenarioRunResult {
  // 1. Check Preconditions
  if (scenario.preconditions?.required_components) {
    for (const reqType of scenario.preconditions.required_components) {
      const hasComponent = alternative.components.some((c) => c.type === reqType);
      if (!hasComponent) {
        return {
          scenarioId: scenario.id,
          scenarioName: scenario.name,
          category: scenario.category,
          level: scenario.level,
          status: "not_applicable",
          notApplicableReason: `Architecture lacks required component type "${reqType}".`,
          computedMetrics: {},
          assertions: [],
          blastRadiusNodes: [],
          learning: scenario.learning,
        };
      }
    }
  }

  // 2. Build Evaluation Context. Architecture-sourced inputs never fall back to a pack default.
  const inputs: Record<string, any> = {};
  const missingArchitectureInputs: string[] = [];
  for (const [key, def] of Object.entries(scenario.inputs || {})) {
    if (def.source === "architecture") {
      const declared = declaredArchitectureInput(alternative, key);
      if (declared === undefined) missingArchitectureInputs.push(key);
      else inputs[key] = declared;
      continue;
    }
    const workloadVal = alternative.workload?.[key];
    if (workloadVal !== undefined) inputs[key] = workloadVal;
    else if (def.default !== undefined) inputs[key] = def.default;
  }
  if (missingArchitectureInputs.length > 0) {
    return {
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      category: scenario.category,
      level: scenario.level,
      status: "not_applicable",
      notApplicableReason: `Architecture does not declare ${missingArchitectureInputs
        .map((key) => `workload.${key}`)
        .join(", ")}.`,
      computedMetrics: {},
      assertions: [],
      blastRadiusNodes: [],
      learning: scenario.learning,
    };
  }
  applySurgeMultiplier(inputs, scenario, options.surgeMultiplier);

  const contextObj: Record<string, any> = {
    inputs,
    workload: alternative.workload || {},
    objectives: alternative.objectives || {},
    system: spec.system || {},
    components: {},
    simulation: {},
  };

  for (const comp of alternative.components) {
    contextObj.components[comp.id] = comp;
  }

  // 3. Run Simulation Calculations
  const computedMetrics: Record<string, number | boolean | string> = {};
  const simulationErrors: string[] = [];
  for (const [key, expr] of Object.entries(scenario.simulation || {})) {
    try {
      const val = evaluateSafeExpression(expr, contextObj);
      if (typeof val === "number" && !Number.isFinite(val)) {
        throw new Error(`Simulation "${key}" produced a non-finite number`);
      }
      computedMetrics[key] = val;
      contextObj.simulation[key] = val;
    } catch (err: any) {
      simulationErrors.push(`${key}: ${err.message}`);
    }
  }
  const simulationError = simulationErrors.length > 0 ? simulationErrors.join("; ") : "";

  // 4. Evaluate Assertions
  const assertionResults: AssertionResult[] = [];
  let hasCriticalFail = false;
  let hasWarningFail = false;

  for (const assertion of scenario.assertions) {
    const sev = assertion.severity || "warning";
    let passed = false;
    let message = "";

    try {
      if (simulationError) {
        passed = false;
        message = `Simulation failed: ${simulationError}`;
      } else {
        const result = evaluateSafeExpression(assertion.condition, contextObj);
        passed = Boolean(result);
        message = passed
          ? `Assertion passed: ${assertion.description}`
          : `Assertion violated: ${assertion.description}`;
      }
    } catch (err: any) {
      passed = false;
      message = `Expression evaluation failed: ${err.message}`;
    }

    if (!passed) {
      if (sev === "critical" || sev === "error") hasCriticalFail = true;
      else if (sev === "warning") hasWarningFail = true;
    }

    assertionResults.push({
      id: assertion.id,
      description: assertion.description,
      passed,
      severity: sev,
      message,
    });
  }

  let status: "pass" | "fail" | "warning" = "pass";
  if (simulationError || hasCriticalFail) status = "fail";
  else if (hasWarningFail) status = "warning";

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    category: scenario.category,
    level: scenario.level,
    status,
    computedMetrics,
    assertions: assertionResults,
    blastRadiusNodes: blastRadius(graph, options.failureTarget),
    learning: scenario.learning,
  };
}

const ARCHITECTURE_INPUT_ALIASES: Record<string, string[]> = {
  baseline_rps: ["peak_requests_per_second", "peak_rps", "arrival_rate"],
  baseline_peak_rps: ["peak_requests_per_second", "peak_rps", "baseline_rps"],
  arrival_rate: ["peak_requests_per_second", "peak_rps", "baseline_rps"],
  arrival_rate_per_sec: ["peak_requests_per_second", "peak_rps", "arrival_rate", "baseline_rps"],
  buffer_capacity_messages: ["buffer_capacity", "queue_capacity_messages"],
  base_worker_capacity: ["consumer_rate", "consumer_rps"],
  normal_worker_rate_per_sec: ["consumer_rate", "consumer_rps"],
  degraded_worker_rate_per_sec: ["degraded_consumer_rate"],
  worker_processing_rate_after_outage: ["consumer_rate", "consumer_rps"],
};

function declaredArchitectureInput(alternative: ArchitectureAlternative, key: string): unknown {
  const workload = alternative.workload || {};
  if (workload[key] !== undefined) return workload[key];
  for (const alias of ARCHITECTURE_INPUT_ALIASES[key] || []) {
    if (workload[alias] !== undefined) return workload[alias];
  }
  return undefined;
}

function applySurgeMultiplier(
  inputs: Record<string, unknown>,
  scenario: ScenarioDefinition,
  surgeMultiplier: number | undefined
) {
  if (surgeMultiplier === undefined || !Number.isFinite(surgeMultiplier) || !scenario.inputs) return;
  if (scenario.inputs.surge_multiplier) {
    inputs.surge_multiplier = surgeMultiplier;
    return;
  }
  for (const key of ARRIVAL_RATE_INPUTS) {
    if (!scenario.inputs[key]) continue;
    const current = inputs[key];
    if (typeof current === "number" && Number.isFinite(current)) {
      inputs[key] = current * surgeMultiplier;
    }
  }
}

function blastRadius(graph: ArchitectureGraph, failureTarget: string | undefined): string[] {
  if (!failureTarget || !graph.getNode(failureTarget)) return [];
  return Array.from(graph.getReachableNodes(failureTarget, BLAST_RADIUS_HOPS));
}

export function runScenarioPack(
  packName: string,
  scenarios: ScenarioDefinition[],
  spec: ArchSpec,
  alternative: ArchitectureAlternative,
  graph: ArchitectureGraph,
  options: ScenarioRunOptions = {}
): ScenarioPackResult {
  const results: ScenarioRunResult[] = [];
  let passedCount = 0;
  let failedCount = 0;
  let warningCount = 0;
  let skippedCount = 0;

  for (const s of scenarios) {
    const res = runScenario(s, spec, alternative, graph, options);
    results.push(res);
    if (res.status === "pass") passedCount++;
    else if (res.status === "fail") failedCount++;
    else if (res.status === "warning") warningCount++;
    else if (res.status === "not_applicable") skippedCount++;
  }

  return {
    packName,
    totalScenarios: scenarios.length,
    passedCount,
    failedCount,
    warningCount,
    skippedCount,
    results,
  };
}
