import * as fs from "node:fs";
import * as path from "node:path";
import {
  ArchSpec,
  ArchitectureAlternative,
} from "@archbench/archspec";
import { ArchitectureGraph } from "@archbench/graph-engine";
import { evaluateArchitecture } from "@archbench/archeval";
import { runScenario, ScenarioDefinition } from "@archbench/scenario-engine";
import yaml from "yaml";
import {
  SystemDesignBrief,
  CandidateBenchmarkMetrics,
  SourcedMetric,
  SynthesizedAlternative,
  ArchitecturalVerdict,
  SynthesisResult,
} from "../types.js";

const SCENARIO_METRIC_FIELDS: Record<string, keyof Pick<
  CandidateBenchmarkMetrics,
  "maxThroughputRps" | "latencySurgeP99Ms" | "queueDrainSeconds" | "estimatedMonthlyCostUsd"
>> = {
  surge_rps: "maxThroughputRps",
  spiked_arrival_rate: "maxThroughputRps",
  drain_time_seconds: "queueDrainSeconds",
  drain_duration_seconds: "queueDrainSeconds",
  recovery_duration_seconds: "queueDrainSeconds",
  recovery_time_seconds: "queueDrainSeconds",
};

let cachedScenarios: ScenarioDefinition[] | undefined;

function loadScenarioPacks(): ScenarioDefinition[] {
  if (cachedScenarios) return cachedScenarios;
  const roots = [
    path.join(process.cwd(), "packs/scenarios"),
    path.resolve(process.cwd(), "../../packs/scenarios"),
  ];
  const files: string[] = [];
  for (const root of roots) collectYaml(root, files);
  const scenarios: ScenarioDefinition[] = [];
  for (const file of files) {
    try {
      const parsed = yaml.parse(fs.readFileSync(file, "utf8"));
      if (isScenario(parsed)) scenarios.push(parsed);
    } catch {
      // A pack that does not parse is skipped. Metrics stay unset.
    }
  }
  cachedScenarios = scenarios;
  return scenarios;
}

function collectYaml(dir: string, out: string[]) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectYaml(full, out);
    else if (/\.ya?ml$/i.test(entry.name)) out.push(full);
  }
}

function isScenario(value: unknown): value is ScenarioDefinition {
  if (!value || typeof value !== "object") return false;
  const row = value as ScenarioDefinition;
  return typeof row.id === "string" && Array.isArray(row.assertions) && !!row.simulation;
}

function scenarioField(key: string) {
  if (SCENARIO_METRIC_FIELDS[key]) return SCENARIO_METRIC_FIELDS[key];
  if (/p99|latency/i.test(key)) return "latencySurgeP99Ms" as const;
  if (/monthly.?cost|cost_usd/i.test(key)) return "estimatedMonthlyCostUsd" as const;
  return undefined;
}

function metricsFromScenarios(
  spec: ArchSpec,
  alternative: ArchitectureAlternative,
  graph: ArchitectureGraph
): Pick<
  CandidateBenchmarkMetrics,
  "maxThroughputRps" | "latencySurgeP99Ms" | "queueDrainSeconds" | "estimatedMonthlyCostUsd"
> {
  const sourced: Partial<Record<string, SourcedMetric>> = {};
  for (const scenario of loadScenarioPacks()) {
    let run;
    try {
      run = runScenario(scenario, spec, alternative, graph);
    } catch {
      continue;
    }
    if (run.status === "not_applicable") continue;
    for (const [key, value] of Object.entries(run.computedMetrics)) {
      const field = scenarioField(key);
      if (!field || sourced[field]) continue;
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      sourced[field] = { value: Math.round(value), metricSource: "scenario" };
    }
  }
  return sourced;
}

function cognitiveLoad(deployableCount: number): CandidateBenchmarkMetrics["cognitiveComplexity"] {
  if (deployableCount <= 2) return "Low";
  if (deployableCount <= 5) return "Moderate";
  if (deployableCount <= 8) return "High";
  return "Extreme";
}

