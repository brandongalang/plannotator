import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GraphValidationError, parseGraph, parseGraphFence, type Graph } from '@plannotator/graph-model';
import type { Block } from '@plannotator/ui/types';
import { GraphCanvas } from './GraphCanvas';
import { GraphEditorOverlay, type GraphConflictState } from './GraphEditorOverlay';
import type { GraphReview } from './useGraphReview';

type GraphBlockProps = {
  readonly block: Block;
  readonly projectRoot: string | null;
  readonly graphReview: GraphReview;
};

type GraphReadState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly path: string }
  | { readonly status: 'ready'; readonly path: string; readonly graph: Graph; readonly text: string; readonly hash: string }
  | { readonly status: 'error'; readonly path?: string; readonly message: string; readonly detail?: string };

type GraphReadResponse = {
  readonly graph?: Graph;
  readonly text?: string;
  readonly hash?: string;
  readonly path?: string;
  readonly error?: string;
};

const GraphBlockImpl: React.FC<GraphBlockProps> = ({ block, projectRoot, graphReview }) => {
  const parsedFence = useMemo(() => parseGraphFence(block.content), [block.content]);
  const [state, setState] = useState<GraphReadState>({ status: 'idle' });
  const [showSource, setShowSource] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [conflict, setConflict] = useState<GraphConflictState | null>(null);
  const graphsRef = useRef(graphReview.graphs);
  graphsRef.current = graphReview.graphs;

  const fetchGraph = useCallback(async (path: string, signal?: AbortSignal): Promise<GraphReadResponse> => {
    const response = await fetch(`/api/graph?path=${encodeURIComponent(path)}`, { signal });
    const body = await response.json();
    if (!isGraphReadResponse(body)) {
      throw new GraphValidationError('Graph response was malformed', path);
    }
    if (!response.ok) {
      throw new GraphValidationError(body.error ?? `Graph request failed with ${response.status}`, body.path ?? path);
    }
    if (!body.graph || typeof body.text !== 'string' || typeof body.hash !== 'string') {
      throw new GraphValidationError('Graph response was missing graph data', body.path ?? path);
    }
    return body;
  }, []);

  useEffect(() => {
    setShowSource(false);
    setIsEditing(false);
    setConflict(null);
  }, [block.content]);

  useEffect(() => {
    if ('error' in parsedFence) {
      setState({ status: 'error', message: parsedFence.error, detail: block.content });
      return undefined;
    }

    const controller = new AbortController();
    setState({ status: 'loading', path: parsedFence.path });

    fetchGraph(parsedFence.path, controller.signal)
      .then((result) => {
        if (!result.graph || !result.text || !result.hash) return;
        setState({ status: 'ready', graph: result.graph, text: result.text, hash: result.hash, path: result.path ?? parsedFence.path });
        graphReview.registerGraph(result.path ?? parsedFence.path, result.graph, result.hash);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        const message = cause instanceof Error ? cause.message : 'Failed to load graph';
        const path = cause instanceof GraphValidationError ? cause.path : parsedFence.path;
        setState({ status: 'error', path, message });
      });

    return () => controller.abort();
  }, [block.content, fetchGraph, graphReview.registerGraph, parsedFence]);

  useEffect(() => {
    if ('error' in parsedFence || !projectRoot) return undefined;
    const dirPath = `${projectRoot.replace(/\/$/, '')}/.plannotator/graphs`;
    return graphReview.watchGraphDirectory(dirPath, () => {
      const reviewState = graphsRef.current.get(parsedFence.path);
      void fetchGraph(parsedFence.path)
        .then((result) => {
          if (!result.graph || !result.text || !result.hash) return;
          if (reviewState?.dirty) {
            setConflict({ path: parsedFence.path, message: 'The file changed on disk while you were editing.', currentText: result.text, currentHash: result.hash });
            return;
          }
          setState({ status: 'ready', graph: result.graph, text: result.text, hash: result.hash, path: result.path ?? parsedFence.path });
          graphReview.acceptDiskGraph(result.path ?? parsedFence.path, result.graph, result.hash);
        })
        .catch(() => undefined);
    });
  }, [fetchGraph, graphReview.acceptDiskGraph, graphReview.watchGraphDirectory, parsedFence, projectRoot]);

  if (state.status === 'error') {
    return <GraphErrorCard title="Graph Error" message={state.message} path={state.path} detail={state.detail} />;
  }

  const path = state.status === 'ready' ? state.path : 'error' in parsedFence ? '' : parsedFence.path;
  const reviewState = graphReview.graphs.get(path);
  const graph = reviewState?.current ?? (state.status === 'ready' ? state.graph : undefined);
  const graphTitle = graph?.title ?? 'Graph';
  const sourceText = state.status === 'ready' ? state.text : block.content;

  const inlineSource = (
    <pre className="overflow-x-auto rounded-lg border border-border/30 bg-muted/50 p-4 text-[13px]">
      <code className="hljs font-mono language-json">{sourceText}</code>
    </pre>
  );

  const diagramBody = graph ? (
    <GraphCanvas
      graph={graph}
      className="h-[min(65vh,36rem)] min-h-[20rem] overflow-hidden rounded-xl border border-border/30 bg-muted/30"
    />
  ) : (
    <GraphLoadingSkeleton path={state.status === 'loading' ? state.path : undefined} />
  );

  const handleReloadTheirs = (text: string, hash: string) => {
    try {
      const theirs = parseGraph(text);
      graphReview.reloadDiskGraph(path, theirs, hash);
      setState({ status: 'ready', path, graph: theirs, text, hash });
      setConflict(null);
    } catch (cause: unknown) {
      const message = cause instanceof Error ? cause.message : 'Failed to parse graph from disk';
      setConflict({ path, message });
    }
  };

  const handleOverwriteMine = (baseHash: string) => {
    void graphReview.save(path, { baseHash }).then((result) => {
      if (result.ok) {
        setConflict(null);
      } else if (result.code === 'conflict') {
        setConflict({ path, message: result.message, currentText: result.currentText, currentHash: result.currentHash });
      } else {
        setConflict({ path, message: result.message });
      }
    });
  };

  return (
    <>
      <div className="my-5 overflow-hidden rounded-xl border border-border/40 bg-muted/20" data-block-id={block.id} data-graph-root={projectRoot ?? undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/35 bg-card/65 px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-foreground">{graphTitle}</div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">{path}</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowSource(!showSource)}
              className="rounded-md border border-border/50 bg-background/60 px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              title={showSource ? 'Show diagram' : 'Show JSON source'}
              aria-label={showSource ? 'Show diagram' : 'Show source'}
            >
              {showSource ? 'Show diagram' : '{ } Source'}
            </button>
            {!showSource && state.status === 'ready' ? (
              <button
                onClick={() => setIsEditing(true)}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                title="Edit graph"
                aria-label="Edit graph"
              >
                Edit graph
              </button>
            ) : null}
          </div>
        </div>
        {conflict ? (
          <div className="m-3 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
            The file changed on disk while you were editing.
          </div>
        ) : null}
        <div className="p-3">
          {showSource ? inlineSource : diagramBody}
        </div>
      </div>

      {!showSource && state.status === 'ready' && isEditing ? (
        <GraphEditorOverlay
          path={state.path}
          graphReview={graphReview}
          onClose={() => setIsEditing(false)}
          conflict={conflict}
          onClearConflict={() => setConflict(null)}
          onReloadTheirs={handleReloadTheirs}
          onOverwriteMine={handleOverwriteMine}
          onSaveConflict={setConflict}
        />
      ) : null}
    </>
  );
};

