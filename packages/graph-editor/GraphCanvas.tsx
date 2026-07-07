import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BaseEdge,
  ConnectionMode,
  Controls,
  EdgeLabelRenderer,
  getSmoothStepPath,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useEdgesState,
  useInternalNode,
  useNodesState,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import type { Graph, GraphDirection, GraphNode } from '@plannotator/graph-model';

export type GraphElementTone = 'added' | 'changed' | 'removed';

export type GraphCanvasDecorations = {
  readonly nodes?: ReadonlyMap<string, GraphElementTone>;
  readonly edges?: ReadonlyMap<string, GraphElementTone>;
  readonly annotationCounts?: ReadonlyMap<string, number>;
};

type GraphCanvasProps = {
  readonly graph: Graph;
  readonly className?: string;
  readonly interactive?: boolean;
  readonly decorations?: GraphCanvasDecorations;
  readonly onPaneDoubleClick?: (position: { x: number; y: number }) => void;
  readonly onNodeDoubleClick?: (nodeId: string) => void;
  readonly onEdgeDoubleClick?: (edgeId: string) => void;
  readonly onNodeClick?: (nodeId: string) => void;
  readonly onEdgeClick?: (edgeId: string) => void;
  readonly onPaneClick?: () => void;
  readonly onConnect?: (connection: Connection) => void;
  readonly onNodeDragStop?: (nodeId: string, position: { x: number; y: number }) => void;
  readonly editingNodeId?: string;
  readonly onNodeLabelCommit?: (nodeId: string, label: string) => void;
  readonly onNodeLabelCancel?: () => void;
  readonly editingEdgeId?: string;
  readonly onEdgeLabelCommit?: (edgeId: string, label: string) => void;
  readonly onEdgeLabelCancel?: () => void;
  readonly onReady?: (instance: ReactFlowInstance) => void;
};
type GraphNodeData = {
  readonly label: string;
  readonly kind: string;
  readonly notes?: string;
  readonly tone?: GraphElementTone;
  readonly annotationCount?: number;
  readonly isEditing?: boolean;
  readonly onLabelCommit?: (label: string) => void;
  readonly onLabelCancel?: () => void;
};

type KindStyle = {
  readonly border: string;
};

export const KIND_STYLES: Record<string, KindStyle> = {
  service: { border: '#60a5fa' },
  store: { border: '#34d399' },
  queue: { border: '#f59e0b' },
  external: { border: '#a78bfa' },
  boundary: { border: '#f472b6' },
  decision: { border: '#fb7185' },
  process: { border: '#2dd4bf' },
  terminator: { border: '#94a3b8' },
  document: { border: '#fbbf24' },
  manual: { border: '#fb923c' },
};

export const BUILT_IN_NODE_KINDS = Object.keys(KIND_STYLES);
export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 92;
const GROUP_PADDING = 40;
const GROUP_HEADER = 36;
const GROUP_MIN_WIDTH = 280;
const GROUP_MIN_HEIGHT = 180;

export function styleForKind(kind: string): KindStyle {
  if (kind.startsWith('custom:')) return { border: '#94a3b8' };
  return KIND_STYLES[kind] ?? { border: '#94a3b8' };
}

export type NodeShape = 'rect' | 'cylinder' | 'stadium' | 'diamond';

// Shape carries the coarse category the eye reads instantly; color reinforces
// it and the label carries the specifics. Old kinds map onto legacy shapes so
// existing graphs keep rendering (boundary is retired to Groups but still maps).
// MECE shapes: activity (rect), store (cylinder), boundary (stadium), decision (diamond).
// Legacy kinds keep their colors but map onto these four silhouettes.
const SHAPE_FOR_KIND: Record<string, NodeShape> = {
  service: 'rect',
  queue: 'rect',
  boundary: 'rect',
  process: 'rect',
  document: 'rect',
  manual: 'rect',
  store: 'cylinder',
  external: 'stadium',
  terminator: 'stadium',
  decision: 'diamond',
};

export function shapeForKind(kind: string): NodeShape {
  if (kind.startsWith('custom:')) return 'rect';
  return SHAPE_FOR_KIND[kind] ?? 'rect';
}

