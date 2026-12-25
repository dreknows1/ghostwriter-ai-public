import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const getOrCreateUser = internalMutation({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const email = args.email.toLowerCase().trim();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", email))
      .first();

    if (existing) return existing;

    const id = await ctx.db.insert("users", {
      email,
      createdAt: Date.now(),
      isActive: true,
    });

    return await ctx.db.get(id);
  },
});

export const upsertUserCredentials = internalMutation({
  args: {
    email: v.string(),
    passwordHash: v.optional(v.string()),
    passwordSalt: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any) => {
    const email = args.email.toLowerCase().trim();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", email))
      .first();

    if (!existing) {
      const nextDoc: any = {
        email,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isActive: true,
      };
      if (args.passwordHash && args.passwordSalt) {
        nextDoc.passwordHash = args.passwordHash;
        nextDoc.passwordSalt = args.passwordSalt;
      }

      const id = await ctx.db.insert("users", {
        ...nextDoc,
      });
      return await ctx.db.get(id);
    }

    // H1 (defense in depth): NEVER attach or overwrite a password on an existing
    // user here. A password may only be set at net-new creation (the branch
    // above). Attaching one to an existing (passwordless) account was an
    // account-takeover vector. Passwordless refresh (oauth/skool sign-in) still
    // updates the activity timestamp.
    const patch: any = {
      updatedAt: Date.now(),
      isActive: true,
    };

    await ctx.db.patch(existing._id, patch);
    return await ctx.db.get(existing._id);
  },
});

/**
 * Set the password on an EXISTING account. Kept apart from upsertUserCredentials,
 * which must never touch an existing user's password (H1). The only caller is
 * /api/auth "set-password", after it has verified and consumed a one-time emailed
 * link. Never creates an account: returns null when there isn't one.
 */
export const setPasswordForExistingUser = internalMutation({
  args: {
    email: v.string(),
    passwordHash: v.string(),
    passwordSalt: v.string(),
  },
  handler: async (ctx: any, args: any) => {
    if (!args.passwordHash || !args.passwordSalt) throw new Error("Missing password credentials");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", args.email.toLowerCase().trim()))
      .first();
    if (!existing) return null;

    await ctx.db.patch(existing._id, {
      passwordHash: args.passwordHash,
      passwordSalt: args.passwordSalt,
      updatedAt: Date.now(),
      isActive: true,
    });
    return { _id: existing._id, email: existing.email };
  },
});

export const getUserByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    return await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", args.email.toLowerCase().trim()))
      .first();
  },
});

/**
 * Sign in with Apple: resolve or create a user by Apple's stable `sub`.
 * Called by api/auth-apple after the identity token is cryptographically
 * verified. Purely additive — only touches the users table.
 * - Repeat sign-in: found by `by_apple_sub` → touch + return.
 * - First sign-in with a known email: link the sub onto that account.
 * - First sign-in, new email: create the account.
 * Returns null when the account is unknown AND Apple sent no email claim.
 */
export const upsertAppleUser = internalMutation({
  args: {
    sub: v.string(),
    email: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any) => {
    const sub = String(args.sub || "").trim();
    if (!sub) return null;

    const bySub = await ctx.db
      .query("users")
      .withIndex("by_apple_sub", (q: any) => q.eq("appleSub", sub))
      .first();
    if (bySub) {
      await ctx.db.patch(bySub._id, { updatedAt: Date.now(), isActive: true });
      return await ctx.db.get(bySub._id);
    }

    const email = String(args.email || "").toLowerCase().trim();
    if (!email) return null;

    const byEmail = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", email))
      .first();
    if (byEmail) {
      await ctx.db.patch(byEmail._id, { appleSub: sub, updatedAt: Date.now(), isActive: true });
      return await ctx.db.get(byEmail._id);
    }

    const id = await ctx.db.insert("users", {
      email,
      appleSub: sub,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isActive: true,
    });
    return await ctx.db.get(id);
  },
});
