// Minimal D1 look-alike on node:sqlite, loaded with the LIVE schema, so tests use real table shapes.
//
// D1 accepts numbered placeholders (?1, ?2, ...) where ?N is bound to the Nth argument, and the same
// number may appear more than once. Older node:sqlite builds (Node 22.13-22.18, 23.x) mis-handle numbered
// placeholders in positional binding ("column index out of range"). So this helper rewrites ?N into plain
// "?" and lays the arguments out in order of appearance. That behaves the same on every Node version.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function normalizeParams(sql, args) {
  const numbered = /\?(\d+)/g;
  if (!numbered.test(sql)) return { sql: sql, args: args.map(toSqlite) };
  numbered.lastIndex = 0;
  const ordered = [];
  const out = sql.replace(numbered, (_, n) => {
    const i = Number(n) - 1;
    if (i < 0 || i >= args.length) throw new Error("D1 test helper: ?" + n + " has no bound value (" + args.length + " given)");
    ordered.push(toSqlite(args[i]));
    return "?";
  });
  return { sql: out, args: ordered };
}
function toSqlite(v) { return v === undefined ? null : v; }

export function makeDb(opts) {
  const sqlite = new DatabaseSync(":memory:");
  const files = (opts && opts.files) || ["docs/live-schema.sql"];
  for (const f of files) sqlite.exec(readFileSync(new URL("../../" + f, import.meta.url), "utf8"));
  const prep = (sql, args) => { const n = normalizeParams(sql, args); return { stmt: sqlite.prepare(n.sql), args: n.args }; };
  const wrap = (sql, args) => ({
    bind: (...a) => wrap(sql, a),
    run: async () => { const p = prep(sql, args); const r = p.stmt.run(...p.args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    first: async () => { const p = prep(sql, args); return p.stmt.get(...p.args) || null; },
    all: async () => { const p = prep(sql, args); return { results: p.stmt.all(...p.args) }; },
    _exec: () => { const p = prep(sql, args); const r = p.stmt.run(...p.args); return { meta: { changes: Number(r.changes) } }; }
  });
  return { prepare: (sql) => wrap(sql, []), batch: async (stmts) => stmts.map((s) => s._exec()), _sqlite: sqlite };
}
