// Member scope check (plan.md Section 3B; re-run at every checkpoint):
//
//   npm run db:check
//
// 1. Reads the live database: the restricted role is harmless, every table has
//    row-level security with exactly the member policy, and the role can reach
//    NOTHING without one (a grant without a policy would show a member everyone's rows).
// 2. Attacks it as each of two members, the way Pilot Light runs a member's
//    statements (the role + pilot_light.member_id, inside a transaction): own rows
//    only, in every table; stamping; forged ids; other members' rows; payments;
//    their own subscription and status; everything outside their tables.
//
// 3. Team's employee lock (plan.md Step 18a): the employee role is harmless, reaches only the
//    tables it's meant to, through one policy each, and never a money column; then, as employees
//    of each member: only the jobs assigned to them, those jobs' checklist, photos, client and
//    property; nothing of another employee's, another member's, or the member's money; they start and finish their
//    job, tick its checklist, add photos and send it back, and change nothing else.
//
// It changes nothing: every attack runs in a transaction that is rolled back.
// Exits 1 if anything fails. Runs outside Next.js, with its own connection.

import { config } from "dotenv";
import { Pool, neonConfig, type PoolClient } from "@neondatabase/serverless";
import ws from "ws";

config({ path: ".env.local", quiet: true });
const url = process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("No database URL: set DATABASE_URL (and DATABASE_URL_UNPOOLED) in .env.local (gate M1 in SETUP.md / plan.md).");
  process.exit(1);
}
neonConfig.webSocketConstructor = ws;
const pool = new Pool({ connectionString: url });

const ROLE = "pilot_light_member";
const SETTING = "pilot_light.member_id";
/** The members table is scoped by its own id; every other table by member_id. */
const scopeColumn = (table: string) => (table === "members" ? "id" : "member_id");
/** What a member may never write as a whole table (payments: only by-hand ones, column by column; see attack()). */
const READ_ONLY = ["client_payments"];

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  if (!ok || process.argv.includes("--verbose")) console.log(`  ${ok ? "✓" : "✗ FAILED"} ${name}${detail ? `  (${detail})` : ""}`);
  return ok;
};
const section = (title: string, before: number) => console.log(`${failed === before ? "✓" : "✗"} ${title}`);

/** Run something that should be refused; the transaction carries on afterwards. */
async function refused(c: PoolClient, text: string, values: unknown[] = []): Promise<string> {
  await c.query("savepoint attempt");
  try {
    await c.query(text, values);
    await c.query("release savepoint attempt");
    return "";
  } catch (e) {
    await c.query("rollback to savepoint attempt");
    return (e as Error).message;
  }
}

/** As Pilot Light runs a member's statements; always rolled back. */
async function asMember<T>(memberId: string | null, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${ROLE}`);
    if (memberId) await c.query("select set_config($1, $2, true)", [SETTING, memberId]);
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

async function catalog(): Promise<string[]> {
  const before = failed;
  const [role] = (await pool.query("select oid, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication from pg_roles where rolname = $1", [ROLE])).rows;
  if (!check(`the role ${ROLE} exists`, Boolean(role))) return [];
  check("the role can't sign in, isn't a superuser, doesn't bypass row-level security, can't create roles or databases", !role.rolcanlogin && !role.rolsuper && !role.rolbypassrls && !role.rolcreaterole && !role.rolcreatedb && !role.rolreplication);
  const [{ n: memberships }] = (await pool.query("select count(*)::int as n from pg_auth_members where member = $1", [role.oid])).rows;
  check("the role belongs to no other role", memberships === 0, `${memberships} memberships`);
  const [can] = (await pool.query("select has_schema_privilege($1, 'public', 'CREATE') as create_public, has_database_privilege($1, current_database(), 'CREATE') as create_db", [ROLE])).rows;
  check("the role can't create anything in the database", !can.create_public && !can.create_db);

  // Every table in public: row-level security, the member policy and nothing wider, the stamp.
  const { rows: tables } = await pool.query<{ oid: number; name: string; rls: boolean; column_default: string | null }>(
    `select c.oid, c.relname as name, c.relrowsecurity as rls,
            (select pg_get_expr(d.adbin, d.adrelid) from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
              where a.attrelid = c.oid and a.attname = 'member_id') as column_default
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') order by c.relname`,
  );
  for (const t of tables) {
    const col = scopeColumn(t.name);
    const { rows: policies } = await pool.query<{ name: string; cmd: string; roles: number[]; qual: string | null; with_check: string | null }>(
      "select polname as name, polcmd as cmd, polroles::oid[]::int[] as roles, pg_get_expr(polqual, polrelid) as qual, pg_get_expr(polwithcheck, polrelid) as with_check from pg_policy where polrelid = $1",
      [t.oid],
    );
    // Policies that bind the role: its own, and any written for everyone (role 0).
    const binding = policies.filter((p) => p.roles.includes(Number(role.oid)) || p.roles.includes(0));
    const shape = new RegExp(`^\\(${col} = \\(NULLIF\\(current_setting\\('${SETTING}'::text, true\\), ''::text\\)\\)::uuid\\)$`);
    const p = binding[0];
    check(`${t.name}: row-level security is on`, t.rls);
    check(`${t.name}: exactly one policy binds the role, and it is the member's own rows`, binding.length === 1 && p.name === "member_scope" && p.cmd === "*" && shape.test(p.qual ?? "") && shape.test(p.with_check ?? ""), binding.map((x) => `${x.name}: ${x.qual}`).join(" | ") || "no policy");
    if (t.name !== "members") check(`${t.name}: a new row is stamped with the member's id`, (t.column_default ?? "").includes(`current_setting('${SETTING}'`), t.column_default ?? "no default");
    const [g] = (await pool.query("select has_table_privilege($1, $2::oid, 'SELECT') as sel, has_table_privilege($1, $2::oid, 'INSERT') as ins, has_table_privilege($1, $2::oid, 'UPDATE') as upd, has_table_privilege($1, $2::oid, 'DELETE') as del, has_table_privilege($1, $2::oid, 'TRUNCATE') as trunc", [ROLE, t.oid])).rows;
    check(`${t.name}: the role can never TRUNCATE (that would skip row-level security)`, !g.trunc);
    if (READ_ONLY.includes(t.name) || t.name === "members") check(`${t.name}: the role can't insert, delete${t.name === "members" ? "" : " or update"} at the table level`, !g.ins && !g.del && !g.upd);
  }

  // Nothing else is reachable: any relation the role (or everyone) can touch must be a table with row-level security
  // and a policy that binds the role. A view or a bare grant would show a member every row.
  const { rows: reachable } = await pool.query<{ schema: string; name: string; kind: string; rls: boolean; policies: number }>(
    `select n.nspname as schema, c.relname as name, c.relkind as kind, c.relrowsecurity as rls,
            (select count(*)::int from pg_policy p where p.polrelid = c.oid and ($2::oid = any(p.polroles) or 0 = any(p.polroles))) as policies
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
        and has_schema_privilege($1, n.oid, 'USAGE')
        and (has_table_privilege($1, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_any_column_privilege($1, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))`,
    [ROLE, role.oid],
  );
  const open = reachable.filter((r) => !["r", "p"].includes(r.kind) || !r.rls || r.policies < 1);
  check("the role can reach nothing without row-level security and a policy", open.length === 0, open.map((r) => `${r.schema}.${r.name}`).join(", "));
  section(`the database's rules: the role, ${tables.length} tables, nothing reachable without a policy`, before);
  return tables.map((t) => t.name);
}

