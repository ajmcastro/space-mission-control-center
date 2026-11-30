import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SatelliteDish, TriangleAlert } from 'lucide-react';
import { telemetryApi } from '@/services/api';
import { toast } from '@/store/uiStore';
import type { Anomaly } from '@/types';
import { queuedToastBody } from '@/lib/uplink';

/** Anomaly resolution through the uplink gate, with optimistic updates and toast feedback. */
export function useAnomalyActions(missionId: string) {
  const qc = useQueryClient();
  const key = ['anomalies', missionId];

  const resolve = useMutation({
    mutationFn: (id: string) => telemetryApi.resolveAnomaly(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Anomaly[]>(key);
      qc.setQueryData<Anomaly[]>(key, (old = []) => old.map(a => a.id === id ? { ...a, resolution: 'ignored' } : a));
      return { prev };
    },
    onSuccess: (result, _id, ctx) => {
      if (!result.delivered) {
        // Not resolved yet: revert the optimistic flip until the uplink is delivered.
        if (ctx?.prev) qc.setQueryData(key, ctx.prev);
        toast({ tone: 'warn', icon: SatelliteDish, title: 'Anomaly resolution queued', body: queuedToastBody(result.uplink) });
      }
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast({ tone: 'danger', icon: TriangleAlert, title: 'Could not resolve anomaly', body: 'Check the backend connection and try again.' });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ['rovers', missionId] });
    },
  });

  const dismissAll = useMutation({
    mutationFn: () => telemetryApi.dismissAll(missionId),
    onSuccess: (data) => {
      if (data.queued.length > 0) {
        toast({ tone: 'warn', icon: SatelliteDish, title: `${data.queued.length} dismissal(s) queued`, body: queuedToastBody(data.queued[0]).replace('It will', 'They will') });
      }
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ['rovers', missionId] });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });

  return { resolve, dismissAll };
}
