import { constants } from "fs";
import { access, readFile } from "fs/promises";
import { extname, resolve, sep } from "path";
import { GraphValidationError, parseGraph } from "@plannotator/graph-model";
import { hashSourceBytes, saveSourceFileAtomic } from "@plannotator/shared/source-save-node";

type GraphSaveRequest = {
  path?: unknown;
  text?: unknown;
  baseHash?: unknown;
};

export type GraphSaveHttpResult = { status: number; body: unknown };

const GRAPH_SAVE_EXTENSIONS = new Set([".json"]);

/** Read a graph sidecar JSON file from the current project root. */
export async function handleGraphRead(req: Request, opts: { rootPath: string }): Promise<Response> {
  const url = new URL(req.url);
  const resolved = resolveGraphPath(url.searchParams.get("path"), opts.rootPath);
  if (!resolved.ok) return Response.json(resolved.body, { status: resolved.status });

  try {
    await access(resolved.path, constants.R_OK);
  } catch {
    return Response.json({ error: "Graph file not found", path: resolved.requestedPath }, { status: 404 });
  }

  try {
    const bytes = await readFile(resolved.path);
    const text = bytes.toString("utf-8");
    const graph = parseGraph(text);
    return Response.json({ graph, text, hash: hashSourceBytes(bytes), path: resolved.requestedPath });
  } catch (cause: unknown) {
    if (cause instanceof GraphValidationError) {
      return Response.json(
        { error: `${cause.message} at ${cause.path}`, validationPath: cause.path, path: resolved.requestedPath },
        { status: 422 },
      );
    }

    return Response.json({ error: "Failed to read graph file", path: resolved.requestedPath }, { status: 500 });
  }
}

/** Save a graph sidecar JSON file with source-save conflict semantics. */
export async function handleGraphSave(req: Request, opts: { rootPath: string }): Promise<Response> {
  let body: GraphSaveRequest;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, code: "invalid-request", message: "Invalid JSON body." }, { status: 400 });
  }

  const { status, body: responseBody } = saveGraphFile(body, opts.rootPath);
  return Response.json(responseBody, { status });
}

/** Transport-agnostic graph save: validate body, confine path, atomic write, status ladder. */
export function saveGraphFile(body: GraphSaveRequest, rootPath: string): GraphSaveHttpResult {
  if (typeof body.path !== "string" || typeof body.text !== "string" || typeof body.baseHash !== "string") {
    return { status: 400, body: { ok: false, code: "invalid-request", message: "Expected path, text, and baseHash." } };
  }

  const resolved = resolveGraphPath(body.path, rootPath);
  if (!resolved.ok) return { status: resolved.status, body: resolved.body };

  try {
    parseGraph(body.text);
  } catch (cause: unknown) {
    if (cause instanceof GraphValidationError) {
      return { status: 422, body: { ok: false, code: "invalid-request", message: `${cause.message} at ${cause.path}` } };
    }
    return { status: 422, body: { ok: false, code: "invalid-request", message: "Invalid graph JSON." } };
  }

  const result = saveSourceFileAtomic(resolved.path, body.text, body.baseHash, {
    allowedRoot: rootPath,
    allowedExtensions: GRAPH_SAVE_EXTENSIONS,
  });
  const status = result.ok
    ? 200
    : result.code === "conflict"
      ? 409
      : result.code === "invalid-request"
        ? 400
        : result.code === "not-writable"
          ? 403
          : 500;
  return { status, body: result };
}

type ResolvedGraphPath =
  | { ok: true; requestedPath: string; path: string }
  | { ok: false; status: number; body: Record<string, unknown> };

function resolveGraphPath(requestedPath: string | null, rootPath: string): ResolvedGraphPath {
  if (!requestedPath) {
    return { ok: false, status: 400, body: { error: "Missing graph path", path: "" } };
  }

  if (extname(requestedPath).toLowerCase() !== ".json") {
    return { ok: false, status: 422, body: { error: "Graph path must point to a .json file", path: requestedPath } };
  }

  const root = resolve(rootPath);
  const rootPrefix = root.endsWith(sep) ? root : root + sep;
  const path = resolve(root, requestedPath);
  if (!path.startsWith(rootPrefix)) {
    return { ok: false, status: 403, body: { error: "Graph path is outside the project root", path: requestedPath } };
  }

  return { ok: true, requestedPath, path };
}