export function ShapeGlyph({ shape, color, className }: { shape: NodeShape; color: string; className?: string }) {
  if (shape === 'diamond') {
    return (
      <span className={`inline-flex h-3.5 w-3.5 items-center justify-center ${className ?? ''}`} aria-hidden="true">
        <span className="h-2.5 w-2.5 rotate-45 rounded-[1px] border-[1.5px]" style={{ borderColor: color }} />
      </span>
    );
  }
  const radius = shape === 'stadium' ? '9999px' : shape === 'cylinder' ? '45% / 4px' : '3px';
  return <span className={`inline-block h-3 w-3.5 border-[1.5px] ${className ?? ''}`} style={{ borderColor: color, borderRadius: radius }} aria-hidden="true" />;
}

function InlineEdit({
  value,
  onCommit,
  onCancel,
  centered,
  placeholder,
  className,
}: {
  readonly value: string;
  readonly onCommit: (next: string) => void;
  readonly onCancel: () => void;
  readonly centered?: boolean;
  readonly placeholder?: string;
  readonly className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const skipCommitRef = useRef(false);

  useEffect(() => {
    setDraft(value);
    skipCommitRef.current = false;
  }, [value]);

  return (
    <input
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => { if (!skipCommitRef.current) onCommit(draft); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          skipCommitRef.current = true;
          onCancel();
        }
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      placeholder={placeholder}
      className={className ?? `w-full rounded border border-border bg-background px-1 py-0.5 text-sm font-semibold text-foreground ${centered ? 'text-center' : ''}`}
    />
  );
}

function LabelEditor({ data, centered }: { data: GraphNodeData; readonly centered?: boolean }) {
  if (!data.isEditing) {
    return <div className={`text-sm font-semibold text-foreground ${centered ? 'text-center' : 'truncate'}`}>{data.label}</div>;
  }

  return (
    <InlineEdit
      value={data.label}
      onCommit={(label) => data.onLabelCommit?.(label)}
      onCancel={() => data.onLabelCancel?.()}
      centered={centered}
    />
  );
}

// Handles on all four sides, each acting as both source and target (the canvas
// runs in ConnectionMode.Loose). Large hit target, revealed on node hover so the
// canvas stays clean but connecting is easy and works in any direction.
function ConnectHandles({ isConnectable }: { isConnectable: boolean }) {
  const cls = `!h-3.5 !w-3.5 !rounded-full !border-2 !border-background !bg-slate-400 opacity-0 transition-opacity duration-150 ${isConnectable ? 'cursor-crosshair group-hover:opacity-100' : ''}`;
  return (
    <>
      {(['Top', 'Right', 'Bottom', 'Left'] as const).map((side) => (
        <Handle key={side} id={side.toLowerCase()} type="source" position={Position[side]} isConnectable={isConnectable} className={cls} />
      ))}
    </>
  );
}

function toneRingClass(tone?: GraphElementTone): string {
  if (tone === 'added') return 'ring-2 ring-emerald-400/80';
  if (tone === 'changed') return 'ring-2 ring-amber-400/80';
  if (tone === 'removed') return 'ring-2 ring-red-400/70';
  return '';
}

function toneOuterClass(tone?: GraphElementTone): string {
  return tone === 'removed' ? 'opacity-45 saturate-50' : '';
}

function GraphNodeCard({ data, isConnectable }: NodeProps<Node<GraphNodeData>>) {
  const style = styleForKind(data.kind);
  const shape = shapeForKind(data.kind);
  const borderColor = data.tone === 'removed' ? '#f87171' : style.border;
  const toneRing = toneRingClass(data.tone);
  const toneOuter = toneOuterClass(data.tone);
  const annotationBadge = data.annotationCount ? (
    <span className="absolute -right-2 -top-2 z-10 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground shadow">
      {data.annotationCount}
    </span>
  ) : null;

  if (shape === 'diamond') {
    // Diff rings on the rotated diamond, not the square hit box — otherwise
    // added/changed tones read as a stuck selection outline on the bounding box.
    return (
      <div className={`group relative ${toneOuter}`} style={{ width: 172, height: 172 }}>
        {annotationBadge}
        <div className={`absolute inset-[15%] rotate-45 rounded-lg border bg-card/95 shadow-lg shadow-black/10 ${toneRing}`} style={{ borderColor }} />
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-9 text-center">
          <LabelEditor data={data} centered />
        </div>
        <ConnectHandles isConnectable={isConnectable} />
      </div>
    );
  }

  const cardBody = (
    <>
      <LabelEditor data={data} centered />
      {data.notes ? <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{data.notes}</p> : null}
    </>
  );

  const radius = shape === 'stadium' ? '9999px' : shape === 'cylinder' ? '50% / 18px' : '0.75rem';
  return (
    <div
      className={`group relative w-[220px] border bg-card/95 px-4 py-2 text-center shadow-lg shadow-black/10 ${toneRing} ${toneOuter}`}
      style={{ borderColor, borderRadius: radius }}
    >
      {annotationBadge}
      {cardBody}
      <ConnectHandles isConnectable={isConnectable} />
    </div>
  );
}

type GraphEdgeData = {
  readonly label?: string;
  readonly isEditing?: boolean;
  readonly onLabelCommit?: (label: string) => void;
  readonly onLabelCancel?: () => void;
  readonly onSelect?: () => void;
  readonly onStartEdit?: () => void;
};

// Floating-edge geometry: edges attach to the point where the line between two
// node centers crosses the node border, so connections look right from any side
// (the reactflow.dev floating-edges example, adapted to v12 node internals).
type IntersectNode = {
  readonly measured?: { readonly width?: number; readonly height?: number };
  readonly internals: { readonly positionAbsolute: { readonly x: number; readonly y: number } };
};

function getNodeIntersection(intersectionNode: IntersectNode, targetNode: IntersectNode): { x: number; y: number } {
  const w = (intersectionNode.measured?.width ?? 0) / 2;
  const h = (intersectionNode.measured?.height ?? 0) / 2;
  const i = intersectionNode.internals.positionAbsolute;
  const t = targetNode.internals.positionAbsolute;
  const x2 = i.x + w;
  const y2 = i.y + h;
  const x1 = t.x + (targetNode.measured?.width ?? 0) / 2;
  const y1 = t.y + (targetNode.measured?.height ?? 0) / 2;
  const xx1 = (x1 - x2) / (2 * w) - (y1 - y2) / (2 * h);
  const yy1 = (x1 - x2) / (2 * w) + (y1 - y2) / (2 * h);
  const denom = Math.abs(xx1) + Math.abs(yy1);
  const a = denom === 0 ? 0 : 1 / denom;
  const xx3 = a * xx1;
  const yy3 = a * yy1;
  return { x: w * (xx3 + yy3) + x2, y: h * (-xx3 + yy3) + y2 };
}

function getEdgePosition(node: IntersectNode, point: { x: number; y: number }): Position {
  const n = node.internals.positionAbsolute;
  const nx = Math.round(n.x);
  const ny = Math.round(n.y);
  const px = Math.round(point.x);
  const py = Math.round(point.y);
  if (px <= nx + 1) return Position.Left;
  if (px >= nx + (node.measured?.width ?? 0) - 1) return Position.Right;
  if (py <= ny + 1) return Position.Top;
  return Position.Bottom;
}

function getEdgeParams(source: IntersectNode, target: IntersectNode) {
  const sp = getNodeIntersection(source, target);
  const tp = getNodeIntersection(target, source);
  return { sx: sp.x, sy: sp.y, tx: tp.x, ty: tp.y, sourcePos: getEdgePosition(source, sp), targetPos: getEdgePosition(target, tp) };
}

function LabeledEdge({ id, source, target, style, markerEnd, data }: EdgeProps<Edge<GraphEdgeData>>) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);

  if (!sourceNode || !targetNode) return null;

  let edgePath: string;
  let labelX: number;
  let labelY: number;
  if (source === target) {
    // self-loop: a small arc off the node's right side (avoids NaN geometry)
    const pos = sourceNode.internals.positionAbsolute;
    const w = sourceNode.measured?.width ?? NODE_WIDTH;
    const h = sourceNode.measured?.height ?? NODE_HEIGHT;
    const x = pos.x + w;
    const y = pos.y + h / 2;
    edgePath = `M ${x} ${y} C ${x + 70} ${y - 50}, ${x + 70} ${y + 50}, ${x} ${y}`;
    labelX = x + 52;
    labelY = y;
  } else {
    const params = getEdgeParams(sourceNode, targetNode);
    [edgePath, labelX, labelY] = getSmoothStepPath({ sourceX: params.sx, sourceY: params.sy, sourcePosition: params.sourcePos, targetX: params.tx, targetY: params.ty, targetPosition: params.targetPos });
  }

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={typeof markerEnd === 'string' ? markerEnd : undefined} />
      {data?.label || data?.isEditing ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan absolute"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all' }}
          >
            {data.isEditing ? (
              <InlineEdit
                value={data.label ?? ''}
                onCommit={(label) => data.onLabelCommit?.(label)}
                onCancel={() => data.onLabelCancel?.()}
                placeholder="Edge label"
                className="w-32 rounded-md border border-primary/60 bg-slate-800 px-1.5 py-0.5 text-center text-[11px] font-medium text-slate-100"
              />
            ) : (
              <button
                type="button"
                onClick={data.onSelect}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  data.onStartEdit?.();
                }}
                title="Double-click to edit label"
                className="cursor-pointer rounded-md border border-slate-500/40 bg-slate-800/95 px-1.5 py-0.5 text-[11px] font-medium text-slate-200 hover:border-slate-400/60"
              >
                {data.label}
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

function FloatingConnectionLine({ toX, toY, fromPosition, toPosition, fromNode }: ConnectionLineComponentProps) {
  if (!fromNode) return null;
  const from = getNodeIntersection(fromNode, { measured: { width: 1, height: 1 }, internals: { positionAbsolute: { x: toX, y: toY } } });
  const [path] = getSmoothStepPath({ sourceX: from.x, sourceY: from.y, sourcePosition: fromPosition, targetX: toX, targetY: toY, targetPosition: toPosition });
  return (
    <g>
      <path fill="none" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 3" d={path} />
      <circle cx={toX} cy={toY} r={3.5} fill="#0f172a" stroke="#94a3b8" strokeWidth={1.5} />
    </g>
  );
}

const NODE_TYPES = { graphNode: GraphNodeCard };
const EDGE_TYPES = { labeled: LabeledEdge };

function resolveNodePositions(graph: Graph): Record<string, { x: number; y: number }> {
  const saved = graph.layout?.positions ?? {};
  const needsFallback = graph.nodes.some((node) => saved[node.id] === undefined);
  const fallback = needsFallback ? dagrePositions(graph) : {};
  const positions: Record<string, { x: number; y: number }> = {};
  for (const node of graph.nodes) {
    positions[node.id] = saved[node.id] ?? fallback[node.id] ?? { x: 0, y: 0 };
  }
  return positions;
}

function graphTopologyKey(graph: Graph): string {
  return JSON.stringify({
    nodeIds: graph.nodes.map((node) => node.id).sort(),
    groups: (graph.groups ?? []).map((group) => group.id).sort(),
    nodeGroups: graph.nodes.map((node) => `${node.id}:${node.group ?? ''}`).sort(),
    edges: graph.edges.map((edge) => `${edge.id}:${edge.source}:${edge.target}`).sort(),
  });
}

function graphLayoutKey(graph: Graph): string {
  return JSON.stringify(graph.layout?.positions ?? {});
}

type PositionedNode = { readonly id: string; readonly position: { readonly x: number; readonly y: number }; readonly parentId?: string };

function absoluteNodePosition(node: PositionedNode, nodes: ReadonlyArray<PositionedNode>): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  let parentId = node.parentId;
  while (parentId) {
    const parent = nodes.find((candidate) => candidate.id === parentId);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    parentId = parent.parentId;
  }
  return { x, y };
}

