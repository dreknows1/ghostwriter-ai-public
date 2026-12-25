import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";
import { NURTURE_EMAILS } from "../convex/nurtureEmails";

const h = vi.hoisted(() => ({ convex: null as any, checkout: null as any }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query(ref: any, args: any) { return h.convex.run(ref, args); }
    mutation(ref: any, args: any) { return h.convex.run(ref, args); }
  },
}));
vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { create: async (p: any) => { h.checkout = p; return { id: "cs_1", url: "https://stripe.test" }; } } };
  },
}));

import createCheckout from "../api/create-checkout-session";
import PricingView from "../components/PricingView";

const PRICES: Array<[string, number, string]> = [
  ["pro_monthly", 2499, "Pro Monthly (500 Credits)"],
  ["pack_250", 1499, "Credit Pack (250 Credits)"],
  ["pack_100", 799, "Credit Pack (100 Credits)"],
  ["pack_50", 499, "Credit Pack (50 Credits)"],
];

beforeEach(() => {
  h.convex = createFakeConvex();
  h.convex.addUser("public@example.com", { tier: "public" });
  h.convex.addUser("member@example.com", { tier: "skool" });
  process.env.STRIPE_SECRET_KEY = "test";
  process.env.CONVEX_URL = "https://example.convex.cloud";
  process.env.CONVEX_ADMIN_KEY = "admin-key";
});

describe("everyone pays the same price", () => {
  for (const email of ["public@example.com", "member@example.com"]) {
    it.each(PRICES)(`${email} buying %s`, async (priceId, amount, name) => {
      const res = makeRes();
      await createCheckout({ method: "POST", headers: {}, body: { priceId, email } } as any, res);
      expect(res.statusCode).toBe(200);
      const { price_data } = h.checkout.line_items[0];
      expect([price_data.unit_amount, price_data.product_data.name]).toEqual([amount, name]);
    });
  }

  it("the pricing page shows the prices checkout charges", () => {
    const html = renderToStaticMarkup(
      <PricingView email="member@example.com" onClose={() => {}} onPurchaseComplete={() => {}} />
    );
    // The app sells these three; the 250 pack is on the website only.
    for (const [id, cents] of PRICES) if (id !== "pack_250") expect(html).toContain(`$${(cents / 100).toFixed(2)}`);
    expect(html).not.toMatch(/discount|% ?off/i);
  });

  it("no automatic email promises a discount", () => {
    for (const e of NURTURE_EMAILS) {
      expect(e.html + e.text + e.subject + e.preview).not.toMatch(/discount|% ?off/i);
    }
  });
});
