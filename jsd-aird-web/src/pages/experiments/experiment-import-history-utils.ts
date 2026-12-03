import type { ExperimentSyncStatus } from '@/services/data/data-api';

export function assemblyActivity(status?: ExperimentSyncStatus): 'loading' | 'running' | 'ready' | 'idle' {
  if (!status) return 'loading';
  if (['READY', 'RUNNING'].includes(status.preparationStatus ?? '')
      || status.links.some(link => ['READY', 'RUNNING'].includes(link.status))) return 'running';
  return status.plan?.readyCount ? 'ready' : 'idle';
}