function reconcileFlowNodes(current: ReadonlyArray<Node>, derived: Node<GraphNodeData>[]): Node<GraphNodeData>[] {
  const byId = new Map(current.map((node) => [node.id, node]));
  return derived.map((node) => {
    const previous = byId.get(node.id);
    return previous ? { ...node, position: previous.position } : node;
  });
}

function groupBounds(nodes: ReadonlyArray<Node<GraphNodeData>>, groupId: string): { x: number; y: number; width: number; height: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    if (node.parentId !== groupId) continue;
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + NODE_WIDTH);
    maxY = Math.max(maxY, node.position.y + NODE_HEIGHT);
  }

  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: GROUP_MIN_WIDTH, height: GROUP_MIN_HEIGHT };
  }

  return {
    x: minX - GROUP_PADDING,
    y: minY - GROUP_HEADER,
    width: Math.max(GROUP_MIN_WIDTH, maxX - minX + GROUP_PADDING * 2),
    height: Math.max(GROUP_MIN_HEIGHT, maxY - minY + GROUP_HEADER + GROUP_PADDING),
  };
}

function layoutNodes(
  graph: Graph,
  decorations?: GraphCanvasDecorations,
  editingNodeId?: string,
  onNodeLabelCommit?: (nodeId: string, label: string) => void,
  onNodeLabelCancel?: () => void,
): Node<GraphNodeData>[] {
  const groups = graph.groups ?? [];
  const groupIds = new Set(groups.map((group) => group.id));
  const rawPositions = resolveNodePositions(graph);

  const childNodes: Node<GraphNodeData>[] = graph.nodes.map((graphNode) => {
    const position = rawPositions[graphNode.id] ?? { x: 0, y: 0 };
    return {
      id: graphNode.id,
      type: 'graphNode',
      position,
      parentId: graphNode.group && groupIds.has(graphNode.group) ? graphNode.group : undefined,
      extent: graphNode.group && groupIds.has(graphNode.group) ? 'parent' : undefined,
      data: toNodeData(graphNode, decorations, editingNodeId, onNodeLabelCommit, onNodeLabelCancel),
      selectable: decorations?.nodes?.get(graphNode.id) !== 'removed',
      draggable: decorations?.nodes?.get(graphNode.id) !== 'removed',
      connectable: decorations?.nodes?.get(graphNode.id) !== 'removed',
    };
  });

  const groupNodes = groups.map<Node<GraphNodeData>>((group, index) => {
    const bounds = groupBounds(childNodes, group.id);
    for (const child of childNodes) {
      if (child.parentId === group.id) {
        child.position = {
          x: child.position.x - bounds.x,
          y: child.position.y - bounds.y,
        };
      }
    }

    return {
      id: group.id,
      type: 'group',
      position: { x: bounds.x, y: bounds.y },
      data: { label: group.label, kind: 'boundary', tone: decorations?.nodes?.get(group.id) },
      selectable: false,
      style: {
        width: bounds.width,
        height: bounds.height,
        borderColor: 'rgba(148, 163, 184, 0.4)',
        backgroundColor: 'rgba(15, 23, 42, 0.24)',
        color: 'hsl(var(--muted-foreground))',
        borderRadius: 18,
        paddingTop: GROUP_HEADER,
        zIndex: -1 - index,
      },
    };
  });

  return [...groupNodes, ...childNodes];
}

