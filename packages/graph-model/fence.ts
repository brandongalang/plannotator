/** Parse a graph code-fence payload into a safe relative graph path. */
export function parseGraphFence(content: string): { path: string } | { error: string } {
  const paths: string[] = [];

  for (const line of content.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    if (key !== "path") continue;
    paths.push(line.slice(separator + 1).trim());
  }

  if (paths.length !== 1) {
    return { error: "Graph fence requires exactly one path entry" };
  }

  const path = paths[0];
  if (path === undefined || path.length === 0) {
    return { error: "Graph fence path must be non-empty" };
  }
  if (path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) {
    return { error: "Graph fence path must be relative" };
  }
  if (path.split(/[\\/]+/).includes("..")) {
    return { error: "Graph fence path must not contain .. segments" };
  }

  return { path };
}
