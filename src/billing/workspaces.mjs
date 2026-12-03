// Credits belong to a workspace (control_workspaces: one per console user),
// not to a project. Every project of a workspace spends from the workspace's
// one balance; charges and reservations still record their project (and key),
// so usage is reported per project and per key.
//
// migrateWorkspaces() moves a database whose ledger was kept per project onto
// workspaces, in one transaction, before the billing modules create their
// tables (Store.init). Nothing is moved between rows: each ledger row keeps
// its project and gains its project's workspace, so a workspace's balance is
// exactly the sum of its projects' old balances. A user's workspace takes the
// id of their oldest project (cp_<uuid> -> cw_<uuid>), so the live Stripe
// setting allowedProjects can be rewritten as allowedWorkspaces before the
// release starts. Anything that cannot be mapped stops the migration (and the
// release) instead of dropping credits. On a new database it does nothing.

const MIGRATION = `DO $migration$
DECLARE
  has_column boolean;
BEGIN
  -- Workspaces for the owners of existing projects.
  INSERT INTO control_workspaces (id, owner, created_at)
    SELECT DISTINCT ON (p.user_id) 'cw_' || substr(p.id, 4), p.user_id, p.created_at FROM control_projects p
    WHERE p.workspace IS NULL AND NOT EXISTS (SELECT 1 FROM control_workspaces w WHERE w.owner = p.user_id)
    ORDER BY p.user_id, p.created_at, p.id;
  UPDATE control_projects p SET workspace = w.id FROM control_workspaces w WHERE w.owner = p.user_id AND p.workspace IS NULL;
  ALTER TABLE control_projects ALTER COLUMN workspace SET NOT NULL;

  -- Trial credits: one row per project (control_credit_accounts) -> the workspace.
  IF to_regclass('control_credit_accounts') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM control_credit_accounts a WHERE NOT EXISTS (SELECT 1 FROM control_projects p WHERE p.id = a.project)) THEN
      RAISE EXCEPTION 'workspace_migration: credit account without a console project';
    END IF;
    UPDATE control_workspaces w SET trial_credits = w.trial_credits + t.credits
      FROM (SELECT p.workspace, sum(a.granted_credits) AS credits FROM control_credit_accounts a
        JOIN control_projects p ON p.id = a.project GROUP BY p.workspace) t
      WHERE t.workspace = w.id;
    -- CASCADE drops the grants' and holds' foreign keys to it.
    DROP TABLE control_credit_accounts CASCADE;
  END IF;

  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
    AND table_name = 'control_trial_grant_receipts' AND column_name = 'project') INTO has_column;
  IF has_column THEN
    ALTER TABLE control_trial_grant_receipts ADD COLUMN IF NOT EXISTS workspace text REFERENCES control_workspaces (id);
    UPDATE control_trial_grant_receipts r SET workspace = w.id FROM control_workspaces w WHERE w.owner = r.user_id;
    IF EXISTS (SELECT 1 FROM control_trial_grant_receipts WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: trial receipt without a workspace';
    END IF;
    ALTER TABLE control_trial_grant_receipts ALTER COLUMN workspace SET NOT NULL, DROP COLUMN project;
  END IF;

  -- Purchases and operator adjustments keep the project they were made in (history).
  IF to_regclass('paid_credit_grants') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'paid_credit_grants' AND column_name = 'workspace') THEN
    ALTER TABLE paid_credit_grants ADD COLUMN workspace text REFERENCES control_workspaces (id);
    UPDATE paid_credit_grants g SET workspace = p.workspace FROM control_projects p WHERE p.id = g.project;
    IF EXISTS (SELECT 1 FROM paid_credit_grants WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: paid credit grant without a workspace';
    END IF;
    ALTER TABLE paid_credit_grants ALTER COLUMN workspace SET NOT NULL, ALTER COLUMN project DROP NOT NULL,
      DROP CONSTRAINT IF EXISTS paid_credit_grants_id_project_key;
  END IF;
  IF to_regclass('credit_adjustments') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'credit_adjustments' AND column_name = 'workspace') THEN
    ALTER TABLE credit_adjustments ADD COLUMN workspace text REFERENCES control_workspaces (id);
    UPDATE credit_adjustments j SET workspace = p.workspace FROM control_projects p WHERE p.id = j.project;
    IF EXISTS (SELECT 1 FROM credit_adjustments WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: credit adjustment without a workspace';
    END IF;
    ALTER TABLE credit_adjustments ALTER COLUMN workspace SET NOT NULL, ALTER COLUMN project DROP NOT NULL;
  END IF;

  -- Charges and reservations keep their project (usage per project) and gain the workspace (balance).
  IF to_regclass('credit_charges') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'credit_charges' AND column_name = 'workspace') THEN
    ALTER TABLE credit_charges ADD COLUMN workspace text;
    UPDATE credit_charges c SET workspace = p.workspace FROM control_projects p WHERE p.id = c.project;
    IF EXISTS (SELECT 1 FROM credit_charges WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: credit charge without a workspace';
    END IF;
    ALTER TABLE credit_charges ALTER COLUMN workspace SET NOT NULL;
  END IF;
  IF to_regclass('credit_reservations') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'credit_reservations' AND column_name = 'workspace') THEN
    ALTER TABLE credit_reservations ADD COLUMN workspace text;
    UPDATE credit_reservations r SET workspace = p.workspace FROM control_projects p WHERE p.id = r.project;
    IF EXISTS (SELECT 1 FROM credit_reservations WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: credit reservation without a workspace';
    END IF;
    ALTER TABLE credit_reservations ALTER COLUMN workspace SET NOT NULL;
  END IF;

  -- A payment hold pauses the workspace.
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
    AND table_name = 'paid_credit_payment_holds' AND column_name = 'project') INTO has_column;
  IF has_column THEN
    ALTER TABLE paid_credit_payment_holds ADD COLUMN workspace text REFERENCES control_workspaces (id);
    UPDATE paid_credit_payment_holds h SET workspace = p.workspace FROM control_projects p WHERE p.id = h.project;
    IF EXISTS (SELECT 1 FROM paid_credit_payment_holds WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: payment hold without a workspace';
    END IF;
    ALTER TABLE paid_credit_payment_holds ALTER COLUMN workspace SET NOT NULL, DROP COLUMN project;
  END IF;

  -- Stripe: the customer, checkouts and purchases belong to the workspace.
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
    AND table_name = 'control_stripe_customers' AND column_name = 'project') INTO has_column;
  IF has_column THEN
    IF EXISTS (SELECT 1 FROM control_stripe_customers c JOIN control_projects p ON p.id = c.project
      GROUP BY c.mode, p.workspace HAVING count(*) > 1) THEN
      RAISE EXCEPTION 'workspace_migration: a workspace has Stripe customers in more than one project';
    END IF;
    ALTER TABLE control_stripe_orders DROP CONSTRAINT IF EXISTS control_stripe_orders_mode_project_fkey;
    ALTER TABLE control_stripe_customers ADD COLUMN workspace text REFERENCES control_workspaces (id);
    UPDATE control_stripe_customers c SET workspace = p.workspace FROM control_projects p WHERE p.id = c.project;
    ALTER TABLE control_stripe_customers ALTER COLUMN workspace SET NOT NULL, DROP COLUMN project;
    ALTER TABLE control_stripe_customers ADD PRIMARY KEY (mode, workspace);

    ALTER TABLE control_stripe_orders ADD COLUMN workspace text;
    UPDATE control_stripe_orders o SET workspace = p.workspace FROM control_projects p WHERE p.id = o.project;
    IF EXISTS (SELECT 1 FROM control_stripe_orders WHERE workspace IS NULL) THEN
      RAISE EXCEPTION 'workspace_migration: Stripe order without a workspace';
    END IF;
    ALTER TABLE control_stripe_orders ALTER COLUMN workspace SET NOT NULL, DROP COLUMN project;
    ALTER TABLE control_stripe_orders ADD UNIQUE (mode, workspace, operation_key),
      ADD FOREIGN KEY (mode, workspace) REFERENCES control_stripe_customers (mode, workspace);

    ALTER TABLE control_stripe_purchases ADD COLUMN workspace text REFERENCES control_workspaces (id);
    UPDATE control_stripe_purchases s SET workspace = p.workspace FROM control_projects p WHERE p.id = s.project;
    ALTER TABLE control_stripe_purchases ALTER COLUMN workspace SET NOT NULL, DROP COLUMN project;

    ALTER TABLE control_stripe_credit_reversals ADD COLUMN workspace text REFERENCES control_workspaces (id);
    UPDATE control_stripe_credit_reversals s SET workspace = p.workspace FROM control_projects p WHERE p.id = s.project;
    ALTER TABLE control_stripe_credit_reversals ALTER COLUMN workspace SET NOT NULL, DROP COLUMN project;
  END IF;
END
$migration$;`;

export async function migrateWorkspaces(pool) {
  await pool.query(MIGRATION);
}