function calculateAlternativeMetrics(
  alt: ArchitectureAlternative,
  graph: ArchitectureGraph,
  spec: ArchSpec,
  healthScore: number,
  evaluationStatus: "passed" | "warning" | "failed"
): CandidateBenchmarkMetrics {
  const spofCount = graph.findSinglePointsOfFailure().length;

  let deployableCount = 0;
  let statefulStoreCount = 0;
  for (const comp of alt.components) {
    const type = comp.type || "service";
    if (type === "service" || type === "background_worker" || type === "api_gateway" || type === "application") {
      deployableCount++;
    } else if (
      type === "relational_database" ||
      type === "document_database" ||
      type === "key_value_store" ||
      type === "cache" ||
      type === "object_storage" ||
      type === "search_engine" ||
      type === "message_queue" ||
      type === "event_stream"
    ) {
      statefulStoreCount++;
    }
  }

  const status: "passed" | "risks" | "failed" =
    evaluationStatus === "passed" ? "passed" : evaluationStatus === "warning" ? "risks" : "failed";

  return {
    healthScore,
    status,
    ...metricsFromScenarios(spec, alt, graph),
    singlePointsOfFailureCount: spofCount,
    componentCount: alt.components.length,
    deployableCount,
    statefulStoreCount,
    cognitiveComplexity: cognitiveLoad(deployableCount),
  };
}

function synthesizeVerdict(
  brief: SystemDesignBrief,
  alternatives: SynthesizedAlternative[]
): ArchitecturalVerdict {
  const peakRps = brief.scaleTargets.peakRps;
  const budget = brief.constraints.budgetMonthlyUsd || 2500;
  const teamSize = brief.constraints.teamSize || 6;
  const avail = brief.scaleTargets.availabilityPercent;

  let recommendedId = "event-driven-sagas";
  let title = "Event-Driven Sagas (Recommended Default)";
  let justification =
    "Optimal balance between horizontal scale, fault isolation, and cognitive load. The transactional outbox pattern guarantees zero dual-write loss while keeping latency low during traffic surges.";

  if (peakRps <= 2500 && (budget < 800 || teamSize <= 4)) {
    recommendedId = "lean-modular-monolith";
    title = "Lean Modular Monolith (Budget & Team Optimized)";
    justification = `Given team size (${teamSize} engineers) and initial target traffic (${peakRps.toLocaleString()} RPS), a distributed architecture introduces unnecessary cognitive and operational overhead. The modular monolith with read caching minimizes MTTR and operational costs.`;
  } else if (peakRps >= 15000 || avail >= 99.99) {
    recommendedId = "distributed-partitioned-cluster";
    title = "Distributed Partitioned Cluster (Extreme Scale & Ultra-Low Latency)";
    justification = `With ${peakRps.toLocaleString()} RPS peak throughput and high availability (${avail}%), asynchronous CQRS with partitioned Kafka streams and memory-optimized read replicas is required to prevent database write lock saturation.`;
  }

  const alt = alternatives.find((a) => a.id === recommendedId);
  if (!alt) {
    const error = `Chosen alternative "${recommendedId}" is not in the synthesized set.`;
    return {
      recommendedAlternativeId: recommendedId,
      recommendationTitle: "Recommendation unavailable",
      justification: error,
      keyTradeOffs: [],
      evolutionTriggers: [],
      error,
    };
  }

  const throughput = alt.metrics.maxThroughputRps?.value;
  const latency = alt.metrics.latencySurgeP99Ms?.value;
  const cost = alt.metrics.estimatedMonthlyCostUsd?.value;

  return {
    recommendedAlternativeId: alt.id,
    recommendationTitle: title,
    justification,
    keyTradeOffs: [
      throughput != null
        ? `Write-path durability vs ingest latency: the scenario pack projects ${throughput.toLocaleString()} RPS for this topology.`
        : "Write-path durability vs ingest latency: no scenario pack defines a throughput expression for this topology.",
      `Team velocity vs operational surface: ${alt.metrics.deployableCount} independent deployables${
        cost != null ? ` with $${cost.toLocaleString()}/mo from a scenario cost expression` : ""
      }.`,
      latency != null
        ? `Consistency boundary: the scenario pack projects ${latency}ms surge p99 under its inputs.`
        : "Consistency boundary: no scenario pack defines a surge p99 for this topology.",
    ],
    evolutionTriggers: [
      {
        metric: "Peak Ingestion Throughput",
        threshold: `> ${Math.round((throughput ?? brief.scaleTargets.peakRps) * 0.85).toLocaleString()} RPS sustained`,
        action: "Partition write-path ingress into autonomous regional Kafka broker partitions.",
      },
      {
        metric: "P99 Read Query Latency",
        threshold: `> ${Math.round(brief.scaleTargets.p99LatencyMs * 1.5)}ms for > 5 consecutive minutes`,
        action: "Add distributed Redis read replica sharding or switch to ScyllaDB denormalized views.",
      },
      {
        metric: "Engineering Team Growth",
        threshold: "> 12 active backend contributors",
        action: "Decompose internal domain modules into dedicated microservices with autonomous CI/CD pipelines.",
      },
    ],
  };
}

