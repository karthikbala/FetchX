-- The platform's schema just before workspaces (main 1d3fd26, Store.init on an
-- empty database, pg_dump --schema-only), for test/workspace-migration.test.mjs.
-- Unqualified: the test loads it into its own schema.

CREATE TABLE batch_webhook_deliveries (
    id bigint NOT NULL,
    batch uuid NOT NULL,
    project text NOT NULL,
    event text NOT NULL,
    url bytea NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    delivered_at timestamp with time zone,
    gave_up_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT batch_webhook_deliveries_event_check CHECK ((event = ANY (ARRAY['batch.finished'::text, 'batch.paused'::text])))
);

CREATE SEQUENCE batch_webhook_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE batch_webhook_deliveries_id_seq OWNED BY batch_webhook_deliveries.id;

CREATE TABLE browser_session_records (
    id uuid NOT NULL,
    project text NOT NULL,
    step text NOT NULL,
    receipt jsonb,
    idempotency_key text,
    input_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT browser_session_records_step_check CHECK ((step = ANY (ARRAY['browser_session'::text, 'browser_session_residential'::text])))
);

CREATE TABLE budget_audit (
    id bigint NOT NULL,
    key text NOT NULL,
    action text NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    reason text NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budget_audit_action_check CHECK ((action = ANY (ARRAY['set'::text, 'reset'::text])))
);

CREATE SEQUENCE budget_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE budget_audit_id_seq OWNED BY budget_audit.id;

CREATE TABLE budget_overrides (
    key text NOT NULL,
    overridden boolean NOT NULL,
    value bigint,
    version integer NOT NULL,
    reason text NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budget_overrides_version_check CHECK ((version >= 1))
);

CREATE TABLE control_codes (
    id uuid NOT NULL,
    email_hash text NOT NULL,
    code_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_codes_attempts_check CHECK ((attempts >= 0))
);

