import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";

const h = vi.hoisted(() => ({ convex: null as any, event: null as any, session: null as any, subscription: null as any }));

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query(ref: any, args: any) { return h.convex.run(ref, args); }
    mutation(ref: any, args: any) { return h.convex.run(ref, args); }
  },
}));
vi.mock("stripe", () => ({
  default: class {
    webhooks = { constructEvent: () => h.event };
    checkout = { sessions: { retrieve: async () => h.session } };
    subscriptions = {
      retrieve: async () => {
        if (!h.subscription) throw new Error("stripe down");
        return h.subscription;
      },
    };
  },
}));

import webhook from "../api/stripe-webhook";
import checkoutComplete from "../api/checkout-complete";

const ALICE = "alice@example.com";
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 20);
const secs = (ms: number) => Math.floor(ms / 1000);

const packSession = (id = "cs_pack", metadata: any = { pkgId: "pack_250" }) => ({
  id, mode: "payment", status: "complete", payment_status: "paid", amount_total: 1499, subscription: null,
  metadata: { userEmail: ALICE, credits: "250", productName: "Credit Pack (250 Credits)", ...metadata },
});
const proSession = (metadata: any = { pkgId: "pro_monthly" }) => ({
  id: "cs_pro", mode: "subscription", status: "complete", payment_status: "paid", amount_total: 2499, subscription: "sub_1",
  metadata: { userEmail: ALICE, credits: "500", productName: "Pro Monthly (500 Credits)", ...metadata },
});

async function sendWebhook(type: string, object: any, id = `evt_${type}_${object.id}`) {
  h.event = { id, type, data: { object } };
  const res = makeRes();
  await webhook({ method: "POST", headers: { "stripe-signature": "sig" }, body: "{}" } as any, res);
  return res;
}
async function returnFromCheckout(session: any) {
  h.session = session;
  const res = makeRes();
  await checkoutComplete({ method: "POST", headers: {}, body: { sessionId: session.id } } as any, res);
  return res;
}
const readBalance = async () => h.convex.run((await import("convex/server")).makeFunctionReference("app:getCreditsByEmail"), { email: ALICE });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  h.convex = createFakeConvex();
  h.convex.addUser(ALICE);
  h.subscription = { id: "sub_1", current_period_end: secs(NOW + 31 * DAY), metadata: { userEmail: ALICE, credits: "500", pkgId: "pro_monthly" } };
  Object.assign(process.env, { STRIPE_SECRET_KEY: "x", STRIPE_WEBHOOK_SECRET: "x", CONVEX_URL: "https://x.convex.cloud", CONVEX_ADMIN_KEY: "x" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

describe("credit packs bought on the web are permanent", () => {
  it.each([
    ["Stripe's notice", () => sendWebhook("checkout.session.completed", packSession())],
    ["the return page", () => returnFromCheckout(packSession())],
  ])("via %s, and survive the month change", async (_name, buy) => {
    expect((await buy()).statusCode).toBe(200);
    expect(h.convex.profile(ALICE)).toMatchObject({ credits: 25, packCredits: 250 });
    vi.setSystemTime(NOW + 20 * DAY); // January
    expect(await readBalance()).toBe(275);
  });

  it("is added once when both arrive", async () => {
    await returnFromCheckout(packSession());
    await sendWebhook("checkout.session.completed", packSession());
    expect(h.convex.profile(ALICE).packCredits).toBe(250);
  });

  it("an unrecognized package is still permanent", async () => {
    await sendWebhook("checkout.session.completed", packSession("cs_old", { pkgId: undefined, credits: "120" }));
    expect(h.convex.profile(ALICE)).toMatchObject({ credits: 25, packCredits: 120 });
  });
});

describe("web subscribers are Pro", () => {
  it.each([["with", { pkgId: "pro_monthly" }], ["without", { pkgId: undefined }]])(
    "checkout %s a package id marks Pro until the paid-through date",
    async (_name, metadata) => {
      await sendWebhook("checkout.session.completed", proSession(metadata));
      expect(h.convex.profile(ALICE)).toMatchObject({
        credits: 500, packCredits: 0, plan: "pro", planSource: "stripe",
        planExpiresAt: secs(NOW + 31 * DAY) * 1000,
      });
      vi.setSystemTime(NOW + 20 * DAY); // January, still inside the paid month
      expect(await readBalance()).toBe(500);
    }
  );

  it("still credits the customer when Stripe can't return the subscription", async () => {
    h.subscription = null;
    expect((await sendWebhook("checkout.session.completed", proSession())).statusCode).toBe(200);
    expect(h.convex.profile(ALICE)).toMatchObject({ credits: 500, plan: "pro", planExpiresAt: NOW + 31 * DAY });
  });

  it("a renewal refills to 500, extends the plan, and leaves packs alone", async () => {
    await sendWebhook("checkout.session.completed", proSession());
    await sendWebhook("checkout.session.completed", packSession());
    h.convex.profile(ALICE).credits = 40;
    vi.setSystemTime(NOW + 31 * DAY);
    h.subscription.current_period_end = secs(NOW + 62 * DAY);
    const invoice = { id: "in_2", billing_reason: "subscription_cycle", subscription: "sub_1", amount_paid: 2499 };
    await sendWebhook("invoice.paid", invoice);
    await sendWebhook("invoice.paid", invoice, "evt_redelivered");
    expect(h.convex.profile(ALICE)).toMatchObject({ credits: 500, packCredits: 250, planExpiresAt: secs(NOW + 62 * DAY) * 1000 });
  });

  it("a renewal never takes away credits already in the monthly bucket", async () => {
    h.convex.profile(ALICE).credits = 725;
    await sendWebhook("invoice.paid", { id: "in_3", billing_reason: "subscription_cycle", subscription: "sub_1", amount_paid: 2499 });
    expect(h.convex.profile(ALICE).credits).toBe(725);
  });

  it("returns to the free allowance after the plan lapses", async () => {
    await sendWebhook("checkout.session.completed", proSession());
    vi.setSystemTime(NOW + 45 * DAY);
    expect(await readBalance()).toBe(25);
  });
});
