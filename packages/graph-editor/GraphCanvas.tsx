import React, { useEffect } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import type { Graph, GraphDirection, GraphNode } from '@plannotator/graph-model';

type GraphCanvasProps = {
  readonly graph: Graph;
  readonly className?: string;
};

type GraphNodeData = {
  readonly label: string;
  readonly kind: string;
  readonly notes?: string;
};

type KindStyle = {
  readonly label: string;
  readonly border: string;
  readonly badge: string;
  readonly icon: string;
};

export const KIND_STYLES: Record<string, KindStyle> = {
  service: { label: 'Service', border: '#60a5fa', badge: 'bg-blue-500/15 text-blue-200', icon: 'S' },
  store: { label: 'Store', border: '#34d399', badge: 'bg-emerald-500/15 text-emerald-200', icon: 'D' },
  queue: { label: 'Queue', border: '#f59e0b', badge: 'bg-amber-500/15 text-amber-200', icon: 'Q' },
  external: { label: 'External', border: '#a78bfa', badge: 'bg-violet-500/15 text-violet-200', icon: 'X' },
  boundary: { label: 'Boundary', border: '#f472b6', badge: 'bg-pink-500/15 text-pink-200', icon: 'B' },
  decision: { label: 'Decision', border: '#fb7185', badge: 'bg-rose-500/15 text-rose-200', icon: '?' },
};

const NODE_WIDTH = 220;
const NODE_HEIGHT = 92;
const GROUP_PADDING = 40;
const GROUP_HEADER = 36;
const GROUP_MIN_WIDTH = 280;
const GROUP_MIN_HEIGHT = 180;

function styleForKind(kind: string): KindStyle {
  if (kind.startsWith('custom:')) {
    const label = kind.slice('custom:'.length) || 'Custom';
    return { label, border: '#94a3b8', badge: 'bg-slate-500/15 text-slate-200', icon: '*' };
  }

  return KIND_STYLES[kind] ?? { label: kind, border: '#94a3b8', badge: 'bg-slate-500/15 text-slate-200', icon: '*' };
}

function GraphNodeCard({ data }: NodeProps<Node<GraphNodeData>>) {
  const style = styleForKind(data.kind);

  return (
    <div
      className="w-[220px] rounded-xl border bg-card/95 px-3 py-2 shadow-lg shadow-black/10"
      style={{ borderColor: style.border }}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-start gap-2">
        <span
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold"
          style={{ backgroundColor: `${style.border}26`, color: style.border }}
          aria-hidden="true"
        >
          {style.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{data.label}</div>
          <span className={`mt-1 inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${style.badge}`}>
            <span className="truncate">{style.label}</span>
          </span>
        </div>
      </div>
      {data.notes ? <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{data.notes}</p> : null}
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </div>
  );
}

const NODE_TYPES = { graphNode: GraphNodeCard };

function hasCompletePositions(graph: Graph): boolean {
  const positions = graph.layout?.positions;
  if (!positions) return false;

  for (const node of graph.nodes) {
    if (positions[node.id] === undefined) return false;
  }

  return true;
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

function layoutNodes(graph: Graph): Node<GraphNodeData>[] {
  const groups = graph.groups ?? [];
  const groupIds = new Set(groups.map((group) => group.id));
  const positionedByGraph = hasCompletePositions(graph);
  const rawPositions = positionedByGraph ? graph.layout?.positions ?? {} : dagrePositions(graph);

  const childNodes: Node<GraphNodeData>[] = graph.nodes.map((graphNode) => {
    const position = rawPositions[graphNode.id] ?? { x: 0, y: 0 };
    return {
      id: graphNode.id,
      type: 'graphNode',
      position,
      parentId: graphNode.group && groupIds.has(graphNode.group) ? graphNode.group : undefined,
      extent: graphNode.group && groupIds.has(graphNode.group) ? 'parent' : undefined,
      data: toNodeData(graphNode),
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
      data: { label: group.label, kind: 'boundary' },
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

function toNodeData(node: GraphNode): GraphNodeData {
  return {
    label: node.label,
    kind: node.kind,
    notes: node.notes,
  };
}

function dagrePositions(graph: Graph): Record<string, { x: number; y: number }> {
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
    const positioned = dagreGraph.node(node.id) as { x: number; y: number } | undefined;
    positions[node.id] = positioned
      ? { x: positioned.x - NODE_WIDTH / 2, y: positioned.y - NODE_HEIGHT / 2 }
      : { x: 0, y: 0 };
  }

  return positions;
}

function toFlowEdges(graph: Graph): Edge[] {
  return graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
    style: { stroke: 'rgba(148, 163, 184, 0.78)', strokeWidth: 1.5 },
    labelStyle: { fill: 'hsl(var(--muted-foreground))', fontSize: 11 },
    labelBgStyle: { fill: 'hsl(var(--card))', fillOpacity: 0.88 },
  }));
}

function fitDirection(direction: GraphDirection | undefined): 'vertical' | 'horizontal' {
  return direction === 'LR' ? 'horizontal' : 'vertical';
}

export function GraphCanvas({ graph, className }: GraphCanvasProps) {
  // useNodesState/useEdgesState is the standard v12 pattern for interactive
  // canvases and is what the M3 editor builds on; the reset effect re-derives
  // flow state whenever a new graph is fetched.
  const [nodes, setNodes, onNodesChange] = useNodesState(layoutNodes(graph));
  const [edges, setEdges, onEdgesChange] = useEdgesState(toFlowEdges(graph));

  useEffect(() => {
    setNodes(layoutNodes(graph));
    setEdges(toFlowEdges(graph));
  }, [graph, setNodes, setEdges]);

  return (
    <div className={className} data-pinpoint-ignore="">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={NODE_TYPES}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnDrag
        zoomOnScroll
        zoomOnPinch
        zoomOnDoubleClick
        fitView
        fitViewOptions={{ padding: 0.18, includeHiddenNodes: false, minZoom: 0.1, maxZoom: 1.4 }}
        defaultEdgeOptions={{ focusable: false }}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="rgba(148, 163, 184, 0.18)" gap={18} />
        <Controls position="bottom-right" orientation={fitDirection(graph.direction)} showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
