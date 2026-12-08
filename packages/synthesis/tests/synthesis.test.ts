import { describe, it, expect } from "vitest";
import {
  SYSTEM_DESIGN_PRESETS,
  normalizeBrief,
  synthesizeHeuristicAlternatives,
  benchmarkSynthesizedAlternatives,
  synthesizeAndBenchmarkArchitecture,
  validateArchSpec,
} from "../src/index.js";

describe("@archbench/synthesis", () => {
  it("provides 6 high-fidelity system design presets", () => {
    expect(SYSTEM_DESIGN_PRESETS.length).toBe(6);
    const ids = SYSTEM_DESIGN_PRESETS.map((p) => p.id);
    expect(ids).toContain("uber-ride-dispatch");
    expect(ids).toContain("figma-collaborative-canvas");
    expect(ids).toContain("robinhood-financial-ledger");
    expect(ids).toContain("netflix-video-pipeline");
    expect(ids).toContain("iot-telemetry-ingestion");
    expect(ids).toContain("enterprise-rag-search");
  });

  it("normalizes system design briefs into formal ArchSpec requirements", () => {
    const preset = SYSTEM_DESIGN_PRESETS[0];
    const normalized = normalizeBrief(preset.brief);

    expect(normalized.requirements.length).toBeGreaterThan(3);
    const availReq = normalized.requirements.find((r) => r.id === "NFR-AVAIL-001");
    expect(availReq).toBeDefined();
    expect(availReq?.category).toBe("availability");

    const latencyReq = normalized.requirements.find((r) => r.id === "NFR-LATENCY-001");
    expect(latencyReq).toBeDefined();
    expect(latencyReq?.category).toBe("latency");
  });

  it("synthesizes 3 contrasting candidate architectures with valid schemas", () => {
    const preset = SYSTEM_DESIGN_PRESETS[0];
    const { normalized, alternatives } = synthesizeHeuristicAlternatives(preset.brief);

    expect(alternatives.length).toBe(3);
    expect(alternatives[0].id).toBe("lean-modular-monolith");
    expect(alternatives[1].id).toBe("event-driven-sagas");
    expect(alternatives[2].id).toBe("distributed-partitioned-cluster");

    for (const alt of alternatives) {
      expect(alt.components.length).toBeGreaterThan(0);
      expect(alt.connections.length).toBeGreaterThan(0);
      expect(alt.decisions.length).toBeGreaterThan(0);
    }
  });

  it("benchmarks synthesized alternatives and produces an architectural verdict", async () => {
    const preset = SYSTEM_DESIGN_PRESETS[0]; // Uber Ride Dispatch
    const result = await synthesizeAndBenchmarkArchitecture(preset.brief);

    expect(result.alternatives.length).toBe(3);
    expect(result.verdict).toBeDefined();
    expect(result.verdict.recommendedAlternativeId).toBeTruthy();
    expect(result.verdict.evolutionTriggers.length).toBeGreaterThanOrEqual(3);

    // Verify metrics exist and synthesized alternatives pass fitness checks
    for (const alt of result.alternatives) {
      expect(alt.metrics.healthScore).toBeGreaterThan(0);
      expect(alt.metrics.status).not.toBe("failed");
      expect(typeof alt.metrics.singlePointsOfFailureCount).toBe("number");
      if (alt.metrics.maxThroughputRps) {
        expect(alt.metrics.maxThroughputRps.metricSource).toBe("scenario");
        expect(alt.metrics.maxThroughputRps.value).toBeGreaterThan(0);
      }
      expect(alt.metrics.latencySurgeP99Ms).toBeUndefined();
      expect(alt.metrics.estimatedMonthlyCostUsd).toBeUndefined();
    }

    // Verify full ArchSpec passes validation
    const validation = validateArchSpec(result.fullArchSpec);
    if (!validation.valid) {
      console.error("VALIDATION ERRORS:", JSON.stringify(validation.errors, null, 2));
    }
    expect(validation.valid).toBe(true);
    expect(validation.errors).toHaveLength(0);
  });

  it("produces schema-valid passing architectures across all 6 system design presets", async () => {
    for (const preset of SYSTEM_DESIGN_PRESETS) {
      const result = await synthesizeAndBenchmarkArchitecture(preset.brief);
      const validation = validateArchSpec(result.fullArchSpec);
      expect(validation.valid).toBe(true);
      for (const alt of result.alternatives) {
        expect(alt.metrics.healthScore).toBeGreaterThan(0);
        expect(alt.metrics.status).not.toBe("failed");
        expect(["lean-modular-monolith", "event-driven-sagas", "distributed-partitioned-cluster"]).toContain(alt.id);
      }
    }
  });

  it("recommends event-driven sagas for the Figma brief and does not pick the cluster from a 15ms p99 alone", async () => {
    const figma = SYSTEM_DESIGN_PRESETS.find((p) => p.id === "figma-collaborative-canvas");
    expect(figma).toBeDefined();
    const figmaResult = await synthesizeAndBenchmarkArchitecture(figma!.brief);
    expect(figmaResult.verdict.error).toBeUndefined();
    expect(figmaResult.verdict.recommendedAlternativeId).toBe("event-driven-sagas");

    const lowRps = {
      ...figma!.brief,
      name: "Low RPS tight latency",
      scaleTargets: {
        ...figma!.brief.scaleTargets,
        peakRps: 800,
        p99LatencyMs: 15,
        availabilityPercent: 99.9,
      },
      constraints: {
        ...figma!.brief.constraints,
        budgetMonthlyUsd: 4000,
        teamSize: 8,
      },
    };
    const lowResult = await synthesizeAndBenchmarkArchitecture(lowRps);
    expect(lowResult.verdict.recommendedAlternativeId).not.toBe("distributed-partitioned-cluster");
  });

  it("gives the canvas, ledger, and video briefs different component sets", () => {
    const canvas = SYSTEM_DESIGN_PRESETS.find((p) => p.id === "figma-collaborative-canvas")!;
    const canvasSagas = synthesizeHeuristicAlternatives(canvas.brief).alternatives.find(
      (alt) => alt.id === "event-driven-sagas"
    )!;
    expect(canvasSagas.components.some((c: { type: string }) => c.type === "document_database")).toBe(true);
    expect(canvasSagas.components.some((c: { type: string }) => c.type === "object_storage")).toBe(true);

    const ledger = SYSTEM_DESIGN_PRESETS.find((p) => p.id === "robinhood-financial-ledger")!;
    const ledgerNames = synthesizeHeuristicAlternatives(ledger.brief).alternatives.flatMap((alt) =>
      alt.components.map((c: { name?: string }) => c.name || "")
    );
    expect(ledgerNames.some((name) => name.includes("Single-Writer Journal"))).toBe(true);

    const video = SYSTEM_DESIGN_PRESETS.find((p) => p.id === "netflix-video-pipeline")!;
    for (const alt of synthesizeHeuristicAlternatives(video.brief).alternatives) {
      expect(alt.components.some((c: { type: string }) => c.type === "object_storage")).toBe(true);
    }
  });
});
