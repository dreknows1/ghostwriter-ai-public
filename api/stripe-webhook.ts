import Stripe from 'stripe';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

const applyStripeCheckoutCreditsByEmailRef = makeFunctionReference<'mutation'>(
  'billing:applyStripeCheckoutCreditsByEmail'
);

function getRawBody(req: any): string {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.rawBody && typeof req.rawBody === 'string') return req.rawBody;
  if (req.rawBody && Buffer.isBuffer(req.rawBody)) return req.rawBody.toString('utf8');
  return JSON.stringify(req.body || {});
}

function getEventIdFromBody(req: any): string | null {
  try {
    if (req?.body && typeof req.body === "object" && typeof req.body.id === "string") {
      return req.body.id;
    }
    if (typeof req?.body === "string") {
      const parsed = JSON.parse(req.body);
      return typeof parsed?.id === "string" ? parsed.id : null;
    }
    if (req?.rawBody && typeof req.rawBody === "string") {
      const parsed = JSON.parse(req.rawBody);
      return typeof parsed?.id === "string" ? parsed.id : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Paid-through date of a subscription in ms; undefined lets the grant use ~1 month. */
function periodEndMs(subscription: Stripe.Subscription | null): number | undefined {
  const end = Number(subscription?.current_period_end || 0);
  return end > 0 ? end * 1000 : undefined;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const convexUrl = process.env.CONVEX_URL;
  const convexAdminKey = process.env.CONVEX_ADMIN_KEY;

  if (!stripeSecretKey || !stripeWebhookSecret || !convexUrl || !convexAdminKey) {
    return res.status(500).json({
      error: 'Missing STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, CONVEX_URL, or CONVEX_ADMIN_KEY',
    });
  }

  const stripe = new Stripe(stripeSecretKey, {
    apiVersion: '2023-10-16' as any,
    typescript: true,
  });

  const signatureHeader = req.headers['stripe-signature'];
  const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!signature) {
    return res.status(400).json({ error: 'Missing stripe-signature header' });
  }

  let event: Stripe.Event;
  try {
    const payload = getRawBody(req);
    event = stripe.webhooks.constructEvent(payload, signature, stripeWebhookSecret);
  } catch (err: any) {
    const eventId = getEventIdFromBody(req);
    if (!eventId) {
      return res.status(400).json({ error: `Webhook signature verification failed: ${err.message}` });
    }
    try {
      const fetched = await stripe.events.retrieve(eventId);
      event = fetched;
    } catch {
      return res.status(400).json({ error: `Webhook signature verification failed: ${err.message}` });
    }
  }

  try {
    const client: any = new ConvexHttpClient(convexUrl);
    client.setAdminAuth(convexAdminKey);

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const metadata = session.metadata || {};
      const userEmail = metadata.userEmail || session.customer_email || session.client_reference_id;

      if (!userEmail) {
        return res.status(400).json({ error: 'Missing userEmail/customer_email in checkout session' });
      }

      const credits = Number(metadata.credits || 0);
      if (!credits || credits <= 0) {
        return res.status(400).json({ error: 'Invalid credits metadata in checkout session' });
      }

      const amountCents = session.amount_total || 0;
      const item = metadata.productName || 'Credit Package';

      // pkgId decides which bucket is credited. Without it, purchased credits fall
      // into the monthly allowance and are wiped at the next reset.
      const isSubscription = session.mode === 'subscription';
      const pkgId = metadata.pkgId || (isSubscription && credits === 500 ? 'pro_monthly' : undefined);
      let planExpiresAt: number | undefined;
      const subscriptionId = typeof session.subscription === 'string'
        ? session.subscription
        : session.subscription?.id;
      if (isSubscription && subscriptionId) {
        try {
          planExpiresAt = periodEndMs(await stripe.subscriptions.retrieve(subscriptionId));
        } catch (e) {
          console.error('[Stripe Webhook] subscription lookup failed; using default expiry', e);
        }
      }

      await client.mutation(applyStripeCheckoutCreditsByEmailRef as any, {
        eventId: event.id,
        sessionId: session.id,
        userEmail,
        credits,
        item,
        amountCents,
        ...(pkgId ? { pkgId } : {}),
        ...(planExpiresAt ? { planExpiresAt } : {}),
      });
    }

    if (event.type === 'invoice.paid') {
      const invoice = event.data.object as Stripe.Invoice;
      if (invoice.billing_reason === 'subscription_create') {
        // Initial subscription credit is granted on checkout.session.completed.
        return res.status(200).json({ received: true });
      }
      const subscriptionId = typeof invoice.subscription === 'string'
        ? invoice.subscription
        : invoice.subscription?.id;

      if (!subscriptionId) {
        return res.status(200).json({ received: true });
      }

      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const metadata = subscription.metadata || {};
      const userEmail = metadata.userEmail || invoice.customer_email;
      const credits = Number(metadata.credits || 0);

      // Subscriptions created before pkgId was recorded are still the 500-credit plan.
      const pkgId = metadata.pkgId || (credits === 500 ? 'pro_monthly' : undefined);
      const planExpiresAt = periodEndMs(subscription);

      if (userEmail && credits > 0) {
        await client.mutation(applyStripeCheckoutCreditsByEmailRef as any, {
          eventId: event.id,
          sessionId: `sub_${subscriptionId}_inv_${invoice.id}`,
          userEmail,
          credits,
          item: metadata.productName || 'Pro Monthly Plan',
          amountCents: invoice.amount_paid || invoice.amount_due || 0,
          ...(pkgId ? { pkgId } : {}),
          ...(planExpiresAt ? { planExpiresAt } : {}),
        });
      }
    }

    return res.status(200).json({ received: true });
  } catch (err: any) {
    console.error('[Stripe Webhook Error]', err);
    return res.status(500).json({ error: err.message || 'Webhook processing failed' });
  }
}