function toNodeData(
  node: GraphNode,
  decorations?: GraphCanvasDecorations,
  editingNodeId?: string,
  onNodeLabelCommit?: (nodeId: string, label: string) => void,
  onNodeLabelCancel?: () => void,
): GraphNodeData {
  return {
    label: node.label,
    kind: node.kind,
    notes: node.notes,
    tone: decorations?.nodes?.get(node.id),
    annotationCount: decorations?.annotationCounts?.get(node.id),
    isEditing: editingNodeId === node.id,
    onLabelCommit: onNodeLabelCommit ? (label) => onNodeLabelCommit(node.id, label) : undefined,
    onLabelCancel: onNodeLabelCancel,
  };
}

export function dagrePositions(graph: Graph): Record<string, { x: number; y: number }> {
  const dagreGraph = new dagre.graphlib.Graph();
  dagreGraph.setDefaultEdgeLabel(() => ({}));
  dagreGraph.setGraph({
    rankdir: graph.direction ?? 'TB',
    nodesep: 70,
    ranksep: 95,
    marginx: 40,
    marginy: 40,
  });

  for (const node of graph.nodes) {
    dagreGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of graph.edges) {
    dagreGraph.setEdge(edge.source, edge.target);
  }

  dagre.layout(dagreGraph);

  const positions: Record<string, { x: number; y: number }> = {};
  for (const node of graph.nodes) {
    const positioned = dagreGraph.node(node.id);
    positions[node.id] = isDagrePosition(positioned)
      ? { x: positioned.x - NODE_WIDTH / 2, y: positioned.y - NODE_HEIGHT / 2 }
      : { x: 0, y: 0 };
  }

  return positions;
}

