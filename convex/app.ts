import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { CREDITS_PUBLIC, CREDITS_SKOOL, UNLIMITED_CREDITS, CREATE_AVATAR_COST, isOwnerEmail } from "./constants";
import {
  computeMonthlyReset,
  computeSpend,
  classifyGenerationKey,
  planGenerationRefund,
  planKeyedSpend,
  planAvatarCharge,
  isValidSpendAmount,
  spendableTotal,
} from "./creditLogic";
const REFERRAL_INVITER_CREDITS = 40;
const REFERRAL_INVITEE_CREDITS = 20;

function normalizeEmail(email: string) {
  return email.toLowerCase().trim();
}

async function findSkoolMemberByEmail(ctx: any, emailRaw: string) {
  const email = normalizeEmail(emailRaw);
  const exact = await ctx.db
    .query("skoolMembers")
    .withIndex("by_email", (q: any) => q.eq("email", email))
    .first();
  if (exact) return exact;

  const allMembers = await ctx.db.query("skoolMembers").collect();
  return allMembers.find((member: any) => normalizeEmail(member.email || "") === email) || null;
}

async function ensureUserAndProfile(ctx: any, emailRaw: string) {
  const email = normalizeEmail(emailRaw);
  let user = await ctx.db
    .query("users")
    .withIndex("by_email", (q: any) => q.eq("email", email))
    .first();

  if (!user) {
    const userId = await ctx.db.insert("users", {
      email,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isActive: true,
    });
    user = await ctx.db.get(userId);
  }
  if (!user) throw new Error("User not found");

  let profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q: any) => q.eq("userId", user._id))
    .first();

  if (!profile) {
    // Check if user is a Skool member by email whitelist
    const skoolMember = await findSkoolMemberByEmail(ctx, email);

    const isSkool = !!skoolMember;
    const tier = isSkool ? "skool" : "public";
    const credits = isSkool ? CREDITS_SKOOL : CREDITS_PUBLIC;

    const now = new Date().toISOString();
    const profileId = await ctx.db.insert("profiles", {
      userId: user._id,
      credits,
      lastResetDate: now,
      tier,
      updatedAt: Date.now(),
    });
    profile = await ctx.db.get(profileId);
  }
  if (profile) {
    const skoolMember = await findSkoolMemberByEmail(ctx, email);
    if (skoolMember && profile.tier !== "skool") {
      const upgradedCredits = Math.max(profile.credits || 0, CREDITS_SKOOL);
      await ctx.db.patch(profile._id, {
        tier: "skool",
        credits: upgradedCredits,
        updatedAt: Date.now(),
      });
      profile = await ctx.db.get(profile._id);
    }
  }
  if (!profile) throw new Error("Profile not found");

  return { user, profile, email };
}

async function getExistingUserAndProfile(ctx: any, emailRaw: string) {
  const email = normalizeEmail(emailRaw);
  const user = await ctx.db
    .query("users")
    .withIndex("by_email", (q: any) => q.eq("email", email))
    .first();
  if (!user) return { user: null, profile: null, email };
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q: any) => q.eq("userId", user._id))
    .first();
  return { user, profile: profile || null, email };
}

async function qualifyAndRewardReferral(ctx: any, referredUserId: any) {
  const referral = await ctx.db
    .query("referrals")
    .withIndex("by_referred", (q: any) => q.eq("referredUserId", referredUserId))
    .first();
  if (!referral || referral.status === "rewarded") return;

  const referrerProfile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q: any) => q.eq("userId", referral.referrerUserId))
    .first();
  const referredProfile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q: any) => q.eq("userId", referredUserId))
    .first();
  if (!referrerProfile || !referredProfile) return;

  await ctx.db.patch(referrerProfile._id, {
    credits: referrerProfile.credits + REFERRAL_INVITER_CREDITS,
    updatedAt: Date.now(),
  });
  await ctx.db.patch(referredProfile._id, {
    credits: referredProfile.credits + REFERRAL_INVITEE_CREDITS,
    updatedAt: Date.now(),
  });

  await ctx.db.insert("creditLedger", {
    userId: referral.referrerUserId,
    delta: REFERRAL_INVITER_CREDITS,
    reason: "referral_inviter_reward",
    metadata: { referralId: referral._id },
    createdAt: Date.now(),
  });
  await ctx.db.insert("creditLedger", {
    userId: referredUserId,
    delta: REFERRAL_INVITEE_CREDITS,
    reason: "referral_invitee_reward",
    metadata: { referralId: referral._id },
    createdAt: Date.now(),
  });

  await ctx.db.patch(referral._id, {
    status: "rewarded",
    qualifiedAt: Date.now(),
    rewardedAt: Date.now(),
  });
}

