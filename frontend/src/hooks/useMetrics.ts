import { useQuery } from '@tanstack/react-query';
import { metricsApi } from '@/services/api';

export function useAllMissionMetrics() {
  return useQuery({
    queryKey: ['metrics', 'missions'],
    queryFn: metricsApi.all,
    refetchInterval: 10_000,
  });
}

/** Per-cell exploration levels and the science-coverage KPI (V7). */
export function useExploration(missionId: string, enabled = true) {
  return useQuery({
    queryKey: ['exploration', missionId],
    queryFn: () => metricsApi.exploration(missionId),
    enabled: enabled && !!missionId,
    refetchInterval: 3000,
  });
}
