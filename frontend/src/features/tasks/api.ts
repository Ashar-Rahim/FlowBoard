import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { taskKeys } from '@/api/keys';
import type { Tasks } from '@/api/types';

export const taskApi = {
  mine: (includeDone: boolean) => api.get<Tasks>('/me/tasks/', { query: { include_done: includeDone || undefined } }),
};

export function useMyTasks(includeDone = false) {
  return useQuery({ queryKey: taskKeys.mine(includeDone), queryFn: () => taskApi.mine(includeDone) });
}