export const getUserProfileByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user, profile, email } = await getExistingUserAndProfile(ctx, args.email);
    if (!user || !profile) return null;
    return {
      id: user._id,
      user_email: email,
      credits: profile.credits,
      pack_credits: profile.packCredits ?? 0,
      credits_total: (profile.credits ?? 0) + (profile.packCredits ?? 0),
      display_name: profile.displayName,
      avatar_url: profile.avatarUrl,
      bio: profile.bio,
      preferred_vibe: profile.preferredVibe,
      preferred_art_style: profile.preferredArtStyle,
      last_reset_date: profile.lastResetDate,
      tier: profile.tier || "public",
      plan: profile.plan || "free",
      plan_expires_at: profile.planExpiresAt,
      plan_source: profile.planSource,
    };
  },
});

export const upsertUserProfileByEmail = internalMutation({
  // C2: `credits` and `last_reset_date` are NOT client-writable. Letting the
  // client set its own credit balance was free-unlimited-credits. Credits mutate
  // ONLY via the webhook / spend / monthly-reset paths. Profile edits are limited
  // to presentational fields.
  args: {
    email: v.string(),
    display_name: v.optional(v.string()),
    avatar_url: v.optional(v.string()),
    bio: v.optional(v.string()),
    preferred_vibe: v.optional(v.string()),
    preferred_art_style: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any) => {
    const { user, profile, email } = await ensureUserAndProfile(ctx, args.email);
    const now = Date.now();

    // ── Server-authoritative avatar-creation charge ────────────────────────────
    // The client no longer deducts for the avatar (that was client-trust). The
    // FIRST time a non-owner, non-member sets an avatar (empty→present) we charge
    // CREATE_AVATAR here. State-based idempotency: once an avatar is on file a
    // re-save never re-charges. Insufficient balance ⇒ persist the OTHER fields
    // but leave the avatar unset and flag the client to route to the paywall.
    const prevAvatar = typeof profile.avatarUrl === "string" ? profile.avatarUrl.trim() : "";
    const requestedAvatar = args.avatar_url ?? profile.avatarUrl;
    const nextAvatar = typeof requestedAvatar === "string" ? requestedAvatar.trim() : "";
    const avatarPlan = planAvatarCharge(
      { credits: profile.credits || 0, packCredits: profile.packCredits || 0 },
      CREATE_AVATAR_COST,
      {
        hadAvatar: !!prevAvatar,
        addingAvatar: !!nextAvatar,
        isOwner: isOwnerEmail(email),
        isSkool: String(profile.tier || "").toLowerCase() === "skool",
      }
    );

    const avatarUrlToPersist = avatarPlan.reject ? profile.avatarUrl : requestedAvatar;
    const patch: any = {
      displayName: args.display_name ?? profile.displayName,
      avatarUrl: avatarUrlToPersist,
      bio: args.bio ?? profile.bio,
      preferredVibe: args.preferred_vibe ?? profile.preferredVibe,
      preferredArtStyle: args.preferred_art_style ?? profile.preferredArtStyle,
      updatedAt: now,
    };
    if (avatarPlan.charge && avatarPlan.decision) {
      patch.credits = avatarPlan.decision.credits;
      patch.packCredits = avatarPlan.decision.packCredits;
    }
    await ctx.db.patch(profile._id, patch);

    if (avatarPlan.charge && avatarPlan.decision) {
      await ctx.db.insert("creditLedger", {
        userId: profile.userId,
        delta: -avatarPlan.decision.spent,
        reason: "avatar_creation",
        createdAt: now,
      });
    }

    // Return the new MONTHLY bucket value (what getUserProfileByEmail reports as
    // `credits`) so the client wallet reconciles to the true post-charge balance.
    const creditsAfter =
      avatarPlan.charge && avatarPlan.decision ? avatarPlan.decision.credits : profile.credits;

    const packCreditsAfter =
      avatarPlan.charge && avatarPlan.decision ? avatarPlan.decision.packCredits : profile.packCredits ?? 0;

    return {
      id: user._id,
      email,
      credits: creditsAfter,
      pack_credits: packCreditsAfter,
      credits_total: (creditsAfter ?? 0) + packCreditsAfter,
      avatarCharged: avatarPlan.charge,
      avatarRejected: avatarPlan.reject,
      ...(avatarPlan.reject ? { code: "insufficient_credits" } : {}),
    };
  },
});

export const setProfileTier = internalMutation({
  args: { email: v.string(), tier: v.string() },
  handler: async (ctx: any, args: any) => {
    const { profile } = await ensureUserAndProfile(ctx, args.email);
    const isSkool = args.tier === "skool";
    const credits = isSkool ? CREDITS_SKOOL : CREDITS_PUBLIC;

    await ctx.db.patch(profile._id, {
      tier: args.tier,
      credits: Math.max(profile.credits, credits),
      updatedAt: Date.now(),
    });

    return { tier: args.tier, credits: Math.max(profile.credits, credits) };
  },
});