async function attack(tables: string[], me: { id: string; name: string }, other: { id: string; name: string }) {
  const before = failed;
  // What's really there, read as the database's own user.
  const truth = new Map<string, { mine: number; total: number }>();
  for (const t of tables) {
    const [r] = (await pool.query(`select count(*) filter (where ${scopeColumn(t)} = $1)::int as mine, count(*)::int as total from "${t}"`, [me.id])).rows;
    truth.set(t, r);
  }
  const [theirs] = (await pool.query("select c.id as client_id, p.id as property_id from clients c join properties p on p.client_id = c.id where c.member_id = $1 limit 1", [other.id])).rows;

  await asMember(me.id, async (c) => {
    for (const t of tables) {
      const [r] = (await c.query(`select count(*)::int as seen, count(*) filter (where ${scopeColumn(t)} <> $1)::int as others from "${t}"`, [me.id])).rows;
      const real = truth.get(t)!;
      check(`${me.name} · ${t}: sees their ${real.mine} of ${real.total} rows, none of anyone else's`, r.seen === real.mine && r.others === 0, `saw ${r.seen}, ${r.others} of others'`);
    }
    const [who] = (await c.query("select current_user as u, (select count(*)::int from members) as members")).rows;
    check(`${me.name}: runs as the restricted role and sees one member (themself)`, who.u === ROLE && who.members === 1);

    const [stamped] = (await c.query("insert into clients (name) values ('db:check') returning member_id")).rows;
    check(`${me.name}: a new row is stamped as theirs`, stamped.member_id === me.id);
    check(`${me.name}: can't add a row as another member`, /row-level security/.test(await refused(c, "insert into clients (member_id, name) values ($1, 'forged')", [other.id])));
    check(`${me.name}: can't hand their rows to another member`, /row-level security/.test(await refused(c, "update clients set member_id = $1", [other.id])));
    const upd = await c.query("update clients set name = 'hacked' where member_id = $1", [other.id]);
    const del = await c.query("delete from invoice_lines where member_id = $1", [other.id]);
    check(`${me.name}: changing or deleting another member's rows touches nothing`, upd.rowCount === 0 && del.rowCount === 0, `updated ${upd.rowCount}, deleted ${del.rowCount}`);
    if (theirs) {
      const fk = await refused(c, "insert into jobs (client_id, property_id) values ($1, $2)", [theirs.client_id, theirs.property_id]);
      check(`${me.name}: can't attach a job to another member's client (the database's own key)`, /jobs_member_(client|property)_fk/.test(fk), fk.slice(0, 90));
    }

    // Payments: the site records card payments from Stripe; a member only records one by hand (Mark as paid) and voids it.
    const cardRefusals: [string, string][] = [
      ["make a card payment", "insert into client_payments (invoice_id, stripe_payment_intent, stripe_account_id, amount_cents, status) select id, 'pi_forged', 'acct_x', 100, 'succeeded' from client_invoices limit 1"],
      ["write a refund", "update client_payments set refunded_cents = 1"],
      ["change a payment's amount", "update client_payments set amount_cents = 1"],
      ["delete payments", "delete from client_payments"],
    ];
    for (const [what, sqlText] of cardRefusals) check(`${me.name}: can't ${what}`, /permission denied/.test(await refused(c, sqlText)));
    // Saved cards and autopay (plan.md Step 13b): only the site writes a saved card, and only the client chooses autopay.
    const savedCardRefusals: [string, string][] = [
      ["save a card for a client", "insert into client_cards (client_id, stripe_customer_id) select id, 'cus_forged' from clients limit 1"],
      ["turn a client's autopay on", "update client_cards set autopay = true"],
      ["swap a client's saved card", "update client_cards set stripe_payment_method_id = 'pm_forged'"],
      ["remove a client's saved card", "delete from client_cards"],
    ];
    for (const [what, sqlText] of savedCardRefusals) check(`${me.name}: can't ${what}`, /permission denied/.test(await refused(c, sqlText)));
    check(`${me.name}: can't set an invoice's autopay day`, /Only the client chooses autopay/.test(await refused(c, "update client_invoices set autopay_on = current_date where id = (select id from client_invoices limit 1)")));
    check(`${me.name}: can't make an invoice with an autopay day`, /Only the client chooses autopay|permission denied|violates/.test(await refused(c, "insert into client_invoices (client_id, number, autopay_on) select id, 999999, current_date from clients limit 1")));
    const [card] = (await c.query("select id from client_payments where method is null limit 1")).rows;
    if (card) {
      check(`${me.name}: can't mark a card payment refunded`, /only void a payment recorded by hand/.test(await refused(c, "update client_payments set status = 'refunded' where id = $1", [card.id])));
      check(`${me.name}: can't void a card payment`, /only void a payment recorded by hand/.test(await refused(c, "update client_payments set status = 'voided' where id = $1", [card.id])));
    }
    const [ownInv] = (await c.query("select id from client_invoices limit 1")).rows;
    if (ownInv) {
      const added = await c.query("insert into client_payments (invoice_id, amount_cents, method, note, paid_at, status) values ($1, 2500, 'cash', 'check test', now(), 'succeeded') returning id, member_id", [ownInv.id]);
      check(`${me.name}: can record a cash payment on their own invoice, stamped as theirs`, added.rows[0]?.member_id === me.id);
      const voided = await c.query("update client_payments set status = 'voided' where id = $1", [added.rows[0].id]);
      check(`${me.name}: can void a payment they recorded by hand`, voided.rowCount === 1);
      check(`${me.name}: can't un-void it`, /only void a payment recorded by hand/.test(await refused(c, "update client_payments set status = 'succeeded' where id = $1", [added.rows[0].id])));
      check(`${me.name}: can't record a cash payment with no method`, /client_payments_kind/.test(await refused(c, "insert into client_payments (invoice_id, amount_cents, status) values ($1, 100, 'succeeded')", [ownInv.id])));
    }
    const [otherInv] = (await pool.query("select id from client_invoices where member_id = $1 limit 1", [other.id])).rows;
    if (otherInv) {
      const err = await refused(c, "insert into client_payments (invoice_id, amount_cents, method, status) values ($1, 100, 'cash', 'succeeded')", [otherInv.id]);
      check(`${me.name}: can't record a payment on another member's invoice (the database's own key)`, /client_payments_member_invoice_fk/.test(err), err.slice(0, 90));
    }

    const own = await c.query("update members set business_name = business_name");
    check(`${me.name}: can change their own business details`, own.rowCount === 1);
    const chat = await c.query("update members set customer_chat = customer_chat");
    check(`${me.name}: can choose their own chat`, chat.rowCount === 1);
    check(`${me.name}: can't choose a chat that doesn't exist`, /members_customer_chat_check/.test(await refused(c, "update members set customer_chat = 'everyone'")));
    const otherChat = await c.query("update members set customer_chat = 'lena' where id = $1", [other.id]);
    check(`${me.name}: can't choose another member's chat`, otherChat.rowCount === 0);
    const hours = await c.query("update members set hours = hours");
    check(`${me.name}: can set their own hours`, hours.rowCount === 1);
    const site = await c.query("update members set website_url = website_url");
    check(`${me.name}: can set their own website`, site.rowCount === 1);
    check(`${me.name}: can't set a website that isn't just an address`, /members_website_url_check/.test(await refused(c, "update members set website_url = 'javascript:alert(1)'")));
    const otherSite = await c.query("update members set website_url = 'https://evil.example' where id = $1", [other.id]);
    check(`${me.name}: can't set another member's website`, otherSite.rowCount === 0);
    for (const column of ["employee_seats = 99", "comped = true", "subscription_status = 'active'", "status = 'active'", "email = 'x@example.com'", "stripe_account_id = 'acct_x'", "payouts_enabled = true", "next_invoice_number = 1", "page_slug = 'stolen'"]) {
      check(`${me.name}: can't set their own ${column.split(" ")[0]}`, /permission denied/.test(await refused(c, `update members set ${column}`)));
    }
    check(`${me.name}: can't add or remove a member`, /permission denied/.test(await refused(c, "insert into members (business_name, email) values ('x', 'x@example.com')")) && /permission denied/.test(await refused(c, "delete from members")));
    const otherMember = await c.query("update members set business_name = 'hacked' where id = $1", [other.id]);
    check(`${me.name}: can't change another member's details`, otherMember.rowCount === 0);

    for (const sqlText of ["truncate clients", "create table sneaky (id int)", "select * from drizzle.__drizzle_migrations", "select * from ops.errors", "select * from ops.emails"]) {
      check(`${me.name}: refused: ${sqlText}`, /permission denied/.test(await refused(c, sqlText)));
    }
  });
  section(`${me.name}: every table shows only their own rows; every attack refused`, before);
}

