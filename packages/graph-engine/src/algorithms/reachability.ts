import { GraphNode, GraphEdge } from "../types.js";

export function getReachableNodes(
  startNodeId: string,
  edges: GraphEdge[],
  maxHops = Number.POSITIVE_INFINITY
): Set<string> {
  const reachable = new Set<string>([startNodeId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: startNodeId, depth: 0 }];

  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    if (!adj.has(edge.from)) adj.set(edge.from, []);
    adj.get(edge.from)!.push(edge.to);
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= maxHops) continue;
    const neighbors = adj.get(current.id) || [];
    for (const next of neighbors) {
      if (!reachable.has(next)) {
        reachable.add(next);
        queue.push({ id: next, depth: current.depth + 1 });
      }
    }
  }

  return reachable;
}

export function findOrphanedNodes(
  nodes: Map<string, GraphNode>,
  edges: GraphEdge[]
): GraphNode[] {
  const connectedNodeIds = new Set<string>();
  for (const edge of edges) {
    connectedNodeIds.add(edge.from);
    connectedNodeIds.add(edge.to);
  }

  const orphaned: GraphNode[] = [];
  for (const [id, node] of nodes.entries()) {
    // Only check internal components for orphan status
    if (node.kind === "component" && !connectedNodeIds.has(id)) {
      orphaned.push(node);
    }
  }

  return orphaned;
}

