import { GraphNode, GraphEdge } from "./types.js";

export interface MermaidExportOptions {
  direction?: "TD" | "LR";
  includeContext?: boolean;
}

export function exportToMermaid(
  nodes: Map<string, GraphNode>,
  edges: GraphEdge[],
  options: MermaidExportOptions = {}
): string {
  const direction = options.direction ?? "TD";
  const lines: string[] = [];
  const safeIds = disambiguateIds(Array.from(nodes.keys()));

  lines.push(`flowchart ${direction}`);

  // Separate nodes into external context vs internal components
  const userNodes: GraphNode[] = [];
  const extNodes: GraphNode[] = [];
  const internalNodes: GraphNode[] = [];

  for (const node of nodes.values()) {
    if (node.kind === "user") userNodes.push(node);
    else if (node.kind === "external_system") extNodes.push(node);
    else internalNodes.push(node);
  }

  // Format node label with shape based on component type
  const formatNode = (node: GraphNode): string => {
    const rawLabel = node.technology ? `${node.name || node.id}\\n[${node.technology}]` : (node.name || node.id);
    const safeLabel = rawLabel.replace(/"/g, "'");
    const id = safeIds.get(node.id) || sanitizeId(node.id);

    if (node.kind === "user") {
      return `${id}(["${safeLabel}"])`;
    }
    if (node.kind === "external_system") {
      return `${id}[["${safeLabel}"]]`;
    }

    switch (node.componentType) {
      case "relational_database":
      case "document_database":
      case "key_value_store":
      case "search_engine":
        return `${id}[("${safeLabel}")]`;
      case "message_queue":
      case "event_stream":
        return `${id}>"${safeLabel}"]`;
      case "cache":
        return `${id}[("${safeLabel}")]`;
      case "api_gateway":
      case "load_balancer":
        return `${id}{{"${safeLabel}"}}`;
      case "background_worker":
        return `${id}["${safeLabel}"]`;
      case "object_storage":
        return `${id}[("${safeLabel}")]`;
      default:
        return `${id}["${safeLabel}"]`;
    }
  };

  // Subgraph for Users / Clients if present
  if (userNodes.length > 0) {
    lines.push("  subgraph Users [Users & Clients]");
    for (const u of userNodes) {
      lines.push(`    ${formatNode(u)}`);
    }
    lines.push("  end");
  }

  // Subgraph for Core System Components
  if (internalNodes.length > 0) {
    lines.push("  subgraph SystemBoundary [Internal System Boundary]");
    for (const c of internalNodes) {
      lines.push(`    ${formatNode(c)}`);
    }
    lines.push("  end");
  }

  // Subgraph for External Systems
  if (extNodes.length > 0) {
    lines.push("  subgraph ExternalDependencies [External Systems & Providers]");
    for (const ext of extNodes) {
      lines.push(`    ${formatNode(ext)}`);
    }
    lines.push("  end");
  }

  lines.push("");

  // Connections (edges)
  for (const edge of edges) {
    const fromId = safeIds.get(edge.from) || sanitizeId(edge.from);
    const toId = safeIds.get(edge.to) || sanitizeId(edge.to);
    const label = edge.purpose ? `|"${edge.purpose}"|` : "";

    if (edge.protocol === "asynchronous") {
      lines.push(`  ${fromId} -.->${label} ${toId}`);
    } else {
      lines.push(`  ${fromId} -->${label} ${toId}`);
    }
  }

  return lines.join("\n");
}

function sanitizeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_]/g, "_");
  return /^[0-9]/.test(cleaned) ? `n_${cleaned}` : cleaned;
}

function disambiguateIds(ids: string[]): Map<string, string> {
  const counts = new Map<string, number>();
  const assigned = new Map<string, string>();
  for (const id of ids) {
    const base = sanitizeId(id);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    assigned.set(id, seen === 0 ? base : `${base}_${seen}`);
  }
  return assigned;
}

