import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serializeGraph, type Graph } from "@plannotator/graph-model";
import { hashSourceBytes } from "@plannotator/shared/source-save-node";
import { handleGraphSave } from "./graph-files";

const tempDirs: string[] = [];

const baseGraph: Graph = {
  version: 1,
  id: "plan-graph",
  title: "Plan graph",
  nodes: [{ id: "api", label: "API", kind: "service" }],
  edges: [],
};

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "plannotator-graph-save-"));
  tempDirs.push(dir);
  return dir;
}

function request(body: unknown): Request {
  return new Request("http://localhost/api/graph/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("handleGraphSave", () => {
  test("saves valid graph JSON when the base hash matches", async () => {
    const root = tempRoot();
    mkdirSync(join(root, "graphs"));
    const filePath = join(root, "graphs/plan.json");
    const beforeText = serializeGraph(baseGraph);
    writeFileSync(filePath, beforeText);
    const nextText = serializeGraph({ ...baseGraph, title: "Reviewed plan graph" });

    const response = await handleGraphSave(request({ path: "graphs/plan.json", text: nextText, baseHash: hashSourceBytes(Buffer.from(beforeText)) }), { rootPath: root });
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.hash).toMatch(/^sha256:/);
    expect(readFileSync(filePath, "utf8")).toBe(nextText);
  });

  test("returns a conflict with current text and hash when the file changed on disk", async () => {
    const root = tempRoot();
    mkdirSync(join(root, "graphs"));
    const filePath = join(root, "graphs/plan.json");
    const beforeText = serializeGraph(baseGraph);
    writeFileSync(filePath, beforeText);
    const externalText = serializeGraph({ ...baseGraph, title: "Externally edited" });
    writeFileSync(filePath, externalText);
    const mineText = serializeGraph({ ...baseGraph, title: "My edit" });

    const response = await handleGraphSave(request({ path: "graphs/plan.json", text: mineText, baseHash: hashSourceBytes(Buffer.from(beforeText)) }), { rootPath: root });
    const body = await json(response);

    expect(response.status).toBe(409);
    expect(body).toMatchObject({
      ok: false,
      code: "conflict",
      currentText: externalText,
      currentHash: hashSourceBytes(Buffer.from(externalText)),
    });
    expect(readFileSync(filePath, "utf8")).toBe(externalText);
  });

  test("returns invalid request for missing body fields", async () => {
    const root = tempRoot();

    const response = await handleGraphSave(request({ path: "graphs/plan.json", text: serializeGraph(baseGraph) }), { rootPath: root });
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body).toEqual({ ok: false, code: "invalid-request", message: "Expected path, text, and baseHash." });
  });

  test("rejects traversal outside the project root before writing", async () => {
    const root = tempRoot();
    const text = serializeGraph(baseGraph);

    const response = await handleGraphSave(request({ path: "../secret.json", text, baseHash: hashSourceBytes(Buffer.from(text)) }), { rootPath: root });
    const body = await json(response);

    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Graph path is outside the project root", path: "../secret.json" });
  });

  test("rejects graph JSON that fails graph validation", async () => {
    const root = tempRoot();
    mkdirSync(join(root, "graphs"));
    const existingText = serializeGraph(baseGraph);
    writeFileSync(join(root, "graphs/plan.json"), existingText);
    const invalidGraphText = JSON.stringify({ ...baseGraph, edges: [{ id: "api-missing", source: "missing", target: "api", kind: "data" }] });

    const response = await handleGraphSave(request({ path: "graphs/plan.json", text: invalidGraphText, baseHash: hashSourceBytes(Buffer.from(existingText)) }), { rootPath: root });
    const body = await json(response);

    expect(response.status).toBe(422);
    expect(body.ok).toBe(false);
    expect(body.code).toBe("invalid-request");
    expect(String(body.message)).toContain("edge source must reference an existing node at edges[0].source");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("maps post-read atomic write failures to a 500 write-failed response", async () => {
    const root = tempRoot();
    const graphDir = join(root, "graphs");
    mkdirSync(graphDir);
    const filePath = join(graphDir, "plan.json");
    const text = serializeGraph(baseGraph);
    writeFileSync(filePath, text);
    const baseHash = hashSourceBytes(Buffer.from(text));

    try {
      chmodSync(graphDir, 0o500);
      const response = await handleGraphSave(request({ path: "graphs/plan.json", text, baseHash }), { rootPath: root });
      const body = await json(response);

      expect(response.status).toBe(500);
      expect(body).toEqual({ ok: false, code: "write-failed", message: "Failed to save the file." });
    } finally {
      chmodSync(graphDir, 0o700);
    }
  });
});
