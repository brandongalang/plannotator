import type { Graph, GraphDirection, GraphEdge, GraphGroup, GraphLayout, GraphNode } from "./types.ts";

/** Validation failure for graph JSON, including a precise data path. */
export class GraphValidationError extends Error {
  /** Path to the invalid field, using array indexes where applicable. */
  readonly path: string;

  constructor(message: string, path: string) {
    super(message);
    this.name = "GraphValidationError";
    this.path = path;
  }
}

/** Parse and normalize serialized graph JSON. */
export function parseGraph(json: string): Graph {
  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch (cause: unknown) {
    throw new GraphValidationError(errorMessage(cause), "$");
  }

  return parseGraphValue(value);
}

function parseGraphValue(value: unknown): Graph {
  const input = expectRecord(value, "$");
  if (input.version !== 1) {
    throw new GraphValidationError("version must be 1", "version");
  }

  const id = expectNonEmptyString(input.id, "id");
  const title = expectNonEmptyString(input.title, "title");
  const direction = parseDirection(input.direction, "direction");
  const groups = parseGroups(input.groups);
  const groupIds = new Set<string>();
  if (groups !== undefined) {
    for (const group of groups) {
      groupIds.add(group.id);
    }
  }

  const nodes = parseNodes(input.nodes, groupIds);
  const nodeIds = new Set<string>();
  for (const node of nodes) {
    nodeIds.add(node.id);
  }

  const edges = parseEdges(input.edges, nodeIds);
  const layout = parseLayout(input.layout, nodeIds);

  const graph: Graph = {
    version: 1,
    id,
    title,
    nodes,
    edges,
  };

  if (direction !== undefined) graph.direction = direction;
  if (groups !== undefined && groups.length > 0) graph.groups = groups;
  if (layout !== undefined) graph.layout = layout;

  return graph;
}

function parseDirection(value: unknown, path: string): GraphDirection | undefined {
  if (value === undefined) return undefined;
  if (value === "TB" || value === "LR") return value;
  throw new GraphValidationError("direction must be TB or LR", path);
}

function parseNodes(value: unknown, groupIds: ReadonlySet<string>): GraphNode[] {
  if (!Array.isArray(value)) {
    throw new GraphValidationError("nodes must be an array", "nodes");
  }

  const ids = new Set<string>();
  const nodes: GraphNode[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const path = `nodes[${index}]`;
    const input = expectRecord(value[index], path);
    const id = expectNonEmptyString(input.id, `${path}.id`);
    if (ids.has(id)) {
      throw new GraphValidationError("node id must be unique", `${path}.id`);
    }
    ids.add(id);

    const group = parseOptionalNonEmptyString(input.group, `${path}.group`);
    if (group !== undefined && !groupIds.has(group)) {
      throw new GraphValidationError("node group must reference an existing group", `${path}.group`);
    }

    const node: GraphNode = {
      id,
      label: expectNonEmptyString(input.label, `${path}.label`),
      kind: expectNonEmptyString(input.kind, `${path}.kind`),
    };

    if (group !== undefined) node.group = group;
    const notes = parseOptionalString(input.notes, `${path}.notes`);
    if (notes !== undefined && notes.length > 0) node.notes = notes;
    const meta = parseOptionalRecord(input.meta, `${path}.meta`);
    if (meta !== undefined && Object.keys(meta).length > 0) node.meta = meta;

    nodes.push(node);
  }

  return nodes;
}

function parseEdges(value: unknown, nodeIds: ReadonlySet<string>): GraphEdge[] {
  if (!Array.isArray(value)) {
    throw new GraphValidationError("edges must be an array", "edges");
  }

  const ids = new Set<string>();
  const edges: GraphEdge[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const path = `edges[${index}]`;
    const input = expectRecord(value[index], path);
    const id = expectNonEmptyString(input.id, `${path}.id`);
    if (ids.has(id)) {
      throw new GraphValidationError("edge id must be unique", `${path}.id`);
    }
    ids.add(id);

    const source = expectNonEmptyString(input.source, `${path}.source`);
    if (!nodeIds.has(source)) {
      throw new GraphValidationError("edge source must reference an existing node", `${path}.source`);
    }

    const target = expectNonEmptyString(input.target, `${path}.target`);
    if (!nodeIds.has(target)) {
      throw new GraphValidationError("edge target must reference an existing node", `${path}.target`);
    }

    const edge: GraphEdge = {
      id,
      source,
      target,
      kind: expectNonEmptyString(input.kind, `${path}.kind`),
    };

    const label = parseOptionalString(input.label, `${path}.label`);
    if (label !== undefined) edge.label = label;
    const meta = parseOptionalRecord(input.meta, `${path}.meta`);
    if (meta !== undefined && Object.keys(meta).length > 0) edge.meta = meta;

    edges.push(edge);
  }

  return edges;
}

function parseGroups(value: unknown): GraphGroup[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new GraphValidationError("groups must be an array", "groups");
  }

  const ids = new Set<string>();
  const groups: GraphGroup[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const path = `groups[${index}]`;
    const input = expectRecord(value[index], path);
    const id = expectNonEmptyString(input.id, `${path}.id`);
    if (ids.has(id)) {
      throw new GraphValidationError("group id must be unique", `${path}.id`);
    }
    ids.add(id);

    const group: GraphGroup = {
      id,
      label: expectNonEmptyString(input.label, `${path}.label`),
    };

    const meta = parseOptionalRecord(input.meta, `${path}.meta`);
    if (meta !== undefined && Object.keys(meta).length > 0) group.meta = meta;

    groups.push(group);
  }

  return groups;
}

function parseLayout(value: unknown, nodeIds: ReadonlySet<string>): GraphLayout | undefined {
  if (value === undefined) return undefined;
  const input = expectRecord(value, "layout");
  const positionsInput = expectRecord(input.positions, "layout.positions");
  const positions: Record<string, { x: number; y: number }> = {};

  for (const [nodeId, positionValue] of Object.entries(positionsInput)) {
    if (!nodeIds.has(nodeId)) continue;
    const path = `layout.positions.${nodeId}`;
    const position = expectRecord(positionValue, path);
    positions[nodeId] = {
      x: expectNumber(position.x, `${path}.x`),
      y: expectNumber(position.y, `${path}.y`),
    };
  }

  return { positions };
}

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new GraphValidationError("must be an object", path);
}

function expectNonEmptyString(value: unknown, path: string): string {
  if (typeof value === "string" && value.length > 0) return value;
  throw new GraphValidationError("must be a non-empty string", path);
}

function parseOptionalNonEmptyString(value: unknown, path: string): string | undefined {
  if (value === undefined) return undefined;
  return expectNonEmptyString(value, path);
}

function parseOptionalString(value: unknown, path: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  throw new GraphValidationError("must be a string", path);
}

function parseOptionalRecord(value: unknown, path: string): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  return expectRecord(value, path);
}

function expectNumber(value: unknown, path: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw new GraphValidationError("must be a finite number", path);
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "invalid JSON";
}
