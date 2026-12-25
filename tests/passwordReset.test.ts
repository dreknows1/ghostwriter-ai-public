import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintPasswordSetToken } from "../lib/authToken";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";

const SECRET = "test-secret-please-ignore-0123456789abcdef";
const h = vi.hoisted(() => ({ convex: null as any }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query(ref: any, args: any) { return h.convex.run(ref, args); }
    mutation(ref: any, args: any) { return h.convex.run(ref, args); }
  },
}));
vi.mock("../lib/rateLimit", async (orig) => ({ ...(await orig<any>()), checkRateLimit: () => ({ allowed: true, resetAt: 0 }) }));

import authHandler from "../server/auth";

const ALICE = "alice@example.com";
const post = async (body: any) => {
  const res = makeRes();
  await authHandler({ method: "POST", headers: {}, body } as any, res);
  return res;
};
const link = (email = ALICE) => mintPasswordSetToken({ email, secret: SECRET });
const signIn = async (password: string) => (await post({ action: "signin", email: ALICE, password })).statusCode;

beforeEach(() => {
  h.convex = createFakeConvex();
  Object.assign(process.env, { AUTH_TOKEN_SECRET: SECRET, CONVEX_URL: "https://x.convex.cloud", CONVEX_ADMIN_KEY: "x" });
});

describe("password reset", () => {
  it("replaces the old password with the new one", async () => {
    await post({ action: "signup", email: ALICE, password: "old-password-1" });
    expect(await signIn("old-password-1")).toBe(200);

    const res = await post({ action: "set-password", token: link(), password: "new-password-2" });
    expect(res.statusCode).toBe(200);
    expect(res.body.sessionToken).toBeTruthy();

    expect(await signIn("new-password-2")).toBe(200);
    expect(await signIn("old-password-1")).toBe(401);
  });

  it("gives a Google/Apple account its first password", async () => {
    h.convex.addUser(ALICE);
    await post({ action: "set-password", token: link(), password: "new-password-2" });
    expect(await signIn("new-password-2")).toBe(200);
  });

  it("a link works once", async () => {
    h.convex.addUser(ALICE);
    const token = link();
    await post({ action: "set-password", token, password: "new-password-2" });
    expect((await post({ action: "set-password", token, password: "attacker-pass-3" })).statusCode).toBe(401);
    expect(await signIn("new-password-2")).toBe(200);
  });

  it("a forged link changes nothing", async () => {
    h.convex.addUser(ALICE);
    const forged = mintPasswordSetToken({ email: ALICE, secret: "wrong-secret-0123456789abcdef0123" });
    expect((await post({ action: "set-password", token: forged, password: "attacker-pass-3" })).statusCode).toBe(401);
    expect(h.convex.rows("users")[0].passwordHash).toBeUndefined();
  });

  it("doesn't claim success or create an account when the account is gone", async () => {
    const res = await post({ action: "set-password", token: link("gone@example.com"), password: "new-password-2" });
    expect(res.statusCode).toBe(401);
    expect(res.body.sessionToken).toBeUndefined();
    expect(h.convex.rows("users")).toHaveLength(0);
  });

  it("signing up still can't take over an existing account", async () => {
    h.convex.addUser(ALICE);
    expect((await post({ action: "signup", email: ALICE, password: "attacker-pass-3" })).statusCode).toBe(409);
    expect(h.convex.rows("users")[0].passwordHash).toBeUndefined();
  });
});
