import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { registerHappyDomForTests, unregisterHappyDomForTests } from "../ui/test-setup/happy-dom.ts";
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { serializeGraph, type Graph } from "@plannotator/graph-model";
import { useGraphReview, type GraphReview } from "./useGraphReview";

const nativeFetch = globalThis.fetch;

process.env.DOM_TESTS = "1";
registerHappyDomForTests();

const hasDom = typeof document !== "undefined";
const realFetch = nativeFetch;

const graphPath = "graphs/checkout.json";

const baselineGraph: Graph = {
  version: 1,
  id: "checkout",
  title: "Checkout",
  nodes: [
    { id: "api", label: "API", kind: "service" },
    { id: "db", label: "Database", kind: "database" },
  ],
  edges: [{ id: "api-db", source: "api", target: "db", kind: "data" }],
};

function withTitle(graph: Graph, title: string): Graph {
  return { ...graph, title };
}

function withNodeLabel(graph: Graph, nodeId: string, label: string): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, label } : node),
  };
}

function withoutNode(graph: Graph, nodeId: string): Graph {
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => node.id !== nodeId),
    edges: graph.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
  };
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(responseForSave: Promise<Response> | Response): string[] {
  const bodies: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return await responseForSave;
  }) as unknown as typeof fetch;
  return bodies;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function Harness({ resultRef }: { resultRef: { current: GraphReview | null } }) {
  resultRef.current = useGraphReview();
  return null;
}

async function mountHook(): Promise<{ result: { current: GraphReview | null }; unmount: () => Promise<void> }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const result: { current: GraphReview | null } = { current: null };
  let root: Root | null = null;

  await act(async () => {
    root = createRoot(host);
    root.render(<Harness resultRef={result} />);
  });

  return {
    result,
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    },
  };
}

function currentGraph(api: GraphReview): Graph {
  const state = api.graphs.get(graphPath);
  if (!state) throw new Error("expected registered graph");
  return state.current;
}

async function register(api: GraphReview, graph: Graph = baselineGraph, hash = "sha256:baseline"): Promise<void> {
  await act(async () => {
    api.registerGraph(graphPath, graph, hash);
  });
}

async function edit(api: GraphReview, editGraph: (graph: Graph) => Graph): Promise<void> {
  await act(async () => {
    api.applyEdit(graphPath, editGraph);
  });
}

