// Credit purchases (Stripe card in USD, UPI in INR), credited to a workspace.
// Stripe events call these inside their own transaction; every grant is keyed
// by the payment's immutable identifiers, so a replayed event never grants
// twice. A refund or a lost dispute revokes the grant; an open dispute or
// refund puts the workspace on a payment hold, which stops spending in all of
// its projects until it clears.
import {fail} from '../policy.mjs';
import {PACK_OFFERS} from '../control-stripe-broker-protocol.mjs';

const ACCOUNT = /^acct_[A-Za-z0-9_]{1,200}$/;
const SESSION = /^cs_live_[A-Za-z0-9_]{1,200}$/;
const INTENT = /^pi_[A-Za-z0-9_]{1,200}$/;
const HOLD = /^[A-Za-z0-9][A-Za-z0-9_:-]{0,239}$/;
const PACKAGES = new Map(Object.values(PACK_OFFERS).map(offer => [`${offer.currency}:${offer.amountMinor}`, offer.credits]));
const WORKSPACE = /^cw_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const managed = workspace => typeof workspace === 'string' && WORKSPACE.test(workspace);
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);

export function packCredits(amountMinor, currency = 'usd') {
  return Number.isSafeInteger(amountMinor) && typeof currency === 'string' ? PACKAGES.get(`${currency}:${amountMinor}`) ?? null : null;
}

export async function initPurchases(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS paid_credit_grants (
      id bigserial PRIMARY KEY,
      workspace text NOT NULL REFERENCES control_workspaces (id),
      -- The project a purchase was made in before credits moved to workspaces.
      project text,
      account_id text NOT NULL,
      mode text NOT NULL CHECK (mode = 'live'),
      checkout_session_id text NOT NULL,
      payment_intent_id text NOT NULL,
      credits bigint,
      amount_minor integer CHECK (amount_minor > 0),
      currency text CHECK (currency IN ('usd', 'inr')),
      created_at timestamptz NOT NULL DEFAULT now(),
      revoked_at timestamptz,
      UNIQUE (account_id, mode, checkout_session_id),
      UNIQUE (account_id, mode, payment_intent_id),
      CONSTRAINT paid_credit_grants_shape_check CHECK (
        (credits BETWEEN 1 AND 1000000 AND amount_minor IS NOT NULL AND currency IS NOT NULL)
        OR (credits IS NULL AND amount_minor IS NULL AND currency IS NULL AND revoked_at IS NOT NULL))
    );
    DROP INDEX IF EXISTS paid_credit_grants_project;
    CREATE INDEX IF NOT EXISTS paid_credit_grants_workspace ON paid_credit_grants (workspace, id);
    CREATE TABLE IF NOT EXISTS paid_credit_payment_holds (
      workspace text NOT NULL REFERENCES control_workspaces (id),
      account_id text NOT NULL,
      mode text NOT NULL CHECK (mode = 'live'),
      hold_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      cleared_at timestamptz,
      PRIMARY KEY (account_id, mode, hold_id)
    );
    CREATE INDEX IF NOT EXISTS paid_credit_payment_holds_active ON paid_credit_payment_holds (workspace) WHERE cleared_at IS NULL;
  `);
}

async function lockAccount(client, workspace) {
  const account = (await client.query('SELECT id FROM control_workspaces WHERE id = $1 FOR UPDATE', [workspace])).rows[0];
  if (!account) fail('credit_account_unavailable', 503);
}

const paidIdentity = ({workspace, mode, accountId}) => managed(workspace) && mode === 'live' && matches(accountId, ACCOUNT);
const checkoutIdentity = input => paidIdentity(input) && matches(input.checkoutSessionId, SESSION) && matches(input.paymentIntentId, INTENT);

async function existingGrant(client, input, key) {
  const {rows} = await client.query(`SELECT * FROM paid_credit_grants WHERE account_id = $1 AND mode = $2
    AND (checkout_session_id = $3 OR payment_intent_id = $4)`, key);
  const row = rows[0];
  if (rows.length !== 1 || row.workspace !== input.workspace || row.checkout_session_id !== input.checkoutSessionId
    || row.payment_intent_id !== input.paymentIntentId) fail('paid_credit_grant_conflict', 409);
  return row;
}

export class Purchases {
  constructor({store}) { this.store = store; }

  async grantPaidCredits(client, input) {
    const {workspace, mode, accountId, checkoutSessionId, paymentIntentId, credits, amountMinor, currency} = input;
    if (!checkoutIdentity(input) || !['usd', 'inr'].includes(currency) || packCredits(amountMinor, currency) !== credits) {
      fail('paid_credit_grant_invalid', 503);
    }
    await lockAccount(client, workspace);
    const key = [accountId, mode, checkoutSessionId, paymentIntentId];
    const inserted = await client.query(`INSERT INTO paid_credit_grants (account_id, mode, checkout_session_id, payment_intent_id, workspace,
      credits, amount_minor, currency) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`, [...key, workspace, credits, amountMinor, currency]);
    if (inserted.rowCount) return true;
    const row = await existingGrant(client, input, key);
    if (row.credits === null) fail('paid_credit_grant_reversed', 409);
    if (Number(row.credits) !== credits || row.amount_minor !== amountMinor || row.currency !== currency) fail('paid_credit_grant_conflict', 409);
    return false;
  }

  async revokePaidCredits(client, input) {
    if (!checkoutIdentity(input)) fail('paid_credit_grant_invalid', 503);
    const {workspace, accountId, mode, checkoutSessionId, paymentIntentId} = input;
    await lockAccount(client, workspace);
    const key = [accountId, mode, checkoutSessionId, paymentIntentId];
    // An early reversal reserves both payment identifiers, so a racing grant
    // sees the same row.
    const inserted = await client.query(`INSERT INTO paid_credit_grants (account_id, mode, checkout_session_id, payment_intent_id, workspace,
      revoked_at) VALUES ($1, $2, $3, $4, $5, clock_timestamp()) ON CONFLICT DO NOTHING`, [...key, workspace]);
    if (inserted.rowCount) return false;
    const row = await existingGrant(client, input, key);
    if (row.credits === null) return false;
    await client.query('UPDATE paid_credit_grants SET revoked_at = COALESCE(revoked_at, clock_timestamp()) WHERE id = $1', [row.id]);
    return true;
  }

  async setPaymentHold(client, input) {
    const {workspace, mode, accountId, holdId, active} = input;
    if (!paidIdentity(input) || !matches(holdId, HOLD) || typeof active !== 'boolean') fail('paid_credit_payment_hold_invalid', 503);
    await lockAccount(client, workspace);
    const result = await client.query(`INSERT INTO paid_credit_payment_holds (workspace, account_id, mode, hold_id, cleared_at)
      VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN NULL ELSE clock_timestamp() END)
      ON CONFLICT (account_id, mode, hold_id) DO UPDATE SET cleared_at = COALESCE(paid_credit_payment_holds.cleared_at, EXCLUDED.cleared_at)
      WHERE paid_credit_payment_holds.workspace = EXCLUDED.workspace`, [workspace, accountId, mode, holdId, active]);
    if (!result.rowCount) fail('paid_credit_payment_hold_conflict', 409);
  }

  async paymentHeld(workspace, client = this.store.pool) {
    return (await client.query('SELECT 1 FROM paid_credit_payment_holds WHERE workspace = $1 AND cleared_at IS NULL LIMIT 1', [workspace])).rowCount > 0;
  }
}
