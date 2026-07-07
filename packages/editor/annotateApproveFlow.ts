import { toast } from 'sonner';
import type { GraphReview } from '@plannotator/graph-editor';

export async function saveDirtyGraphsBeforeSubmit(graphReview: GraphReview): Promise<boolean> {
  const result = await graphReview.saveAllDirty();
  if (result === null) return true;
  if (result.code === 'conflict') {
    toast.error('Graph changed on disk', {
      description: 'The file changed on disk while you were editing. Resolve the graph conflict before submitting.',
    });
    return false;
  }
  toast.error('Graph save failed', { description: result.message });
  return false;
}

export async function runAnnotateApprove(options: {
  graphReview: GraphReview;
  approveUrl: string;
  setIsSubmitting: (submitting: boolean) => void;
  setSubmitted: (state: 'approved') => void;
}): Promise<void> {
  options.setIsSubmitting(true);
  try {
    if (!(await saveDirtyGraphsBeforeSubmit(options.graphReview))) {
      options.setIsSubmitting(false);
      return;
    }
    await fetch(options.approveUrl, { method: 'POST' });
    options.setSubmitted('approved');
  } catch {
    options.setIsSubmitting(false);
  }
}
