import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MONTHLY_PLAN_ID,
  WEEKLY_PLAN_ID,
  checkoutWithWallet,
  grantSubscription,
  planActionKey,
  planByInterval,
  planById,
  readSubscription,
  writeSubscription,
} from "#lib/server/subscriptions";
import {
  checkDevice,
  deviceSummary,
  fingerprint,
  MAX_DEVICES,
} from "#lib/server/devices";
import { deleteCache } from "#lib/server/cache";

const DAY = 86_400_000;

describe("plan registry", () => {
  it("sells the weekly plan at ₦1,000 and the monthly plan at ₦3,000", () => {
    expect(planById(WEEKLY_PLAN_ID)?.priceNgn).toBe(1000);
    expect(planById(WEEKLY_PLAN_ID)?.interval).toBe("week");
    expect(planById(MONTHLY_PLAN_ID)?.priceNgn).toBe(3000);
    expect(planById(MONTHLY_PLAN_ID)?.interval).toBe("month");
    expect(planById(MONTHLY_PLAN_ID)?.insteadOfNgn).toBe(4000);
    expect(planById(MONTHLY_PLAN_ID)?.savesNgn).toBe(1000);
  });

  it("maps plan intervals onto hub catalogue action keys", () => {
    expect(planActionKey("week")).toBe("plan.weekly");
    expect(planActionKey("month")).toBe("plan.monthly");
    expect(planByInterval("week").priceNgn).toBeLessThan(
      planByInterval("month").priceNgn,
    );
  });
});

describe("subscription store", () => {
  const email = "billing.test@cavebettor.ng";

  afterEach(async () => {
    await deleteCache(
      `subscriptions/${(await import("node:crypto")).createHash("sha256").update(`cavebettor:${email}`).digest("hex").slice(0, 32)}`,
    );
  });

  it("grants and reads a subscription for the account email", async () => {
    const record = await grantSubscription(email, "month", "grant");
    expect(record.planId).toBe(MONTHLY_PLAN_ID);
    expect(record.status).toBe("active");
    expect(record.expiresAt - record.startedAt).toBe(30 * DAY);
    const read = await readSubscription(email);
    expect(read?.planName).toBe("CaveBettor Pro");
  });

  it("stacks a renewal on top of a live period instead of resetting it", async () => {
    await grantSubscription(email, "week", "grant");
    const first = await readSubscription(email);
    const second = await grantSubscription(email, "week", "grant");
    expect(second.startedAt).toBe(first!.startedAt);
    expect(second.expiresAt - first!.expiresAt).toBe(7 * DAY);
  });
});

describe("E-WIN wallet checkout", () => {
  const email = "checkout.test@cavebettor.ng";

  afterEach(async () => {
    await deleteCache(
      `subscriptions/${(await import("node:crypto")).createHash("sha256").update(`cavebettor:${email}`).digest("hex").slice(0, 32)}`,
    );
  });

  it("fails closed when the wallet bridge is not configured", async () => {
    const outcome = await checkoutWithWallet({ email, interval: "week" });
    expect(outcome.ok).toBe(false);
    expect(outcome.stage).toBe("quote");
    expect(outcome.message).toContain("E-WIN wallet bridge");
    expect(outcome.guidance?.length).toBeGreaterThan(0);
  });
});

describe("device registry", () => {
  const email = "devices.test@cavebettor.ng";
  const base = {
    email,
    userAgent: "TestAgent/1.0",
    sessionExpiresAt: Date.now() + 7 * DAY,
  };
  const registryKey = `sessions/devices/${createHash("sha256")
    .update(`cavebettor:devices:${email}`)
    .digest("hex")
    .slice(0, 32)}`;

  beforeEach(async () => {
    await deleteCache(registryKey);
  });

  afterEach(async () => {
    await deleteCache(registryKey);
  });

  it("fingerprinting is stable per device and distinct across devices", () => {
    const one = fingerprint("device-one", "UA A");
    expect(fingerprint("device-one", "UA A")).toBe(one);
    expect(fingerprint("device-two", "UA A")).not.toBe(one);
    expect(fingerprint("device-one", "UA B")).not.toBe(one);
  });

  it("registers the first two devices and refuses the third", async () => {
    const first = await checkDevice({ ...base, deviceId: "device-one" });
    expect(first.outcome).toBe("registered");
    const second = await checkDevice({ ...base, deviceId: "device-two" });
    expect(second.outcome).toBe("registered");
    const third = await checkDevice({ ...base, deviceId: "device-three" });
    expect(third.outcome).toBe("limit_reached");
    expect(third.registry.devices).toHaveLength(MAX_DEVICES);
    const summary = await deviceSummary(email);
    expect(summary.active).toBe(2);
  });

  it("a returning device is touched, not double-counted", async () => {
    await checkDevice({ ...base, deviceId: "device-one" });
    const again = await checkDevice({ ...base, deviceId: "device-one" });
    expect(again.outcome).toBe("touched");
    expect(await deviceSummary(email)).toMatchObject({ active: 1 });
  });

  it("a device whose session expired frees the slot", async () => {
    await checkDevice({
      ...base,
      deviceId: "device-one",
      sessionExpiresAt: Date.now() - 1000,
    });
    await checkDevice({ ...base, deviceId: "device-two" });
    const next = await checkDevice({ ...base, deviceId: "device-three" });
    expect(next.outcome).toBe("registered");
  });
});

describe("cancelled subscriptions expire at period end", () => {
  const email = "cancel.test@cavebettor.ng";

  afterEach(async () => {
    await deleteCache(
      `subscriptions/${(await import("node:crypto")).createHash("sha256").update(`cavebettor:${email}`).digest("hex").slice(0, 32)}`,
    );
  });

  it("keeps a cancelled record with its expiry intact", async () => {
    const record = await grantSubscription(email, "week", "grant");
    await writeSubscription({ ...record, status: "cancelled" });
    const read = await readSubscription(email);
    expect(read?.status).toBe("cancelled");
    expect(read?.expiresAt).toBe(record.expiresAt);
  });
});
