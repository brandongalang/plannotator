---
name: plannotator-graphs
disable-model-invocation: true
description: >
  Express architecture and topology proposals as Plannotator graph JSON files,
  reference them from plans with graph fences, and reconcile reviewer-edited
  graphs as the authoritative architecture after review.
---

# Plannotator Graphs

Use this skill when proposing, reviewing, or implementing architecture/topology changes that are clearer as a graph than prose alone.

## Author graph proposals

1. Write architecture/topology proposals as graph JSON conforming to the v1 schema below.
2. Save each graph under the project at `.plannotator/graphs/<id>.json`.
3. Reference the saved graph from plan markdown with a `graph` fence:

```graph
path: .plannotator/graphs/<id>.json
```

Do not inline the full graph JSON in the plan. The fenced block points Plannotator to the sidecar graph file.

## V1 schema contract

```ts
export type GraphDirection = "TB" | "LR";
export interface GraphNode {
  id: string;            // stable; never regenerated on edit
  label: string;
  kind: string;          // activity: service | process | queue | manual | document
                         // store: store | boundary: external | terminator | decision: decision | custom:*
  group?: string;        // references groups[].id
  notes?: string;
  meta?: Record<string, unknown>;
}
export interface GraphEdge {
  id: string;            // default `${source}->${target}` on create; treated as opaque
  source: string;
  target: string;
  label?: string;
  kind: string;          // "sync" | "async" | "data" | `custom:${string}`
  meta?: Record<string, unknown>;
}
export interface GraphGroup { id: string; label: string; meta?: Record<string, unknown>; }
export interface GraphLayout { positions: Record<string, { x: number; y: number }>; }
export interface Graph {
  version: 1;
  id: string;
  title: string;
  direction?: GraphDirection;
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups?: GraphGroup[];
  layout?: GraphLayout;  // presentation only — excluded from diff and equality
}
export interface NodeFieldChange { id: string; fields: Partial<Pick<GraphNode, "label" | "kind" | "group" | "notes">>; metaChanged?: boolean; }
export interface EdgeFieldChange { id: string; fields: Partial<Pick<GraphEdge, "source" | "target" | "label" | "kind">>; metaChanged?: boolean; }
export interface GraphDiff {
  addedNodes: GraphNode[]; removedNodes: GraphNode[]; changedNodes: NodeFieldChange[];
  addedEdges: GraphEdge[]; removedEdges: GraphEdge[]; changedEdges: EdgeFieldChange[];
  addedGroups: GraphGroup[]; removedGroups: GraphGroup[];
}
```

Stable-ID rule: edit existing node, edge, and group fields in place. Never regenerate ids just because a label changes or the graph is reworked.

## Shape vocabulary (MECE)

One shape language for system diagrams and process flows. Shape + color convey category; labels carry specifics.

| Shape | Palette label | Primary kinds | Silhouette |
| --- | --- | --- | --- |
| Activity | Activity | `service`, `process`, `queue`, `manual`, `document` | rounded rect |
| Store | Store | `store` | cylinder |
| Boundary | Boundary | `external`, `terminator` | stadium (pill) |
| Decision | Decision | `decision` | diamond |

Prefer `service` for generic activities. Use `process`, `queue`, `manual`, or `document` when the agent needs a distinct color or downstream analytics — they render as Activity rects. Do not invent separate palette shapes for document/manual/process; the node label names the step.

## Example graph

Save JSON like this at `.plannotator/graphs/checkout-platform.json` and reference it with a graph fence.

```json
{
  "version": 1,
  "id": "checkout-platform",
  "title": "Checkout Platform Topology",
  "direction": "LR",
  "nodes": [
    {
      "id": "web-app",
      "label": "Web App",
      "kind": "external",
      "group": "frontend",
      "notes": "Customer-facing checkout entry point."
    },
    {
      "id": "api-gateway",
      "label": "API Gateway",
      "kind": "service",
      "group": "backend"
    },
    {
      "id": "checkout-service",
      "label": "Checkout Service",
      "kind": "service",
      "group": "backend"
    },
    {
      "id": "inventory-service",
      "label": "Inventory Service",
      "kind": "service",
      "group": "backend"
    },
    {
      "id": "payment-provider",
      "label": "Payment Provider",
      "kind": "external",
      "group": "external-systems"
    },
    {
      "id": "orders-db",
      "label": "Orders DB",
      "kind": "store",
      "group": "data"
    },
    {
      "id": "inventory-db",
      "label": "Inventory DB",
      "kind": "store",
      "group": "data"
    },
    {
      "id": "events-topic",
      "label": "Order Events Topic",
      "kind": "queue",
      "group": "async"
    },
    {
      "id": "fraud-decision",
      "label": "Fraud Decision",
      "kind": "decision",
      "group": "backend"
    },
    {
      "id": "analytics-sink",
      "label": "Analytics Sink",
      "kind": "custom:warehouse",
      "group": "data"
    }
  ],
  "edges": [
    {
      "id": "web-app->api-gateway",
      "source": "web-app",
      "target": "api-gateway",
      "label": "submit checkout",
      "kind": "sync"
    },
    {
      "id": "api-gateway->checkout-service",
      "source": "api-gateway",
      "target": "checkout-service",
      "label": "create order",
      "kind": "sync"
    },
    {
      "id": "checkout-service->inventory-service",
      "source": "checkout-service",
      "target": "inventory-service",
      "label": "reserve items",
      "kind": "sync"
    },
    {
      "id": "inventory-service->inventory-db",
      "source": "inventory-service",
      "target": "inventory-db",
      "label": "stock levels",
      "kind": "data"
    },
    {
      "id": "checkout-service->fraud-decision",
      "source": "checkout-service",
      "target": "fraud-decision",
      "label": "risk check",
      "kind": "sync"
    },
    {
      "id": "fraud-decision->payment-provider",
      "source": "fraud-decision",
      "target": "payment-provider",
      "label": "authorize payment",
      "kind": "sync"
    },
    {
      "id": "checkout-service->orders-db",
      "source": "checkout-service",
      "target": "orders-db",
      "label": "persist order",
      "kind": "data"
    },
    {
      "id": "checkout-service->events-topic",
      "source": "checkout-service",
      "target": "events-topic",
      "label": "publish order events",
      "kind": "async"
    },
    {
      "id": "events-topic->analytics-sink",
      "source": "events-topic",
      "target": "analytics-sink",
      "label": "stream facts",
      "kind": "custom:etl"
    }
  ],
  "groups": [
    {
      "id": "frontend",
      "label": "Frontend"
    },
    {
      "id": "backend",
      "label": "Backend Services"
    },
    {
      "id": "data",
      "label": "Data Stores"
    },
    {
      "id": "async",
      "label": "Async Messaging"
    },
    {
      "id": "external-systems",
      "label": "External Systems"
    }
  ]
}
```

## Review rules

- Omit `layout` in agent-authored graph files. Layout is editor-owned presentation state.
- Treat returned graph feedback as authoritative. Reconcile plan text to the edited graph; never revert reviewer edits.
- After approval, re-read every referenced graph file before implementing. The saved sidecar graph is the durable source of truth.
- After approval, only `meta` and `notes` writes are allowed without another review.
- Topology changes must go back through review: adding, removing, or rewiring nodes, edges, or groups is a topology change.
- Use `isTopologyChange` from `@plannotator/graph-model` as the programmatic test for whether a graph diff needs review.
