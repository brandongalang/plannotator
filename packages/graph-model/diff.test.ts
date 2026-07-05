import { describe, expect, test } from "bun:test";
import {
  diffGraphs,
  formatGraphDiffMarkdown,
  isTopologyChange,
  type Graph,
  type GraphDiff,
} from "./index.ts";

const baseGraph: Graph = {
  version: 1,
  id: "checkout",
  title: "Checkout",
  nodes: [
    { id: "api", label: "API", kind: "service", group: "runtime", notes: "Entry" },
    { id: "db", label: "Database", kind: "store" },
  ],
  edges: [{ id: "api-db", source: "api", target: "db", label: "writes", kind: "data" }],
  groups: [{ id: "runtime", label: "Runtime" }],
  layout: { positions: { api: { x: 1, y: 2 }, db: { x: 3, y: 4 } } },
};

function emptyDiff(): GraphDiff {
  return {
    addedNodes: [],
    removedNodes: [],
    changedNodes: [],
    addedEdges: [],
    removedEdges: [],
    changedEdges: [],
    addedGroups: [],
    removedGroups: [],
  };
}

describe("diffGraphs", () => {
  test("returns empty arrays and empty Markdown for identical graphs", () => {
    const diff = diffGraphs(baseGraph, baseGraph);

    expect(diff).toEqual(emptyDiff());
    expect(formatGraphDiffMarkdown(diff)).toBe("");
  });

  test("treats same-id relabeling as a node change, not remove plus add", () => {
    const diff = diffGraphs(baseGraph, {
      ...baseGraph,
      nodes: [
        { ...baseGraph.nodes[0], label: "API Gateway" },
        baseGraph.nodes[1],
      ],
    });

    expect(diff.addedNodes).toEqual([]);
    expect(diff.removedNodes).toEqual([]);
    expect(diff.changedNodes).toEqual([{ id: "api", fields: { label: "API Gateway" } }]);
    expect(isTopologyChange(diff)).toBe(false);
  });

  test("ignores layout-only changes", () => {
    const diff = diffGraphs(baseGraph, {
      ...baseGraph,
      layout: { positions: { api: { x: 100, y: 200 }, db: { x: 300, y: 400 } } },
    });

    expect(diff).toEqual(emptyDiff());
    expect(isTopologyChange(diff)).toBe(false);
  });

  test("reports metadata changes without scalar field values", () => {
    const diff = diffGraphs(baseGraph, {
      ...baseGraph,
      nodes: [{ ...baseGraph.nodes[0], meta: { reviewed: true } }, baseGraph.nodes[1]],
      edges: [{ ...baseGraph.edges[0], meta: { critical: true } }],
    });

    expect(diff.changedNodes).toEqual([{ id: "api", fields: {}, metaChanged: true }]);
    expect(diff.changedEdges).toEqual([{ id: "api-db", fields: {}, metaChanged: true }]);
    expect(isTopologyChange(diff)).toBe(false);
  });

  test("classifies edge source rewires as topology changes", () => {
    const diff = diffGraphs(baseGraph, {
      ...baseGraph,
      edges: [{ ...baseGraph.edges[0], source: "db" }],
    });

    expect(diff.changedEdges).toEqual([{ id: "api-db", fields: { source: "db" } }]);
    expect(isTopologyChange(diff)).toBe(true);
  });

  test("classifies added and removed nodes, edges, and groups as topology changes", () => {
    const added = diffGraphs(baseGraph, {
      ...baseGraph,
      nodes: [...baseGraph.nodes, { id: "queue", label: "Queue", kind: "queue" }],
      edges: [
        ...baseGraph.edges,
        { id: "api-queue", source: "api", target: "queue", kind: "async" },
      ],
      groups: [...(baseGraph.groups ?? []), { id: "async", label: "Async" }],
    });
    const removed = diffGraphs(baseGraph, {
      ...baseGraph,
      nodes: [baseGraph.nodes[0]],
      edges: [],
      groups: [],
    });

    expect(added.addedNodes).toEqual([{ id: "queue", label: "Queue", kind: "queue" }]);
    expect(added.addedEdges).toEqual([{ id: "api-queue", source: "api", target: "queue", kind: "async" }]);
    expect(added.addedGroups).toEqual([{ id: "async", label: "Async" }]);
    expect(isTopologyChange(added)).toBe(true);
    expect(removed.removedNodes).toEqual([baseGraph.nodes[1]]);
    expect(removed.removedEdges).toEqual([baseGraph.edges[0]]);
    expect(removed.removedGroups).toEqual([baseGraph.groups?.[0]]);
    expect(isTopologyChange(removed)).toBe(true);
  });

  test("classifies group, kind, and notes-only node changes as non-topology", () => {
    const diff = diffGraphs(baseGraph, {
      ...baseGraph,
      nodes: [
        { ...baseGraph.nodes[0], kind: "boundary", group: undefined, notes: "Updated" },
        baseGraph.nodes[1],
      ],
    });

    expect(diff.changedNodes).toEqual([
      { id: "api", fields: { kind: "boundary", group: undefined, notes: "Updated" } },
    ]);
    expect(isTopologyChange(diff)).toBe(false);
  });

  test("formats mixed diffs with structural bullets before non-structural bullets", () => {
    const diff = diffGraphs(baseGraph, {
      ...baseGraph,
      nodes: [
        { ...baseGraph.nodes[0], label: "API Gateway" },
        { id: "cache", label: "Cache", kind: "store" },
      ],
      edges: [
        { ...baseGraph.edges[0], source: "db", label: "reads" },
        { id: "api-cache", source: "api", target: "cache", kind: "data" },
      ],
      groups: [{ id: "data", label: "Data" }],
    });

    expect(formatGraphDiffMarkdown(diff)).toBe(`**Added**
- Added node "Cache" (store)
- Added edge "api-cache" (api → cache)
- Added group "Data"

**Removed**
- Removed node "Database" (store)
- Removed group "Runtime"

**Changed**
- Changed edge "api-db" topology
- Changed node "api" label changed
- Changed edge "api-db" label changed
`);
  });
});