function isDagrePosition(value: unknown): value is { x: number; y: number } {
  return Boolean(value) && typeof value === 'object' && 'x' in value && 'y' in value && typeof value.x === 'number' && typeof value.y === 'number';
}

type EdgeCallbacks = {
  readonly editingEdgeId?: string;
  readonly onEdgeLabelCommit?: (edgeId: string, label: string) => void;
  readonly onEdgeLabelCancel?: () => void;
  readonly onEdgeClick?: (edgeId: string) => void;
  readonly onEdgeDoubleClick?: (edgeId: string) => void;
};

function toFlowEdges(
  graph: Graph,
  decorations?: GraphCanvasDecorations,
  callbacks?: EdgeCallbacks,
): Edge<GraphEdgeData>[] {
  return graph.edges.map((edge) => {
    const tone = decorations?.edges?.get(edge.id);
    const stroke = tone === 'added'
      ? '#34d399'
      : tone === 'changed'
        ? '#f59e0b'
        : tone === 'removed'
          ? '#f87171'
          : 'rgba(148, 163, 184, 0.78)';
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      // Label renders as HTML via LabeledEdge, so it can be edited in place
      // and theme styling applies (the SVG label path produced a black box).
      type: 'labeled',
      data: {
        label: edge.label,
        isEditing: callbacks?.editingEdgeId === edge.id,
        onLabelCommit: callbacks?.onEdgeLabelCommit ? (label: string) => callbacks.onEdgeLabelCommit?.(edge.id, label) : undefined,
        onLabelCancel: callbacks?.onEdgeLabelCancel,
        onSelect: callbacks?.onEdgeClick ? () => callbacks.onEdgeClick?.(edge.id) : undefined,
        onStartEdit: callbacks?.onEdgeDoubleClick ? () => callbacks.onEdgeDoubleClick?.(edge.id) : undefined,
      },
      markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: stroke },
      style: { stroke, strokeWidth: tone ? 2.4 : 1.5, opacity: tone === 'removed' ? 0.45 : 1 },
      selectable: tone !== 'removed',
    };
  });
}

