/** The plan of the account. Names only: what a plan costs is on the website. */
export type Plan = 'free' | 'plus' | 'pro';
export const PLAN_NAME: Record<Plan, string> = {
  free: 'Free',
  plus: 'Cloud Plus',
  pro: 'Cloud Pro',
};

/** Answer of `GET /api/v1/me/plan`, also part of `GET /api/v1/sync`. */
export interface PlanInfo {
  plan: Plan;
  /** Days of the free trial, while this account can still start it. */
  trial?: number;
  /** The plan is being tried for free until then. */
  trial_ends?: number;
}
