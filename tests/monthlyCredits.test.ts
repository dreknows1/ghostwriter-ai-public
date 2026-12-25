import { beforeEach, describe, expect, it } from "vitest";
import { makeFunctionReference } from "convex/server";
import { createFakeConvex } from "./helpers/fakeConvex";
import { NURTURE_EMAILS } from "../convex/nurtureEmails";

const MEMBER = "member@example.com";
let convex: ReturnType<typeof createFakeConvex>;
const call = (fn: string, args: any) => convex.run(makeFunctionReference(fn), args);
const lastMonth = () => new Date(Date.now() - 40 * 86_400_000).toISOString();

beforeEach(async () => {
  convex = createFakeConvex();
  await call("app:upsertSkoolMembers", { dryRun: false, rows: [{ email: MEMBER }] });
});

describe("everyone gets 25 free credits a month, community members included", () => {
  it.each([[MEMBER, "skool"], ["public@example.com", "public"]])("%s starts with 25", async (email, tier) => {
    await call("app:getCreditsByEmail", { email });
    expect(convex.profile(email)).toMatchObject({ credits: 25, tier });
  });

  it("a member whose first visit is a purchase also starts with 25", async () => {
    await call("billing:applyStripeCheckoutCreditsByEmail", {
      eventId: "e1", sessionId: "s1", userEmail: MEMBER, credits: 100, item: "pack_100", pkgId: "pack_100", amountCents: 799,
    });
    expect(convex.profile(MEMBER)).toMatchObject({ credits: 25, packCredits: 100, tier: "skool" });
  });

  it.each(["skool", "public"])("a %s account goes to 25 in a new month and keeps bought credits", async (tier) => {
    convex.addUser(MEMBER, { tier, credits: 90, packCredits: 250, lastResetDate: lastMonth() });
    await call("app:getCreditsByEmail", { email: MEMBER });
    expect(convex.profile(MEMBER)).toMatchObject({ credits: 25, packCredits: 250 });
  });

  it("signing in never refills a member, or takes credits away", async () => {
    for (const credits of [0, 3, 90]) {
      convex = createFakeConvex();
      convex.addUser(MEMBER, { tier: "skool", credits });
      await call("app:setProfileTier", { email: MEMBER, tier: "skool" });
      expect(convex.profile(MEMBER).credits).toBe(credits);
    }
  });

  it("joining the community adds no credits", async () => {
    convex.addUser(MEMBER, { tier: "public", credits: 4 });
    await call("app:getCreditsByEmail", { email: MEMBER });
    expect(convex.profile(MEMBER)).toMatchObject({ credits: 4, tier: "skool" });
  });

  it("importing the member list adds no credits", async () => {
    convex.addUser(MEMBER, { tier: "public", credits: 4 });
    const summary = await call("app:enforceSkoolTiersFromMembers", { dryRun: false });
    expect(summary).toMatchObject({ profilesUpgraded: 1 });
    expect(convex.profile(MEMBER)).toMatchObject({ credits: 4, tier: "skool" });
  });

  it("no automatic email promises 100 credits", () => {
    for (const e of NURTURE_EMAILS) expect(e.html + e.text + e.subject + e.preview).not.toMatch(/\b100\b/);
  });
});