function fitDirection(direction: GraphDirection | undefined): 'vertical' | 'horizontal' {
  return direction === 'LR' ? 'horizontal' : 'vertical';
}

function handlePaneDoubleClick(
  event: React.MouseEvent,
  flowInstance: ReactFlowInstance | null,
  onPaneDoubleClick?: (position: { x: number; y: number }) => void,
): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.classList.contains('react-flow__pane')) return;
  onPaneDoubleClick?.(flowInstance?.screenToFlowPosition({ x: event.clientX, y: event.clientY }) ?? { x: 0, y: 0 });
}

export function GraphCanvas({
  graph,
  className,
  interactive = false,
  decorations,
  onPaneDoubleClick,
  onNodeDoubleClick,
  onEdgeDoubleClick,
  onNodeClick,
  onEdgeClick,
  onPaneClick,
  onConnect,
  onNodeDragStop,
  editingNodeId,
  onNodeLabelCommit,
  onNodeLabelCancel,
  editingEdgeId,
  onEdgeLabelCommit,
  onEdgeLabelCancel,
  onReady,
}: GraphCanvasProps) {
  const interactionRef = useRef({
    onNodeLabelCommit,
    onNodeLabelCancel,
    onEdgeLabelCommit,
    onEdgeLabelCancel,
    onEdgeClick,
    onEdgeDoubleClick,
  });
  interactionRef.current = {
    onNodeLabelCommit,
    onNodeLabelCancel,
    onEdgeLabelCommit,
    onEdgeLabelCancel,
    onEdgeClick,
    onEdgeDoubleClick,
  };

  const topologyKey = useMemo(() => graphTopologyKey(graph), [graph]);
  const layoutKey = useMemo(() => graphLayoutKey(graph), [graph]);

  const flowNodes = useMemo(
    () => layoutNodes(
      graph,
      decorations,
      editingNodeId,
      (nodeId, label) => interactionRef.current.onNodeLabelCommit?.(nodeId, label),
      () => interactionRef.current.onNodeLabelCancel?.(),
    ),
    [graph, decorations, editingNodeId],
  );
  const flowEdges = useMemo(
    () => toFlowEdges(graph, decorations, {
      editingEdgeId,
      onEdgeLabelCommit: (edgeId, label) => interactionRef.current.onEdgeLabelCommit?.(edgeId, label),
      onEdgeLabelCancel: () => interactionRef.current.onEdgeLabelCancel?.(),
      onEdgeClick: (edgeId) => interactionRef.current.onEdgeClick?.(edgeId),
      onEdgeDoubleClick: (edgeId) => interactionRef.current.onEdgeDoubleClick?.(edgeId),
    }),
    [graph, decorations, editingEdgeId],
  );

  // useNodesState/useEdgesState is the standard v12 pattern for interactive
  // canvases and is what the M3 editor builds on; reconcile from graph when
  // topology/layout change, otherwise preserve live RF positions (drags, pan).
  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);
  const [flowInstance, setFlowInstance] = useState<ReactFlowInstance | null>(null);
  const syncKeysRef = useRef({ topology: topologyKey, layout: layoutKey });

  useEffect(() => {
    const topologyChanged = syncKeysRef.current.topology !== topologyKey;
    const layoutChanged = syncKeysRef.current.layout !== layoutKey;
    syncKeysRef.current = { topology: topologyKey, layout: layoutKey };

    if (topologyChanged || layoutChanged) {
      setNodes(flowNodes);
    } else {
      setNodes((current) => reconcileFlowNodes(current, flowNodes));
    }
    setEdges(flowEdges);
  }, [flowNodes, flowEdges, topologyKey, layoutKey, setNodes, setEdges]);

  return (
    <div className={className} data-pinpoint-ignore="">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        connectionMode={ConnectionMode.Loose}
        connectionRadius={30}
        connectionLineComponent={FloatingConnectionLine}
        nodesDraggable={interactive}
        nodesConnectable={interactive}
        elementsSelectable={interactive}
        elevateNodesOnSelect
        panOnDrag
        zoomOnScroll
        zoomOnPinch
        zoomOnDoubleClick={!interactive}
        fitView
        fitViewOptions={{ padding: 0.18, includeHiddenNodes: false, minZoom: 0.1, maxZoom: 1.4 }}
        defaultEdgeOptions={{ focusable: interactive }}
        proOptions={{ hideAttribution: true }}
        onDoubleClick={(event) => handlePaneDoubleClick(event, flowInstance, onPaneDoubleClick)}
        onNodeDoubleClick={(_, node) => onNodeDoubleClick?.(node.id)}
        onEdgeDoubleClick={(_, edge) => onEdgeDoubleClick?.(edge.id)}
        onNodeClick={(_, node) => onNodeClick?.(node.id)}
        onEdgeClick={(_, edge) => onEdgeClick?.(edge.id)}
        onPaneClick={() => onPaneClick?.()}
        onConnect={onConnect}
        onNodeDragStop={(_, node, allNodes) => onNodeDragStop?.(node.id, absoluteNodePosition(node, allNodes))}
        onInit={(instance) => { setFlowInstance(instance); onReady?.(instance); }}
      >
        <Background color="rgba(148, 163, 184, 0.18)" gap={18} />
        <Controls position="bottom-right" orientation={fitDirection(graph.direction)} showInteractive={interactive} />
      </ReactFlow>
    </div>
  );
}