CREATE TABLE control_connect_requests (
    id uuid NOT NULL,
    origin text NOT NULL,
    client_name text NOT NULL,
    device_hash text NOT NULL,
    user_code_hash text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    user_id uuid,
    project text,
    key_id uuid,
    last_poll_at timestamp with time zone,
    requested_limits jsonb,
    key_limits jsonb,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT control_connect_requests_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT control_connect_requests_check CHECK (((state = ANY (ARRAY['approved'::text, 'connected'::text])) = (project IS NOT NULL))),
    CONSTRAINT control_connect_requests_check1 CHECK (((state = 'connected'::text) = (key_id IS NOT NULL))),
    CONSTRAINT control_connect_requests_check2 CHECK (((state <> ALL (ARRAY['approved'::text, 'connected'::text])) OR (user_id IS NOT NULL))),
    CONSTRAINT control_connect_requests_device_hash_check CHECK ((device_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT control_connect_requests_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text, 'connected'::text]))),
    CONSTRAINT control_connect_requests_user_code_hash_check CHECK ((user_code_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE control_credit_accounts (
    project text NOT NULL,
    granted_credits bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_credit_accounts_granted_credits_check CHECK (((granted_credits >= 0) AND (granted_credits <= 1000000000)))
);

CREATE TABLE control_github_challenges (
    id uuid NOT NULL,
    state_hash text NOT NULL,
    binding_hash text NOT NULL,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    mode text NOT NULL,
    user_id uuid,
    session_id uuid,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_github_challenges_binding_hash_check CHECK ((binding_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT control_github_challenges_check CHECK ((((mode = 'login'::text) AND (user_id IS NULL) AND (session_id IS NULL)) OR ((mode = 'link'::text) AND (user_id IS NOT NULL) AND (session_id IS NOT NULL)))),
    CONSTRAINT control_github_challenges_mode_check CHECK ((mode = ANY (ARRAY['login'::text, 'link'::text]))),
    CONSTRAINT control_github_challenges_state_hash_check CHECK ((state_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE control_github_identities (
    subject text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_github_identities_subject_check CHECK ((subject ~ '^[1-9][0-9]{0,15}$'::text))
);

CREATE TABLE control_google_challenges (
    id uuid NOT NULL,
    client_id text NOT NULL,
    nonce_hash text NOT NULL,
    binding_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_google_challenges_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT control_google_challenges_binding_hash_check CHECK ((binding_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT control_google_challenges_nonce_hash_check CHECK ((nonce_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE control_google_identities (
    issuer text NOT NULL,
    subject text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_google_identities_issuer_check CHECK ((issuer = 'https://accounts.google.com'::text)),
    CONSTRAINT control_google_identities_subject_check CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 255)))
);

CREATE TABLE control_keys (
    id uuid NOT NULL,
    project text NOT NULL,
    name text NOT NULL,
    prefix text NOT NULL,
    token_hash text NOT NULL,
    scopes jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    credit_limit_day bigint,
    credit_limit_month bigint,
    expires_at timestamp with time zone,
    lineage uuid,
    CONSTRAINT control_keys_credit_limit_day_check CHECK (((credit_limit_day IS NULL) OR (credit_limit_day > 0))),
    CONSTRAINT control_keys_credit_limit_month_check CHECK (((credit_limit_month IS NULL) OR (credit_limit_month > 0))),
    CONSTRAINT control_keys_scopes_check CHECK ((jsonb_typeof(scopes) = 'array'::text))
);

CREATE TABLE control_memberships (
    user_id uuid NOT NULL,
    project text NOT NULL,
    role text DEFAULT 'owner'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_memberships_role_check CHECK ((role = 'owner'::text))
);

CREATE TABLE control_operator_audit (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    email text NOT NULL,
    action text NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_operator_audit_action_check CHECK ((action = ANY (ARRAY['grant'::text, 'revoke'::text])))
);

CREATE SEQUENCE control_operator_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE control_operator_audit_id_seq OWNED BY control_operator_audit.id;

CREATE TABLE control_operators (
    user_id uuid NOT NULL,
    granted_by text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE control_projects (
    id text NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_projects_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])))
);

CREATE TABLE control_rates (
    bucket text NOT NULL,
    attempts integer NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT control_rates_attempts_check CHECK ((attempts > 0))
);

CREATE TABLE control_sessions (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE control_stripe_credit_reversals (
    mode text NOT NULL,
    account_id text NOT NULL,
    charge_id text NOT NULL,
    session_id text NOT NULL,
    payment_intent_id text NOT NULL,
    project text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_stripe_credit_reversals_reason_check CHECK ((reason = ANY (ARRAY['refund'::text, 'dispute_lost'::text])))
);

CREATE TABLE control_stripe_customers (
    mode text NOT NULL,
    account_id text NOT NULL,
    project text NOT NULL,
    creation_key uuid NOT NULL,
    api_version text NOT NULL,
    request_body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    customer_id text,
    CONSTRAINT control_stripe_customers_mode_check CHECK ((mode = ANY (ARRAY['test'::text, 'live'::text])))
);

CREATE TABLE control_stripe_events (
    mode text NOT NULL,
    account_id text NOT NULL,
    event_id text NOT NULL,
    event_type text NOT NULL,
    subject_id text NOT NULL,
    payload_hash text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    next_attempt timestamp with time zone DEFAULT now() NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT control_stripe_events_mode_check CHECK ((mode = ANY (ARRAY['test'::text, 'live'::text]))),
    CONSTRAINT control_stripe_events_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'applied'::text, 'ignored'::text])))
);

CREATE TABLE control_stripe_orders (
    id uuid NOT NULL,
    mode text NOT NULL,
    account_id text NOT NULL,
    project text NOT NULL,
    operation_key uuid NOT NULL,
    plan jsonb NOT NULL,
    return_origin text NOT NULL,
    api_version text NOT NULL,
    request_body text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    state text DEFAULT 'creating'::text NOT NULL,
    session_id text,
    CONSTRAINT control_stripe_orders_state_check CHECK ((state = ANY (ARRAY['creating'::text, 'awaiting_payment'::text, 'complete'::text, 'expired'::text, 'failed'::text])))
);

CREATE TABLE control_stripe_purchases (
    mode text NOT NULL,
    account_id text NOT NULL,
    session_id text NOT NULL,
    order_id uuid NOT NULL,
    project text NOT NULL,
    payment_intent_id text NOT NULL,
    charge_id text NOT NULL,
    state text NOT NULL,
    paid_at timestamp with time zone NOT NULL,
    CONSTRAINT control_stripe_purchases_state_check CHECK ((state = ANY (ARRAY['paid'::text, 'test_paid_unapplied'::text, 'reversed'::text])))
);

CREATE TABLE control_trial_grant_receipts (
    user_id uuid NOT NULL,
    target_credits bigint NOT NULL,
    project text NOT NULL,
    prior_granted bigint NOT NULL,
    granted_credits bigint NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT control_trial_grant_receipts_check CHECK ((granted_credits = GREATEST((target_credits - prior_granted), (0)::bigint))),
    CONSTRAINT control_trial_grant_receipts_prior_granted_check CHECK ((prior_granted >= 0)),
    CONSTRAINT control_trial_grant_receipts_target_credits_check CHECK (((target_credits >= 0) AND (target_credits <= 1000)))
);

CREATE TABLE control_users (
    id uuid NOT NULL,
    email text NOT NULL,
    verified_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE credit_adjustments (
    id bigint NOT NULL,
    project text NOT NULL,
    kind text NOT NULL,
    credits bigint NOT NULL,
    note text NOT NULL,
    actor text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_adjustments_kind_check CHECK ((kind = ANY (ARRAY['opening'::text, 'operator'::text])))
);

CREATE SEQUENCE credit_adjustments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE credit_adjustments_id_seq OWNED BY credit_adjustments.id;

CREATE TABLE credit_charges (
    request uuid NOT NULL,
    project text NOT NULL,
    step text NOT NULL,
    credits bigint NOT NULL,
    captcha boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    key_id text,
    CONSTRAINT credit_charges_credits_check CHECK ((credits > 0))
);

CREATE TABLE credit_reservations (
    request uuid NOT NULL,
    project text NOT NULL,
    credits bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_reservations_credits_check CHECK ((credits > 0))
);

CREATE TABLE fetch_batch_items (
    batch uuid NOT NULL,
    n integer NOT NULL,
    host text NOT NULL,
    input bytea NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    request uuid,
    error jsonb,
    credits_charged bigint DEFAULT 0 NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    CONSTRAINT fetch_batch_items_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'canceled'::text])))
);