/**
 * Pilot Light's own tables (the `ops` schema; Pilot Light opens them to members, pilot-light's
 * lib/db/business/member-ops.ts). Two kinds only: members' own rows (a `member_id` column, the member policy), and
 * the business's shared setup, which members may read and nothing else.
 */
async function opsCatalog(): Promise<{ own: string[]; shared: string[] }> {
  const before = failed;
  const { rows } = await pool.query<{ name: string; has_member: boolean; sel: boolean; ins: boolean; upd: boolean; del: boolean; trunc: boolean; policies: { name: string; cmd: string; qual: string | null; with_check: string | null }[] }>(
    `select c.relname as name,
            exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'member_id' and not a.attisdropped) as has_member,
            has_table_privilege(r.oid, c.oid, 'SELECT') as sel, has_table_privilege(r.oid, c.oid, 'INSERT') as ins, has_table_privilege(r.oid, c.oid, 'UPDATE') as upd,
            has_table_privilege(r.oid, c.oid, 'DELETE') as del, has_table_privilege(r.oid, c.oid, 'TRUNCATE, REFERENCES, TRIGGER') as trunc,
            coalesce((select jsonb_agg(jsonb_build_object('name', p.polname, 'cmd', p.polcmd, 'qual', pg_get_expr(p.polqual, p.polrelid), 'with_check', pg_get_expr(p.polwithcheck, p.polrelid)))
                        from pg_policy p where p.polrelid = c.oid and (r.oid = any(p.polroles) or 0 = any(p.polroles))), '[]'::jsonb) as policies
       from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (select oid from pg_roles where rolname = $1) r
      where n.nspname = 'ops' and c.relkind in ('r', 'p')
        and (has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
      order by c.relname`,
    [ROLE],
  );
  const mine = `(member_id = NULLIF(current_setting('${SETTING}'::text, true), ''::text))`;
  const own: string[] = [];
  const shared: string[] = [];
  for (const t of rows) {
    const p = t.policies[0];
    check(`ops.${t.name}: the role can never TRUNCATE it (or reference or trigger on it)`, !t.trunc);
    if (t.has_member) {
      // The check on writes may add to the member's own rows (links only to rows they can see), never replace it.
      const ok = t.policies.length === 1 && p.name === "member_scope" && p.cmd === "*" && p.qual === mine && (p.with_check ?? "").includes(mine) && !/\bOR\b/.test((p.with_check ?? "").replace(/IS NULL\) OR \(EXISTS/g, ""));
      check(`ops.${t.name}: exactly one policy binds the role, and it is the member's own rows`, ok, t.policies.map((x) => `${x.name}: ${x.qual} / ${x.with_check}`).join(" | ") || "no policy");
      if (ok && t.sel) own.push(t.name);
    } else {
      check(`ops.${t.name}: the business's shared setup is read-only for members`, t.sel && !t.ins && !t.upd && !t.del && t.policies.length === 1 && p.name === "member_read" && p.cmd === "r", t.policies.map((x) => x.name).join(", ") || "no policy");
      shared.push(t.name);
    }
  }
  if (rows.length) section(`Pilot Light's own tables: ${own.length} hold members' own rows, ${shared.length} are the business's shared setup (read-only)`, before);
  return { own, shared };
}

