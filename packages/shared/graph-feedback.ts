/**
 * Shared graph feedback templates for all agent integrations.
 *
 * IMPORTANT: This module is imported by packages/ui/utils/parser.ts which is
 * bundled into the browser SPA. It must NOT import from ./prompts or ./config
 * (which depend on node:fs, node:os, node:child_process). Keep it self-contained.
 *
 * Server-side call sites use getPlanDeniedPrompt() from ./prompts directly.
 * This module is only kept for the browser's graph feedback composition.
 */

import { formatGraphDiffMarkdown, type GraphDiff } from '@plannotator/graph-model';

export interface GraphFeedbackItem {
  id: string;
  title: string;
  path: string;
  diff: GraphDiff;
  annotations: {
    nodeId: string;
    nodeLabel: string;
    nodeKind: string;
    text: string;
    quickLabelTip?: string;
  }[];
}

export function graphFeedback(graphs: GraphFeedbackItem[]): string {
  const sections: string[] = [];
  let hasGraphDiff = false;

  for (const graph of graphs) {
    const diffText = formatGraphDiffMarkdown(graph.diff).trim();
    if (diffText.length > 0) hasGraphDiff = true;
    if (diffText.length === 0 && graph.annotations.length === 0) continue;

    const section: string[] = [`## Graph: ${graph.title} (${graph.path})`];
    if (diffText.length > 0) {
      section.push('### Revisions made by the reviewer', diffText);
    }
    if (graph.annotations.length > 0) {
      section.push('### Node annotations', formatNodeAnnotations(graph.annotations));
    }
    section.push(`The edited graph at ${graph.path} is authoritative. Reconcile the plan text with it; do not revert graph changes.`);
    sections.push(section.join('\n\n'));
  }

  if (sections.length === 0) return '';
  if (!hasGraphDiff) return sections.join('\n\n');

  return [
    '# Graph Feedback',
    'THE REVIEWER EDITED THE ARCHITECTURE GRAPHS.',
    ...sections,
  ].join('\n\n');
}

function formatNodeAnnotations(annotations: GraphFeedbackItem['annotations']): string {
  return annotations.map((annotation) => {
    const lines = [`- **"${annotation.nodeLabel}"** (${annotation.nodeId}, ${annotation.nodeKind}): ${annotation.text}`];
    if (annotation.quickLabelTip) {
      lines.push(`  > ${annotation.quickLabelTip}`);
    }
    return lines.join('\n');
  }).join('\n');
}
