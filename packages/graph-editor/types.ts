import type { Graph } from '@plannotator/graph-model';

export interface GraphAnnotation {
  id: string;
  graphPath: string;
  nodeId: string;
  nodeLabel: string;
  text: string;
  isQuickLabel?: boolean;
  quickLabelTip?: string;
  createdAt: number;
}

export interface GraphReviewState {
  baseline: Graph;
  baselineHash: string;
  diskText: string;
  current: Graph;
  annotations: GraphAnnotation[];
  dirty: boolean;
}

export interface GraphEditSummary {
  path: string;
  title: string;
  editCount: number;
}
