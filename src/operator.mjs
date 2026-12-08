// Operator CLI, run inside the platform container. Never sends work to a site.
//   status                         release, the engine's status, the last day's jobs, webhook backlog
//   credits <workspace|project> <n> <note>   adjust a workspace's balance (audited); a project means its workspace
//   workspaces                     every workspace: id, its projects and its balance
//   operators list|grant|revoke <email>
//   review-accounts create <email> [credits] [days] | list | reset <email> [days] | end <email>
//                                  directory review accounts (password sign-in, capped workspace);
//                                  create and reset print the password once
//   studio-kit install <file|-> | list | use <version>
//                                  the Studio kit studio_start hands out (each release ships one, src/mcp/studio-kit/)
// Provider rules, probes and site knowledge are the engine's (its own operator CLI, or the admin portal).
import {readFile} from 'node:fs/promises';
import {Store} from './store.mjs';
import {Ledger} from './billing/ledger.mjs';
import {EngineClient} from './engine/client.mjs';
import {grantOperator, revokeOperator, listOperators} from './control-admin.mjs';
import {ControlIdentity} from './control-identity.mjs';
import {ReviewAccounts} from './control-review.mjs';
import {loadBudgets} from './budgets.mjs';
import {StudioKits} from './mcp/studio-store.mjs';

const loadConfig = async () => JSON.parse(await readFile(process.env.PLATFORM_CONFIG ?? '/run/secrets/platform.json', 'utf8'));
const actor = process.env.FETCHX_OPERATOR ?? 'operator-cli';
const print = value => console.log(JSON.stringify(value, null, 1));
const store = new Store(process.env.DATABASE_URL);
const [command, action, arg, ...rest] = process.argv.slice(2);
try {
  if (command === 'status') {
    const config = await loadConfig();
    const jobs = (await store.pool.query(`SELECT status, count(*)::int AS n FROM fetch_settlements
      WHERE created_at > now() - interval '24 hours' GROUP BY status`)).rows;
    const overdue = (await store.pool.query(`SELECT count(*)::int AS n FROM fetch_settlements
      WHERE status = 'pending' AND deadline < now() - interval '2 minutes'`)).rows[0].n;
    const webhooks = (await store.pool.query(`SELECT count(*) FILTER (WHERE delivered_at IS NULL AND gave_up_at IS NULL)::int AS queued,
      count(*) FILTER (WHERE gave_up_at > now() - interval '24 hours')::int AS gave_up_24h FROM webhook_deliveries`)).rows[0];
    let engine;
    try { engine = await new EngineClient(config.engine).status(); } catch (error) { engine = {error: error.code ?? 'unavailable'}; }
    print({release: config.release ?? null, engine, last_24h: jobs, overdue_settlements: overdue, webhooks});
  } else if (command === 'credits') {
    const credits = Number(arg);
    const note = rest.join(' ');
    const ledger = new Ledger({store, config: {}});
    const project = typeof action === 'string' && action.startsWith('cp_') ? action : null;
    // A project with no workspace (not a console project) is refused before anything is recorded.
    const workspace = project ? await ledger.workspaceOf(project) : action;
    await store.tx(client => ledger.adjust(client, {workspace, project, credits, note, actor}));
    print(await ledger.workspaceBalance(workspace));
  } else if (command === 'workspaces') {
    const ledger = new Ledger({store, config: {}});
    const rows = (await store.pool.query(`SELECT w.id, array_agg(p.id ORDER BY p.created_at, p.id) AS projects
      FROM control_workspaces w JOIN control_projects p ON p.workspace = w.id GROUP BY w.id, w.created_at ORDER BY w.created_at, w.id`)).rows;
    const result = [];
    for (const row of rows) {
      const {credits, available, reserved, held} = await ledger.workspaceBalance(row.id);
      result.push({workspace: row.id, projects: row.projects, credits, available, reserved, held});
    }
    print(result);
  } else if (command === 'operators') {
    if (action === 'list') print(await listOperators(store.pool));
    else if (action === 'grant') print(await grantOperator(store, arg, actor));
    else if (action === 'revoke') print(await revokeOperator(store, arg, actor));
    else throw new Error('usage: operators list|grant <email>|revoke <email>');
  } else if (command === 'review-accounts') {
    const config = await loadConfig();
    await loadBudgets(store.pool, config);
    const identity = new ControlIdentity({store, config, mail: {configured: false}, google: {}, github: {}});
    const accounts = new ReviewAccounts({identity, ledger: new Ledger({store, config}), actor});
    const number = value => value === undefined ? undefined : Number(value);
    if (action === 'list') print(await accounts.list());
    else if (action === 'create') print(await accounts.create({email: arg, credits: number(rest[0]), days: number(rest[1])}));
    else if (action === 'reset') print(await accounts.reset({email: arg, days: number(rest[0])}));
    else if (action === 'end') print(await accounts.end({email: arg}));
    else throw new Error('usage: review-accounts create <email> [credits] [days] | list | reset <email> [days] | end <email>');
  } else if (command === 'studio-kit') {
    const kits = new StudioKits(store.pool);
    if (action === 'install' && arg) {
      const chunks = [];
      if (arg === '-') for await (const chunk of process.stdin) chunks.push(chunk);
      print(await kits.install(arg === '-' ? Buffer.concat(chunks) : await readFile(arg), actor));
    } else if (action === 'list') print(await kits.list());
    else if (action === 'use' && arg) print(await kits.use(arg, actor));
    else throw new Error('usage: studio-kit install <file|-> | list | use <version>');
  } else {
    throw new Error('usage: status | credits <workspace|project> <n> <note> | workspaces | operators ... | review-accounts ... | studio-kit ...');
  }
} finally {
  await store.close();
}
