/**
 * What a copy of the database holds. Every table and column is named here, so that a new one is
 * neither copied nor forgotten by itself: tables.test.ts fails until somebody has decided.
 *
 * Left out is what lets somebody in or spends money (sign-ins, tokens, saved keys), and what is
 * worth nothing a day later. People sign in again after a copy was put back, and save their keys
 * again.
 */
import { CONTENT_COLUMNS } from "../security/reencrypt.ts";

export type CopiedTable = {
  table: string;
  columns: readonly string[];
  /** Columns that stay behind, each with the reason. */
  without?: Readonly<Record<string, string>>;
  /** One row can be megabytes: read a few at a time. */
  large?: true;
};

const names = (list: string) => list.trim().split(/\s+/);

const KEY = "a saved key: its owner saves it again";
const SIGN_IN = "a token of the provider somebody signed in with";
const RUNNING = "only of use to the server that works on the job";

/**
 * In the order they are put back: a row comes after the rows it points at, and the fences of
 * deleted accounts come last, because they refuse every row of theirs.
 */
export const COPIED: readonly CopiedTable[] = [
  {
    table: "billing_orgs",
    columns: names("id name seats sandbox_runs_used sandbox_run_period created_at updated_at"),
  },
  { table: "user", columns: names("id name email emailVerified image createdAt updatedAt") },
  {
    table: "account",
    columns: names("id accountId providerId userId scope password createdAt updatedAt"),
    without: {
      accessToken: SIGN_IN,
      refreshToken: SIGN_IN,
      idToken: SIGN_IN,
      accessTokenExpiresAt: SIGN_IN,
      refreshTokenExpiresAt: SIGN_IN,
    },
  },
  {
    table: "user_settings",
    columns: names(`
      user_id plan preferred_provider model_source custom_base custom_model updated_at
      hosted_used usage_month tab_used tab_day
      session_cap_on session_cap_turns session_cap_cents
      session_id session_turns session_cents session_started_at
      sandbox_runs_used sandbox_run_day sandbox_run_period
      billing_customer_id billing_subscription_id billing_status billing_interval
      billing_period_end billing_cancel_at billing_past_due_since billing_event_at
      billing_checkout_txn billing_checkout_price billing_checkout_at billing_seats
      billing_org_id billing_operation_id billing_operation_kind billing_operation_started_at
    `),
    without: {
      grok_key: KEY,
      openai_key: KEY,
      anthropic_key: KEY,
      gemini_key: KEY,
      deepseek_key: KEY,
      custom_key: KEY,
      github_token: KEY,
      github_login: "says who the GitHub token belongs to, so it goes with it",
      mcp_json: "connected tools, with their keys",
    },
  },
  {
    table: "user_agents",
    columns: names("id user_id name kind endpoint created_at"),
    without: { token_enc: KEY },
  },
  {
    table: "user_projects",
    columns: names("id user_id name created_at updated_at policies_confirmed_at"),
  },
  {
    table: "project_workspaces",
    columns: names("project_id user_id files revision updated_at"),
    large: true,
  },
  { table: "user_autonomy_policies", columns: names("user_id mode updated_at") },
  { table: "project_autonomy_policies", columns: names("user_id project_id mode updated_at") },
  {
    table: "project_execution_policies",
    columns: names(`
      user_id project_id updated_at
      allow_scripts allow_external_network allow_mcp allow_background_jobs
    `),
  },
  {
    table: "project_execution_policy_events",
    columns: names(`
      id user_id project_id created_at
      allow_scripts allow_external_network allow_mcp allow_background_jobs
    `),
  },
  {
    table: "project_budgets",
    columns: names(`
      user_id project_id daily_tokens daily_cents seconds parallel_jobs
      usage_day used_tokens used_cents
    `),
  },
  { table: "project_second_models", columns: names("user_id project_id source updated_at") },
  {
    table: "project_schedules",
    columns: names(`
      id user_id project_id instruction every_minutes next_run enabled checked_at last_run
    `),
  },
  {
    table: "project_agent_teams",
    columns: names("id user_id project_id definition revision updated_at"),
  },
  {
    table: "project_agent_memory",
    columns: names("user_id project_id sealed_notes revision updated_at retrieval_stats"),
    large: true,
  },
  {
    table: "user_bots",
    columns: names(`
      id user_id name repo mascot personality model allow main created_at updated_at
    `),
  },
  {
    table: "user_bot_chats",
    columns: names("bot_id user_id entries last_line title pinned_at updated_at"),
    large: true,
  },
  {
    table: "user_bot_memory",
    columns: names("id user_id bot_id text status created_at updated_at"),
  },
  { table: "user_my_bot", columns: names("user_id name mascot created_at updated_at") },
  {
    table: "user_jobs",
    columns: names(`
      id user_id kind agent_id instruction status result_text result_edits error
      created_at finished_at project_id schedule_id result_memory_receipt
      recoveries ran_seconds run_counted second_counted figures
    `),
    without: {
      payload: "a second copy of the project, to go on with a job or try it again",
      slot: RUNNING,
      job_claimed_at: RUNNING,
      job_seen_at: RUNNING,
    },
    large: true,
  },
  // Delivery receipts of billing webhooks: without them a replayed webhook could run again after a restore.
  {
    table: "billing_webhook_deliveries",
    columns: names(
      "provider delivery_id event_type subscription_id customer_id outcome received_at",
    ),
  },
  // Seats of a team billing org: after billing_orgs and "user", which each row points at.
  {
    table: "billing_org_members",
    columns: names("org_id user_id role created_at"),
  },
  {
    table: "billing_org_events",
    columns: names(`
      id org_id action actor_id actor_email subject_id subject_email
      before_value after_value created_at
    `),
  },
  // The append-only trail of admin actions. actor_user_id is not a foreign key.
  {
    table: "admin_audit_log",
    columns: names(
      "id actor_user_id actor_email actor_role action target_type target_id before_json after_json ip_hash created_at",
    ),
  },
  { table: "event_counts", columns: names("day event n") },
  { table: "account_deletion_fences", columns: names("owner_hash") },
];

/** Tables that are not copied, each with the reason. */
export const NOT_COPIED: Readonly<Record<string, string>> = {
  _migrations: "the copy names them at its top, and the site has its own list",
  session: "signs somebody in",
  verification: "signs somebody in",
  agent_tokens: "signs somebody's agent in",
  staff_roles:
    "opens the administration console: the owners the server's setting names give the roles again",
  sandbox_execution_approvals: "a yes for one run, minutes ago",
  rate_limit_counts: "over after a few minutes",
  hosted_check_repos:
    "works with a saved GitHub token and a webhook's secret, which stay behind: turned on again after",
  hosted_check_pulls: "how the last checks went, which GitHub shows too",
  user_workspaces: "work from before there were projects, which has long been one",
  user_job_steps: "only of use while its job runs",
  user_job_events: "made anew by the database, and notices from before are read",
  job_notification_reads: "says which of those notices were read",
  credential_recovery: "set when a copy is put back",
  account_deletion_journal_binding:
    "a site with a deletion journal is put back by docs/disaster-recovery.md",
};

/** The columns of a table that are sealed with the site's own key, and how. */
export const sealedColumns = (table: string): readonly { column: string; files: boolean }[] =>
  CONTENT_COLUMNS.filter((c) => c.table === table).map((c) => ({
    column: c.column,
    files: "storage" in c,
  }));

/** A name as SQL takes it. Only for names from the lists above. */
export const quoted = (name: string) => `"${name}"`;