export const isSkoolMemberByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const email = normalizeEmail(args.email);
    const skoolMember = await findSkoolMemberByEmail(ctx, email);
    return Boolean(skoolMember);
  },
});

export const enforceSkoolTiersFromMembers = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx: any, args: any) => {
    const dryRun = args.dryRun !== false;
    const summary = {
      dryRun,
      membersSeen: 0,
      usersMatched: 0,
      profilesUpgraded: 0,
      creditsRaised: 0,
      missingUsers: 0,
    };

    const members = await ctx.db.query("skoolMembers").collect();
    summary.membersSeen = members.length;

    for (const member of members) {
      const email = normalizeEmail(member.email || "");
      if (!email) continue;

      const user = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .first();
      if (!user) {
        summary.missingUsers += 1;
        continue;
      }
      summary.usersMatched += 1;

      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q: any) => q.eq("userId", user._id))
        .first();
      if (!profile) continue;

      const targetCredits = Math.max(profile.credits || 0, CREDITS_SKOOL);
      const needsTier = profile.tier !== "skool";
      const needsCredits = targetCredits !== profile.credits;
      if (!needsTier && !needsCredits) continue;

      if (!dryRun) {
        await ctx.db.patch(profile._id, {
          tier: "skool",
          credits: targetCredits,
          updatedAt: Date.now(),
        });
      }

      summary.profilesUpgraded += 1;
      summary.creditsRaised += Math.max(0, targetCredits - (profile.credits || 0));
    }

    return summary;
  },
});

export const upsertSkoolMembers = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    rows: v.array(
      v.object({
        email: v.string(),
        firstName: v.optional(v.string()),
        lastName: v.optional(v.string()),
        joinedDate: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx: any, args: any) => {
    const dryRun = args.dryRun !== false;
    const summary = {
      dryRun,
      rowsSeen: 0,
      inserted: 0,
      updated: 0,
      skippedNoEmail: 0,
    };

    for (const row of args.rows || []) {
      summary.rowsSeen += 1;
      const email = normalizeEmail(row.email || "");
      if (!email) {
        summary.skippedNoEmail += 1;
        continue;
      }

      const existing = await findSkoolMemberByEmail(ctx, email);
      if (existing) {
        if (!dryRun) {
          await ctx.db.patch(existing._id, {
            email,
            firstName: row.firstName || existing.firstName,
            lastName: row.lastName || existing.lastName,
            joinedDate: row.joinedDate || existing.joinedDate,
          });
        }
        summary.updated += 1;
      } else {
        if (!dryRun) {
          await ctx.db.insert("skoolMembers", {
            email,
            firstName: row.firstName,
            lastName: row.lastName,
            joinedDate: row.joinedDate,
          });
        }
        summary.inserted += 1;
      }
    }

    return summary;
  },
});

export const auditSkoolTierMismatches = internalMutation({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx: any, args: any) => {
    const limit = Math.max(1, Math.min(args.limit ?? 200, 1000));
    const members = await ctx.db.query("skoolMembers").collect();
    const users = await ctx.db.query("users").collect();

    const memberEmailSet = new Set(
      members.map((m: any) => normalizeEmail(m.email || "")).filter((email: string) => !!email)
    );
    const userEntries: Array<[string, any]> = users
      .map((u: any) => [normalizeEmail(u.email || ""), u] as [string, any])
      .filter((entry: [string, any]) => Boolean(entry[0]));
    const userByEmail = new Map<string, any>(userEntries);

    const shouldBeSkoolButMissingUser: string[] = [];
    const shouldBeSkoolButPublic: string[] = [];
    const shouldBeSkoolButNoProfile: string[] = [];

    for (const email of Array.from(memberEmailSet) as string[]) {
      const user = userByEmail.get(email);
      if (!user) {
        shouldBeSkoolButMissingUser.push(email);
        continue;
      }
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q: any) => q.eq("userId", user._id))
        .first();
      if (!profile) {
        shouldBeSkoolButNoProfile.push(email);
        continue;
      }
      if (profile.tier !== "skool" || (profile.credits || 0) < CREDITS_SKOOL) {
        shouldBeSkoolButPublic.push(email);
      }
    }

    return {
      membersCount: memberEmailSet.size,
      usersCount: users.length,
      mismatches: {
        shouldBeSkoolButMissingUserCount: shouldBeSkoolButMissingUser.length,
        shouldBeSkoolButNoProfileCount: shouldBeSkoolButNoProfile.length,
        shouldBeSkoolButPublicCount: shouldBeSkoolButPublic.length,
      },
      samples: {
        shouldBeSkoolButMissingUser: shouldBeSkoolButMissingUser.slice(0, limit),
        shouldBeSkoolButNoProfile: shouldBeSkoolButNoProfile.slice(0, limit),
        shouldBeSkoolButPublic: shouldBeSkoolButPublic.slice(0, limit),
      },
    };
  },
});

