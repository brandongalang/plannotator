import { useCallback, useMemo, useRef, useState } from 'react';
import {
  countDiffTouches,
  diffGraphs,
  serializeGraph,
  type Graph,
  type GraphNode,
} from '@plannotator/graph-model';
import type { GraphFeedbackItem } from '@plannotator/shared/graph-feedback';
import type { GraphAnnotation, GraphEditSummary, GraphReviewState } from './types';

export type GraphSaveResult =
  | { ok: true; hash: string }
  | { ok: false; code: 'conflict'; message: string; currentText: string; currentHash: string }
  | { ok: false; code: 'invalid-request' | 'not-writable' | 'write-failed'; message: string };

export type GraphReview = {
  readonly graphs: ReadonlyMap<string, GraphReviewState>;
  readonly hasDirtyGraphs: boolean;
  readonly graphEditCount: number;
  readonly graphAnnotationCount: number;
  readonly registerGraph: (path: string, graph: Graph, hash: string) => void;
  readonly applyEdit: (path: string, edit: (graph: Graph) => Graph) => void;
  readonly undo: (path: string) => void;
  readonly redo: (path: string) => void;
  readonly canUndo: (path: string) => boolean;
  readonly canRedo: (path: string) => boolean;
  readonly addAnnotation: (annotation: Omit<GraphAnnotation, 'id' | 'createdAt'>) => void;
  readonly removeAnnotation: (id: string) => void;
  readonly save: (path: string, options?: { baseHash?: string }) => Promise<GraphSaveResult>;
  readonly saveAllDirty: () => Promise<GraphSaveResult | null>;
  readonly revert: (path: string) => void;
  readonly getGraphFeedbackItems: () => GraphFeedbackItem[];
  readonly getGraphAnnotations: () => GraphAnnotation[];
  readonly getDirtyGraphSummaries: () => GraphEditSummary[];
  readonly acceptDiskGraph: (path: string, graph: Graph, hash: string) => void;
  readonly reloadDiskGraph: (path: string, graph: Graph, hash: string) => void;
  readonly watchGraphDirectory: (dirPath: string, onChanged: () => void) => () => void;
};

type HistoryState = {
  undo: Graph[];
  redo: Graph[];
};

type GraphSaveResponse = {
  ok?: unknown;
  hash?: unknown;
  code?: unknown;
  message?: unknown;
  currentText?: unknown;
  currentHash?: unknown;
};

type Watcher = {
  dirPath: string;
  callbacks: Set<() => void>;
  source: EventSource | null;
  disabled: boolean;
};

const HISTORY_LIMIT = 50;
const watchers = new Map<string, Watcher>();
function graphAnnotations(state: GraphReviewState | undefined): GraphAnnotation[] {
  return state ? state.annotations : [];
}

function graphStateWithCurrent(
  state: GraphReviewState,
  current: Graph,
  fields: Partial<Omit<GraphReviewState, 'current' | 'dirty'>> = {},
): GraphReviewState {
  const diskText = fields.diskText ?? state.diskText;
  return {
    ...state,
    ...fields,
    current,
    dirty: serializeGraph(current) !== diskText,
  };
}


