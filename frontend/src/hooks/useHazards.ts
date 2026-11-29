import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hazardsApi } from '@/services/api';

export const hazardsKey = (missionId: string) => ['hazards', missionId] as const;

export function useHazardMap(missionId: string) {
  return useQuery({
    queryKey: hazardsKey(missionId),
    queryFn: () => hazardsApi.get(missionId),
    enabled: !!missionId,
    refetchInterval: 2000,
  });
}

export function useClearHazards(missionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => hazardsApi.clear(missionId),
    onSettled: () => qc.invalidateQueries({ queryKey: hazardsKey(missionId) }),
  });
}