describe("useGraphReview", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (hasDom) document.body.innerHTML = "";
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await unregisterHappyDomForTests();
  });

  test.skipIf(!hasDom)("save clears dirty only when the saved text is still current", async () => {
    const session = await mountHook();
    try {
      await register(session.result.current!);
      await edit(session.result.current!, (graph) => withTitle(graph, "Reviewed checkout"));
      expect(session.result.current!.graphs.get(graphPath)?.dirty).toBe(true);
      const bodies = installFetch(response({ ok: true, hash: "sha256:saved" }));

      await act(async () => {
        const result = await session.result.current!.save(graphPath);
        expect(result).toEqual({ ok: true, hash: "sha256:saved" });
      });

      expect(bodies).toHaveLength(1);
      const savedBody = JSON.parse(bodies[0]) as { path: string; text: string; baseHash: string };
      expect(savedBody).toEqual({
        path: graphPath,
        text: serializeGraph(withTitle(baselineGraph, "Reviewed checkout")),
        baseHash: "sha256:baseline",
      });
      expect(session.result.current!.graphs.get(graphPath)?.dirty).toBe(false);
    } finally {
      await session.unmount();
    }
  });

  test.skipIf(!hasDom)("edits during an in-flight save keep the graph dirty after save resolves", async () => {
    const session = await mountHook();
    try {
      await register(session.result.current!);
      await edit(session.result.current!, (graph) => withTitle(graph, "Saved title"));
      const pending = deferred<Response>();
      installFetch(pending.promise);

      let saveResult: Promise<unknown> | null = null;
      await act(async () => {
        saveResult = session.result.current!.save(graphPath);
      });
      await edit(session.result.current!, (graph) => withNodeLabel(graph, "api", "Edge API"));

      pending.resolve(response({ ok: true, hash: "sha256:saved" }));
      await act(async () => {
        await saveResult;
      });

      const state = session.result.current!.graphs.get(graphPath);
      expect(state?.dirty).toBe(true);
      expect(state?.diskText).toBe(serializeGraph(withTitle(baselineGraph, "Saved title")));
      expect(currentGraph(session.result.current!).nodes.find((node) => node.id === "api")?.label).toBe("Edge API");
    } finally {
      await session.unmount();
    }
  });

  test.skipIf(!hasDom)("revert uses disk text, not proposed baseline, for the dirty invariant", async () => {
    const session = await mountHook();
    try {
      await register(session.result.current!);
      await edit(session.result.current!, (graph) => withTitle(graph, "Saved title"));
      installFetch(response({ ok: true, hash: "sha256:saved" }));
      await act(async () => {
        await session.result.current!.save(graphPath);
      });

      await act(async () => {
        session.result.current!.revert(graphPath);
      });
      expect(session.result.current!.graphs.get(graphPath)?.dirty).toBe(true);

      await act(async () => {
        session.result.current!.reloadDiskGraph(graphPath, baselineGraph, "sha256:baseline");
        session.result.current!.applyEdit(graphPath, (graph) => withTitle(graph, "Unsaved title"));
        session.result.current!.revert(graphPath);
      });
      expect(session.result.current!.graphs.get(graphPath)?.dirty).toBe(false);
    } finally {
      await session.unmount();
    }
  });

  test.skipIf(!hasDom)("revert-then-save does not overwrite disk with the agent baseline", async () => {
    const session = await mountHook();
    try {
      await register(session.result.current!);
      await edit(session.result.current!, (graph) => withTitle(graph, "Saved title"));
      installFetch(response({ ok: true, hash: "sha256:saved" }));
      await act(async () => {
        await session.result.current!.save(graphPath);
      });

      await act(async () => {
        session.result.current!.revert(graphPath);
      });
      expect(session.result.current!.graphs.get(graphPath)?.dirty).toBe(true);

      const bodies = installFetch(response({ ok: true, hash: "sha256:should-not-write" }));
      let saveResult: Awaited<ReturnType<GraphReview['save']>> | undefined;
      await act(async () => {
        saveResult = await session.result.current!.save(graphPath);
      });

      expect(bodies).toHaveLength(0);
      expect(saveResult).toEqual({
        ok: false,
        code: "conflict",
        message: "The saved graph on disk differs from the agent proposal. Choose whether to overwrite disk or reload the file.",
        currentText: serializeGraph(withTitle(baselineGraph, "Saved title")),
        currentHash: "sha256:saved",
      });
    } finally {
      await session.unmount();
    }
  });

  test.skipIf(!hasDom)("acceptDiskGraph does not clobber locally dirty graph state", async () => {
    const session = await mountHook();
    try {
      await register(session.result.current!);
      await edit(session.result.current!, (graph) => withTitle(graph, "Local edit"));
      const incomingDisk = withTitle(baselineGraph, "Disk edit");

      await act(async () => {
        session.result.current!.acceptDiskGraph(graphPath, incomingDisk, "sha256:disk");
      });

      const state = session.result.current!.graphs.get(graphPath);
      expect(state?.dirty).toBe(true);
      expect(state?.baselineHash).toBe("sha256:baseline");
      expect(state?.current.title).toBe("Local edit");
      expect(state?.diskText).toBe(serializeGraph(baselineGraph));
    } finally {
      await session.unmount();
    }
  });

  test.skipIf(!hasDom)("annotations add, remove, and map node kind from current then baseline", async () => {
    const session = await mountHook();
    try {
      await register(session.result.current!);
      await edit(session.result.current!, (graph) => withoutNode(graph, "db"));

      await act(async () => {
        session.result.current!.addAnnotation({
          graphPath,
          nodeId: "api",
          nodeLabel: "API",
          text: "Current node keeps its current kind.",
        });
        session.result.current!.addAnnotation({
          graphPath,
          nodeId: "db",
          nodeLabel: "Database",
          text: "Removed node falls back to baseline kind.",
          quickLabelTip: "Call it Primary DB.",
        });
      });

      expect(session.result.current!.graphAnnotationCount).toBe(2);
      expect(session.result.current!.getGraphFeedbackItems()[0]?.annotations).toEqual([
        {
          nodeId: "api",
          nodeLabel: "API",
          nodeKind: "service",
          text: "Current node keeps its current kind.",
        },
        {
          nodeId: "db",
          nodeLabel: "Database",
          nodeKind: "database",
          text: "Removed node falls back to baseline kind.",
          quickLabelTip: "Call it Primary DB.",
        },
      ]);

      const [firstAnnotation] = session.result.current!.getGraphAnnotations();
      if (!firstAnnotation) throw new Error("expected an annotation");
      await act(async () => {
        session.result.current!.removeAnnotation(firstAnnotation.id);
      });

      expect(session.result.current!.graphAnnotationCount).toBe(1);
      expect(session.result.current!.getGraphFeedbackItems()[0]?.annotations).toEqual([
        {
          nodeId: "db",
          nodeLabel: "Database",
          nodeKind: "database",
          text: "Removed node falls back to baseline kind.",
          quickLabelTip: "Call it Primary DB.",
        },
      ]);
    } finally {
      await session.unmount();
    }
  });
});
