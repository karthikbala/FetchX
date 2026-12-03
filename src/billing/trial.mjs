// Trial credits: every verified user gets one trial grant, credited to their
// workspace (control_workspaces.trial_credits), which every project of the
// workspace spends from (see ledger.mjs). The receipt is per user, so deleting
// and recreating projects never grants twice.
import {randomUUID} from 'node:crypto';
import {fail} from '../policy.mjs';
import {budget} from '../budgets.mjs';

export const TRIAL_CREDITS_PER_ACCOUNT = 1000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const amount = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;

// A budget (src/budgets.mjs): config, or the admin portal, up to 1,000.
export function trialCredits(config) {
  const credits = budget(config, 'billing.trialCredits');
  if (!amount(credits) || credits > TRIAL_CREDITS_PER_ACCOUNT) fail('credit_policy_invalid', 503);
  return credits;
}

export async function initTrialAccounts(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS control_trial_grant_receipts (
      user_id uuid NOT NULL REFERENCES control_users (id) ON DELETE CASCADE,
      target_credits bigint NOT NULL CHECK (target_credits BETWEEN 0 AND 1000),
      workspace text NOT NULL REFERENCES control_workspaces (id),
      prior_granted bigint NOT NULL CHECK (prior_granted >= 0),
      granted_credits bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (user_id, target_credits),
      CHECK (granted_credits = GREATEST(target_credits - prior_granted, 0))
    );
  `);
}

// The user's workspace, created on first use. Call with the user's row locked
// (createProjectInTransaction holds it FOR UPDATE).
export async function workspaceFor(client, userId) {
  const existing = (await client.query('SELECT id FROM control_workspaces WHERE owner = $1', [userId])).rows[0];
  if (existing) return existing.id;
  await client.query('INSERT INTO control_workspaces (id, owner) VALUES ($1, $2) ON CONFLICT (owner) DO NOTHING', ['cw_' + randomUUID(), userId]);
  return (await client.query('SELECT id FROM control_workspaces WHERE owner = $1', [userId])).rows[0].id;
}

// Grants the user's trial (once) to their workspace. null: no workspace yet
// (the user has no project).
export async function grantTrial(client, {userId, targetCredits}) {
  if (typeof userId !== 'string' || !UUID.test(userId) || !amount(targetCredits) || targetCredits > TRIAL_CREDITS_PER_ACCOUNT) {
    fail('credit_grant_invalid', 503);
  }
  if (!(await client.query('SELECT id FROM control_users WHERE id = $1 FOR UPDATE', [userId])).rowCount) fail('unauthorized', 401);
  const existing = (await client.query('SELECT workspace FROM control_trial_grant_receipts WHERE user_id = $1 AND target_credits = $2',
    [userId, targetCredits])).rows[0];
  if (existing) return {workspace: existing.workspace, granted: 0, replayed: true};
  const workspace = (await client.query('SELECT id, trial_credits FROM control_workspaces WHERE owner = $1 FOR UPDATE', [userId])).rows[0];
  if (!workspace) return null;
  // Credits from any earlier trial count toward the target.
  const prior = BigInt((await client.query(`SELECT GREATEST($2::bigint,
      (SELECT COALESCE(max(prior_granted + granted_credits), 0) FROM control_trial_grant_receipts WHERE user_id = $1)) AS credits`,
  [userId, workspace.trial_credits])).rows[0].credits);
  const add = prior < BigInt(targetCredits) ? Number(BigInt(targetCredits) - prior) : 0;
  if (add > 0) await client.query('UPDATE control_workspaces SET trial_credits = trial_credits + $2 WHERE id = $1', [workspace.id, add]);
  await client.query(`INSERT INTO control_trial_grant_receipts (user_id, target_credits, workspace, prior_granted, granted_credits)
    VALUES ($1, $2, $3, $4, $5)`, [userId, targetCredits, workspace.id, prior.toString(), add]);
  return {workspace: workspace.id, granted: add, replayed: false};
}
