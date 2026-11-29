import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { simulationApi } from '@/services/api';
import type { InstrumentKind } from '@/types';

export const instrumentsKey = (roverId: string) => ['instruments', roverId] as const;

export function useInstrumentReport(roverId: string | null) {
  return useQuery({
    queryKey: instrumentsKey(roverId ?? ''),
    queryFn: () => simulationApi.instruments(roverId!),
    enabled: !!roverId,
    refetchInterval: 2000,
  });
}

export function useMaintainInstrument(missionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roverId, kind }: { roverId: string; kind: InstrumentKind }) =>
      simulationApi.maintainInstrument(roverId, kind),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: instrumentsKey(v.roverId) });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
      qc.invalidateQueries({ queryKey: ['rovers', missionId] });
    },
  });
}