export function benchmarkSynthesizedAlternatives(
  brief: SystemDesignBrief,
  normalized: { requirements: any[]; assumptions: any[]; constraints: any[] },
  rawAlternatives: ArchitectureAlternative[]
): SynthesisResult {
  const projectName = brief.name.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/-+/g, "-");

  const fullArchSpec: ArchSpec = {
    archbench: {
      spec_version: "0.1",
      project: projectName,
      description: brief.description,
      authors: ["ArchBench Dynamic Synthesis Engine"],
    },
    system: {
      context: {
        users: [
          {
            id: "client-user",
            name: `${brief.name} Clients`,
            description: `End users and web/mobile apps interacting with ${brief.name}.`,
          },
        ],
        external_systems: [
          {
            id: "external-gateway",
            name: "Cloud Edge & External Services",
            category: "external_provider",
            description: "Upstream CDN, identity providers, and third-party APIs.",
          },
        ],
      },
      requirements: normalized.requirements,
      constraints: normalized.constraints,
      assumptions: normalized.assumptions,
    },
    architecture: {
      alternatives: rawAlternatives,
    },
  };

  const graphs = new Map<string, ArchitectureGraph>();
  for (const alt of rawAlternatives) {
    const graph = new ArchitectureGraph(alt, fullArchSpec.system?.context);
    graphs.set(alt.id, graph);
  }

  // Run ArchEval evaluation across all alternatives
  const evaluation = evaluateArchitecture(fullArchSpec, fullArchSpec, graphs);

  const alternatives: SynthesizedAlternative[] = rawAlternatives.map((alt) => {
    const graph = graphs.get(alt.id)!;
    const evalResult = evaluation.alternatives[alt.id];
    const score = evalResult?.score ?? 0;
    const evaluationStatus = evalResult?.status ?? "failed";
    const metrics = calculateAlternativeMetrics(
      alt,
      graph,
      fullArchSpec,
      score,
      evaluationStatus
    );

    let archetype: SynthesizedAlternative["archetype"] = "event_driven_sagas";
    if (alt.id.includes("monolith")) archetype = "modular_monolith";
    else if (alt.id.includes("partition") || alt.id.includes("cluster"))
      archetype = "distributed_microservices";

    return {
      id: alt.id,
      name: alt.name,
      archetype,
      description: alt.description || "",
      keyDecisions: (alt.decisions || []).map((d) => d.title),
      specAlternative: alt,
      metrics,
    };
  });

  const verdict = synthesizeVerdict(brief, alternatives);
  const fullArchSpecYaml = yaml.stringify(fullArchSpec);

  return {
    brief,
    normalizedRequirements: normalized.requirements,
    assumptions: normalized.assumptions,
    alternatives,
    verdict,
    fullArchSpecYaml,
    fullArchSpec,
  };
}
