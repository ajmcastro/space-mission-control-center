import type { Plan } from '@/types';

/** "astar", "rl · trained", "rl · heuristic", "multi_agent" — which planner (and RL policy) made a plan. */
export function plannerLabel(plan: Plan): string {
  const kind = plan.metadata?.policy_kind as string | undefined;
  return plan.planner === 'rl' && kind ? `rl · ${kind}` : plan.planner;
}
