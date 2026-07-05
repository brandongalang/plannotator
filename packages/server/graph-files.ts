import { constants } from "fs";
import { access, readFile } from "fs/promises";
import { extname, resolve, sep } from "path";
import { GraphValidationError, parseGraph } from "@plannotator/graph-model";
import { hashSourceBytes } from "@plannotator/shared/source-save-node";

/** Read a graph sidecar JSON file from the current project root. */
export async function handleGraphRead(req: Request, opts: { rootPath: string }): Promise<Response> {
  const url = new URL(req.url);
  const requestedPath = url.searchParams.get("path");
  if (!requestedPath) {
    return Response.json({ error: "Missing graph path", path: "" }, { status: 400 });
  }

  if (extname(requestedPath).toLowerCase() !== ".json") {
    return Response.json({ error: "Graph path must point to a .json file", path: requestedPath }, { status: 422 });
  }

  const root = resolve(opts.rootPath);
  const rootPrefix = root.endsWith(sep) ? root : root + sep;
  const resolved = resolve(root, requestedPath);
  if (!resolved.startsWith(rootPrefix)) {
    return Response.json({ error: "Graph path is outside the project root", path: requestedPath }, { status: 403 });
  }

  try {
    await access(resolved, constants.R_OK);
  } catch {
    return Response.json({ error: "Graph file not found", path: requestedPath }, { status: 404 });
  }

  try {
    const bytes = await readFile(resolved);
    const text = bytes.toString("utf-8");
    const graph = parseGraph(text);
    return Response.json({ graph, text, hash: hashSourceBytes(bytes), path: requestedPath });
  } catch (cause: unknown) {
    if (cause instanceof GraphValidationError) {
      return Response.json(
        { error: `${cause.message} at ${cause.path}`, validationPath: cause.path, path: requestedPath },
        { status: 422 },
      );
    }

    return Response.json({ error: "Failed to read graph file", path: requestedPath }, { status: 500 });
  }
}
