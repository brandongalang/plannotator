import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { GraphValidationError, parseGraphFence, type Graph } from '@plannotator/graph-model';
import type { Block } from '@plannotator/ui/types';
import { GraphCanvas } from './GraphCanvas';

type GraphBlockProps = {
  readonly block: Block;
  readonly projectRoot: string | null;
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

const GraphBlockImpl: React.FC<GraphBlockProps> = ({ block, projectRoot }) => {
  const parsedFence = useMemo(() => parseGraphFence(block.content), [block.content]);
  const [state, setState] = useState<GraphReadState>({ status: 'idle' });
  const [showSource, setShowSource] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    setShowSource(false);
    setIsExpanded(false);
  }, [block.content]);

  useEffect(() => {
    if ('error' in parsedFence) {
      setState({ status: 'error', message: parsedFence.error, detail: block.content });
      return undefined;
    }

    const controller = new AbortController();
    setState({ status: 'loading', path: parsedFence.path });

    fetch(`/api/graph?path=${encodeURIComponent(parsedFence.path)}`, { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json()) as GraphReadResponse;
        if (!response.ok) {
          throw new GraphValidationError(body.error ?? `Graph request failed with ${response.status}`, body.path ?? parsedFence.path);
        }
        if (!body.graph || typeof body.text !== 'string' || typeof body.hash !== 'string') {
          throw new GraphValidationError('Graph response was missing graph data', body.path ?? parsedFence.path);
        }
        return { graph: body.graph, text: body.text, hash: body.hash, path: body.path ?? parsedFence.path };
      })
      .then((result) => {
        setState({ status: 'ready', ...result });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        const message = cause instanceof Error ? cause.message : 'Failed to load graph';
        const path = cause instanceof GraphValidationError ? cause.path : parsedFence.path;
        setState({ status: 'error', path, message });
      });

    return () => controller.abort();
  }, [block.content, parsedFence]);

  useEffect(() => {
    if (!isExpanded) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsExpanded(false);
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded]);

  if (state.status === 'error') {
    return <GraphErrorCard title="Graph Error" message={state.message} path={state.path} detail={state.detail} />;
  }

  const graphTitle = state.status === 'ready' ? state.graph.title : 'Graph';
  const controls = (
    <div className={`absolute top-2 right-2 flex flex-col gap-1 items-center z-10 ${isExpanded ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 transition-opacity'}`}>
      <button
        onClick={() => setShowSource(!showSource)}
        className="p-1.5 rounded-md bg-muted/85 hover:bg-muted text-muted-foreground hover:text-foreground"
        title={showSource ? 'Show diagram' : 'Show source'}
        aria-label={showSource ? 'Show diagram' : 'Show source'}
      >
        {showSource ? (
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        ) : (
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
          </svg>
        )}
      </button>

      {!showSource && state.status === 'ready' ? (
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="rounded-md bg-muted/85 px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          title={isExpanded ? 'Exit expanded view' : 'Edit graph'}
          aria-label={isExpanded ? 'Exit expanded view' : 'Edit graph'}
        >
          {isExpanded ? 'Close' : 'Edit graph'}
        </button>
      ) : null}
    </div>
  );

  const sourceText = state.status === 'ready' ? state.text : block.content;
  const inlineSource = (
    <pre className="rounded-lg text-[13px] overflow-x-auto bg-muted/50 border border-border/30 p-4">
      <code className="hljs font-mono language-json">{sourceText}</code>
    </pre>
  );

  const diagramBody = state.status === 'ready' ? (
    <GraphCanvas
      graph={state.graph}
      className={`rounded-xl bg-muted/30 border border-border/30 overflow-hidden ${isExpanded ? 'h-full min-h-0' : 'h-[min(65vh,36rem)] min-h-[20rem]'}`}
    />
  ) : (
    <GraphLoadingSkeleton path={state.status === 'loading' ? state.path : undefined} />
  );

  return (
    <>
      <div className="my-5 group relative" data-block-id={block.id} data-graph-root={projectRoot ?? undefined}>
        {!isExpanded ? controls : null}
        {showSource ? inlineSource : !isExpanded ? diagramBody : <div className="rounded-xl border border-border/30 bg-muted/10 h-[min(65vh,36rem)] min-h-[20rem]" />}
      </div>

      {!showSource && state.status === 'ready' && isExpanded && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] bg-background/90 backdrop-blur-sm p-4 md:p-6">
          <div className="mx-auto flex h-full max-w-[min(96vw,110rem)] flex-col gap-3">
            <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
              <span className="truncate">{graphTitle}</span>
              <button
                onClick={() => setIsExpanded(false)}
                className="rounded-md border border-border/60 bg-card/70 px-2.5 py-1.5 text-foreground hover:bg-card"
              >
                Close
              </button>
            </div>
            <div className="group relative flex-1 min-h-0">
              {controls}
              {diagramBody}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};

function GraphLoadingSkeleton({ path }: { readonly path?: string }) {
  return (
    <div className="rounded-xl border border-border/30 bg-muted/20 p-4 h-[min(65vh,36rem)] min-h-[20rem]">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="h-4 w-44 animate-pulse rounded bg-muted" />
        {path ? <span className="truncate text-xs text-muted-foreground">{path}</span> : null}
      </div>
      <div className="grid h-[calc(100%-2rem)] grid-cols-3 gap-4">
        <div className="rounded-xl bg-muted/60 animate-pulse" />
        <div className="rounded-xl bg-muted/40 animate-pulse" />
        <div className="rounded-xl bg-muted/60 animate-pulse" />
      </div>
    </div>
  );
}

function GraphErrorCard({ title, message, path, detail }: { readonly title: string; readonly message: string; readonly path?: string; readonly detail?: string }) {
  return (
    <div className="my-5 rounded-lg border border-border/50 bg-muted/20 overflow-hidden">
      <div className="px-3 py-2 bg-muted/30 border-b border-border/40 flex items-center gap-2">
        <svg className="w-4 h-4 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
        <span className="text-xs text-foreground font-medium">{title}</span>
      </div>
      <div className="space-y-2 p-3 text-xs text-muted-foreground">
        <p>{message}</p>
        {path ? <p className="font-mono">{path}</p> : null}
      </div>
      {detail ? (
        <pre className="p-3 text-xs text-muted-foreground bg-muted/30 border-t border-border/30 overflow-x-auto">
          <code>{detail}</code>
        </pre>
      ) : null}
    </div>
  );
}

export const GraphBlock = React.memo(
  GraphBlockImpl,
  (prev, next) => prev.block.id === next.block.id && prev.block.content === next.block.content && prev.projectRoot === next.projectRoot,
);
