import { describe, expect, test } from "bun:test";
import { parseGraph, serializeGraph, type Graph } from "./index.ts";

const smallGraph: Graph = {
  version: 1,
  id: "checkout",
  title: "Checkout",
  direction: "LR",
  nodes: [
    {
      id: "api",
      label: "API Gateway",
      kind: "service",
      group: "runtime",
      notes: "Entry point",
      meta: { tier: 1 },
    },
  ],
  edges: [
    {
      id: "api-api",
      source: "api",
      target: "api",
      label: "calls",
      kind: "sync",
      meta: { protocol: "https" },
    },
  ],
  groups: [{ id: "runtime", label: "Runtime", meta: { owner: "platform" } }],
  layout: { positions: { api: { x: 10, y: 20 } } },
};

describe("serializeGraph", () => {
  test("uses fixed key order, two-space indentation, and a trailing newline", () => {
    expect(serializeGraph(smallGraph)).toBe(`{
  "version": 1,
  "id": "checkout",
  "title": "Checkout",
  "direction": "LR",
  "nodes": [
    {
      "id": "api",
      "label": "API Gateway",
      "kind": "service",
      "group": "runtime",
      "notes": "Entry point",
      "meta": {
        "tier": 1
      }
    }
  ],
  "edges": [
    {
      "id": "api-api",
      "source": "api",
      "target": "api",
      "label": "calls",
      "kind": "sync",
      "meta": {
        "protocol": "https"
      }
    }
  ],
  "groups": [
    {
      "id": "runtime",
      "label": "Runtime",
      "meta": {
        "owner": "platform"
      }
    }
  ],
  "layout": {
    "positions": {
      "api": {
        "x": 10,
        "y": 20
      }
    }
  }
}\n`);
  });

  test("omits empty optional collections and fields", () => {
    expect(serializeGraph({
      version: 1,
      id: "checkout",
      title: "Checkout",
      nodes: [{ id: "api", label: "API", kind: "service", notes: "", meta: {} }],
      edges: [{ id: "loop", source: "api", target: "api", kind: "sync", meta: {} }],
      groups: [],
    })).toBe(`{
  "version": 1,
  "id": "checkout",
  "title": "Checkout",
  "nodes": [
    {
      "id": "api",
      "label": "API",
      "kind": "service"
    }
  ],
  "edges": [
    {
      "id": "loop",
      "source": "api",
      "target": "api",
      "kind": "sync"
    }
  ]
}\n`);
  });

  test("is idempotent after parse normalization", () => {
    const input = JSON.stringify({
      title: "Checkout",
      id: "checkout",
      version: 1,
      ignored: true,
      edges: [{ kind: "sync", target: "api", source: "api", id: "loop", meta: {} }],
      nodes: [{ kind: "service", label: "API", id: "api", notes: "", meta: {} }],
      groups: [],
      layout: { positions: { api: { y: 2, x: 1 }, unknown: { x: 3, y: 4 } } },
    });

    const parsed = parseGraph(input);

    expect(parseGraph(serializeGraph(parsed))).toEqual(parsed);
  });

  test("serializes parsed graphs independently of input object key order", () => {
    const first = parseGraph(JSON.stringify({
      version: 1,
      id: "checkout",
      title: "Checkout",
      nodes: [{ id: "api", label: "API", kind: "service" }],
      edges: [{ id: "loop", source: "api", target: "api", kind: "sync" }],
    }));
    const second = parseGraph(JSON.stringify({
      edges: [{ target: "api", kind: "sync", id: "loop", source: "api" }],
      nodes: [{ label: "API", kind: "service", id: "api" }],
      title: "Checkout",
      id: "checkout",
      version: 1,
    }));

    expect(serializeGraph(first)).toBe(serializeGraph(second));
  });
});
