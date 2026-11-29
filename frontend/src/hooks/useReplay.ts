import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { replayApi } from '@/services/api';
import type { BranchRequest } from '@/types';

export const checkpointsKey = (missionId: string) => ['checkpoints', missionId] as const;
export const branchesKey = (missionId: string) => ['branches', missionId] as const;

export function useCheckpoints(missionId: string) {
  return useQuery({
    queryKey: checkpointsKey(missionId),
    queryFn: () => replayApi.checkpoints(missionId),
    enabled: !!missionId,
    refetchInterval: 5000,
  });
}

export function useBranches(missionId: string | null | undefined) {
  return useQuery({
    queryKey: branchesKey(missionId ?? ''),
    queryFn: () => replayApi.branches(missionId!),
    enabled: !!missionId,
    refetchInterval: 5000,
  });
}

export function useSaveCheckpoint(missionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => replayApi.saveCheckpoint(missionId, label),
    onSettled: () => qc.invalidateQueries({ queryKey: checkpointsKey(missionId) }),
  });
}

export function useBranch(missionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ checkpointId, req }: { checkpointId: string; req: BranchRequest }) => replayApi.branch(checkpointId, req),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: branchesKey(missionId) });
      qc.invalidateQueries({ queryKey: ['missions'] });
    },
  });
}

export function useCompare(a: string | null, b: string | null) {
  return useQuery({
    queryKey: ['compare', a, b],
    queryFn: () => replayApi.compare(a!, b!),
    enabled: !!a && !!b,
    refetchInterval: 3000,
  });
}
