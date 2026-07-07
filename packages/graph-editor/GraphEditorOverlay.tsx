import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { countDiffTouches, diffGraphs, type Graph, type GraphDiff, type GraphEdge, type GraphNode } from '@plannotator/graph-model';
import { QuickLabelDropdown } from '@plannotator/ui/components/QuickLabelDropdown';
import { getQuickLabels, type QuickLabel } from '@plannotator/ui/utils/quickLabels';
import type { ReactFlowInstance } from '@xyflow/react';
import { dagrePositions, GraphCanvas, NODE_HEIGHT, NODE_WIDTH, ShapeGlyph, shapeForKind, styleForKind, type GraphCanvasDecorations, type GraphElementTone } from './GraphCanvas';
import type { GraphReview, GraphSaveResult } from './useGraphReview';

export type GraphConflictState = {
  path: string;
  message: string;
  currentText?: string;
  currentHash?: string;
};

type GraphEditorOverlayProps = {
  readonly path: string;
  readonly graphReview: GraphReview;
  readonly onClose: () => void;
  readonly conflict: GraphConflictState | null;
  readonly onClearConflict: () => void;
  readonly onReloadTheirs?: (text: string, hash: string) => void;
  readonly onOverwriteMine?: (baseHash: string) => void;
  readonly onSaveConflict?: (conflict: GraphConflictState) => void;
};

type Selection =
  | { type: 'node'; id: string }
  | { type: 'edge'; id: string }
  | null;

type Editing =
  | { type: 'node'; id: string }
  | { type: 'edge'; id: string }
  | null;

const DEFAULT_NODE_LABEL = 'New node';
// One MECE palette: shape + color convey category; the node label carries specifics.
const PALETTE_KINDS = ['service', 'store', 'external', 'decision'] as const;

const NODE_KIND_LABELS: Record<string, string> = {
  service: 'Activity',
  store: 'Store',
  external: 'Boundary',
  decision: 'Decision',
};

const NODE_KIND_TOOLTIPS: Record<string, string> = {
  service: 'Activity — something that happens: a service, process step, manual action, or document handoff',
  store: 'Store — data at rest: a database, cache, or bucket',
  external: 'Boundary — edge of the diagram: external system, start, or end',
  decision: 'Decision — a branch point where the flow splits on a condition',
};

