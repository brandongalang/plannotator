import { describe, expect, test } from "bun:test";
import { GraphValidationError, parseGraph, serializeGraph } from "./index.ts";

function validGraphJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    id: "checkout",
    title: "Checkout",
    nodes: [
      { id: "api", label: "API", kind: "service" },
      { id: "db", label: "Database", kind: "store" },
    ],
    edges: [{ id: "api-db", source: "api", target: "db", kind: "data" }],
    ...overrides,
  });
}

function expectGraphValidationPath(json: string, path: string): void {
  expect(() => parseGraph(json)).toThrow(GraphValidationError);

  try {
    parseGraph(json);
  } catch (cause: unknown) {
    expect(cause).toBeInstanceOf(GraphValidationError);
    expect((cause as GraphValidationError).path).toBe(path);
    return;
  }

  throw new Error("expected parseGraph to throw");
}

describe("parseGraph", () => {
  test("parses a valid graph and round-trips through the serializer", () => {
    const graph = parseGraph(validGraphJson({
      direction: "LR",
      groups: [{ id: "runtime", label: "Runtime" }],
      nodes: [
        { id: "api", label: "API", kind: "service", group: "runtime", notes: "Handles traffic" },
        { id: "db", label: "Database", kind: "store" },
      ],
      layout: { positions: { api: { x: 1, y: 2 }, db: { x: 3, y: 4 } } },
    }));

    expect(parseGraph(serializeGraph(graph))).toEqual(graph);
  });

  test("normalizes unknown keys, empty optionals, and unknown layout positions", () => {
    const graph = parseGraph(JSON.stringify({
      version: 1,
      id: "checkout",
      title: "Checkout",
      extra: true,
      groups: [{ id: "runtime", label: "Runtime", meta: {}, extra: true }],
      nodes: [
        {
          id: "api",
          label: "API",
          kind: "service",
          group: "runtime",
          notes: "",
          meta: {},
          extra: "drop me",
        },
      ],
      edges: [{ id: "loop", source: "api", target: "api", kind: "sync", meta: {}, extra: true }],
      layout: {
        positions: {
          api: { x: 1, y: 2 },
          missing: { x: 3, y: 4 },
        },
      },
    }));

    expect(graph).toEqual({
      version: 1,
      id: "checkout",
      title: "Checkout",
      groups: [{ id: "runtime", label: "Runtime" }],
      nodes: [{ id: "api", label: "API", kind: "service", group: "runtime" }],
      edges: [{ id: "loop", source: "api", target: "api", kind: "sync" }],
      layout: { positions: { api: { x: 1, y: 2 } } },
    });

    expect(parseGraph(validGraphJson({ groups: [] })).groups).toBeUndefined();
  });

  test("rejects non-JSON input at the root", () => {
    expectGraphValidationPath("not json", "$");
  });

  test("rejects non-object JSON input at the root", () => {
    expectGraphValidationPath("null", "$");
  });

  test("rejects invalid versions", () => {
    expectGraphValidationPath(validGraphJson({ version: 2 }), "version");
  });

  test("rejects empty graph ids", () => {
    expectGraphValidationPath(validGraphJson({ id: "" }), "id");
  });

  test("rejects empty graph titles", () => {
    expectGraphValidationPath(validGraphJson({ title: "" }), "title");
  });

  test("rejects empty node ids", () => {
    expectGraphValidationPath(validGraphJson({
      nodes: [{ id: "", label: "API", kind: "service" }],
      edges: [],
    }), "nodes[0].id");
  });

  test("rejects duplicate node ids", () => {
    expectGraphValidationPath(validGraphJson({
      nodes: [
        { id: "api", label: "API", kind: "service" },
        { id: "api", label: "API Copy", kind: "service" },
      ],
    }), "nodes[1].id");
  });

  test("rejects duplicate edge ids", () => {
    expectGraphValidationPath(validGraphJson({
      edges: [
        { id: "api-db", source: "api", target: "db", kind: "data" },
        { id: "api-db", source: "db", target: "api", kind: "data" },
      ],
    }), "edges[1].id");
  });

  test("rejects dangling edge sources", () => {
    expectGraphValidationPath(validGraphJson({
      edges: [{ id: "missing-db", source: "missing", target: "db", kind: "data" }],
    }), "edges[0].source");
  });

  test("rejects dangling edge targets", () => {
    expectGraphValidationPath(validGraphJson({
      edges: [{ id: "api-missing", source: "api", target: "missing", kind: "data" }],
    }), "edges[0].target");
  });

  test("rejects dangling node groups", () => {
    expectGraphValidationPath(validGraphJson({
      nodes: [{ id: "api", label: "API", kind: "service", group: "missing" }],
      edges: [],
    }), "nodes[0].group");
  });

  test("rejects malformed layout x coordinates", () => {
    expectGraphValidationPath(validGraphJson({
      layout: { positions: { api: { x: "1", y: 2 } } },
    }), "layout.positions.api.x");
  });

  test("rejects malformed layout y coordinates", () => {
    expectGraphValidationPath(validGraphJson({
      layout: { positions: { api: { x: 1, y: Number.POSITIVE_INFINITY } } },
    }), "layout.positions.api.y");
  });
});
