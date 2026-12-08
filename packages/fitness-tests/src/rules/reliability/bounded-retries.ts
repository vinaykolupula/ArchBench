import { FitnessTest, ArchitectureFinding } from "../../types.js";

interface RetryShape {
  max_attempts?: number;
  backoff?: string;
  jitter?: boolean;
}

export const boundedRetriesTest: FitnessTest = {
  id: "REL-001",
  version: "1.1",
  title: "Bounded Retries and Retry Storm Prevention",
  category: "reliability",
  description:
    "Requires synchronous component calls to declare a bounded retry policy with backoff, and jitter when backoff is exponential.",
  contract: {
    severity: "critical when max_attempts is missing or below 1; otherwise warning",
    invariant: "A synchronous connection between two components with no retry policy is a warning. max_attempts missing or below 1 is critical. max_attempts above 10, a missing backoff, and exponential backoff without jitter are warnings.",
  },
  evaluate(context): ArchitectureFinding[] {
    const findings: ArchitectureFinding[] = [];
    const { alternative } = context;
    const componentIds = new Set(alternative.components.map((c) => c.id));

    for (const comp of alternative.components) {
      if (comp.behavior?.retry_policy) {
        findings.push(
          ...inspectRetry(comp.id, "component", comp.behavior.retry_policy, `${comp.id}`)
        );
      }
    }

    for (const conn of alternative.connections) {
      const bothComponents = componentIds.has(conn.from) && componentIds.has(conn.to);
      if (conn.protocol === "synchronous" && bothComponents && !conn.retry_policy) {
        findings.push({
          id: `finding-${conn.id}-missing-retry`,
          testId: "REL-001",
          category: "reliability",
          status: "warning",
          severity: "warning",
          title: `Connection "${conn.id}" has no retry policy`,
          summary: `Synchronous connection "${conn.id}" (${conn.from} -> ${conn.to}) crosses a component boundary without a retry policy.`,
          evidence: [{ type: "connection", id: conn.id, details: `${conn.from} -> ${conn.to}` }],
          suggestedActions: [
            `Set retry_policy.max_attempts to 3 with exponential backoff and jitter on "${conn.id}".`,
          ],
          learningConcept: "Retry Storms & Cascading Failures",
        });
        continue;
      }
      if (conn.retry_policy) {
        findings.push(...inspectRetry(conn.id, "connection", conn.retry_policy, `${conn.from} -> ${conn.to}`));
      }
    }

    return findings;
  },
};

function inspectRetry(
  id: string,
  kind: "component" | "connection",
  retry: RetryShape,
  detail: string
): ArchitectureFinding[] {
  const findings: ArchitectureFinding[] = [];
  const label = kind === "component" ? "Component" : "Connection";

  if (!retry.max_attempts || retry.max_attempts < 1) {
    findings.push({
      id: `finding-${id}-unbounded-retries`,
      testId: "REL-001",
      category: "reliability",
      status: "fail",
      severity: "critical",
      title: `${label} "${id}" has unbounded retry policy`,
      summary: `${label} "${id}" has a retry policy without a positive max_attempts limit. Unbounded retries amplify failures into retry storms.`,
      evidence: [{ type: kind, id, details: `max_attempts: ${retry.max_attempts}` }],
      affectedComponents: kind === "component" ? [id] : undefined,
      suggestedActions: [`Set max_attempts between 1 and 5 on "${id}".`],
      learningConcept: "Retry Storms & Cascading Failures",
    });
  } else if (retry.max_attempts > 10) {
    findings.push({
      id: `finding-${id}-excessive-retries`,
      testId: "REL-001",
      category: "reliability",
      status: "warning",
      severity: "warning",
      title: `${label} "${id}" specifies high retry attempts (${retry.max_attempts})`,
      summary: `Retrying up to ${retry.max_attempts} times increases latency and downstream load during partial outages.`,
      evidence: [{ type: kind, id, details: detail }],
      affectedComponents: kind === "component" ? [id] : undefined,
      suggestedActions: [`Reduce max_attempts on "${id}" to 5 or fewer and quarantine exhausted work.`],
      learningConcept: "Graceful Degradation",
    });
  }

  if (!retry.backoff) {
    findings.push({
      id: `finding-${id}-missing-backoff`,
      testId: "REL-001",
      category: "reliability",
      status: "warning",
      severity: "warning",
      title: `${label} "${id}" retry policy has no backoff`,
      summary: `${label} "${id}" declares retries without a backoff strategy.`,
      evidence: [{ type: kind, id, details: detail }],
      suggestedActions: [`Set backoff to exponential and enable jitter on "${id}".`],
      learningConcept: "Retry Storms & Cascading Failures",
    });
  } else if (retry.backoff === "exponential" && retry.jitter !== true) {
    findings.push({
      id: `finding-${id}-missing-jitter`,
      testId: "REL-001",
      category: "reliability",
      status: "warning",
      severity: "warning",
      title: `${label} "${id}" exponential backoff has no jitter`,
      summary: `${label} "${id}" uses exponential backoff without jitter, so clients retry in lockstep.`,
      evidence: [{ type: kind, id, details: detail }],
      suggestedActions: [`Set jitter: true on the exponential retry policy for "${id}".`],
      learningConcept: "Retry Storms & Cascading Failures",
    });
  }

  return findings;
}
