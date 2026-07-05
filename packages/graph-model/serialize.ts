import type { Graph, GraphEdge, GraphGroup, GraphLayout, GraphNode } from "./types.ts";

/** Serialize a graph with stable key order, omitted empty optionals, and a trailing newline. */
export function serializeGraph(graph: Graph): string {
  return `${JSON.stringify(toSerializedGraph(graph), null, 2)}\n`;
}

function toSerializedGraph(graph: Graph): SerializedGraph {
  return {
    version: graph.version,
    id: graph.id,
    title: graph.title,
    ...(graph.direction !== undefined ? { direction: graph.direction } : {}),
    nodes: graph.nodes.map(toSerializedNode),
    edges: graph.edges.map(toSerializedEdge),
    ...(graph.groups !== undefined && graph.groups.length > 0
      ? { groups: graph.groups.map(toSerializedGroup) }
      : {}),
    ...(graph.layout !== undefined ? { layout: toSerializedLayout(graph.layout) } : {}),
  };
}

function toSerializedNode(node: GraphNode): SerializedNode {
  return {
    id: node.id,
    label: node.label,
    kind: node.kind,
    ...(node.group !== undefined ? { group: node.group } : {}),
    ...(node.notes !== undefined && node.notes.length > 0 ? { notes: node.notes } : {}),
    ...(node.meta !== undefined && Object.keys(node.meta).length > 0 ? { meta: node.meta } : {}),
  };
}

function toSerializedEdge(edge: GraphEdge): SerializedEdge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    ...(edge.label !== undefined ? { label: edge.label } : {}),
    kind: edge.kind,
    ...(edge.meta !== undefined && Object.keys(edge.meta).length > 0 ? { meta: edge.meta } : {}),
  };
}

function toSerializedGroup(group: GraphGroup): SerializedGroup {
  return {
    id: group.id,
    label: group.label,
    ...(group.meta !== undefined && Object.keys(group.meta).length > 0 ? { meta: group.meta } : {}),
  };
}

function toSerializedLayout(layout: GraphLayout): GraphLayout {
  return { positions: layout.positions };
}

type SerializedGraph = {
  version: 1;
  id: string;
  title: string;
  direction?: Graph["direction"];
  nodes: SerializedNode[];
  edges: SerializedEdge[];
  groups?: SerializedGroup[];
  layout?: GraphLayout;
};

type SerializedNode = {
  id: string;
  label: string;
  kind: string;
  group?: string;
  notes?: string;
  meta?: Record<string, unknown>;
};

type SerializedEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind: string;
  meta?: Record<string, unknown>;
};

type SerializedGroup = {
  id: string;
  label: string;
  meta?: Record<string, unknown>;
};