/**
 * Returns total spendable credits (monthly bucket + packCredits) as a plain
 * number — the shape existing callers (services/creditService.ts →
 * getUserCredits → App.tsx) depend on. Applies the calendar reset first:
 * active-Pro subscribers are skipped so a UTC month rollover never clobbers
 * their bucket, and packCredits are never touched by the reset.
 */
export const getCreditsByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { profile } = await ensureUserAndProfile(ctx, args.email);
    // Owner accounts: unlimited credits, pinned and never reset down.
    if (isOwnerEmail(args.email)) {
      if (profile.credits !== UNLIMITED_CREDITS) {
        await ctx.db.patch(profile._id, { credits: UNLIMITED_CREDITS, updatedAt: Date.now() });
      }
      return UNLIMITED_CREDITS;
    }
    const now = Date.now();
    const decision = computeMonthlyReset(
      {
        credits: profile.credits,
        packCredits: profile.packCredits,
        plan: profile.plan,
        planExpiresAt: profile.planExpiresAt,
        tier: profile.tier,
        lastResetDate: profile.lastResetDate,
      },
      now
    );

    const packCredits = profile.packCredits ?? 0;

    if (decision.reset) {
      await ctx.db.patch(profile._id, {
        credits: decision.credits,
        lastResetDate: decision.lastResetDate,
        updatedAt: now,
      });
      await ctx.db.insert("creditLedger", {
        userId: profile.userId,
        delta: decision.credits - (profile.credits || 0),
        reason: "monthly_reset",
        createdAt: now,
      });
      return decision.credits + packCredits;
    }
    return (profile.credits || 0) + packCredits;
  },
});

/**
 * Spends `amount` credits from the monthly bucket first, then packCredits.
 * Returns the new total spendable balance (number) for backward compatibility.
 */
export const spendCreditsByEmail = internalMutation({
  args: { email: v.string(), amount: v.number(), reason: v.string() },
  handler: async (ctx: any, args: any) => {
    // Owner accounts: spends are no-ops — unlimited credits, never charged.
    if (isOwnerEmail(args.email)) return UNLIMITED_CREDITS;
    const { profile } = await ensureUserAndProfile(ctx, args.email);
    // Reject a malformed amount (<= 0, non-integer, NaN, Infinity). A client can
    // reach this mutation via /api/db, so a negative could otherwise attempt to
    // inflate the balance and NaN would corrupt it. No-op: deduct nothing, write
    // no ledger row, and return the true spendable total unchanged.
    if (!isValidSpendAmount(args.amount)) {
      return spendableTotal({ credits: profile.credits || 0, packCredits: profile.packCredits || 0 });
    }
    const decision = computeSpend(profile.credits || 0, profile.packCredits || 0, args.amount);
    await ctx.db.patch(profile._id, {
      credits: decision.credits,
      packCredits: decision.packCredits,
      updatedAt: Date.now(),
    });
    await ctx.db.insert("creditLedger", {
      userId: profile.userId,
      delta: -decision.spent,
      reason: args.reason,
      createdAt: Date.now(),
    });
    return decision.total;
  },
});

/**
 * Server-authoritative spend: REJECTS when the balance can't cover `amount`
 * (returns `{ ok: false }` and deducts nothing) instead of clamping. This is the
 * primitive the generation path (/api/ai) calls so credits are enforced
 * server-side rather than trusting the client. Distinct from
 * `spendCreditsByEmail` (which clamps and returns a number) to preserve that
 * function's existing contract.
 *
 * Idempotent on `idempotencyKey`: a `spentKeys` row (status "spent") means this
 * generation was already charged — a retried/dropped SSE stream or the
 * stream→classic fallback (two POSTs, one generation) proceeds without
 * double-charging. A key covers one retry of the SAME paid request and nothing
 * else (classifyGenerationKey); anything beyond that returns `key_rejected`.
 */
