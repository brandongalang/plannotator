import type { EdgeFieldChange, Graph, GraphDiff, GraphEdge, GraphNode, NodeFieldChange } from "./types.ts";

/** Compute a graph diff by matching nodes, edges, and groups by id. */
export function diffGraphs(base: Graph, next: Graph): GraphDiff {
  const baseNodesById = indexById(base.nodes);
  const nextNodesById = indexById(next.nodes);
  const baseEdgesById = indexById(base.edges);
  const nextEdgesById = indexById(next.edges);
  const baseGroups = base.groups ?? [];
  const nextGroups = next.groups ?? [];
  const baseGroupsById = indexById(baseGroups);
  const nextGroupsById = indexById(nextGroups);

  return {
    addedNodes: next.nodes.filter((node) => !baseNodesById.has(node.id)),
    removedNodes: base.nodes.filter((node) => !nextNodesById.has(node.id)),
    changedNodes: changedNodes(base.nodes, nextNodesById),
    addedEdges: next.edges.filter((edge) => !baseEdgesById.has(edge.id)),
    removedEdges: base.edges.filter((edge) => !nextEdgesById.has(edge.id)),
    changedEdges: changedEdges(base.edges, nextEdgesById),
    addedGroups: nextGroups.filter((group) => !baseGroupsById.has(group.id)),
    removedGroups: baseGroups.filter((group) => !nextGroupsById.has(group.id)),
  };
}

/** Count individual add/remove/change entries in a graph diff. */
export function countDiffTouches(diff: GraphDiff): number {
  return (
    diff.addedNodes.length +
    diff.removedNodes.length +
    diff.changedNodes.length +
    diff.addedEdges.length +
    diff.removedEdges.length +
    diff.changedEdges.length +
    diff.addedGroups.length +
    diff.removedGroups.length
  );
}

/** Return true when a diff changes graph topology rather than display-only or descriptive fields. */
export function isTopologyChange(diff: GraphDiff): boolean {
  if (
    diff.addedNodes.length > 0 ||
    diff.removedNodes.length > 0 ||
    diff.addedEdges.length > 0 ||
    diff.removedEdges.length > 0 ||
    diff.addedGroups.length > 0 ||
    diff.removedGroups.length > 0
  ) {
    return true;
  }

  return diff.changedEdges.some(
    (change) => change.fields.source !== undefined || change.fields.target !== undefined,
  );
}

/** Format a graph diff as grouped Markdown bullets, or an empty string for no changes. */
export function formatGraphDiffMarkdown(diff: GraphDiff): string {
  if (isEmptyDiff(diff)) return "";

  const added: string[] = [];
  for (const node of diff.addedNodes) {
    added.push(`- Added node "${node.label}" (${node.kind})`);
  }
  for (const edge of diff.addedEdges) {
    added.push(`- Added edge "${edge.id}" (${edge.source} → ${edge.target})`);
  }
  for (const group of diff.addedGroups) {
    added.push(`- Added group "${group.label}"`);
  }

  const removed: string[] = [];
  for (const node of diff.removedNodes) {
    removed.push(`- Removed node "${node.label}" (${node.kind})`);
  }
  for (const edge of diff.removedEdges) {
    removed.push(`- Removed edge "${edge.id}" (${edge.source} → ${edge.target})`);
  }
  for (const group of diff.removedGroups) {
    removed.push(`- Removed group "${group.label}"`);
  }

  const changed: string[] = [];
  for (const edge of diff.changedEdges) {
    if (edge.fields.source !== undefined || edge.fields.target !== undefined) {
      changed.push(`- Changed edge "${edge.id}" topology`);
    }
  }
  for (const node of diff.changedNodes) {
    const descriptions = describeFieldChanges(node.fields, node.metaChanged === true);
    if (descriptions.length > 0) {
      changed.push(`- Changed node "${node.id}" ${descriptions.join(", ")}`);
    }
  }
  for (const edge of diff.changedEdges) {
    const fields = { ...edge.fields };
    delete fields.source;
    delete fields.target;
    const descriptions = describeFieldChanges(fields, edge.metaChanged === true);
    if (descriptions.length > 0) {
      changed.push(`- Changed edge "${edge.id}" ${descriptions.join(", ")}`);
    }
  }

  const sections: string[] = [];
  if (added.length > 0) sections.push(["**Added**", ...added].join("\n"));
  if (removed.length > 0) sections.push(["**Removed**", ...removed].join("\n"));
  if (changed.length > 0) sections.push(["**Changed**", ...changed].join("\n"));

  return `${sections.join("\n\n")}\n`;
}