export function useGraphReview(): GraphReview {
  const [graphs, setGraphs] = useState<Map<string, GraphReviewState>>(() => new Map());
  const historyRef = useRef<Map<string, HistoryState>>(new Map());

  const hasDirtyGraphs = useMemo(() => {
    for (const state of graphs.values()) {
      if (state.dirty) return true;
    }
    return false;
  }, [graphs]);

  const graphEditCount = useMemo(() => {
    let count = 0;
    for (const state of graphs.values()) {
      count += countDiffTouches(diffGraphs(state.baseline, state.current));
    }
    return count;
  }, [graphs]);

  const graphAnnotationCount = useMemo(() => {
    let count = 0;
    for (const state of graphs.values()) count += state.annotations.length;
    return count;
  }, [graphs]);

  const registerGraph = useCallback((path: string, graph: Graph, hash: string) => {
    setGraphs((current) => {
      const existing = current.get(path);
      if (existing) return current;
      const next = new Map(current);
      const diskText = serializeGraph(graph);
      next.set(path, { baseline: graph, baselineHash: hash, diskText, current: graph, annotations: [], dirty: false });
      return next;
    });
  }, []);

  const applyEdit = useCallback((path: string, edit: (graph: Graph) => Graph) => {
    setGraphs((current) => {
      const state = current.get(path);
      if (!state) return current;
      const edited = edit(state.current);
      if (edited === state.current) return current;
      const history = historyFor(historyRef.current, path);
      history.undo.push(state.current);
      if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
      history.redo = [];
      const next = new Map(current);
      next.set(path, graphStateWithCurrent(state, edited));
      return next;
    });
  }, []);

  const undo = useCallback((path: string) => {
    setGraphs((current) => {
      const state = current.get(path);
      const history = historyRef.current.get(path);
      const previous = history?.undo.pop();
      if (!state || !history || !previous) return current;
      history.redo.push(state.current);
      const next = new Map(current);
      next.set(path, graphStateWithCurrent(state, previous));
      return next;
    });
  }, []);

  const redo = useCallback((path: string) => {
    setGraphs((current) => {
      const state = current.get(path);
      const history = historyRef.current.get(path);
      const restored = history?.redo.pop();
      if (!state || !history || !restored) return current;
      history.undo.push(state.current);
      const next = new Map(current);
      next.set(path, graphStateWithCurrent(state, restored));
      return next;
    });
  }, []);

  const canUndo = useCallback((path: string) => (historyRef.current.get(path)?.undo.length ?? 0) > 0, []);
  const canRedo = useCallback((path: string) => (historyRef.current.get(path)?.redo.length ?? 0) > 0, []);

  const addAnnotation = useCallback((annotation: Omit<GraphAnnotation, 'id' | 'createdAt'>) => {
    setGraphs((current) => {
      const state = current.get(annotation.graphPath);
      if (!state) return current;
      const next = new Map(current);
      next.set(annotation.graphPath, {
        ...state,
        annotations: [...state.annotations, { ...annotation, id: makeAnnotationId(), createdAt: Date.now() }],
      });
      return next;
    });
  }, []);

  const removeAnnotation = useCallback((id: string) => {
    setGraphs((current) => {
      let changed = false;
      const next = new Map(current);
      for (const [path, state] of current) {
        const annotations = state.annotations.filter((annotation) => annotation.id !== id);
        if (annotations.length !== state.annotations.length) {
          next.set(path, { ...state, annotations });
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, []);

  const save = useCallback(async (path: string, options?: { baseHash?: string }): Promise<GraphSaveResult> => {
    const state = graphs.get(path);
    if (!state) return { ok: false, code: 'invalid-request', message: 'Graph is not loaded.' };
    const text = serializeGraph(state.current);
    const baselineText = serializeGraph(state.baseline);
    if (text !== state.diskText && text === baselineText && options?.baseHash === undefined) {
      return {
        ok: false,
        code: 'conflict',
        message: 'The saved graph on disk differs from the agent proposal. Choose whether to overwrite disk or reload the file.',
        currentText: state.diskText,
        currentHash: state.baselineHash,
      };
    }
    const response = await fetch('/api/graph/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, text, baseHash: options?.baseHash ?? state.baselineHash }),
    });
    const body = parseGraphSaveResponse(await response.json());
    if (!response.ok || !body.ok) {
      return body.ok ? { ok: false, code: 'write-failed', message: 'Save failed.' } : body;
    }
    // Preserve baseline as the agent-proposed graph after saving. The new
    // baselineHash is the disk concurrency token; diffGraphs(baseline,current)
    // remains the approve/deny feedback payload for saved graph revisions.
    setGraphs((current) => {
      const latest = current.get(path);
      if (!latest) return current;
      const next = new Map(current);
      next.set(path, graphStateWithCurrent(latest, latest.current, { baselineHash: body.hash, diskText: text }));
      return next;
    });
    return body;
  }, [graphs]);

  const saveAllDirty = useCallback(async (): Promise<GraphSaveResult | null> => {
    const dirtyPaths = Array.from(graphs).flatMap(([path, state]) => state.dirty ? [path] : []);
    for (const path of dirtyPaths) {
      const result = await save(path);
      if (!result.ok) return result;
    }
    return null;
  }, [graphs, save]);

  const revert = useCallback((path: string) => {
    setGraphs((current) => {
      const state = current.get(path);
      if (!state) return current;
      historyRef.current.delete(path);
      const next = new Map(current);
      next.set(path, graphStateWithCurrent(state, state.baseline));
      return next;
    });
  }, []);

  const acceptDiskGraph = useCallback((path: string, graph: Graph, hash: string) => {
    setGraphs((current) => {
      const state = current.get(path);
      const diskText = serializeGraph(graph);
      const next = new Map(current);
      if (!state) {
        next.set(path, { baseline: graph, baselineHash: hash, diskText, current: graph, annotations: [], dirty: false });
        return next;
      }
      // Never clobber unsaved reviewer edits: if the local graph has diverged
      // from disk, leave state untouched — GraphBlock surfaces the conflict.
      // (This guards the stale-closure race where GraphBlock's dirty check ran
      // before the fetch that produced this update.)
      if (serializeGraph(state.current) !== state.diskText) return current;
      // No-op when disk matches what we already hold (avoids churn on echo events).
      if (state.baselineHash === hash && serializeGraph(state.current) === diskText) return current;
      next.set(path, graphStateWithCurrent(state, graph, { baseline: graph, baselineHash: hash, diskText }));
      return next;
    });
  }, []);

  const reloadDiskGraph = useCallback((path: string, graph: Graph, hash: string) => {
    setGraphs((current) => {
      const state = current.get(path);
      historyRef.current.delete(path);
      const next = new Map(current);
      const diskText = serializeGraph(graph);
      next.set(path, { baseline: graph, baselineHash: hash, diskText, current: graph, annotations: graphAnnotations(state), dirty: false });
      return next;
    });
  }, []);


  const getGraphFeedbackItems = useCallback((): GraphFeedbackItem[] => {
    const items: GraphFeedbackItem[] = [];
    for (const [path, state] of graphs) {
      const diff = diffGraphs(state.baseline, state.current);
      items.push({
        id: state.current.id,
        title: state.current.title,
        path,
        diff,
        annotations: state.annotations.map((annotation) => {
          const node = findNode(state.current, annotation.nodeId) ?? findNode(state.baseline, annotation.nodeId);
          return {
            nodeId: annotation.nodeId,
            nodeLabel: annotation.nodeLabel,
            nodeKind: node?.kind ?? 'unknown',
            text: annotation.text,
            ...(annotation.quickLabelTip ? { quickLabelTip: annotation.quickLabelTip } : {}),
          };
        }),
      });
    }
    return items;
  }, [graphs]);

  const getGraphAnnotations = useCallback((): GraphAnnotation[] => {
    return Array.from(graphs.values()).flatMap(graphAnnotations);
  }, [graphs]);

  const getDirtyGraphSummaries = useCallback((): GraphEditSummary[] => {
    return Array.from(graphs).flatMap(([path, state]) => {
      if (!state.dirty) return [];
      const editCount = countDiffTouches(diffGraphs(state.baseline, state.current));
      return [{ path, title: state.current.title, editCount }];
    });
  }, [graphs]);

  const watchGraphDirectory = useCallback((dirPath: string, onChanged: () => void): (() => void) => {
    if (typeof EventSource === 'undefined') return () => undefined;
    let watcher = watchers.get(dirPath);
    if (!watcher) {
      watcher = { dirPath, callbacks: new Set(), source: null, disabled: false };
      watchers.set(dirPath, watcher);
    }
    watcher.callbacks.add(onChanged);
    openWatcher(watcher);
    return () => {
      const active = watchers.get(dirPath);
      if (!active) return;
      active.callbacks.delete(onChanged);
      if (active.callbacks.size === 0) {
        active.source?.close();
        watchers.delete(dirPath);
      }
    };
  }, []);

  return useMemo(() => ({
    graphs,
    hasDirtyGraphs,
    graphEditCount,
    graphAnnotationCount,
    registerGraph,
    applyEdit,
    undo,
    redo,
    canUndo,
    canRedo,
    addAnnotation,
    removeAnnotation,
    save,
    saveAllDirty,
    revert,
    getGraphFeedbackItems,
    getGraphAnnotations,
    getDirtyGraphSummaries,
    acceptDiskGraph,
    reloadDiskGraph,
    watchGraphDirectory,
  }), [
    graphs,
    hasDirtyGraphs,
    graphEditCount,
    graphAnnotationCount,
    registerGraph,
    applyEdit,
    undo,
    redo,
    canUndo,
    canRedo,
    addAnnotation,
    removeAnnotation,
    save,
    saveAllDirty,
    revert,
    getGraphFeedbackItems,
    getGraphAnnotations,
    getDirtyGraphSummaries,
    acceptDiskGraph,
    reloadDiskGraph,
    watchGraphDirectory,
  ]);
}

function historyFor(histories: Map<string, HistoryState>, path: string): HistoryState {
  const existing = histories.get(path);
  if (existing) return existing;
  const created: HistoryState = { undo: [], redo: [] };
  histories.set(path, created);
  return created;
}

function findNode(graph: Graph, nodeId: string): GraphNode | undefined {
  return graph.nodes.find((node) => node.id === nodeId);
}

function makeAnnotationId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `graph-ann-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function parseGraphSaveResponse(value: unknown): GraphSaveResult {
  if (!value || typeof value !== 'object') {
    return { ok: false, code: 'write-failed', message: 'Save failed.' };
  }
  const response: GraphSaveResponse = value;
  if (response.ok === true && typeof response.hash === 'string') {
    return { ok: true, hash: response.hash };
  }
  const message = typeof response.message === 'string' ? response.message : 'Save failed.';
  if (
    response.code === 'conflict' &&
    typeof response.currentText === 'string' &&
    typeof response.currentHash === 'string'
  ) {
    return {
      ok: false,
      code: 'conflict',
      message,
      currentText: response.currentText,
      currentHash: response.currentHash,
    };
  }
  if (response.code === 'invalid-request' || response.code === 'not-writable' || response.code === 'write-failed') {
    return { ok: false, code: response.code, message };
  }
  return { ok: false, code: 'write-failed', message };
}

function openWatcher(watcher: Watcher): void {
  if (watcher.disabled || watcher.source) return;
  const params = new URLSearchParams();
  params.set('dirPath', watcher.dirPath);
  const source = new EventSource(`/api/reference/files/stream?${params.toString()}`);
  watcher.source = source;
  source.onmessage = (event) => {
    const data = parseWatchEvent(event.data);
    if (data?.type !== 'changed') return;
    for (const callback of watcher.callbacks) callback();
  };
  source.onerror = () => {
    source.close();
    watcher.source = null;
  };
}

function parseWatchEvent(data: string): { type: 'changed' | 'ready' } | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (parsed && typeof parsed === 'object' && 'type' in parsed) {
      const type = parsed.type;
      if (type === 'changed' || type === 'ready') return { type };
    }
  } catch {
    return null;
  }
  return null;
}