/** As a member in Pilot Light's own tables, with rows for both members and the business made first; all rolled back. */
async function attackOps(ops: { own: string[]; shared: string[] }, me: { id: string; name: string }, other: { id: string; name: string }) {
  const before = failed;
  const c = await pool.connect();
  try {
    await c.query("begin");
    // As the database's own user: a conversation with a message for each member, and one of the business's own.
    const conversation: Record<string, string> = {};
    for (const [who, memberId] of [["mine", me.id], ["theirs", other.id], ["business", null]] as const) {
      const [row] = (await c.query("insert into ops.conversations (channel, member_id) values ('owner_chat', $1) returning id", [memberId])).rows;
      await c.query("insert into ops.messages (conversation_id, direction, author, body, status, member_id) values ($1, 'in', 'owner', 'db:check', 'received', $2)", [row.id, memberId]);
      conversation[who] = row.id;
    }
    await c.query(`set local role ${ROLE}`);
    await c.query("select set_config($1, $2, true)", [SETTING, me.id]);

    for (const t of ops.own) {
      const [r] = (await c.query(`select count(*) filter (where member_id is distinct from $1)::int as others from ops."${t}"`, [me.id])).rows;
      check(`${me.name} · ops.${t}: none of anyone else's rows, none of the business's`, r.others === 0, `${r.others} not theirs`);
    }
    const [seen] = (await c.query("select count(*)::int as n, bool_and(id = $2) as only_mine from ops.conversations where id = any($1::uuid[])", [Object.values(conversation), conversation.mine])).rows;
    check(`${me.name}: of three conversations (theirs, another member's, the business's) sees only their own`, seen.n === 1 && seen.only_mine);
    const [messages] = (await c.query("select count(*)::int as n from ops.messages where body = 'db:check'")).rows;
    check(`${me.name}: and only their own message`, messages.n === 1);
    const [stamped] = (await c.query("insert into ops.conversations (channel) values ('owner_chat') returning member_id")).rows;
    check(`${me.name}: a new conversation is stamped as theirs`, stamped.member_id === me.id);
    check(`${me.name}: can't start a conversation as another member`, /row-level security/.test(await refused(c, "insert into ops.conversations (channel, member_id) values ('owner_chat', $1)", [other.id])));
    check(`${me.name}: or as the business`, /row-level security/.test(await refused(c, "insert into ops.conversations (channel, member_id) values ('owner_chat', null)")));
    for (const who of ["theirs", "business"] as const) {
      check(`${me.name}: can't put a message into ${who === "theirs" ? "another member's" : "the business's"} conversation`, /row-level security/.test(await refused(c, "insert into ops.messages (conversation_id, direction, author, body, status) values ($1, 'in', 'owner', 'forged', 'received')", [conversation[who]])));
    }
    const upd = await c.query("update ops.conversations set subject = 'hacked' where id = any($1::uuid[])", [[conversation.theirs, conversation.business]]);
    check(`${me.name}: changing another member's or the business's conversation touches nothing`, upd.rowCount === 0);
    check(`${me.name}: can't delete conversations`, /permission denied/.test(await refused(c, "delete from ops.conversations")));
    for (const t of ops.shared) {
      check(`${me.name} · ops.${t}: can't change the business's shared setup`, /permission denied/.test(await refused(c, `delete from ops."${t}"`)));
    }

    // With no member named, none of it shows.
    await c.query("select set_config($1, '', true)", [SETTING]);
    for (const t of ops.own) {
      const [r] = (await c.query(`select count(*)::int as seen from ops."${t}"`)).rows;
      check(`no member named · ops.${t}: nothing shows`, r.seen === 0, `saw ${r.seen}`);
    }
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
  section(`${me.name}: in Pilot Light's own tables, only their own rows; every attack refused`, before);
}

// ---- Team's employee lock (plan.md Step 18a) ----

const EMPLOYEE_ROLE = "pilot_light_employee";
const EMPLOYEE_SETTING = "pilot_light.employee_id";
/** What an employee may read (each through its `employee_scope` read policy); every other table is closed to them. */
const EMPLOYEE_TABLES: Record<string, string[]> = {
  jobs: ["id", "member_id", "client_id", "property_id", "schedule_id", "employee_id", "status", "scheduled_for", "arrive_from", "arrive_by", "started_at", "completed_at", "minutes", "weather_note", "notes", "created_at", "updated_at"],
  job_services: ["id", "member_id", "job_id", "name", "done", "sort_order"],
  job_photos: ["id", "member_id", "job_id", "image_url", "image_key", "kind", "created_at"],
  clients: ["id", "member_id", "name", "phone"],
  properties: ["id", "member_id", "client_id", "address", "lat", "lng", "lawn_sqft"],
};
/**
 * What an employee may change (Part 2), each through its one `employee_work` policy: start and finish their jobs, tick
 * their checklist, add photos. Nothing else anywhere; sending a job back is team_send_back's alone.
 */
const EMPLOYEE_WRITES: Record<string, { cmd: "w" | "a"; privilege: "UPDATE" | "INSERT"; columns: string[] }> = {
  jobs: { cmd: "w", privilege: "UPDATE", columns: ["status", "started_at", "completed_at", "updated_at"] },
  job_services: { cmd: "w", privilege: "UPDATE", columns: ["done", "updated_at"] },
  job_photos: { cmd: "a", privilege: "INSERT", columns: ["member_id", "job_id", "image_url", "image_key", "kind"] },
};
/**
 * Pilot Light's own tables an employee reaches (pilot-light lib/db/business/member-ops.ts, applied by its ops:migrate):
 * the business's setup to read, their own route, uploads and history, (read only) their own hours and pay, and their
 * own chat with Lena and the notices in it.
 */
const EMPLOYEE_OPS: Record<string, "employee_read" | "employee_scope"> = {
  addons: "employee_read",
  schema_map: "employee_read",
  site_actions: "employee_read",
  rules: "employee_read",
  invariants: "employee_read",
  twin_status: "employee_read",
  events: "employee_scope",
  audit_log: "employee_scope",
  uploads: "employee_scope",
  route_defaults: "employee_scope",
  route_days: "employee_scope",
  route_stops: "employee_scope",
  time_entries: "employee_scope",
  pay_rates: "employee_scope",
  conversations: "employee_scope",
  messages: "employee_scope",
  notifications: "employee_scope",
};
/** Money: never readable by an employee, whatever else changes. */
const MONEY: [string, string][] = [
  ["jobs", "quote_cents"],
  ["job_services", "rate_cents"],
  ["job_services", "amount_cents"],
  ["members", "stripe_account_id"],
];

async function employeeCatalog(): Promise<boolean> {
  const before = failed;
  const [role] = (await pool.query("select oid, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication from pg_roles where rolname = $1", [EMPLOYEE_ROLE])).rows;
  if (!check(`the role ${EMPLOYEE_ROLE} exists`, Boolean(role))) return false;
  check("the employee role can't sign in, isn't a superuser, doesn't bypass row-level security, can't create roles or databases", !role.rolcanlogin && !role.rolsuper && !role.rolbypassrls && !role.rolcreaterole && !role.rolcreatedb && !role.rolreplication);
  const [{ n: memberships }] = (await pool.query("select count(*)::int as n from pg_auth_members where member = $1", [role.oid])).rows;
  check("the employee role belongs to no other role", memberships === 0, `${memberships} memberships`);
  const [can] = (await pool.query("select has_schema_privilege($1, 'public', 'CREATE') as create_public, has_database_privilege($1, current_database(), 'CREATE') as create_db", [EMPLOYEE_ROLE])).rows;
  check("the employee role can't create anything in the database", !can.create_public && !can.create_db);

  // Everything it can reach, anywhere: exactly the tables above, each with row-level security and one policy for it.
  const { rows: reachable } = await pool.query<{ schema: string; name: string; kind: string; rls: boolean; policies: { name: string; cmd: string }[]; table_writes: boolean; references: boolean }>(
    `select n.nspname as schema, c.relname as name, c.relkind as kind, c.relrowsecurity as rls,
            coalesce((select jsonb_agg(jsonb_build_object('name', p.polname, 'cmd', p.polcmd)) from pg_policy p where p.polrelid = c.oid and ($2::oid = any(p.polroles) or 0 = any(p.polroles))), '[]'::jsonb) as policies,
            has_table_privilege($1, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as table_writes,
            has_any_column_privilege($1, c.oid, 'REFERENCES') as references
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
        and has_schema_privilege($1, n.oid, 'USAGE')
        and (has_table_privilege($1, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_any_column_privilege($1, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
      order by 1, 2`,
    [EMPLOYEE_ROLE, role.oid],
  );
  const names = reachable.map((r) => `${r.schema}.${r.name}`);
  const meant = [...Object.keys(EMPLOYEE_TABLES).map((t) => `public.${t}`), ...Object.keys(EMPLOYEE_OPS).map((t) => `ops.${t}`)];
  check("the employee role reaches exactly its five tables and its part of Pilot Light's, nothing else anywhere", names.length === meant.length && meant.every((t) => names.includes(t)), names.join(", ") || "nothing");
  for (const r of reachable.filter((x) => x.schema === "ops")) {
    check(`ops.${r.name}: row-level security, bound for the employee role by exactly ${EMPLOYEE_OPS[r.name]}`, r.kind === "r" && r.rls && r.policies.length === 1 && r.policies[0].name === EMPLOYEE_OPS[r.name], JSON.stringify(r.policies));
  }
  for (const r of reachable.filter((x) => x.schema === "public")) {
    const w = EMPLOYEE_WRITES[r.name];
    const meantPolicies = [{ name: "employee_scope", cmd: "r" }, ...(w ? [{ name: "employee_work", cmd: w.cmd }] : [])];
    const samePolicies = r.policies.length === meantPolicies.length && meantPolicies.every((m) => r.policies.some((p) => p.name === m.name && p.cmd === m.cmd));
    check(`${r.name}: a table with row-level security, bound for the employee role by exactly ${meantPolicies.map((m) => m.name).join(" and ")}`, r.kind === "r" && r.rls && samePolicies, JSON.stringify(r.policies));
    check(`${r.name}: the employee role has no whole-table writes, truncate, references or triggers`, !r.table_writes && !r.references);
  }
  // Writes, column by column: only the ones above.
  for (const table of Object.keys(EMPLOYEE_TABLES)) {
    const { rows } = await pool.query<{ column: string; ins: boolean; upd: boolean }>(
      "select a.attname as column, has_column_privilege($1, a.attrelid, a.attnum, 'INSERT') as ins, has_column_privilege($1, a.attrelid, a.attnum, 'UPDATE') as upd from pg_attribute a where a.attrelid = $2::regclass and a.attnum > 0 and not a.attisdropped",
      [EMPLOYEE_ROLE, `public.${table}`],
    );
    const w = EMPLOYEE_WRITES[table];
    const ins = rows.filter((r) => r.ins).map((r) => r.column).sort().join(", ");
    const upd = rows.filter((r) => r.upd).map((r) => r.column).sort().join(", ");
    const wantIns = w?.privilege === "INSERT" ? [...w.columns].sort().join(", ") : "";
    const wantUpd = w?.privilege === "UPDATE" ? [...w.columns].sort().join(", ") : "";
    check(`${table}: the employee role adds ${wantIns || "nothing"} and changes ${wantUpd || "nothing"}`, ins === wantIns && upd === wantUpd, `adds: ${ins || "nothing"}; changes: ${upd || "nothing"}`);
  }
  // The one function that runs past the lock: sending a job back, only for the employee role.
  const { rows: definers } = await pool.query<{ name: string }>(
    `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema') and has_function_privilege($1, p.oid, 'EXECUTE') order by 1`,
    [EMPLOYEE_ROLE],
  );
  check("the employee role can run exactly one function that runs past the lock: team_send_back", definers.length === 1 && definers[0].name === "team_send_back", definers.map((d) => d.name).join(", ") || "none");
  const [publicRun] = (await pool.query("select has_function_privilege('public', 'team_send_back(uuid)', 'EXECUTE') as run")).rows;
  check("team_send_back can't be run by anyone else", !publicRun.run);
  // Only the columns it's given: every other column (money included) can't be read.
  for (const [table, columns] of Object.entries(EMPLOYEE_TABLES)) {
    const { rows } = await pool.query<{ column: string; sel: boolean }>(
      "select a.attname as column, has_column_privilege($1, a.attrelid, a.attnum, 'SELECT') as sel from pg_attribute a where a.attrelid = $2::regclass and a.attnum > 0 and not a.attisdropped",
      [EMPLOYEE_ROLE, `public.${table}`],
    );
    const extra = rows.filter((r) => r.sel && !columns.includes(r.column)).map((r) => r.column);
    check(`${table}: the employee role reads only its own columns`, extra.length === 0, extra.join(", "));
  }
  for (const [table, column] of MONEY) {
    const [r] = (await pool.query("select has_column_privilege($1, $2::regclass, $3, 'SELECT') as sel", [EMPLOYEE_ROLE, `public.${table}`, column])).rows;
    check(`${table}.${column} (money): the employee role can't read it`, !r.sel);
  }
  section(`the employee lock: the role, ${reachable.length} tables, only their columns and changes, never money`, before);
  return true;
}

/**
 * As an employee of `me`, the way Pilot Light runs an employee's statements, with two of `me`'s jobs assigned (one to
 * them, one to another employee) and one of `other`'s assigned to them too; all rolled back.
 */
async function attackEmployee(me: { id: string; name: string }, other: { id: string; name: string }) {
  const before = failed;
  const employee = crypto.randomUUID();
  const coworker = crypto.randomUUID();
  const c = await pool.connect();
  try {
    await c.query("begin");
    const mine = (await c.query("select id, client_id, property_id from jobs where member_id = $1 and status = 'scheduled' order by created_at, id limit 2", [me.id])).rows;
    const [theirs] = (await c.query("select id from jobs where member_id = $1 limit 1", [other.id])).rows;
    if (!check(`${me.name}: two jobs still to do, to test with (run npm run db:seed)`, mine.length === 2, `${mine.length} found`)) return;
    await c.query("update jobs set employee_id = $1 where id = $2", [employee, mine[0].id]);
    await c.query("update jobs set employee_id = $1 where id = $2", [coworker, mine[1].id]);
    if (theirs) await c.query("update jobs set employee_id = $1 where id = $2", [employee, theirs.id]);
    const [truth] = (await c.query(
      `select (select count(*)::int from job_services where job_id = $1) as services, (select count(*)::int from job_photos where job_id = $1) as photos`,
      [mine[0].id],
    )).rows;

    // Hours and pay: theirs, a coworker's, and another member's employee's.
    await c.query("insert into ops.time_entries (employee_id, clock_in, clock_out, member_id) values ($1, now() - interval '2 hours', now(), $3), ($2, now() - interval '2 hours', now(), $3), ('t-elsewhere', now() - interval '2 hours', now(), $4)", [employee, coworker, me.id, other.id]);
    await c.query("insert into ops.pay_rates (employee_id, hourly_cents, member_id) values ($1, 2000, $3), ($2, 2500, $3), ('t-elsewhere', 3000, $4)", [employee, coworker, me.id, other.id]);
    // Lena chats and their notices: theirs, a coworker's, their employer's own, and another member's employee's.
    const chats = (await c.query(
      "insert into ops.conversations (channel, external_thread_id, status, member_id) values ('lena', $1, 'open', $3), ('lena', $2, 'open', $3), ('lena', 'm-own', 'open', $3), ('lena', 't-elsewhere', 'open', $4) returning id, external_thread_id",
      [employee, coworker, me.id, other.id],
    )).rows as { id: string; external_thread_id: string }[];
    const chatOf = (t: string) => chats.find((x) => x.external_thread_id === t)!.id;
    for (const ch of chats) await c.query("insert into ops.messages (conversation_id, direction, author, body, status, member_id) values ($1, 'out', 'system', 'test', 'sent', $2)", [ch.id, ch.external_thread_id === "t-elsewhere" ? other.id : me.id]);
    await c.query("insert into ops.notifications (user_id, channel, event_type, title, body, member_id) values ($1, 'chat', 'jobs', 't', 'b', $3), ($2, 'chat', 'jobs', 't', 'b', $3), (gen_random_uuid(), 'chat', 'waiting', 't', 'b', $3)", [employee, coworker, me.id]);

    await c.query(`set local role ${EMPLOYEE_ROLE}`);
    await c.query("select set_config($1, $2, true), set_config($3, $4, true)", [SETTING, me.id, EMPLOYEE_SETTING, employee]);
    const who = `${me.name}'s employee`;

    const jobs = (await c.query("select id from jobs")).rows.map((r) => r.id);
    check(`${who}: sees only the one job assigned to them (not a coworker's, not another member's)`, jobs.length === 1 && jobs[0] === mine[0].id, `saw ${jobs.length}`);
    const [seen] = (await c.query(
      `select (select count(*)::int from job_services) as services, (select count(*)::int from job_services where job_id <> $1) as other_services,
              (select count(*)::int from job_photos) as photos, (select count(*)::int from job_photos where job_id <> $1) as other_photos,
              (select array_agg(id) from clients) as clients, (select array_agg(id) from properties) as properties`,
      [mine[0].id],
    )).rows;
    check(`${who}: that job's whole checklist and its photos, nothing else`, seen.services === truth.services && seen.other_services === 0 && seen.photos === truth.photos && seen.other_photos === 0, JSON.stringify(seen));
    check(`${who}: only that job's client and property`, (seen.clients ?? []).length === 1 && seen.clients[0] === mine[0].client_id && (seen.properties ?? []).length === 1 && seen.properties[0] === mine[0].property_id);
    const [client] = (await c.query("select name, phone from clients")).rows;
    check(`${who}: can read the client's name and phone`, typeof client?.name === "string");

    const money = [
      "select quote_cents from jobs",
      "select rate_cents from job_services",
      "select amount_cents from job_services",
      "select * from jobs",
      "select email from clients",
      "select billing_address from clients",
      "select lawn_polygon from properties",
      "select * from client_invoices",
      "select * from invoice_lines",
      "select * from client_payments",
      "select * from expenses",
      "select * from vendors",
      "select * from material_groups",
      "select * from materials",
      "select * from supplier_receipts",
      "select * from supplier_receipt_lines",
      "select * from services",
      "select * from service_packages",
      "select * from quote_requests",
      "select * from schedules",
      "select * from members",
      "select * from ops.events",
      "select * from ops.audit_log",
      "select * from ops.emails",
    ];
    for (const sqlText of money) check(`${who}: refused: ${sqlText}`, /permission denied/.test(await refused(c, sqlText)));
    const writes = [
      "update jobs set notes = 'x'",
      "update jobs set employee_id = null",
      "update jobs set scheduled_for = scheduled_for + 1",
      "update jobs set quote_cents = 0",
      "insert into jobs (client_id, property_id) values (gen_random_uuid(), gen_random_uuid())",
      "delete from jobs",
      "update job_services set rate_cents = 0",
      "update job_services set name = 'x'",
      "delete from job_services",
      "update job_photos set kind = 'after'",
      "delete from job_photos",
      "update clients set phone = 'x'",
      "update properties set address = 'x'",
      "truncate jobs",
      "create table sneaky (id int)",
    ];
    for (const sqlText of writes) check(`${who}: refused: ${sqlText}`, /permission denied/.test(await refused(c, sqlText)));

    // What they may change, only on their own job, and only as far as the lock allows.
    const changed = async (sqlText: string, params: unknown[] = []) => {
      await c.query("savepoint w");
      try {
        const r = await c.query(sqlText, params);
        await c.query("release savepoint w");
        return r.rowCount ?? 0;
      } catch (err) {
        await c.query("rollback to savepoint w");
        return `refused: ${(err as Error).message}`;
      }
    };
    check(`${who}: can't change a coworker's job`, (await changed("update jobs set status = 'in_progress' where id = $1", [mine[1].id])) === 0);
    if (theirs) check(`${who}: can't change another member's job`, (await changed("update jobs set status = 'in_progress' where id = $1", [theirs.id])) === 0);
    check(`${who}: can't cancel or bill their job`, String(await changed("update jobs set status = 'canceled' where id = $1", [mine[0].id])).startsWith("refused") && String(await changed("update jobs set status = 'invoiced' where id = $1", [mine[0].id])).startsWith("refused"));
    check(`${who}: can't tick a coworker's checklist`, (await changed("update job_services set done = true where job_id = $1", [mine[1].id])) === 0);
    check(`${who}: can tick their job's checklist`, (await changed("update job_services set done = true, updated_at = now() where job_id = $1", [mine[0].id])) === truth.services);
    check(`${who}: can't add a photo to a coworker's job`, String(await changed("insert into job_photos (member_id, job_id, image_url, kind) values ($1, $2, 'https://x', 'before')", [me.id, mine[1].id])).startsWith("refused"));
    check(`${who}: can't add a photo as another member's`, String(await changed("insert into job_photos (member_id, job_id, image_url, kind) values ($1, $2, 'https://x', 'before')", [other.id, mine[0].id])).startsWith("refused"));
    check(`${who}: can add a photo to their job`, (await changed("insert into job_photos (member_id, job_id, image_url, image_key, kind) values ($1, $2, 'https://x', 'k', 'before') returning id", [me.id, mine[0].id])) === 1);

    // Pilot Light's own tables: only their own route and uploads, as their employer's.
    const [ops] = (await c.query(
      `select (select count(*)::int from ops.route_days where user_id <> $1) as others_days,
              (select count(*)::int from ops.route_defaults where user_id <> $1) as others_defaults,
              (select count(*)::int from ops.uploads where uploaded_by <> $1) as others_uploads,
              (select count(*)::int from ops.addons) as addons`,
      [employee],
    )).rows;
    check(`${who}: sees no one else's routes or uploads in Pilot Light's tables`, ops.others_days === 0 && ops.others_defaults === 0 && ops.others_uploads === 0, JSON.stringify(ops));
    check(`${who}: can save their own route`, (await changed("insert into ops.route_days (user_id, day, member_id) values ($1, current_date, $2)", [employee, me.id])) === 1);
    check(`${who}: can't save a route as someone else`, String(await changed("insert into ops.route_days (user_id, day, member_id) values ($1, current_date + 1, $2)", [coworker, me.id])).startsWith("refused"));
    check(`${who}: can't save a route as another member's`, String(await changed("insert into ops.route_days (user_id, day, member_id) values ($1, current_date + 2, $2)", [employee, other.id])).startsWith("refused"));
    check(`${who}: can't record an upload as someone else`, String(await changed("insert into ops.uploads (key, url, uploaded_by, member_id) values ('k-test', 'https://x', $1, $2)", [coworker, me.id])).startsWith("refused"));
    const [time] = (await c.query("select (select array_agg(employee_id) from ops.time_entries) as shifts, (select array_agg(employee_id) from ops.pay_rates) as pay")).rows;
    check(`${who}: sees only their own hours and pay`, String(time.shifts) === employee && String(time.pay) === employee, JSON.stringify(time));
    for (const [what, text] of [
      ["hours", "update ops.time_entries set clock_in = clock_in - interval '1 hour'"],
      ["pay", "update ops.pay_rates set hourly_cents = 9900"],
    ]) {
      check(`${who}: can't change their own ${what}`, /permission denied/.test(await refused(c, text)));
    }
    // Their own chat with Lena and its notices: nobody else's.
    const [chat] = (await c.query(
      "select (select array_agg(external_thread_id) from ops.conversations) as threads, (select array_agg(conversation_id) from ops.messages) as said, (select array_agg(user_id) from ops.notifications) as told",
    )).rows;
    check(`${who}: sees only their own chat with Lena, its messages and their notices`, String(chat.threads) === employee && String(chat.said) === chatOf(employee) && String(chat.told) === employee, JSON.stringify(chat));
    check(`${who}: can write in their own chat`, (await changed("insert into ops.messages (conversation_id, direction, author, body, status, member_id) values ($1, 'in', 'owner', 'hi', 'received', $2)", [chatOf(employee), me.id])) === 1);
    check(`${who}: can't write in a coworker's chat`, String(await changed("insert into ops.messages (conversation_id, direction, author, body, status, member_id) values ($1, 'in', 'owner', 'hi', 'received', $2)", [chatOf(coworker), me.id])).startsWith("refused"));
    check(`${who}: can't write in their employer's own chat`, String(await changed("insert into ops.messages (conversation_id, direction, author, body, status, member_id) values ($1, 'in', 'owner', 'hi', 'received', $2)", [chatOf("m-own"), me.id])).startsWith("refused"));
    check(`${who}: can't open a chat as someone else`, String(await changed("insert into ops.conversations (channel, external_thread_id, status, member_id) values ('lena', $1, 'open', $2)", [coworker, me.id])).startsWith("refused"));
    check(`${who}: can't change a coworker's notices`, (await changed("update ops.notifications set read_at = now() where user_id = $1", [coworker])) === 0);
    check(`${who}: can't make notices`, /permission denied/.test(await refused(c, "insert into ops.notifications (user_id, channel, event_type, title, body) values (gen_random_uuid(), 'chat', 'jobs', 't', 'b')")));
    check(`${who}: can't change the business's setup`, /permission denied/.test(await refused(c, "update ops.addons set enabled = false")));

    // Sending back: only their own unfinished job, and then it's gone from them.
    await c.query("savepoint back");
    const sent = async (id: string) => (await c.query("select team_send_back($1) as ok", [id])).rows[0].ok as boolean;
    check(`${who}: can't send back a coworker's job`, !(await sent(mine[1].id)));
    if (theirs) check(`${who}: can't send back another member's job`, !(await sent(theirs.id)));
    check(`${who}: can send their job back`, await sent(mine[0].id));
    const [gone] = (await c.query("select count(*)::int as n from jobs")).rows;
    check(`${who}: a job sent back is no longer theirs to see`, gone.n === 0, `saw ${gone.n}`);
    await c.query("rollback to savepoint back");

    check(`${who}: can start their job`, (await changed("update jobs set status = 'in_progress', started_at = now() where id = $1", [mine[0].id])) === 1);
    check(`${who}: can finish their job`, (await changed("update jobs set status = 'done', completed_at = now() where id = $1", [mine[0].id])) === 1);
    check(`${who}: a finished job can't be changed again`, (await changed("update jobs set status = 'in_progress' where id = $1", [mine[0].id])) === 0);
    check(`${who}: a finished job can't be sent back`, !(await sent(mine[0].id)));

    // Named as working for the other member (Pilot Light never does: it comes from their login): only that member's job assigned to them.
    await c.query("select set_config($1, $2, true)", [SETTING, other.id]);
    const asOther = (await c.query("select id from jobs")).rows.map((r) => r.id);
    check(`${who}: under another member, never ${me.name}'s jobs`, !asOther.includes(mine[0].id) && !asOther.includes(mine[1].id));
    // No employee named, or no member named: nothing.
    await c.query("select set_config($1, $2, true), set_config($3, '', true)", [SETTING, me.id, EMPLOYEE_SETTING]);
    const [none] = (await c.query("select (select count(*)::int from jobs) + (select count(*)::int from job_services) + (select count(*)::int from clients) + (select count(*)::int from properties) as n")).rows;
    check(`no employee named: nothing shows`, none.n === 0, `saw ${none.n}`);
    await c.query("select set_config($1, '', true), set_config($2, $3, true)", [SETTING, EMPLOYEE_SETTING, employee]);
    const [noMember] = (await c.query("select count(*)::int as n from jobs")).rows;
    check(`no member named: nothing shows`, noMember.n === 0, `saw ${noMember.n}`);
    check(`no member named: nothing can be sent back`, !(await sent(mine[1].id)));
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
  section(`${me.name}'s employee: only the job assigned to them, never money, only its start, finish, checklist, photos and sending back`, before);
}

(async () => {
  try {
    const tables = await catalog();
    const ops = await opsCatalog();
    const { rows: members } = await pool.query<{ id: string; name: string }>("select id, business_name as name from members order by created_at, id limit 2");
    if (tables.length && members.length === 2) {
      await attack(tables, members[0], members[1]);
      await attack(tables, members[1], members[0]);
      if (ops.own.includes("conversations") && ops.own.includes("messages")) {
        await attackOps(ops, members[0], members[1]);
        await attackOps(ops, members[1], members[0]);
      }
      const before = failed;
      await asMember(null, async (c) => {
        for (const t of tables) {
          const [r] = (await c.query(`select count(*)::int as seen from "${t}"`)).rows;
          check(`no member named · ${t}: nothing shows`, r.seen === 0, `saw ${r.seen}`);
        }
      });
      section("with no member named, the role sees nothing at all", before);
      if (await employeeCatalog()) {
        await attackEmployee(members[0], members[1]);
        await attackEmployee(members[1], members[0]);
      }
    } else if (tables.length) {
      check("two members to test with (run npm run db:seed)", false, `${members.length} found`);
    }
  } catch (e) {
    failed++;
    console.error("✗ The check itself failed:", e);
  }
  await pool.end();
  console.log(failed ? `\n${failed} check(s) FAILED. Run with --verbose to see every check.` : "\nMember scope holds. (--verbose lists every check.)");
  process.exit(failed ? 1 : 0);
})();