function changedNodes(nodes: readonly GraphNode[], nextById: ReadonlyMap<string, GraphNode>): NodeFieldChange[] {
  const changes: NodeFieldChange[] = [];
  for (const base of nodes) {
    const next = nextById.get(base.id);
    if (next === undefined) continue;

    const fields: NodeFieldChange["fields"] = {};
    if (base.label !== next.label) fields.label = next.label;
    if (base.kind !== next.kind) fields.kind = next.kind;
    if (base.group !== next.group) fields.group = next.group;
    if (base.notes !== next.notes) fields.notes = next.notes;

    const metaChanged = !deepEqual(base.meta, next.meta);
    if (Object.keys(fields).length > 0 || metaChanged) {
      const change: NodeFieldChange = { id: base.id, fields };
      if (metaChanged) change.metaChanged = true;
      changes.push(change);
    }
  }

  return changes;
}

function changedEdges(edges: readonly GraphEdge[], nextById: ReadonlyMap<string, GraphEdge>): EdgeFieldChange[] {
  const changes: EdgeFieldChange[] = [];
  for (const base of edges) {
    const next = nextById.get(base.id);
    if (next === undefined) continue;

    const fields: EdgeFieldChange["fields"] = {};
    if (base.source !== next.source) fields.source = next.source;
    if (base.target !== next.target) fields.target = next.target;
    if (base.label !== next.label) fields.label = next.label;
    if (base.kind !== next.kind) fields.kind = next.kind;

    const metaChanged = !deepEqual(base.meta, next.meta);
    if (Object.keys(fields).length > 0 || metaChanged) {
      const change: EdgeFieldChange = { id: base.id, fields };
      if (metaChanged) change.metaChanged = true;
      changes.push(change);
    }
  }

  return changes;
}

function indexById<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  const byId = new Map<string, T>();
  for (const item of items) {
    byId.set(item.id, item);
  }
  return byId;
}

function isEmptyDiff(diff: GraphDiff): boolean {
  return (
    diff.addedNodes.length === 0 &&
    diff.removedNodes.length === 0 &&
    diff.changedNodes.length === 0 &&
    diff.addedEdges.length === 0 &&
    diff.removedEdges.length === 0 &&
    diff.changedEdges.length === 0 &&
    diff.addedGroups.length === 0 &&
    diff.removedGroups.length === 0
  );
}

function describeFieldChanges(fields: Record<string, unknown>, metaChanged: boolean): string[] {
  const changes: string[] = [];
  for (const field of Object.keys(fields)) {
    changes.push(`${field} changed`);
  }
  if (metaChanged) changes.push("metadata changed");
  return changes;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== typeof right) return false;
  if (left === null || right === null) return false;
  if (typeof left !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!deepEqual(left[index], right[index])) return false;
    }
    return true;
  }

  const leftEntries = Object.entries(left as Record<string, unknown>);
  const rightRecord = right as Record<string, unknown>;
  if (leftEntries.length !== Object.keys(rightRecord).length) return false;
  for (const [key, leftValue] of leftEntries) {
    if (!Object.hasOwn(rightRecord, key)) return false;
    if (!deepEqual(leftValue, rightRecord[key])) return false;
  }
  return true;
}