CREATE TABLE fetch_batches (
    id uuid NOT NULL,
    project text NOT NULL,
    key_id text,
    idempotency_key text NOT NULL,
    input_hash text NOT NULL,
    defaults bytea NOT NULL,
    webhook_url bytea,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    total integer NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    paused_reason text,
    paused_needed bigint,
    paused_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    finished_at timestamp with time zone,
    canceled_at timestamp with time zone,
    CONSTRAINT fetch_batches_status_check CHECK ((status = ANY (ARRAY['running'::text, 'paused'::text, 'finished'::text, 'canceled'::text])))
);

CREATE TABLE fetch_feedback (
    id uuid NOT NULL,
    project text NOT NULL,
    key_id text,
    kind text NOT NULL,
    fetch_id uuid,
    url text NOT NULL,
    method text,
    host text NOT NULL,
    message text,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    fetch_record jsonb,
    status text DEFAULT 'received'::text NOT NULL,
    reply text,
    reviewed_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fetch_feedback_status_check CHECK ((status = ANY (ARRAY['received'::text, 'reviewing'::text, 'resolved'::text, 'dismissed'::text])))
);

CREATE TABLE fetch_settlements (
    request uuid NOT NULL,
    project text NOT NULL,
    key_id text,
    status text DEFAULT 'pending'::text NOT NULL,
    error_code text,
    step text,
    captcha boolean DEFAULT false NOT NULL,
    credits_max bigint,
    credits_charged bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    deadline timestamp with time zone,
    settled_at timestamp with time zone,
    wire_bytes bigint,
    "extract" boolean DEFAULT false NOT NULL,
    extract_tokens integer,
    kind text DEFAULT 'fetch'::text NOT NULL,
    request_id text,
    CONSTRAINT fetch_settlements_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text])))
);

CREATE TABLE paid_credit_grants (
    id bigint NOT NULL,
    project text NOT NULL,
    account_id text NOT NULL,
    mode text NOT NULL,
    checkout_session_id text NOT NULL,
    payment_intent_id text NOT NULL,
    credits bigint,
    amount_minor integer,
    currency text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT paid_credit_grants_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT paid_credit_grants_currency_check CHECK ((currency = ANY (ARRAY['usd'::text, 'inr'::text]))),
    CONSTRAINT paid_credit_grants_mode_check CHECK ((mode = 'live'::text)),
    CONSTRAINT paid_credit_grants_shape_check CHECK (((((credits >= 1) AND (credits <= 1000000)) AND (amount_minor IS NOT NULL) AND (currency IS NOT NULL)) OR ((credits IS NULL) AND (amount_minor IS NULL) AND (currency IS NULL) AND (revoked_at IS NOT NULL))))
);

