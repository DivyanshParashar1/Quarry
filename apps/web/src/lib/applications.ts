import type { PipelineState } from '../api/applications';
import type { Tone } from '../ui/Pill';

export const STATE_LABELS: Record<PipelineState, string> = {
  candidate: 'Candidate',
  referral_pending: 'Referral pending',
  ready_to_apply: 'Ready to apply',
  applied: 'Applied',
  expired: 'Expired',
  failed: 'Failed',
};

export function stateTone(state: PipelineState): Tone {
  if (state === 'applied') return 'ok';
  if (state === 'failed') return 'error';
  return 'neutral';
}

/** Why a job is where it is, from what the sequencer recorded. */
export function stateNote(row: {
  state: PipelineState;
  metadata: { reason?: string; manualApply?: boolean; applyError?: string };
}): string {
  const { metadata } = row;
  if (row.state === 'failed') return metadata.applyError ?? metadata.reason ?? '';
  if (metadata.manualApply) return 'Apply by hand';
  return metadata.reason ?? '';
}
