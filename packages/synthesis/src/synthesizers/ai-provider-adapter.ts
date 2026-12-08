import { SystemDesignBrief } from "../types.js";
import { synthesizeHeuristicAlternatives } from "./heuristic-synthesizer.js";
import { parseArchSpecText, validateArchSpec } from "@archbench/archspec";

export interface AIProviderConfig {
  provider?: "gemini" | "openai" | "anthropic" | "ollama" | "auto";
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export function detectAvailableAIProvider(): AIProviderConfig | null {
  if (process.env.GEMINI_API_KEY) {
    return {
      provider: "gemini",
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || "gemini-1.5-pro-latest",
    };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return {
      provider: "anthropic",
      apiKey: process.env.ANTHROPIC_API_KEY,
      model: process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-20241022",
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      provider: "openai",
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || "gpt-4o",
    };
  }
  if (process.env.OLLAMA_HOST) {
    return {
      provider: "ollama",
      baseUrl: process.env.OLLAMA_HOST,
      model: process.env.OLLAMA_MODEL || "llama3.1",
    };
  }
  return null;
}

const SYSTEM_PROMPT = `You are a Principal Cloud & Systems Architect generating formal ArchSpec v0.1 YAML architectures.
Given a system design brief, you must synthesize 3 contrasting architectural alternatives:
1. Lean Minimal / Modular Monolith
2. Event-Driven Sagas / Decoupled Microservices
3. High-Throughput Distributed / Partitioned Streaming

Each alternative must declare:
- id, name, description
- components (id, name, type, technology, responsibility, requirements, deployment)
- connections (id, from, to, protocol, transport, purpose)
- decisions (ADRs)

Output ONLY pure, valid YAML matching the ArchSpec v0.1 schema. Do not enclose in markdown backticks or conversational filler.`;

const AI_TIMEOUT_MS = 20_000;

function scrubPrompt(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "[REDACTED]")
    .replace(/\bAKIA[0-9A-Z]+\b/g, "[REDACTED]")
    .replace(/(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/\S+/gi, "[REDACTED]")
    .replace(/(?:^|[\s"'`])(?:\/[A-Za-z0-9._-]+){2,}/g, " [REDACTED_PATH]")
    .replace(/\b[A-Za-z]:\\[^\s"'`]+/g, "[REDACTED_PATH]");
}

function ollamaHostAllowed(baseUrl: string): boolean {
  let hostname = "";
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") return true;
  const configured = process.env.OLLAMA_HOST;
  if (!configured) return false;
  try {
    return new URL(configured).hostname.toLowerCase() === hostname;
  } catch {
    return configured.toLowerCase().includes(hostname);
  }
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeWithAIOrFallback(
  brief: SystemDesignBrief,
  customConfig?: AIProviderConfig
): Promise<{
  source: "ai" | "heuristic";
  provider?: string;
  aiError?: string;
  normalized: any;
  alternatives: any[];
  rawYaml?: string;
}> {
  const config = customConfig || detectAvailableAIProvider();

  if (!config || !config.provider) {
    // Zero-network fallback (ADR-010)
    const heuristic = synthesizeHeuristicAlternatives(brief);
    return {
      source: "heuristic",
      normalized: heuristic.normalized,
      alternatives: heuristic.alternatives,
    };
  }

  try {
    const userPrompt = scrubPrompt(`System Design Brief:
Name: ${brief.name}
Description: ${brief.description}
Domain: ${brief.domain}
Scale Targets:
  Peak RPS: ${brief.scaleTargets.peakRps}
  P99 Latency: ${brief.scaleTargets.p99LatencyMs}ms
  Availability: ${brief.scaleTargets.availabilityPercent}%
Functional Requirements:
${brief.functionalRequirements.map((r, i) => `  ${i + 1}. ${r}`).join("\n")}
Constraints:
  Budget: \$${brief.constraints.budgetMonthlyUsd || 1500}/mo
  Team Size: ${brief.constraints.teamSize || 6} engineers
  Preferred Languages: ${brief.constraints.preferredLanguages?.join(", ") || "Go, TypeScript"}
  Cloud: ${brief.constraints.cloudProvider || "agnostic"}

Synthesize 3 contrasting alternatives formatted in ArchSpec v0.1 YAML.`);

    let generatedText = "";

    if (config.provider === "gemini") {
      const model = encodeURIComponent(config.model || "gemini-1.5-pro-latest");
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": config.apiKey || "",
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${SYSTEM_PROMPT}\n\n${userPrompt}` }] }],
            generationConfig: { temperature: 0.2 },
          }),
        }
      );
      if (!res.ok) throw new Error(`Gemini request failed (${res.status})`);
      const json: any = await res.json();
      generatedText = json.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } else if (config.provider === "openai") {
      const res = await fetchWithTimeout("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model || "gpt-4o",
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.2,
        }),
      });
      if (!res.ok) throw new Error(`OpenAI request failed (${res.status})`);
      const json: any = await res.json();
      generatedText = json.choices?.[0]?.message?.content || "";
    } else if (config.provider === "anthropic") {
      const res = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": config.apiKey || "",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.model || "claude-3-5-sonnet-20241022",
          max_tokens: 4096,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: userPrompt }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic request failed (${res.status})`);
      const json: any = await res.json();
      generatedText = (json.content || [])
        .map((part: { text?: string }) => part.text || "")
        .join("");
    } else if (config.provider === "ollama") {
      const baseUrl = (config.baseUrl || process.env.OLLAMA_HOST || "").replace(/\/$/, "");
      if (!ollamaHostAllowed(baseUrl)) {
        throw new Error("Ollama host must be loopback or the configured OLLAMA_HOST.");
      }
      const res = await fetchWithTimeout(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model || "llama3.1",
          stream: false,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama request failed (${res.status})`);
      const json: any = await res.json();
      generatedText = json.message?.content || "";
    }

    // Strip markdown code fences if present
    const cleanedYaml = generatedText
      .replace(/^```yaml\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();

    if (cleanedYaml) {
      const parsed = parseArchSpecText<any>(cleanedYaml);
      const validation = validateArchSpec(parsed.data);
      if (validation.valid && parsed.data.architecture?.alternatives?.length) {
        return {
          source: "ai",
          provider: config.provider,
          normalized: {
            requirements: parsed.data.system?.requirements || [],
            assumptions: parsed.data.system?.assumptions || [],
            constraints: parsed.data.system?.constraints || [],
          },
          alternatives: parsed.data.architecture.alternatives,
          rawYaml: cleanedYaml,
        };
      }
    }
  } catch (err) {
    const heuristic = synthesizeHeuristicAlternatives(brief);
    return {
      source: "heuristic",
      provider: config?.provider,
      aiError: err instanceof Error ? err.message : String(err),
      normalized: heuristic.normalized,
      alternatives: heuristic.alternatives,
    };
  }

  const heuristic = synthesizeHeuristicAlternatives(brief);
  return {
    source: "heuristic",
    provider: config?.provider,
    aiError: "The provider returned no schema-valid architecture.",
    normalized: heuristic.normalized,
    alternatives: heuristic.alternatives,
  };
}