export const spendCreditsStrictByEmail = internalMutation({
  args: {
    email: v.string(),
    amount: v.number(),
    reason: v.string(),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any) => {
    const isOwner = isOwnerEmail(args.email);
    const { profile } = await ensureUserAndProfile(ctx, args.email);
    const key = typeof args.idempotencyKey === "string" ? args.idempotencyKey.trim() : "";

    const existingKey = key
      ? await ctx.db.query("spentKeys").withIndex("by_key", (q: any) => q.eq("key", key)).first()
      : null;
    const keyState = classifyGenerationKey(
      existingKey,
      { userId: profile.userId, amount: args.amount, action: args.reason },
      Date.now()
    );

    const plan = planKeyedSpend(
      {
        credits: profile.credits || 0,
        packCredits: profile.packCredits || 0,
        plan: profile.plan,
        planExpiresAt: profile.planExpiresAt,
        planSource: profile.planSource,
        tier: profile.tier,
      },
      args.amount,
      { keySeen: keyState === "retry", keyRejected: keyState === "rejected", isOwner }
    );

    if (!plan.proceed) {
      return { ok: false, charged: false, reason: plan.reason, available: plan.available, total: plan.available };
    }
    if (!plan.charged) {
      // Owner or an already-charged key: allow generation, deduct nothing. Count
      // the retry so the key can't be used again and again.
      if (!isOwner && existingKey) {
        await ctx.db.patch(existingKey._id, { attempts: (existingKey.attempts ?? 1) + 1 });
      }
      return {
        ok: true,
        charged: false,
        reason: plan.reason,
        total: isOwner ? UNLIMITED_CREDITS : plan.available,
      };
    }

    const decision = plan.decision!;
    const now = Date.now();
    await ctx.db.patch(profile._id, {
      credits: decision.credits,
      packCredits: decision.packCredits,
      updatedAt: now,
    });
    await ctx.db.insert("creditLedger", {
      userId: profile.userId,
      delta: -decision.spent,
      reason: args.reason,
      ...(key ? { metadata: { idempotencyKey: key } } : {}),
      createdAt: now,
    });
    if (key) {
      const charge = {
        amount: decision.spent,
        packAmount: Math.max(0, (profile.packCredits || 0) - decision.packCredits),
        action: args.reason,
        status: "spent",
        attempts: 1,
        failures: 0,
      };
      if (existingKey) {
        // A previously-refunded key being re-charged (failed attempt retried
        // with the same key) — flip it back to "spent".
        await ctx.db.patch(existingKey._id, { ...charge, updatedAt: now });
      } else {
        await ctx.db.insert("spentKeys", {
          key,
          userId: profile.userId,
          ...charge,
          createdAt: now,
        });
      }
    }
    return {
      ok: true,
      charged: true,
      spent: decision.spent,
      credits: decision.credits,
      packCredits: decision.packCredits,
      total: decision.total,
    };
  },
});

/**
 * Records a failed generation on a charged key and reverses the charge once every
 * request it covered has failed (see planGenerationRefund). Call it once per
 * failed request, whether that request was charged or was a free retry. Refunds
 * only the caller's own `spentKeys` row in "spent" status (flipping it to
 * "refunded"); an unknown, foreign or already-refunded key is a safe no-op.
 */
export const refundGenerationByKey = internalMutation({
  args: { email: v.string(), idempotencyKey: v.string(), reason: v.optional(v.string()) },
  handler: async (ctx: any, args: any) => {
    if (isOwnerEmail(args.email)) return { ok: true, refunded: 0 };
    const key = typeof args.idempotencyKey === "string" ? args.idempotencyKey.trim() : "";
    if (!key) return { ok: false, refunded: 0 };

    const row = await ctx.db.query("spentKeys").withIndex("by_key", (q: any) => q.eq("key", key)).first();
    if (!row || row.status !== "spent") return { ok: true, refunded: 0 };

    const { profile } = await ensureUserAndProfile(ctx, args.email);
    if (row.userId !== profile.userId) return { ok: true, refunded: 0 };

    const plan = planGenerationRefund(row);
    if (!plan.refund) {
      // Another request on this charge may still deliver the song.
      await ctx.db.patch(row._id, { failures: plan.failures });
      return { ok: true, refunded: 0 };
    }

    const now = Date.now();
    await ctx.db.patch(profile._id, {
      credits: (profile.credits || 0) + plan.credits,
      packCredits: (profile.packCredits || 0) + plan.packCredits,
      updatedAt: now,
    });
    await ctx.db.insert("creditLedger", {
      userId: profile.userId,
      delta: row.amount,
      reason: args.reason || "generation_refund",
      metadata: { idempotencyKey: key },
      createdAt: now,
    });
    await ctx.db.patch(row._id, { status: "refunded", failures: plan.failures, updatedAt: now });
    return { ok: true, refunded: row.amount };
  },
});

