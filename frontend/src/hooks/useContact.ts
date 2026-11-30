import { useQuery } from '@tanstack/react-query';
import { telemetryApi } from '@/services/api';

/** Contact watchdog status for a mission's rovers (when ground last heard from each one). */
export function useContact(missionId: string) {
  return useQuery({
    queryKey: ['contact', missionId],
    queryFn: () => telemetryApi.contact(missionId),
    enabled: !!missionId,
    refetchInterval: 2000,
  });
}