export function GraphEditorOverlay({
  path,
  graphReview,
  onClose,
  conflict,
  onClearConflict: _onClearConflict,
  onReloadTheirs,
  onOverwriteMine,
  onSaveConflict,
}: GraphEditorOverlayProps) {
  const state = graphReview.graphs.get(path);
  const [selection, setSelection] = useState<Selection>(null);
  const [showBaseline, setShowBaseline] = useState(false);
  const [annotatingNodeId, setAnnotatingNodeId] = useState<string | null>(null);
  const [annotationText, setAnnotationText] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const flowInstanceRef = useRef<ReactFlowInstance | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const annotatingNodeIdRef = useRef(annotatingNodeId);
  annotatingNodeIdRef.current = annotatingNodeId;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const graph = state?.current;
  const baseline = state?.baseline;
  const diff = useMemo(() => baseline && graph ? diffGraphs(baseline, graph) : null, [baseline, graph]);
  const displayGraph = useMemo(() => baseline && graph && diff && showBaseline ? mergeRemovedElements(baseline, graph, diff) : graph, [baseline, diff, graph, showBaseline]);
  const decorations = useMemo(() => state && displayGraph && diff ? buildDecorations(diff, state.annotations, showBaseline) : undefined, [diff, displayGraph, showBaseline, state]);
  const editCount = diff ? countDiffTouches(diff) : 0;
  const quickLabels = useMemo(() => getQuickLabels(), []);
  const apply = useCallback((edit: (graph: Graph) => Graph) => {
    graphReview.applyEdit(path, edit);
  }, [graphReview, path]);

  const tryClose = useCallback(() => {
    if (state?.dirty) {
      const discard = window.confirm(
        'You have unsaved graph changes that are not saved to disk. Close the editor and discard them?',
      );
      if (!discard) return;
    }
    onClose();
  }, [onClose, state?.dirty]);

  const revertToProposed = useCallback(() => {
    const confirmed = window.confirm(
      'Revert to the agent-proposed graph? Your edits in this session will be discarded and the proposed graph will be restored.',
    );
    if (!confirmed) return;
    graphReview.revert(path);
  }, [graphReview, path]);

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    apply((current) => {
      if (selection.type === 'node') {
        const positions = { ...(current.layout?.positions ?? {}) };
        delete positions[selection.id];
        return {
          ...current,
          nodes: current.nodes.filter((node) => node.id !== selection.id),
          edges: current.edges.filter((edge) => edge.source !== selection.id && edge.target !== selection.id),
          layout: { positions },
        };
      }
      return { ...current, edges: current.edges.filter((edge) => edge.id !== selection.id) };
    });
    setSelection(null);
    setEditing(null);
  }, [apply, selection]);

  const deleteSelectionRef = useRef(deleteSelection);
  deleteSelectionRef.current = deleteSelection;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (editingRef.current) setEditing(null);
        else if (annotatingNodeIdRef.current) setAnnotatingNodeId(null);
        else tryClose();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) graphReview.redo(path);
        else graphReview.undo(path);
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        if (isFormElement(event.target)) return;
        event.preventDefault();
        deleteSelectionRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [graphReview, path, tryClose]);

  const cancelLabelEdit = useCallback(() => setEditing(null), []);

  const commitNodeLabel = useCallback((nodeId: string, nextLabel: string) => {
    setEditing(null);
    const label = nextLabel.trim();
    if (!label) return;
    apply((current) => {
      const node = current.nodes.find((candidate) => candidate.id === nodeId);
      if (node?.label === label) return current;
      return { ...current, nodes: current.nodes.map((candidate) => candidate.id === nodeId ? { ...candidate, label } : candidate) };
    });
  }, [apply]);

  const commitEdgeLabel = useCallback((edgeId: string, nextLabel: string) => {
    const label = nextLabel.trim();
    apply((current) => {
      const edge = current.edges.find((candidate) => candidate.id === edgeId);
      if ((edge?.label ?? '') === label) return current;
      return { ...current, edges: current.edges.map((candidate) => candidate.id === edgeId ? { ...candidate, label } : candidate) };
    });
    setEditing(null);
  }, [apply]);

  if (!state || !graph || !displayGraph) return null;

  function placeNewNode(): { x: number; y: number } {
    const taken = Object.values(graph.layout?.positions ?? {});
    let candidate = { x: 120 + taken.length * 24, y: 120 };
    const instance = flowInstanceRef.current;
    const rect = canvasWrapRef.current?.getBoundingClientRect();
    if (instance && rect) {
      const center = instance.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      candidate = { x: center.x - NODE_WIDTH / 2, y: center.y - NODE_HEIGHT / 2 };
    }
    const overlaps = (p: { x: number; y: number }) => taken.some((t) => Math.abs(t.x - p.x) < NODE_WIDTH * 0.7 && Math.abs(t.y - p.y) < NODE_HEIGHT * 1.1);
    for (let guard = 0; overlaps(candidate) && guard < 40; guard += 1) {
      candidate = { x: candidate.x + 28, y: candidate.y + 28 };
    }
    return candidate;
  }

  function addNode(kind: string, position?: { x: number; y: number }) {
    const id = uniqueId(slugify(DEFAULT_NODE_LABEL), new Set(graph.nodes.map((node) => node.id)));
    const at = position ?? placeNewNode();
    apply((current) => {
      const nextNode: GraphNode = { id, label: DEFAULT_NODE_LABEL, kind };
      const positions = { ...(current.layout?.positions ?? {}), [id]: at };
      return { ...current, nodes: [...current.nodes, nextNode], layout: { positions } };
    });
    // Select and immediately open the rename editor so a new node is never a
    // mystery "New node" — the user names it right where it appears.
    setSelection({ type: 'node', id });
    setEditing({ type: 'node', id });
  }

  function editNodeLabel(nodeId: string) {
    if (!graph.nodes.some((candidate) => candidate.id === nodeId)) return;
    setSelection({ type: 'node', id: nodeId });
    setEditing({ type: 'node', id: nodeId });
  }

  function editEdgeLabel(edgeId: string) {
    if (!graph.edges.some((candidate) => candidate.id === edgeId)) return;
    setSelection({ type: 'edge', id: edgeId });
    setEditing({ type: 'edge', id: edgeId });
  }

  function addEdge(source: string, target: string) {
    apply((current) => {
      const id = uniqueId(`${source}->${target}`, new Set(current.edges.map((edge) => edge.id)));
      const edge: GraphEdge = { id, source, target, kind: 'sync' };
      return { ...current, edges: [...current.edges, edge] };
    });
  }

  function saveAnnotation(text: string, quickLabel?: QuickLabel) {
    if (!annotatingNodeId || !text.trim()) return;
    const node = graph?.nodes.find((candidate) => candidate.id === annotatingNodeId);
    if (!node) return;
    graphReview.addAnnotation({
      graphPath: path,
      nodeId: node.id,
      nodeLabel: node.label,
      text: text.trim(),
      ...(quickLabel ? { isQuickLabel: true, quickLabelTip: quickLabel.tip } : {}),
    });
    setAnnotationText('');
    setAnnotatingNodeId(null);
  }

  function saveGraph() {
    void graphReview.save(path).then((result) => {
      if (!isGraphSaveFailure(result)) return;
      if (result.code === 'conflict') {
        onSaveConflict?.({ path, message: result.message, currentText: result.currentText, currentHash: result.currentHash });
        return;
      }
      onSaveConflict?.({ path, message: result.message });
    });
  }

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-background/95 p-3 backdrop-blur-sm md:p-5">
      <div className="mx-auto flex h-full max-w-[min(98vw,116rem)] flex-col gap-3">
        <header className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-foreground">{graph.title}</div>
            <div className="truncate font-mono">{path}</div>
          </div>
          <button onClick={tryClose} className="rounded-md border border-border/60 bg-card/70 px-2.5 py-1.5 text-foreground hover:bg-card">Close</button>
        </header>

        {conflict ? (
          <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
            <div className="font-semibold">The file changed on disk while you were editing.</div>
            <div className="mt-1 text-amber-100/80">Choose whether to overwrite disk or reload the file.</div>
            {conflict.currentText && conflict.currentHash ? (
              <div className="mt-2 flex gap-2">
                <button className="rounded bg-amber-400/20 px-2 py-1 hover:bg-amber-400/30" onClick={() => onReloadTheirs?.(conflict.currentText ?? '', conflict.currentHash ?? '')}>Reload theirs</button>
                <button className="rounded bg-amber-400/20 px-2 py-1 hover:bg-amber-400/30" onClick={() => onOverwriteMine?.(conflict.currentHash ?? '')}>Overwrite mine</button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="min-h-0 flex-1">
          <div className="flex h-full min-h-[26rem] min-w-0 flex-col overflow-hidden rounded-xl border border-border/40 bg-muted/20 xl:min-h-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/40 bg-card/70 px-3 py-2 text-xs">
              {/* Node palette — each button shows its actual shape + color so the canvas result is predictable */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5" role="group" aria-label="Add node">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">Add</span>
                {PALETTE_KINDS.map((kind) => {
                  const style = styleForKind(kind);
                  return (
                    <button
                      key={kind}
                      className="flex items-center gap-1.5 rounded-md border border-border/50 py-1 pl-1.5 pr-2 font-medium hover:bg-muted"
                      onClick={() => addNode(kind)}
                      title={NODE_KIND_TOOLTIPS[kind] ?? `Add ${NODE_KIND_LABELS[kind] ?? kind} node`}
                    >
                      <ShapeGlyph shape={shapeForKind(kind)} color={style.border} />
                      {NODE_KIND_LABELS[kind] ?? kind}
                    </button>
                  );
                })}
              </div>

              <span className="h-5 w-px bg-border/60" aria-hidden="true" />

              {/* Group 2: history */}
              <div className="flex items-center gap-1.5" role="group" aria-label="History">
                <button className="rounded-md border border-border/50 px-2 py-1 hover:bg-muted disabled:opacity-45" onClick={() => graphReview.undo(path)} disabled={!graphReview.canUndo(path)} title="Undo (⌘Z)">↩ Undo</button>
                <button className="rounded-md border border-border/50 px-2 py-1 hover:bg-muted disabled:opacity-45" onClick={() => graphReview.redo(path)} disabled={!graphReview.canRedo(path)} title="Redo (⇧⌘Z)">↪ Redo</button>
              </div>

              <span className="h-5 w-px bg-border/60" aria-hidden="true" />

              {/* Group 3: view */}
              <div className="flex items-center gap-1.5" role="group" aria-label="View">
                <button className="rounded-md border border-border/50 px-2 py-1 hover:bg-muted" onClick={() => apply((current) => ({ ...current, layout: { positions: dagrePositions(current) } }))} title="Automatically arrange all nodes">⇅ Auto-layout</button>
                <button className={`rounded-md border px-2 py-1 hover:bg-muted ${showBaseline ? 'border-primary/60 bg-primary/10 text-foreground' : 'border-border/50'}`} onClick={() => setShowBaseline((value) => !value)} aria-pressed={showBaseline} title="Toggle ghosts of the original proposed graph">◌ Baseline</button>
              </div>

              {/* Contextual actions: appear only with a selection */}
              {selection ? (
                <div className="ml-auto flex items-center gap-1.5">
                  {selection.type === 'node' ? (
                    <button
                      className="rounded-md border border-border/50 px-2 py-1 hover:bg-muted"
                      onClick={() => setAnnotatingNodeId(selection.id)}
                    >
                      Annotate
                    </button>
                  ) : null}
                  <button
                    className="rounded-md border border-red-400/50 bg-red-500/10 px-2 py-1 font-medium text-red-300 hover:bg-red-500/20"
                    onClick={deleteSelection}
                    title="Delete selection (⌫)"
                  >
                    ✕ Delete {selection.type}
                  </button>
                </div>
              ) : null}
            </div>
            <div className="border-b border-border/30 px-3 py-1.5 text-[11px] text-muted-foreground">
              Hover a node and drag from any side to connect · double-click a label to rename · double-click empty canvas to add · Backspace deletes the selection.
            </div>
            <div ref={canvasWrapRef} className="min-h-0 flex-1">
              <GraphCanvas
                graph={displayGraph}
                decorations={decorations}
                editingNodeId={editing?.type === 'node' ? editing.id : undefined}
                onNodeLabelCommit={commitNodeLabel}
                onNodeLabelCancel={cancelLabelEdit}
                editingEdgeId={editing?.type === 'edge' ? editing.id : undefined}
                onEdgeLabelCommit={commitEdgeLabel}
                onEdgeLabelCancel={cancelLabelEdit}
                onReady={(instance) => { flowInstanceRef.current = instance; }}
                interactive
                className="h-full w-full"
                onPaneDoubleClick={(position) => addNode('service', position)}
                onNodeDoubleClick={editNodeLabel}
                onEdgeDoubleClick={editEdgeLabel}
                onNodeClick={(id) => setSelection({ type: 'node', id })}
                onEdgeClick={(id) => setSelection({ type: 'edge', id })}
                onPaneClick={() => { setSelection(null); setEditing(null); }}
                onConnect={(connection) => connection.source && connection.target ? addEdge(connection.source, connection.target) : undefined}
                onNodeDragStop={(nodeId, position) => apply((current) => ({
                  ...current,
                  layout: { positions: { ...(current.layout?.positions ?? {}), [nodeId]: position } },
                }))}
              />
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 rounded-xl border border-border/40 bg-card/80 px-3 py-2 text-xs">
          <span className="text-muted-foreground">{editCount} pending graph edit{editCount === 1 ? '' : 's'}</span>
          <div className="flex gap-2">
            <button className="rounded-md border border-border/50 px-3 py-1.5 hover:bg-muted" onClick={revertToProposed}>Revert to proposed</button>
            <button className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50" disabled={!state.dirty} onClick={saveGraph}>Save graph</button>
          </div>
        </footer>

        {annotatingNodeId ? (
          <div className="absolute right-8 top-24 w-72 overflow-hidden rounded-xl border border-border/60 bg-popover shadow-2xl">
            <QuickLabelDropdown labels={quickLabels} onSelect={(label) => saveAnnotation(`${label.emoji} ${label.text}`, label)} />
            <div className="border-t border-border/40 p-2">
              <textarea value={annotationText} onChange={(event) => setAnnotationText(event.target.value)} placeholder="Add node note…" className="min-h-24 w-full resize-y rounded border border-border bg-background p-2 text-xs" />
              <div className="mt-2 flex justify-end gap-2">
                <button className="rounded px-2 py-1 text-muted-foreground hover:bg-muted" onClick={() => setAnnotatingNodeId(null)}>Cancel</button>
                <button className="rounded bg-primary px-2 py-1 text-primary-foreground disabled:opacity-50" disabled={!annotationText.trim()} onClick={() => saveAnnotation(annotationText)}>Add</button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

function isGraphSaveFailure(result: GraphSaveResult): result is Exclude<GraphSaveResult, { ok: true }> {
  return result.ok === false;
}

function isFormElement(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

function slugify(label: string): string {
  const slug = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug || 'node';
}

function uniqueId(base: string, existing: ReadonlySet<string>): string {
  if (!existing.has(base)) return base;
  let index = 2;
  while (existing.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function mergeRemovedElements(baseline: Graph, graph: Graph, diff: GraphDiff): Graph {
  const currentNodeIds = new Set(graph.nodes.map((node) => node.id));
  const nodes = [...graph.nodes, ...diff.removedNodes.filter((node) => !currentNodeIds.has(node.id))];
  const currentEdgeIds = new Set(graph.edges.map((edge) => edge.id));
  const edges = [...graph.edges, ...diff.removedEdges.filter((edge) => !currentEdgeIds.has(edge.id))];
  return {
    ...graph,
    nodes,
    edges,
    groups: graph.groups ?? baseline.groups,
    layout: { positions: { ...(baseline.layout?.positions ?? {}), ...(graph.layout?.positions ?? {}) } },
  };
}

function buildDecorations(diff: GraphDiff, annotations: ReadonlyArray<{ nodeId: string }>, showBaseline: boolean): GraphCanvasDecorations {
  const nodeTones = new Map<string, GraphElementTone>();
  const edgeTones = new Map<string, GraphElementTone>();
  const annotationCounts = new Map<string, number>();
  for (const node of diff.addedNodes) nodeTones.set(node.id, 'added');
  for (const change of diff.changedNodes) nodeTones.set(change.id, 'changed');
  for (const edge of diff.addedEdges) edgeTones.set(edge.id, 'added');
  for (const change of diff.changedEdges) edgeTones.set(change.id, 'changed');
  if (showBaseline) {
    for (const node of diff.removedNodes) nodeTones.set(node.id, 'removed');
    for (const edge of diff.removedEdges) edgeTones.set(edge.id, 'removed');
  }
  for (const annotation of annotations) {
    annotationCounts.set(annotation.nodeId, (annotationCounts.get(annotation.nodeId) ?? 0) + 1);
  }
  return { nodes: nodeTones, edges: edgeTones, annotationCounts };
}