export const getSongsByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user, email } = await getExistingUserAndProfile(ctx, args.email);
    if (!user) return [];
    const rows = await ctx.db
      .query("savedSongs")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .collect();
    return rows
      .sort((a: any, b: any) => b.createdAt - a.createdAt)
      .map((s: any) => ({
        id: s._id,
        user_email: email,
        title: s.title,
        suno_prompt: s.sunoPrompt,
        lyrics: s.lyrics,
        album_art: s.albumArt,
        social_pack: s.socialPack,
        created_at: new Date(s.createdAt).toISOString(),
      }));
  },
});

export const getSongCountByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await getExistingUserAndProfile(ctx, args.email);
    if (!user) return 0;
    const rows = await ctx.db
      .query("savedSongs")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .collect();
    return rows.length;
  },
});

export const saveSongByEmail = internalMutation({
  args: {
    email: v.string(),
    title: v.string(),
    sunoPrompt: v.string(),
    lyrics: v.string(),
    albumArt: v.optional(v.string()),
    socialPack: v.optional(v.any()),
    existingId: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any) => {
    const { user, email } = await ensureUserAndProfile(ctx, args.email);
    const now = Date.now();

    if (args.existingId) {
      // Object-level authz: only overwrite a song the acting user owns.
      const existingSong = await ctx.db.get(args.existingId as any);
      if (!existingSong || existingSong.userId !== user._id) {
        throw new Error("Not authorized to edit this song");
      }
      await ctx.db.patch(args.existingId as any, {
        title: args.title,
        sunoPrompt: args.sunoPrompt,
        lyrics: args.lyrics,
        albumArt: args.albumArt,
        socialPack: args.socialPack,
        updatedAt: now,
      });
      await qualifyAndRewardReferral(ctx, user._id);
      return { id: args.existingId, user_email: email };
    }

    const id = await ctx.db.insert("savedSongs", {
      userId: user._id,
      title: args.title,
      sunoPrompt: args.sunoPrompt,
      lyrics: args.lyrics,
      albumArt: args.albumArt,
      socialPack: args.socialPack,
      createdAt: now,
      updatedAt: now,
    });
    await qualifyAndRewardReferral(ctx, user._id);
    return { id, user_email: email };
  },
});

export const deleteSongById = internalMutation({
  // `email` is forced to the session token's email by the API proxy; deletion is
  // scoped to a song the acting user owns (closes the id-based IDOR in C1).
  args: { songId: v.string(), email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await getExistingUserAndProfile(ctx, args.email);
    const song = await ctx.db.get(args.songId as any);
    if (!song) return { ok: true }; // already gone — idempotent
    if (!user || song.userId !== user._id) {
      throw new Error("Not authorized to delete this song");
    }
    await ctx.db.delete(args.songId as any);
    return { ok: true };
  },
});

export const deleteAllSongsByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await ensureUserAndProfile(ctx, args.email);
    const rows = await ctx.db
      .query("savedSongs")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
    return { ok: true };
  },
});

export const getTransactionsByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await getExistingUserAndProfile(ctx, args.email);
    if (!user) return [];
    const rows = await ctx.db
      .query("transactions")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .collect();
    return rows
      .sort((a: any, b: any) => b.createdAt - a.createdAt)
      .map((t: any) => ({
        id: t._id,
        date: new Date(t.createdAt).toISOString(),
        item: t.item,
        amount: t.amountCents / 100,
        credits: t.creditsGranted,
        status: t.status,
      }));
  },
});

export const deleteAccountByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const email = normalizeEmail(args.email);
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", email))
      .first();
    if (!user) return { ok: true };

    const songs = await ctx.db.query("savedSongs").withIndex("by_user", (q: any) => q.eq("userId", user._id)).collect();
    for (const s of songs) await ctx.db.delete(s._id);
    const profile = await ctx.db.query("profiles").withIndex("by_user", (q: any) => q.eq("userId", user._id)).first();
    if (profile) await ctx.db.delete(profile._id);
    const txs = await ctx.db.query("transactions").withIndex("by_user", (q: any) => q.eq("userId", user._id)).collect();
    for (const t of txs) await ctx.db.delete(t._id);
    const ledger = await ctx.db.query("creditLedger").withIndex("by_user", (q: any) => q.eq("userId", user._id)).collect();
    for (const l of ledger) await ctx.db.delete(l._id);
    const code = await ctx.db.query("referralCodes").withIndex("by_user", (q: any) => q.eq("userId", user._id)).first();
    if (code) await ctx.db.delete(code._id);
    await ctx.db.delete(user._id);
    return { ok: true };
  },
});

export const getOrCreateReferralCodeByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await ensureUserAndProfile(ctx, args.email);
    const existing = await ctx.db
      .query("referralCodes")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .first();
    if (existing) return { code: existing.code };

    const code = user._id.slice(-6).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();
    await ctx.db.insert("referralCodes", {
      userId: user._id,
      code,
      isActive: true,
      createdAt: Date.now(),
    });
    return { code };
  },
});

