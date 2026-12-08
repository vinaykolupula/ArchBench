# Architecture Fitness Tests & Finding Contracts

Architecture fitness tests are executable, deterministic checks evaluating whether a proposed system satisfies quality attributes, structural invariants, and reliability standards.

---

## 1. Fitness Rules Inventory

| Rule ID | Category | Title | Severity | Invariant Enforced |
| :--- | :--- | :--- | :--- | :--- |
| `REQ-COV-001` | requirement_coverage | Unmapped Architecture Requirements | error for an unmapped must; warning for a decision-only must or an unmapped should | A must requirement is covered only when a component lists it. A decision-only reference is a warning, not coverage. |
| `REQ-COV-002` | requirement_coverage | Unmeasurable Non-Functional Requirements | warning | Availability, latency, throughput, durability, consistency, scalability, security, privacy, and cost requirements need a numeric target. A missing target is a warning, not an unknown. |
| `STRUC-001` | structure | Deep Synchronous Dependency Chain | warning | A synchronous path from a user or API gateway to a datastore, cache, key-value store, or external system must not exceed 3 hops. |
| `STRUC-002` | structure | Stateful Resource Ownership and Isolation | warning | A shared store, including a cache, warns when more than one application, service, or worker writes it. A purpose that only says read is not a write. Missing data.ownership is a separate warning. |
| `SCAL-001` | scalability | Queue Overload & Capacity Balance | error when a queue has no consumer; warning when overload policy is missing | A message queue or event stream must declare an overload policy. A queue that is not a dead-letter queue must have a downstream consumer. |
| `REL-001` | reliability | Bounded Retries and Retry Storm Prevention | critical when max_attempts is missing or below 1; otherwise warning | A synchronous connection between two components with no retry policy is a warning. max_attempts missing or below 1 is critical. max_attempts above 10, a missing backoff, and exponential backoff without jitter are warnings. |
| `REL-002` | reliability | At-Least-Once Delivery Consumer Idempotency | critical when the consumer is not idempotent; warning when the idempotency key is missing | A service or worker that consumes an at-least-once queue or stream must set behavior.idempotent. The finding id includes the queue id. |
| `REL-003` | reliability | Dead Letter Queue for Exhausted Failures | warning | Background workers and consumers of a queue or stream need a dead_letter_target that resolves to a message queue or event stream in the same alternative. A purely synchronous service with no retry policy does not. |
| `REL-004` | reliability | Single Point of Failure (SPOF) on Critical Path | critical | A stateful node reachable from a user, API gateway, or load balancer with replicas omitted or at most 1 is a critical single point of failure. A compute node is critical when it is an articulation point of that subgraph and has at most one replica. |
| `DATA-001` | data_consistency | Dual-Write Distributed State Inconsistency Hazard | warning | A service, application, or worker that writes a datastore and publishes to a queue or stream warns unless a decision names that component and mentions outbox, saga, or dual-write, or an outgoing edge purpose contains outbox. |

Optional packs are not part of the default score. Enable them with `archbench evaluate --pack delivery,security,consistency`.

| Pack | Rule | Severity | Invariant |
| :--- | :--- | :--- | :--- |
| delivery | `REL-005` | warning | A synchronous connection between two components must set timeout_ms. |
| security | `SEC-001` | warning | A stateful store reachable from a user, API gateway, or load balancer warns when the alternative contains no identity_provider. |
| consistency | `DATA-002` | warning | A cache with a write-like incoming edge warns when neither the edge purpose nor the cache responsibility mentions invalidation. |

---

## 2. Finding Severity Rubric

- **`critical`:** High-impact operational or data-loss hazard (e.g. unbounded retries causing retry storms, non-idempotent consumer double-charging under redelivery).
- **`error`:** Structural contract violation (e.g. unmapped `must` requirement, unconsumed queue).
- **`warning`:** Latency coupling, missing DLQ, shared writers, a decision-only requirement, or a missing NFR target. A single-replica stateful store on the ingress path is critical, not a warning.
- **`info`:** Informational observation or tuning opportunity.

---

## 3. Finding Evidence Structure

Every finding adheres to the following contract:

```typescript
export interface ArchitectureFinding {
  id: string;
  testId: string;
  status: "pass" | "fail" | "warning" | "unknown" | "error";
  severity: "critical" | "error" | "warning" | "info";
  title: string;
  summary: string;
  evidence: Array<{
    type: "component" | "connection" | "requirement" | "graph_path" | "calculation";
    id: string;
    details?: string;
  }>;
  affectedComponents?: string[];
  relatedRequirements?: string[];
  suggestedActions?: string[];
  learningConcept?: string;
}
```

