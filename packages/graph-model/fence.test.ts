import { describe, expect, test } from "bun:test";
import { parseGraphFence } from "./index.ts";

describe("parseGraphFence", () => {
  test("parses a valid path line", () => {
    expect(parseGraphFence("path: docs/checkout.graph.json")).toEqual({
      path: "docs/checkout.graph.json",
    });
  });

  test("ignores extra unknown keys", () => {
    expect(parseGraphFence("title: Checkout\npath: graphs/checkout.json\nowner: platform")).toEqual({
      path: "graphs/checkout.json",
    });
  });

  test("rejects missing paths", () => {
    expect(parseGraphFence("title: Checkout")).toEqual({
      error: "Graph fence requires exactly one path entry",
    });
  });

  test("rejects traversal segments", () => {
    expect(parseGraphFence("path: graphs/../secret.json")).toEqual({
      error: "Graph fence path must not contain .. segments",
    });
  });

  test("rejects Unix absolute paths", () => {
    expect(parseGraphFence("path: /etc/x")).toEqual({
      error: "Graph fence path must be relative",
    });
  });

  test("rejects Windows absolute paths", () => {
    expect(parseGraphFence("path: C:\\x")).toEqual({
      error: "Graph fence path must be relative",
    });
  });

  test("rejects URL-like schemes", () => {
    expect(parseGraphFence("path: https://example.com/graph.json")).toEqual({
      error: "Graph fence path must be relative",
    });
  });

  test("rejects multiple path lines", () => {
    expect(parseGraphFence("path: graphs/one.json\npath: graphs/two.json")).toEqual({
      error: "Graph fence requires exactly one path entry",
    });
  });
});