export const claimReferralCodeByEmail = internalMutation({
  args: { email: v.string(), code: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await ensureUserAndProfile(ctx, args.email);
    const found = await ctx.db
      .query("referralCodes")
      .withIndex("by_code", (q: any) => q.eq("code", args.code.trim().toUpperCase()))
      .first();
    if (!found) throw new Error("Invalid referral code");
    if (String(found.userId) === String(user._id)) throw new Error("Cannot use your own code");

    const existing = await ctx.db
      .query("referrals")
      .withIndex("by_referred", (q: any) => q.eq("referredUserId", user._id))
      .first();
    if (existing) return { status: existing.status };

    await ctx.db.insert("referrals", {
      referrerUserId: found.userId,
      referredUserId: user._id,
      code: args.code.trim().toUpperCase(),
      status: "pending",
      createdAt: Date.now(),
    });
    return { status: "pending" };
  },
});

export const getReferralSummaryByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx: any, args: any) => {
    const { user } = await getExistingUserAndProfile(ctx, args.email);
    if (!user) {
      return {
        code: null,
        invitedCount: 0,
        rewardedCount: 0,
        earnedCredits: 0,
      };
    }
    const code = await ctx.db.query("referralCodes").withIndex("by_user", (q: any) => q.eq("userId", user._id)).first();
    const invited = await ctx.db.query("referrals").withIndex("by_referrer", (q: any) => q.eq("referrerUserId", user._id)).collect();
    const earned = invited.filter((r: any) => r.status === "rewarded").length * REFERRAL_INVITER_CREDITS;
    return {
      code: code?.code || null,
      invitedCount: invited.length,
      rewardedCount: invited.filter((r: any) => r.status === "rewarded").length,
      earnedCredits: earned,
    };
  },
});

export const relinkSongsByEmailAliases = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    mappings: v.array(
      v.object({
        primaryEmail: v.string(),
        aliasEmails: v.array(v.string()),
      })
    ),
  },
  handler: async (ctx: any, args: any) => {
    const dryRun = args.dryRun !== false;
    const summary = {
      dryRun,
      mappingsProcessed: 0,
      primaryUsersResolved: 0,
      aliasUsersResolved: 0,
      songsRelinked: 0,
      aliasesNotFound: 0,
      details: [] as Array<{
        primaryEmail: string;
        movedSongs: number;
        aliasesFound: number;
        aliasesNotFound: string[];
      }>,
    };

    for (const item of args.mappings || []) {
      const primaryEmail = normalizeEmail(item.primaryEmail || "");
      if (!primaryEmail) continue;
      summary.mappingsProcessed += 1;

      const { user: primaryUser } = await ensureUserAndProfile(ctx, primaryEmail);
      summary.primaryUsersResolved += 1;

      const aliasSet = new Set<string>();
      for (const raw of item.aliasEmails || []) {
        const email = normalizeEmail(raw || "");
        if (email) aliasSet.add(email);
      }
      aliasSet.delete(primaryEmail);

      let movedForPrimary = 0;
      let aliasesFound = 0;
      const aliasesNotFound: string[] = [];

      for (const aliasEmail of aliasSet) {
        const aliasUser = await ctx.db
          .query("users")
          .withIndex("by_email", (q: any) => q.eq("email", aliasEmail))
          .first();

        if (!aliasUser) {
          summary.aliasesNotFound += 1;
          aliasesNotFound.push(aliasEmail);
          continue;
        }

        aliasesFound += 1;
        summary.aliasUsersResolved += 1;
        if (String(aliasUser._id) === String(primaryUser._id)) continue;

        const songs = await ctx.db
          .query("savedSongs")
          .withIndex("by_user", (q: any) => q.eq("userId", aliasUser._id))
          .collect();

        if (!dryRun) {
          const now = Date.now();
          for (const song of songs) {
            await ctx.db.patch(song._id, {
              userId: primaryUser._id,
              updatedAt: now,
            });
          }
        }

        movedForPrimary += songs.length;
        summary.songsRelinked += songs.length;
      }

      summary.details.push({
        primaryEmail,
        movedSongs: movedForPrimary,
        aliasesFound,
        aliasesNotFound,
      });
    }

    return summary;
  },
});

