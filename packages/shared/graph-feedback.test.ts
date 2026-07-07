import { describe, expect, test } from "bun:test";
import { diffGraphs, type Graph } from "@plannotator/graph-model";
import { graphFeedback, type GraphFeedbackItem } from "./graph-feedback";

const baseGraph: Graph = {
  version: 1,
  id: "checkout",
  title: "Checkout Architecture",
  direction: "LR",
  nodes: [
    { id: "api", label: "API", kind: "service" },
    { id: "db", label: "Database", kind: "database" },
  ],
  edges: [{ id: "api-db", source: "api", target: "db", label: "writes", kind: "data" }],
};

function item(input: {
  title?: string;
  path?: string;
  base?: Graph;
  next?: Graph;
  annotations?: GraphFeedbackItem["annotations"];
}): GraphFeedbackItem {
  const base = input.base ?? baseGraph;
  const next = input.next ?? base;
  return {
    id: next.id,
    title: input.title ?? next.title,
    path: input.path ?? "graphs/checkout.json",
    diff: diffGraphs(base, next),
    annotations: input.annotations ?? [],
  };
}

describe("graphFeedback", () => {
  test("non-empty graph revisions get the top warning and authoritative graph section", () => {
    const nextGraph: Graph = {
      ...baseGraph,
      nodes: [...baseGraph.nodes, { id: "worker", label: "Worker", kind: "service" }],
    };

    const result = graphFeedback([item({ next: nextGraph })]);

    expect(result).toBe([
      "# Graph Feedback",
      "THE REVIEWER EDITED THE ARCHITECTURE GRAPHS.",
      "## Graph: Checkout Architecture (graphs/checkout.json)",
      "### Revisions made by the reviewer",
      "**Added**\n- Added node \"Worker\" (service)",
      "The edited graph at graphs/checkout.json is authoritative. Reconcile the plan text with it; do not revert graph changes.",
    ].join("\n\n"));
  });

  test("node annotations render labels, ids, kinds, text, and optional quick-label tips", () => {
    const result = graphFeedback([
      item({
        annotations: [
          {
            nodeId: "api",
            nodeLabel: "API",
            nodeKind: "service",
            text: "Clarify the API ownership boundary.",
            quickLabelTip: "Label as Edge API, not generic API.",
          },
          {
            nodeId: "db",
            nodeLabel: "Database",
            nodeKind: "database",
            text: "Call out migration risk.",
          },
        ],
      }),
    ]);

    expect(result).toBe([
      "## Graph: Checkout Architecture (graphs/checkout.json)",
      "### Node annotations",
      "- **\"API\"** (api, service): Clarify the API ownership boundary.\n  > Label as Edge API, not generic API.\n- **\"Database\"** (db, database): Call out migration risk.",
      "The edited graph at graphs/checkout.json is authoritative. Reconcile the plan text with it; do not revert graph changes.",
    ].join("\n\n"));
    expect(result).not.toContain("# Graph Feedback");
    expect(result).not.toContain("THE REVIEWER EDITED THE ARCHITECTURE GRAPHS.");
  });

  test("empty graph items are skipped and all-empty input returns an empty string", () => {
    const skipped = item({ title: "Unchanged Graph", path: "graphs/unchanged.json" });

    expect(graphFeedback([skipped])).toBe("");
  });

  test("skipped items do not suppress later annotation-only sections", () => {
    const skipped = item({ title: "Unchanged Graph", path: "graphs/unchanged.json" });
    const annotated = item({
      title: "Annotated Graph",
      path: "graphs/annotated.json",
      annotations: [
        {
          nodeId: "api",
          nodeLabel: "API",
          nodeKind: "service",
          text: "Explain why this service remains in-process.",
        },
      ],
    });

    const result = graphFeedback([skipped, annotated]);

    expect(result).not.toContain("Unchanged Graph");
    expect(result).toContain("## Graph: Annotated Graph (graphs/annotated.json)");
    expect(result).toContain("- **\"API\"** (api, service): Explain why this service remains in-process.");
    expect(result).not.toContain("# Graph Feedback");
  });

  test("skipped items do not affect a later revision section or its global warning", () => {
    const skipped = item({ title: "Unchanged Graph", path: "graphs/unchanged.json" });
    const revisedGraph: Graph = {
      ...baseGraph,
      edges: [{ id: "api-db", source: "db", target: "api", label: "reads", kind: "data" }],
    };

    const result = graphFeedback([
      skipped,
      item({ title: "Revised Graph", path: "graphs/revised.json", next: revisedGraph }),
    ]);

    expect(result).toContain("# Graph Feedback");
    expect(result).toContain("THE REVIEWER EDITED THE ARCHITECTURE GRAPHS.");
    expect(result).not.toContain("Unchanged Graph");
    expect(result).toContain("## Graph: Revised Graph (graphs/revised.json)");
    expect(result).toContain("- Changed edge \"api-db\" topology");
  });
});
