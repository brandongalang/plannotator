import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { registerHappyDomForTests, unregisterHappyDomForTests } from "../ui/test-setup/happy-dom.ts";
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { serializeGraph, type Graph } from "@plannotator/graph-model";
import type { Block } from "@plannotator/ui/types";
import { GraphBlock } from "./GraphBlock";
import { useGraphReview, type GraphReview } from "./useGraphReview";

const nativeFetch = globalThis.fetch;

process.env.DOM_TESTS = "1";
registerHappyDomForTests();

const hasDom = typeof document !== "undefined";
const graphPath = ".plannotator/graphs/arch.json";
const graph: Graph = {
  version: 1,
  id: "arch",
  title: "Architecture",
  nodes: [
    { id: "api", label: "API", kind: "service" },
    { id: "db", label: "Database", kind: "store" },
  ],
  edges: [{ id: "api-db", source: "api", target: "db", kind: "sync" }],
};

const block: Block = {
  id: "graph-block",
  type: "code",
  language: "graph",
  content: `path: ${graphPath}`,
  order: 1,
  startLine: 1,
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function Harness({ apiRef }: { apiRef: { current: GraphReview | null } }) {
  const graphReview = useGraphReview();
  apiRef.current = graphReview;
  return <GraphBlock block={block} projectRoot="/repo" graphReview={graphReview} />;
}

async function mountGraphBlock(): Promise<{ api: { current: GraphReview | null }; unmount: () => Promise<void> }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const api: { current: GraphReview | null } = { current: null };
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

describe("GraphBlock", () => {
  afterEach(() => {
    globalThis.fetch = nativeFetch;
    if (hasDom) document.body.innerHTML = "";
  });

  afterAll(async () => {
    globalThis.fetch = nativeFetch;
    await unregisterHappyDomForTests();
  });

  test.skipIf(!hasDom)("does not refetch the graph when review state changes", async () => {
    const fetches: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetches.push(url);
      return response({ graph, text: serializeGraph(graph), hash: "sha256:graph", path: graphPath });
    }) as unknown as typeof fetch;

    const session = await mountGraphBlock();
    try {
      await flush();
      expect(session.api.current?.graphs.has(graphPath)).toBe(true);
      expect(fetches).toEqual([`/api/graph?path=${encodeURIComponent(graphPath)}`]);

      await act(async () => {
        session.api.current?.applyEdit(graphPath, (current) => ({
          ...current,
          nodes: [...current.nodes, { id: "worker", label: "Worker", kind: "service" }],
        }));
      });
      await flush();

      expect(fetches).toEqual([`/api/graph?path=${encodeURIComponent(graphPath)}`]);
    } finally {
      await session.unmount();
    }
  });
});