function isGraphReadResponse(value: unknown): value is GraphReadResponse {
  return Boolean(value) && typeof value === 'object';
}

function GraphLoadingSkeleton({ path }: { readonly path?: string }) {
  return (
    <div className="h-[min(65vh,36rem)] min-h-[20rem] rounded-xl border border-border/30 bg-muted/20 p-4">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="h-4 w-44 animate-pulse rounded bg-muted" />
        {path ? <span className="truncate text-xs text-muted-foreground">{path}</span> : null}
      </div>
      <div className="grid h-[calc(100%-2rem)] grid-cols-3 gap-4">
        <div className="animate-pulse rounded-xl bg-muted/60" />
        <div className="animate-pulse rounded-xl bg-muted/40" />
        <div className="animate-pulse rounded-xl bg-muted/60" />
      </div>
    </div>
  );
}

function GraphErrorCard({ title, message, path, detail }: { readonly title: string; readonly message: string; readonly path?: string; readonly detail?: string }) {
  return (
    <div className="my-5 overflow-hidden rounded-lg border border-border/50 bg-muted/20">
      <div className="flex items-center gap-2 border-b border-border/40 bg-muted/30 px-3 py-2">
        <span className="text-xs font-medium text-foreground">{title}</span>
      </div>
      <div className="space-y-2 p-3 text-xs text-muted-foreground">
        <p>{message}</p>
        {path ? <p className="font-mono">{path}</p> : null}
      </div>
      {detail ? (
        <pre className="overflow-x-auto border-t border-border/30 bg-muted/30 p-3 text-xs text-muted-foreground">
          <code>{detail}</code>
        </pre>
      ) : null}
    </div>
  );
}

export const GraphBlock = React.memo(
  GraphBlockImpl,
  (prev, next) => prev.block.id === next.block.id && prev.block.content === next.block.content && prev.projectRoot === next.projectRoot && prev.graphReview === next.graphReview,
);
