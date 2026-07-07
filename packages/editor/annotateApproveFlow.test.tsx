import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { registerHappyDomForTests, unregisterHappyDomForTests } from '../ui/test-setup/happy-dom.ts';
import React, { useState } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useGraphReview, type GraphReview } from '@plannotator/graph-editor';
import { runAnnotateApprove } from './annotateApproveFlow';

const nativeFetch = globalThis.fetch;

process.env.DOM_TESTS = '1';
registerHappyDomForTests();

const hasDom = typeof document !== 'undefined';
const realFetch = nativeFetch;

const graphPath = 'graphs/checkout.json';

const baselineGraph = {
  version: 1,
  id: 'checkout',
  title: 'Checkout',
  nodes: [
    { id: 'api', label: 'API', kind: 'service' },
    { id: 'db', label: 'Database', kind: 'database' },
  ],
  edges: [{ id: 'api-db', source: 'api', target: 'db', kind: 'data' }],
} as const;

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type FetchEvent = { kind: 'graph-save' | 'approve'; url: string };

function installFetchRecorder(options: {
  graphSave?: Response | Promise<Response>;
}): { events: FetchEvent[] } {
  const events: FetchEvent[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/graph/save')) {
      events.push({ kind: 'graph-save', url });
      return await (options.graphSave ?? response({ ok: true, hash: 'sha256:saved' }));
    }
    if (url.includes('/api/approve')) {
      events.push({ kind: 'approve', url });
      return response({}, 200);
    }
    throw new Error(`unexpected fetch: ${url} ${init?.method ?? 'GET'}`);
  }) as unknown as typeof fetch;
  return { events };
}

type HarnessApi = {
  graphReview: GraphReview;
  submitted: 'approved' | null;
  isSubmitting: boolean;
  approve: () => Promise<void>;
};

function Harness({ apiRef }: { apiRef: { current: HarnessApi | null } }) {
  const graphReview = useGraphReview();
  const [submitted, setSubmitted] = useState<'approved' | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  apiRef.current = {
    graphReview,
    submitted,
    isSubmitting,
    approve: async () => {
      const latest = apiRef.current;
      if (!latest) throw new Error('harness not mounted');
      await runAnnotateApprove({
        graphReview: latest.graphReview,
        approveUrl: '/api/approve?draftGeneration=test-gen',
        setIsSubmitting,
        setSubmitted,
      });
    },
  };

  return null;
}

async function mountHarness(): Promise<{ api: { current: HarnessApi | null }; unmount: () => Promise<void> }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const api: { current: HarnessApi | null } = { current: null };
  let root: Root | null = null;

  await act(async () => {
    root = createRoot(host);
    root.render(<Harness apiRef={api} />);
  });

  return {
    api,
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    },
  };
}

async function registerDirtyGraph(getApi: () => HarnessApi): Promise<void> {
  await act(async () => {
    getApi().graphReview.registerGraph(
      graphPath,
      { ...baselineGraph, nodes: [...baselineGraph.nodes], edges: [...baselineGraph.edges] },
      'sha256:baseline',
    );
  });
  await act(async () => {
    getApi().graphReview.applyEdit(graphPath, (graph) => ({ ...graph, title: 'Reviewed checkout' }));
  });
  expect(getApi().graphReview.graphs.get(graphPath)?.dirty).toBe(true);
}

describe('annotate approve flow', () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (hasDom) document.body.innerHTML = '';
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await unregisterHappyDomForTests();
  });

  test.skipIf(!hasDom)('saves dirty graphs before POST /api/approve', async () => {
    const { events } = installFetchRecorder({});
    const session = await mountHarness();
    try {
      await registerDirtyGraph(() => session.api.current!);

      await act(async () => {
        await session.api.current!.approve();
      });

      expect(events.map((event) => event.kind)).toEqual(['graph-save', 'approve']);
      expect(events[1]?.url).toContain('/api/approve');
      expect(events[1]?.url).toContain('draftGeneration=test-gen');
      expect(session.api.current!.submitted).toBe('approved');
      expect(session.api.current!.graphReview.graphs.get(graphPath)?.dirty).toBe(false);
      expect(session.api.current!.graphReview.graphs.get(graphPath)?.current.title).toBe('Reviewed checkout');
    } finally {
      await session.unmount();
    }
  });

  test.skipIf(!hasDom)('aborts approve when graph save conflicts', async () => {
    const { events } = installFetchRecorder({
      graphSave: response({
        ok: false,
        code: 'conflict',
        message: 'Graph changed on disk',
        currentText: '{}',
        currentHash: 'sha256:disk',
      }),
    });
    const session = await mountHarness();
    try {
      await registerDirtyGraph(() => session.api.current!);

      await act(async () => {
        await session.api.current!.approve();
      });

      expect(events.map((event) => event.kind)).toEqual(['graph-save']);
      expect(session.api.current!.submitted).toBeNull();
      expect(session.api.current!.isSubmitting).toBe(false);
      expect(session.api.current!.graphReview.graphs.get(graphPath)?.dirty).toBe(true);
    } finally {
      await session.unmount();
    }
  });
});
