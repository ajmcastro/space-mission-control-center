import { useQuery } from '@tanstack/react-query';
import { metricsApi } from '@/services/api';

export function useAllMissionMetrics() {
  return useQuery({
    queryKey: ['metrics', 'missions'],
    queryFn: metricsApi.all,
    refetchInterval: 10_000,
  });
}
