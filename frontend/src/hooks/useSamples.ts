import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { samplesApi } from '@/services/api';

export const samplesKey = (missionId: string) => ['samples', missionId] as const;

export function useSamples(missionId: string) {
  return useQuery({
    queryKey: samplesKey(missionId),
    queryFn: () => samplesApi.list(missionId),
    enabled: !!missionId,
    refetchInterval: 2000,
  });
}

export function useSampleSummary(missionId: string) {
  return useQuery({
    queryKey: [...samplesKey(missionId), 'summary'],
    queryFn: () => samplesApi.summary(missionId),
    enabled: !!missionId,
    refetchInterval: 4000,
  });
}

export function useAnalyseSample(missionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sampleId: string) => samplesApi.analyse(sampleId),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: samplesKey(missionId) });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });
}

export function useArchiveSample(missionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sampleId, note }: { sampleId: string; note?: string }) => samplesApi.archive(sampleId, note),
    onSettled: () => qc.invalidateQueries({ queryKey: samplesKey(missionId) }),
  });
}
