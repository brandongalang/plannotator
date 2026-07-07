import { afterAll, describe, expect, test } from 'bun:test';
import { registerHappyDomForTests, unregisterHappyDomForTests } from '../ui/test-setup/happy-dom.ts';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { type Graph } from '@plannotator/graph-model';
import { GraphEditorOverlay } from './GraphEditorOverlay';
import { useGraphReview, type GraphReview } from './useGraphReview';

process.env.DOM_TESTS = '1';
registerHappyDomForTests();

const hasDom = typeof document !== 'undefined';
const graphPath = 'graphs/flow.json';

const graph: Graph = {
  version: 1,
  id: 'flow',
  title: 'Flow',
  nodes: [{ id: 'api', label: 'API', kind: 'service' }],
  edges: [],
};

function Harness({ graphReviewRef }: { graphReviewRef: { current: GraphReview | null } }) {
  const graphReview = useGraphReview();
  graphReviewRef.current = graphReview;
  React.useEffect(() => {
    graphReview.registerGraph(graphPath, graph, 'sha256:baseline');
  }, [graphReview]);
  return (
    <GraphEditorOverlay
      path={graphPath}
      graphReview={graphReview}
      onClose={() => undefined}
      conflict={null}
      onClearConflict={() => undefined}
    />
  );
}

describe('GraphEditorOverlay palette', () => {
  afterAll(async () => {
    await unregisterHappyDomForTests();
  });

  test.skipIf(!hasDom)('shows four MECE palette kinds', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const graphReviewRef: { current: GraphReview | null } = { current: null };
    const root = createRoot(host);

    await act(async () => {
      root.render(<Harness graphReviewRef={graphReviewRef} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const group = document.querySelector('[aria-label="Add node"]');
    expect(group?.textContent).not.toContain('System');
    expect(group?.textContent).not.toContain('Process');

    for (const label of ['Activity', 'Store', 'Boundary', 'Decision']) {
      expect(group?.textContent).toContain(label);
    }

    await act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    host.remove();
  });
});