export const backfillSupabaseData = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    songs: v.optional(
      v.array(
        v.object({
          email: v.string(),
          title: v.string(),
          sunoPrompt: v.string(),
          lyrics: v.string(),
          albumArt: v.optional(v.string()),
          socialPack: v.optional(v.any()),
          createdAt: v.optional(v.number()),
          updatedAt: v.optional(v.number()),
        })
      )
    ),
    transactions: v.optional(
      v.array(
        v.object({
          email: v.string(),
          stripeSessionId: v.string(),
          item: v.string(),
          amountCents: v.number(),
          creditsGranted: v.number(),
          status: v.optional(v.string()),
          createdAt: v.optional(v.number()),
        })
      )
    ),
    applyCreditAdjustments: v.optional(v.boolean()),
  },
  handler: async (ctx: any, args: any) => {
    const dryRun = args.dryRun !== false;
    const applyCreditAdjustments = args.applyCreditAdjustments !== false;
    const songs = Array.isArray(args.songs) ? args.songs : [];
    const transactions = Array.isArray(args.transactions) ? args.transactions : [];

    const summary = {
      dryRun,
      songsSeen: songs.length,
      songsInserted: 0,
      songsSkippedDuplicate: 0,
      songsMissingEmail: 0,
      transactionsSeen: transactions.length,
      transactionsInserted: 0,
      transactionsSkippedDuplicate: 0,
      creditsAdjustedUsers: 0,
      creditsTotalDelta: 0,
      usersTouched: 0,
      warnings: [] as string[],
    };

    const touchedUsers = new Set<string>();
    const creditDeltaByEmail = new Map<string, number>();

    for (const row of songs) {
      const email = normalizeEmail(row.email || "");
      if (!email) {
        summary.songsMissingEmail += 1;
        continue;
      }

      const { user } = await ensureUserAndProfile(ctx, email);
      touchedUsers.add(String(user._id));
      const createdAt = row.createdAt || Date.now();
      const updatedAt = row.updatedAt || createdAt;

      const existingSongs = await ctx.db
        .query("savedSongs")
        .withIndex("by_user", (q: any) => q.eq("userId", user._id))
        .collect();

      const duplicate = existingSongs.find((s: any) => {
        if (s.title !== row.title) return false;
        if (s.sunoPrompt !== row.sunoPrompt) return false;
        if (s.lyrics !== row.lyrics) return false;
        return true;
      });

      if (duplicate) {
        summary.songsSkippedDuplicate += 1;
        continue;
      }

      if (!dryRun) {
        await ctx.db.insert("savedSongs", {
          userId: user._id,
          title: row.title,
          sunoPrompt: row.sunoPrompt,
          lyrics: row.lyrics,
          albumArt: row.albumArt,
          socialPack: row.socialPack,
          createdAt,
          updatedAt,
        });
      }
      summary.songsInserted += 1;
    }

    for (const tx of transactions) {
      const email = normalizeEmail(tx.email || "");
      if (!email) {
        summary.warnings.push(`Transaction missing email for session ${tx.stripeSessionId}`);
        continue;
      }
      if (!tx.stripeSessionId) {
        summary.warnings.push(`Transaction missing stripeSessionId for ${email}`);
        continue;
      }

      const { user } = await ensureUserAndProfile(ctx, email);
      touchedUsers.add(String(user._id));

      const existing = await ctx.db
        .query("transactions")
        .withIndex("by_session", (q: any) => q.eq("stripeSessionId", tx.stripeSessionId))
        .first();

      if (existing) {
        summary.transactionsSkippedDuplicate += 1;
        continue;
      }

      if (!dryRun) {
        await ctx.db.insert("transactions", {
          userId: user._id,
          stripeSessionId: tx.stripeSessionId,
          item: tx.item || "Legacy Purchase",
          amountCents: tx.amountCents || 0,
          creditsGranted: tx.creditsGranted || 0,
          status: tx.status || "completed",
          createdAt: tx.createdAt || Date.now(),
        });
      }
      summary.transactionsInserted += 1;

      const shouldAdjust = (tx.status || "completed") === "completed" && applyCreditAdjustments && (tx.creditsGranted || 0) > 0;
      if (shouldAdjust) {
        creditDeltaByEmail.set(email, (creditDeltaByEmail.get(email) || 0) + (tx.creditsGranted || 0));
      }
    }

    for (const [email, delta] of creditDeltaByEmail.entries()) {
      if (delta <= 0) continue;
      const { profile } = await ensureUserAndProfile(ctx, email);
      if (!profile) {
        summary.warnings.push(`Missing profile for ${email} while applying credit delta ${delta}`);
        continue;
      }

      if (!dryRun) {
        await ctx.db.patch(profile._id, {
          credits: profile.credits + delta,
          updatedAt: Date.now(),
        });
        await ctx.db.insert("creditLedger", {
          userId: profile.userId,
          delta,
          reason: "legacy_migration_backfill",
          metadata: { source: "supabase", type: "transactions_backfill" },
          createdAt: Date.now(),
        });
      }
      summary.creditsAdjustedUsers += 1;
      summary.creditsTotalDelta += delta;
    }

    summary.usersTouched = touchedUsers.size;
    return summary;
  },
});
