import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { registerHappyDomForTests, unregisterHappyDomForTests } from "../ui/test-setup/happy-dom.ts";
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type Graph } from "@plannotator/graph-model";
import { GraphEditorOverlay } from "./GraphEditorOverlay";
import { useGraphReview, type GraphReview } from "./useGraphReview";

process.env.DOM_TESTS = "1";
registerHappyDomForTests();

const hasDom = typeof document !== "undefined";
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

function OverlayHarness({
  graphReviewRef,
  onClearConflict,
}: {
  graphReviewRef: { current: GraphReview | null };
  onClearConflict: () => void;
}) {
  const graphReview = useGraphReview();
  graphReviewRef.current = graphReview;
  React.useEffect(() => {
    graphReview.registerGraph(graphPath, baselineGraph, "sha256:baseline");
  }, [graphReview]);
  return (
    <GraphEditorOverlay
      path={graphPath}
      graphReview={graphReview}
      onClose={() => undefined}
      conflict={{
        path: graphPath,
        message: "The file changed on disk while you were editing.",
        currentText: "{}",
        currentHash: "sha256:disk",
      }}
      onClearConflict={onClearConflict}
    />
  );
}

async function mountOverlay(onClearConflict: () => void): Promise<{
  graphReview: { current: GraphReview | null };
  unmount: () => Promise<void>;
}> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const graphReview: { current: GraphReview | null } = { current: null };
  let root: Root | null = null;

  await act(async () => {
    root = createRoot(host);
    root.render(<OverlayHarness graphReviewRef={graphReview} onClearConflict={onClearConflict} />);
  });

  return {
    graphReview,
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    },
  };
}

describe("GraphEditorOverlay conflict banner", () => {
  afterEach(() => {
    if (hasDom) document.body.innerHTML = "";
  });

  afterAll(async () => {
    await unregisterHappyDomForTests();
  });

  test.skipIf(!hasDom)("editing does not clear an active disk conflict", async () => {
    let clearCount = 0;
    const session = await mountOverlay(() => {
      clearCount += 1;
    });
    try {
      const addButton = Array.from(document.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Activity"),
      );
      expect(addButton).toBeTruthy();
      await act(async () => {
        addButton!.click();
      });
      expect(clearCount).toBe(0);
      expect(session.graphReview.current!.graphs.get(graphPath)?.current.nodes.length).toBe(3);
    } finally {
      await session.unmount();
    }
  });
});