CREATE SEQUENCE paid_credit_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE paid_credit_grants_id_seq OWNED BY paid_credit_grants.id;

CREATE TABLE paid_credit_payment_holds (
    project text NOT NULL,
    account_id text NOT NULL,
    mode text NOT NULL,
    hold_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cleared_at timestamp with time zone,
    CONSTRAINT paid_credit_payment_holds_mode_check CHECK ((mode = 'live'::text))
);

CREATE TABLE status_notices (
    id bigint NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    impact text DEFAULT 'minor'::text NOT NULL,
    components text[] DEFAULT '{}'::text[] NOT NULL,
    pause_api boolean DEFAULT false NOT NULL,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone,
    resolved_at timestamp with time zone,
    updates jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by text NOT NULL,
    updated_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT status_notices_check CHECK (((kind = 'maintenance'::text) OR (NOT pause_api))),
    CONSTRAINT status_notices_impact_check CHECK ((impact = ANY (ARRAY['none'::text, 'minor'::text, 'major'::text]))),
    CONSTRAINT status_notices_kind_check CHECK ((kind = ANY (ARRAY['incident'::text, 'maintenance'::text])))
);

CREATE SEQUENCE status_notices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE status_notices_id_seq OWNED BY status_notices.id;

CREATE TABLE webhook_deliveries (
    request uuid NOT NULL,
    project text NOT NULL,
    url bytea NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    delivered_at timestamp with time zone,
    gave_up_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE webhook_secrets (
    project text NOT NULL,
    secret bytea NOT NULL,
    rotated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY batch_webhook_deliveries ALTER COLUMN id SET DEFAULT nextval('batch_webhook_deliveries_id_seq'::regclass);

ALTER TABLE ONLY budget_audit ALTER COLUMN id SET DEFAULT nextval('budget_audit_id_seq'::regclass);

ALTER TABLE ONLY control_operator_audit ALTER COLUMN id SET DEFAULT nextval('control_operator_audit_id_seq'::regclass);

ALTER TABLE ONLY credit_adjustments ALTER COLUMN id SET DEFAULT nextval('credit_adjustments_id_seq'::regclass);

ALTER TABLE ONLY paid_credit_grants ALTER COLUMN id SET DEFAULT nextval('paid_credit_grants_id_seq'::regclass);

ALTER TABLE ONLY status_notices ALTER COLUMN id SET DEFAULT nextval('status_notices_id_seq'::regclass);

ALTER TABLE ONLY batch_webhook_deliveries
    ADD CONSTRAINT batch_webhook_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY browser_session_records
    ADD CONSTRAINT browser_session_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY budget_audit
    ADD CONSTRAINT budget_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY budget_overrides
    ADD CONSTRAINT budget_overrides_pkey PRIMARY KEY (key);

ALTER TABLE ONLY control_codes
    ADD CONSTRAINT control_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_connect_requests
    ADD CONSTRAINT control_connect_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_credit_accounts
    ADD CONSTRAINT control_credit_accounts_pkey PRIMARY KEY (project);

ALTER TABLE ONLY control_github_challenges
    ADD CONSTRAINT control_github_challenges_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_github_challenges
    ADD CONSTRAINT control_github_challenges_state_hash_key UNIQUE (state_hash);

ALTER TABLE ONLY control_github_identities
    ADD CONSTRAINT control_github_identities_pkey PRIMARY KEY (subject);

ALTER TABLE ONLY control_github_identities
    ADD CONSTRAINT control_github_identities_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY control_google_challenges
    ADD CONSTRAINT control_google_challenges_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_google_identities
    ADD CONSTRAINT control_google_identities_pkey PRIMARY KEY (issuer, subject);

ALTER TABLE ONLY control_google_identities
    ADD CONSTRAINT control_google_identities_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY control_keys
    ADD CONSTRAINT control_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_keys
    ADD CONSTRAINT control_keys_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY control_memberships
    ADD CONSTRAINT control_memberships_pkey PRIMARY KEY (user_id, project);

ALTER TABLE ONLY control_operator_audit
    ADD CONSTRAINT control_operator_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_operators
    ADD CONSTRAINT control_operators_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY control_projects
    ADD CONSTRAINT control_projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_rates
    ADD CONSTRAINT control_rates_pkey PRIMARY KEY (bucket);

ALTER TABLE ONLY control_sessions
    ADD CONSTRAINT control_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_sessions
    ADD CONSTRAINT control_sessions_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY control_stripe_credit_reversals
    ADD CONSTRAINT control_stripe_credit_reversals_pkey PRIMARY KEY (mode, account_id, charge_id);

ALTER TABLE ONLY control_stripe_customers
    ADD CONSTRAINT control_stripe_customers_creation_key_key UNIQUE (creation_key);

ALTER TABLE ONLY control_stripe_customers
    ADD CONSTRAINT control_stripe_customers_mode_account_id_customer_id_key UNIQUE (mode, account_id, customer_id);

ALTER TABLE ONLY control_stripe_customers
    ADD CONSTRAINT control_stripe_customers_pkey PRIMARY KEY (mode, project);

ALTER TABLE ONLY control_stripe_events
    ADD CONSTRAINT control_stripe_events_pkey PRIMARY KEY (mode, account_id, event_id);

ALTER TABLE ONLY control_stripe_orders
    ADD CONSTRAINT control_stripe_orders_mode_account_id_session_id_key UNIQUE (mode, account_id, session_id);

ALTER TABLE ONLY control_stripe_orders
    ADD CONSTRAINT control_stripe_orders_mode_project_operation_key_key UNIQUE (mode, project, operation_key);

ALTER TABLE ONLY control_stripe_orders
    ADD CONSTRAINT control_stripe_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY control_stripe_purchases
    ADD CONSTRAINT control_stripe_purchases_mode_account_id_charge_id_key UNIQUE (mode, account_id, charge_id);

ALTER TABLE ONLY control_stripe_purchases
    ADD CONSTRAINT control_stripe_purchases_mode_account_id_payment_intent_id_key UNIQUE (mode, account_id, payment_intent_id);

ALTER TABLE ONLY control_stripe_purchases
    ADD CONSTRAINT control_stripe_purchases_order_id_key UNIQUE (order_id);

ALTER TABLE ONLY control_stripe_purchases
    ADD CONSTRAINT control_stripe_purchases_pkey PRIMARY KEY (mode, account_id, session_id);

ALTER TABLE ONLY control_trial_grant_receipts
    ADD CONSTRAINT control_trial_grant_receipts_pkey PRIMARY KEY (user_id, target_credits);

ALTER TABLE ONLY control_users
    ADD CONSTRAINT control_users_email_key UNIQUE (email);

ALTER TABLE ONLY control_users
    ADD CONSTRAINT control_users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY credit_adjustments
    ADD CONSTRAINT credit_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY credit_charges
    ADD CONSTRAINT credit_charges_pkey PRIMARY KEY (request);

ALTER TABLE ONLY credit_reservations
    ADD CONSTRAINT credit_reservations_pkey PRIMARY KEY (request);

ALTER TABLE ONLY fetch_batch_items
    ADD CONSTRAINT fetch_batch_items_pkey PRIMARY KEY (batch, n);

ALTER TABLE ONLY fetch_batch_items
    ADD CONSTRAINT fetch_batch_items_request_key UNIQUE (request);

ALTER TABLE ONLY fetch_batches
    ADD CONSTRAINT fetch_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY fetch_batches
    ADD CONSTRAINT fetch_batches_project_idempotency_key_key UNIQUE (project, idempotency_key);

ALTER TABLE ONLY fetch_feedback
    ADD CONSTRAINT fetch_feedback_pkey PRIMARY KEY (id);

ALTER TABLE ONLY fetch_settlements
    ADD CONSTRAINT fetch_settlements_pkey PRIMARY KEY (request);

ALTER TABLE ONLY paid_credit_grants
    ADD CONSTRAINT paid_credit_grants_account_id_mode_checkout_session_id_key UNIQUE (account_id, mode, checkout_session_id);

ALTER TABLE ONLY paid_credit_grants
    ADD CONSTRAINT paid_credit_grants_account_id_mode_payment_intent_id_key UNIQUE (account_id, mode, payment_intent_id);

ALTER TABLE ONLY paid_credit_grants
    ADD CONSTRAINT paid_credit_grants_id_project_key UNIQUE (id, project);

ALTER TABLE ONLY paid_credit_grants
    ADD CONSTRAINT paid_credit_grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY paid_credit_payment_holds
    ADD CONSTRAINT paid_credit_payment_holds_pkey PRIMARY KEY (account_id, mode, hold_id);

ALTER TABLE ONLY status_notices
    ADD CONSTRAINT status_notices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_pkey PRIMARY KEY (request);

ALTER TABLE ONLY webhook_secrets
    ADD CONSTRAINT webhook_secrets_pkey PRIMARY KEY (project);

CREATE INDEX batch_webhook_deliveries_due ON batch_webhook_deliveries USING btree (next_attempt_at) WHERE ((delivered_at IS NULL) AND (gave_up_at IS NULL));

CREATE UNIQUE INDEX browser_session_records_key ON browser_session_records USING btree (project, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX browser_session_records_project ON browser_session_records USING btree (project, created_at DESC);

CREATE INDEX budget_audit_key ON budget_audit USING btree (key, at);

CREATE INDEX control_codes_email_created ON control_codes USING btree (email_hash, created_at);

CREATE INDEX control_connect_expiry ON control_connect_requests USING btree (expires_at);

CREATE INDEX control_github_challenges_binding ON control_github_challenges USING btree (binding_hash);

CREATE INDEX control_github_challenges_expiry ON control_github_challenges USING btree (expires_at);

CREATE INDEX control_google_challenges_binding ON control_google_challenges USING btree (binding_hash);

CREATE INDEX control_google_challenges_expiry ON control_google_challenges USING btree (expires_at);

CREATE INDEX control_keys_project_created ON control_keys USING btree (project, created_at, id);

CREATE INDEX control_memberships_project ON control_memberships USING btree (project);

CREATE INDEX control_rates_expiry ON control_rates USING btree (expires_at);

CREATE INDEX control_sessions_user ON control_sessions USING btree (user_id);

CREATE INDEX control_stripe_events_pending ON control_stripe_events USING btree (mode, account_id, next_attempt) WHERE (state = 'pending'::text);

CREATE UNIQUE INDEX control_stripe_one_open_checkout ON control_stripe_orders USING btree (mode, project) WHERE (state = ANY (ARRAY['creating'::text, 'awaiting_payment'::text]));

CREATE INDEX control_stripe_purchases_project ON control_stripe_purchases USING btree (project, mode, account_id, paid_at DESC);

CREATE UNIQUE INDEX credit_adjustments_opening ON credit_adjustments USING btree (project) WHERE (kind = 'opening'::text);

CREATE INDEX credit_charges_key_created ON credit_charges USING btree (key_id, created_at) WHERE (key_id IS NOT NULL);

CREATE INDEX credit_charges_project_created ON credit_charges USING btree (project, created_at);

CREATE INDEX credit_reservations_project ON credit_reservations USING btree (project);

CREATE INDEX fetch_batch_items_finished ON fetch_batch_items USING btree (batch, finished_at, n) WHERE (finished_at IS NOT NULL);

CREATE INDEX fetch_batch_items_queued ON fetch_batch_items USING btree (host, batch, n) WHERE (status = 'queued'::text);

CREATE INDEX fetch_batch_items_running ON fetch_batch_items USING btree (started_at) WHERE (status = 'running'::text);

CREATE INDEX fetch_batches_paused ON fetch_batches USING btree (created_at) WHERE (status = 'paused'::text);

CREATE INDEX fetch_batches_project_created ON fetch_batches USING btree (project, created_at DESC, id DESC);

CREATE INDEX fetch_feedback_created ON fetch_feedback USING btree (created_at);

CREATE INDEX fetch_feedback_project_created ON fetch_feedback USING btree (project, created_at);

CREATE INDEX fetch_settlements_key_created ON fetch_settlements USING btree (key_id, created_at) WHERE (key_id IS NOT NULL);

CREATE INDEX fetch_settlements_pending ON fetch_settlements USING btree (deadline) WHERE (status = 'pending'::text);

CREATE INDEX fetch_settlements_project_created ON fetch_settlements USING btree (project, created_at);

CREATE INDEX paid_credit_grants_project ON paid_credit_grants USING btree (project, id);

CREATE INDEX paid_credit_payment_holds_active ON paid_credit_payment_holds USING btree (project) WHERE (cleared_at IS NULL);

CREATE INDEX status_notices_open ON status_notices USING btree (starts_at) WHERE (resolved_at IS NULL);

CREATE INDEX webhook_deliveries_due ON webhook_deliveries USING btree (next_attempt_at) WHERE ((delivered_at IS NULL) AND (gave_up_at IS NULL));

ALTER TABLE ONLY batch_webhook_deliveries
    ADD CONSTRAINT batch_webhook_deliveries_batch_fkey FOREIGN KEY (batch) REFERENCES fetch_batches(id) ON DELETE CASCADE;

ALTER TABLE ONLY browser_session_records
    ADD CONSTRAINT browser_session_records_id_fkey FOREIGN KEY (id) REFERENCES fetch_settlements(request) ON DELETE CASCADE;

ALTER TABLE ONLY control_connect_requests
    ADD CONSTRAINT control_connect_requests_key_id_fkey FOREIGN KEY (key_id) REFERENCES control_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY control_connect_requests
    ADD CONSTRAINT control_connect_requests_project_fkey FOREIGN KEY (project) REFERENCES control_projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY control_connect_requests
    ADD CONSTRAINT control_connect_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id) ON DELETE CASCADE;

ALTER TABLE ONLY control_github_challenges
    ADD CONSTRAINT control_github_challenges_session_id_fkey FOREIGN KEY (session_id) REFERENCES control_sessions(id);

ALTER TABLE ONLY control_github_challenges
    ADD CONSTRAINT control_github_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_github_identities
    ADD CONSTRAINT control_github_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_google_identities
    ADD CONSTRAINT control_google_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_keys
    ADD CONSTRAINT control_keys_project_fkey FOREIGN KEY (project) REFERENCES control_projects(id);

ALTER TABLE ONLY control_memberships
    ADD CONSTRAINT control_memberships_project_fkey FOREIGN KEY (project) REFERENCES control_projects(id);

ALTER TABLE ONLY control_memberships
    ADD CONSTRAINT control_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_operators
    ADD CONSTRAINT control_operators_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_projects
    ADD CONSTRAINT control_projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_sessions
    ADD CONSTRAINT control_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id);

ALTER TABLE ONLY control_stripe_credit_reversals
    ADD CONSTRAINT control_stripe_credit_reversals_project_fkey FOREIGN KEY (project) REFERENCES control_projects(id);

ALTER TABLE ONLY control_stripe_customers
    ADD CONSTRAINT control_stripe_customers_project_fkey FOREIGN KEY (project) REFERENCES control_projects(id);

ALTER TABLE ONLY control_stripe_orders
    ADD CONSTRAINT control_stripe_orders_mode_project_fkey FOREIGN KEY (mode, project) REFERENCES control_stripe_customers(mode, project);

ALTER TABLE ONLY control_stripe_purchases
    ADD CONSTRAINT control_stripe_purchases_order_id_fkey FOREIGN KEY (order_id) REFERENCES control_stripe_orders(id);

ALTER TABLE ONLY control_stripe_purchases
    ADD CONSTRAINT control_stripe_purchases_project_fkey FOREIGN KEY (project) REFERENCES control_projects(id);

ALTER TABLE ONLY control_trial_grant_receipts
    ADD CONSTRAINT control_trial_grant_receipts_user_id_fkey FOREIGN KEY (user_id) REFERENCES control_users(id) ON DELETE CASCADE;

ALTER TABLE ONLY fetch_batch_items
    ADD CONSTRAINT fetch_batch_items_batch_fkey FOREIGN KEY (batch) REFERENCES fetch_batches(id) ON DELETE CASCADE;

ALTER TABLE ONLY paid_credit_grants
    ADD CONSTRAINT paid_credit_grants_project_fkey FOREIGN KEY (project) REFERENCES control_credit_accounts(project);

ALTER TABLE ONLY paid_credit_payment_holds
    ADD CONSTRAINT paid_credit_payment_holds_project_fkey FOREIGN KEY (project) REFERENCES control_credit_accounts(project);

ALTER TABLE ONLY webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_request_fkey FOREIGN KEY (request) REFERENCES fetch_settlements(request) ON DELETE CASCADE;
