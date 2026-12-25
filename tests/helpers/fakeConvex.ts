import { getFunctionName } from "convex/server";
import * as app from "../../convex/app";
import * as billing from "../../convex/billing";
import * as users from "../../convex/users";
import * as authNonces from "../../convex/authNonces";

/**
 * An in-memory database that runs the REAL Convex handlers, so a test can go from
 * an HTTP request to the resulting balance without a live deployment.
 */
type Row = Record<string, any> & { _id: string };

const modules: Record<string, any> = { app, billing, users, authNonces };

export function createFakeConvex() {
  let tables: Record<string, Row[]> = {};
  let nextId = 1;

  const find = (id: string) => Object.values(tables).flat().find((r) => r._id === id) ?? null;

  const db = {
    query(table: string) {
      let rows = (tables[table] ?? []).slice();
      const builder: any = {
        withIndex(_name: string, fn: (q: any) => any) {
          const conds: Array<[string, any]> = [];
          const q: any = { eq: (f: string, v: any) => (conds.push([f, v]), q) };
          fn(q);
          rows = rows.filter((r) => conds.every(([f, v]) => r[f] === v));
          return builder;
        },
        order: () => builder,
        first: async () => (rows[0] ? { ...rows[0] } : null),
        collect: async () => rows.map((r) => ({ ...r })),
        take: async (n: number) => rows.slice(0, n).map((r) => ({ ...r })),
      };
      return builder;
    },
    get: async (id: string) => {
      const row = find(id);
      return row ? { ...row } : null;
    },
    patch: async (id: string, patch: any) => {
      const row = find(id);
      if (!row) throw new Error(`patch: no row ${id}`);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete row[k];
        else row[k] = v;
      }
    },
    insert: async (table: string, doc: any) => {
      const _id = `${table}_${nextId++}`;
      (tables[table] ??= []).push({ _id, ...doc });
      return _id;
    },
    delete: async (id: string) => {
      for (const t of Object.keys(tables)) tables[t] = tables[t].filter((r) => r._id !== id);
    },
  };

  // Convex mutations are serializable, so run handlers strictly one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const run = (ref: any, args: any) => {
    const result = queue.then(() => execute(ref, args));
    queue = result.catch(() => {});
    return result;
  };
  const execute = async (ref: any, args: any) => {
    const [mod, fn] = getFunctionName(ref).split(":");
    const handler = modules[mod]?.[fn]?._handler;
    if (!handler) throw new Error(`No such Convex function: ${mod}:${fn}`);
    return handler({ db }, args);
  };

  return {
    run,
    rows: (table: string) => tables[table] ?? [],
    insert: db.insert,
    reset: () => {
      tables = {};
      nextId = 1;
    },
    addUser(email: string, profile: Record<string, any> = {}, user: Record<string, any> = {}) {
      const userId = `users_${nextId++}`;
      (tables.users ??= []).push({ _id: userId, email, createdAt: 1, isActive: true, ...user });
      (tables.profiles ??= []).push({
        _id: `profiles_${nextId++}`,
        userId,
        credits: 25,
        packCredits: 0,
        tier: "public",
        lastResetDate: new Date().toISOString(),
        ...profile,
      });
      return userId;
    },
    profile(email: string) {
      const user = (tables.users ?? []).find((u) => u.email === email);
      return (tables.profiles ?? []).find((p) => p.userId === user?._id)!;
    },
  };
}

export function makeRes() {
  const res: any = { statusCode: 0, headers: {}, body: undefined, chunks: [] as string[], ended: false };
  res.setHeader = (k: string, v: any) => ((res.headers[k.toLowerCase()] = v), res);
  res.status = (c: number) => ((res.statusCode = c), res);
  res.writeHead = (c: number) => ((res.statusCode = c), res);
  res.write = (s: string) => (res.chunks.push(s), true);
  res.json = (o: any) => ((res.body = o), res);
  res.end = () => ((res.ended = true), res);
  return res;
}
