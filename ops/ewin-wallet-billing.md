# E-WIN central wallet billing — operations

CaveBettor subscriptions (₦1,000/week, ₦3,000/month) are debited from the
subscriber's wallet on the E-WIN hub (`ewinproject.org`) through the hub's
authenticated platform bridge. This app never stores a card and never holds a
balance. The Paystack endpoint remains as a card fallback at the monthly price.

## App side (this repo) — done

- `src/lib/server/ewinWallet.ts` — signed client for the hub bridge
  (`POST {EWIN_CONVEX_SITE_URL}/wallet/v1`, ops: heartbeat/balance/quote/hold/refund,
  HMAC-SHA256 over `{timestamp}.{body}` with `EWIN_WALLET_KEY_CAVEBETTOR`).
- `src/lib/server/subscriptions.ts` — plan registry, R2-backed subscription
  records, quote → hold → activate checkout, auto-refund on activation failure.
- `src/lib/server/devices.ts` + the request hook — one account opens on at
  most two devices at once; a third device gets `/auth/device-limit`.
- `/api/billing/wallet` — GET status, POST checkout (`{"interval":"week"|"month"}`),
  DELETE cancel-at-period-end.
- Pricing, settings and auth pages all present the new plans and device rule.

Secrets (set via `wrangler secret put`, never committed):

- `EWIN_CONVEX_SITE_URL` — already set (`https://affable-dragon-883.eu-west-1.convex.site`).
- `EWIN_WALLET_KEY_CAVEBETTOR` — the platform key this app signs with.
- `ADMIN_SESSION_SECRET` / `SESSION_SECRET` — already set; also salt the
  subscription/device storage keys.

## Hub side (ewin-hub repo, Convex `affable-dragon-883`) — required once

The bridge fails closed until all three are in place:

1. **Register the signing key.** Set the hub env var
   `EWIN_WALLET_KEY_CAVEBETTOR` to the same secret value as above (≥32 chars):
   `npx convex env set EWIN_WALLET_KEY_CAVEBETTOR <value>` in the hub deployment.
2. **Register + verify the platform.** The bridge asserts a
   `payg_platform_status` record for `platformId: 'cavebettor'` with
   harmonization verified. Run the hub's platform registration flow as the hub
   super admin.
3. **Price the catalogue.** Checkout validates that the hub's quote matches
   this app's plan prices exactly, so add `payg_catalog` rows:
   - `platformId: 'cavebettor'`, `actionKey: 'plan.weekly'`,
     `platformFeeKobo: 100000` (₦1,000), active.
   - `platformId: 'cavebettor'`, `actionKey: 'plan.monthly'`,
     `platformFeeKobo: 300000` (₦3,000), active.

Until step 3 lands, checkout reports the mismatch in plain terms instead of
charging a wrong amount — this is deliberate (fail-closed pricing).

## User-side prerequisites (per subscriber)

The hub resolves the caller through `platform_account_links.by_subject`
(`subject` = the subscriber's CaveBettor email) and requires:

1. The central account is **linked to CaveBettor** in the E-WIN app.
2. The account is **approved** and has **endorsed the Naira wallet agreement**.
3. The wallet has enough balance.

Failure of any of these surfaces as a 400 from the bridge; the checkout
response includes ordered resolution steps shown in the UI.

## Verification checklist

- `GET /api/billing/wallet` (signed in) → `walletConfigured: true`, balance
  present once the account is linked.
- `POST /api/billing/wallet {"interval":"week"}` →
  `{ok:true, stage:'activated'}` and the E-WIN wallet shows −₦1,000.
- The subscription record is readable in R2 at `subscriptions/<hash>.json`.
- Open the account in a third browser → redirected to `/auth/device-limit`;
  `GET /api/*` while over the limit → 403 with `code: 'device_limit'`.
- `DELETE /api/billing/wallet` → cancelled; access continues to period end.

## Smoke-testing the bridge without charging

`heartbeats` are free:

```sh
ts=$(date +%s000)
body='{"version":1,"platformId":"cavebettor","subject":"probe","operation":"heartbeat","key":"probe:'$ts'"}'
sig=$(printf '%s.%s' "$ts" "$body" | openssl dgst -sha256 -hmac "$EWIN_WALLET_KEY_CAVEBETTOR" -hex | cut -d' ' -f2)
curl -s -X POST "$EWIN_CONVEX_SITE_URL/wallet/v1" \
  -H "content-type: application/json" \
  -H "x-ewin-timestamp: $ts" -H "x-ewin-signature: $sig" -d "$body"
```

A `200` with the harmonization echo means steps 1–2 are done; `401` means the
key is missing or mismatched; `400` with a generic message means the platform
is not registered/verified yet.

Cross-platform: sister platforms consume GET /api/shared/fixtures?sport=<sport>
and the provider-first GET /api/fixtures feed. Bundle rebuilds publish both.
