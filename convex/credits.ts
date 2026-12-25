import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { CREDITS_PUBLIC } from "./constants";

export const getCredits = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx: any, args: any) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q: any) => q.eq("userId", args.userId))
      .first();

    return profile?.credits ?? 0;
  },
});

export const spendCredits = internalMutation({
  args: {
    userId: v.id("users"),
    amount: v.number(),
    reason: v.string(),
    metadata: v.optional(v.any()),
  },
  handler: async (ctx: any, args: any) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q: any) => q.eq("userId", args.userId))
      .first();

    if (!profile) throw new Error("Profile not found");
    if (args.amount <= 0) throw new Error("Invalid amount");
    if (profile.credits < args.amount) throw new Error("Insufficient credits");

    const next = profile.credits - args.amount;

    await ctx.db.patch(profile._id, {
      credits: next,
      updatedAt: Date.now(),
    });

    await ctx.db.insert("creditLedger", {
      userId: args.userId,
      delta: -args.amount,
      reason: args.reason,
      metadata: args.metadata,
      createdAt: Date.now(),
    });

    return next;
  },
});

export const grantMonthlyCredits = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx: any, args: any) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q: any) => q.eq("userId", args.userId))
      .first();

    if (!profile) throw new Error("Profile not found");

    const now = new Date();
    const last = profile.lastResetDate ? new Date(profile.lastResetDate) : new Date(0);
    const shouldReset = now.getUTCFullYear() !== last.getUTCFullYear() || now.getUTCMonth() !== last.getUTCMonth();

    if (!shouldReset) return profile.credits;

    await ctx.db.patch(profile._id, {
      credits: CREDITS_PUBLIC,
      lastResetDate: now.toISOString(),
      updatedAt: Date.now(),
    });

    await ctx.db.insert("creditLedger", {
      userId: args.userId,
      delta: CREDITS_PUBLIC - (profile.credits || 0),
      reason: "monthly_reset",
      createdAt: Date.now(),
    });

    return CREDITS_PUBLIC;
  },
});
