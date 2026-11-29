import { useQuery } from '@tanstack/react-query';
import { fleetApi } from '@/services/api';

export function useFleetOverview() {
  return useQuery({
    queryKey: ['fleet', 'overview'],
    queryFn: fleetApi.overview,
    refetchInterval: 2000,
  });
}
