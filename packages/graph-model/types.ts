/** Preferred layout direction for rendered graphs. */
export type GraphDirection = "TB" | "LR";

/** Node in a Plannotator graph contract. */
export interface GraphNode {
  /** Stable node id; never regenerated on edit. */
  id: string;
  /** Human-readable node label. */
  label: string;
  /** Open node vocabulary, including built-ins and custom kinds. */
  kind: string;
  /** Optional group id, referencing groups[].id. */
  group?: string;
  /** Optional long-form node notes. */
  notes?: string;
  /** Extensible caller-owned node metadata. */
  meta?: Record<string, unknown>;
}

/** Edge in a Plannotator graph contract. */
export interface GraphEdge {
  /** Stable opaque edge id. */
  id: string;
  /** Source node id. */
  source: string;
  /** Target node id. */
  target: string;
  /** Optional human-readable edge label. */
  label?: string;
  /** Open edge vocabulary, including built-ins and custom kinds. */
  kind: string;
  /** Extensible caller-owned edge metadata. */
  meta?: Record<string, unknown>;
}

/** Visual grouping for related nodes. */
export interface GraphGroup {
  /** Stable group id. */
  id: string;
  /** Human-readable group label. */
  label: string;
  /** Extensible caller-owned group metadata. */
  meta?: Record<string, unknown>;
}

/** Presentation-only graph layout. */
export interface GraphLayout {
  /** Node positions keyed by node id. */
  positions: Record<string, { x: number; y: number }>;
}

/** Plannotator graph data contract. */
export interface Graph {
  /** Contract version. */
  version: 1;
  /** Stable graph id. */
  id: string;
  /** Human-readable graph title. */
  title: string;
  /** Optional preferred layout direction. */
  direction?: GraphDirection;
  /** Graph nodes. */
  nodes: GraphNode[];
  /** Graph edges. */
  edges: GraphEdge[];
  /** Optional visual groups. */
  groups?: GraphGroup[];
  /** Presentation-only layout, excluded from diff and equality. */
  layout?: GraphLayout;
}

/** Field-level node change in a graph diff. */
export interface NodeFieldChange {
  /** Changed node id. */
  id: string;
  /** Changed scalar node fields. */
  fields: Partial<Pick<GraphNode, "label" | "kind" | "group" | "notes">>;
  /** True when node metadata changed by deep equality. */
  metaChanged?: boolean;
}

/** Field-level edge change in a graph diff. */
export interface EdgeFieldChange {
  /** Changed edge id. */
  id: string;
  /** Changed scalar edge fields. */
  fields: Partial<Pick<GraphEdge, "source" | "target" | "label" | "kind">>;
  /** True when edge metadata changed by deep equality. */
  metaChanged?: boolean;
}

/** Graph diff, matching nodes/edges/groups by id. */
export interface GraphDiff {
  /** Nodes present only in the next graph. */
  addedNodes: GraphNode[];
  /** Nodes present only in the base graph. */
  removedNodes: GraphNode[];
  /** Nodes present in both graphs with changed fields. */
  changedNodes: NodeFieldChange[];
  /** Edges present only in the next graph. */
  addedEdges: GraphEdge[];
  /** Edges present only in the base graph. */
  removedEdges: GraphEdge[];
  /** Edges present in both graphs with changed fields. */
  changedEdges: EdgeFieldChange[];
  /** Groups present only in the next graph. */
  addedGroups: GraphGroup[];
  /** Groups present only in the base graph. */
  removedGroups: GraphGroup[];
}
