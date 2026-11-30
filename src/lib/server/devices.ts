/**
 * Device-limit registry.
 *
 * A subscription covers one account used on up to two of the subscriber's own
 * devices at once. Session cookies are stateless, so enforcement needs a small
 * shared registry in the data plane: every signed-in request registers (or
 * touches) the calling device, and a third device is refused while two live
 * sessions exist. Sharing credentials with a friend therefore breaks the
 * moment a third browser signs in — the third device gets a clear, honest
 * explanation instead of a shared feed.
 *
 * Active means the device has been seen recently with an unexpired session.
 * A device that has not returned within the activity window no longer counts,
 * so a subscriber can rotate devices without support tickets.
 */
import { createHash } from "node:crypto";
import { readCache, writeCache } from "#lib/server/cache";

export const MAX_DEVICES = 2;
/** A device stays registered for this long after its last visit. */
export const DEVICE_SEEN_TTL = 7 * 86_400_000;

export interface DeviceRecord {
  id: string;
  agent: string;
  firstSeen: number;
  lastSeen: number;
  sessionExpiresAt: number;
}

interface DeviceRegistry {
  email: string;
  devices: DeviceRecord[];
}

const REGISTRY_TTL = 45 * 86_400_000;

function registryKey(email: string): string {
  const salt =
    process.env.CAVEBETTOR_SYNC_SECRET ||
    process.env.SESSION_SECRET ||
    "cavebettor";
  const hash = createHash("sha256")
    .update(`${salt}:devices:${email.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 32);
  return `sessions/devices/${hash}`;
}

/** Stable device fingerprint from the device cookie plus a truncated UA hash. */
export function fingerprint(
  deviceId: string,
  userAgent: string | null,
): string {
  const agent = (userAgent ?? "unknown").slice(0, 160);
  const hash = createHash("sha256")
    .update(`${deviceId}|${agent}`)
    .digest("hex")
    .slice(0, 24);
  return hash;
}

export type DeviceOutcome = "registered" | "touched" | "limit_reached";

export interface DeviceCheck {
  outcome: DeviceOutcome;
  registry: DeviceRegistry;
  fingerprint: string;
}

/**
 * Register or refresh the calling device for an account.
 *
 * `limitReached` is returned instead of throwing so the caller (the request
 * hook) can decide how to answer the extra device with a clear page.
 */
export async function checkDevice(input: {
  email: string;
  deviceId: string;
  userAgent: string | null;
  sessionExpiresAt: number;
  now?: number;
}): Promise<DeviceCheck> {
  const now = input.now ?? Date.now();
  const fp = fingerprint(input.deviceId, input.userAgent);
  const key = registryKey(input.email);
  const stored = await readCache<DeviceRegistry>(key, true);
  const registry: DeviceRegistry = {
    email: input.email,
    devices: Array.isArray(stored?.value?.devices) ? stored.value.devices : [],
  };

  // Drop devices that have gone quiet or whose session is over.
  registry.devices = registry.devices.filter(
    (device) =>
      device.lastSeen > now - DEVICE_SEEN_TTL && device.sessionExpiresAt > now,
  );

  const existing = registry.devices.find((device) => device.id === fp);
  if (existing) {
    // Every request used to rewrite the registry (one R2 write per page view).
    // Touches are throttled: the stored lastSeen only refreshes once a minute,
    // which keeps device expiry accurate enough and removes the write load.
    if (now - existing.lastSeen > 60_000) {
      existing.lastSeen = now;
      existing.sessionExpiresAt = Math.max(
        existing.sessionExpiresAt,
        input.sessionExpiresAt,
      );
      await writeCache(key, registry, REGISTRY_TTL, "devices");
    }
    return { outcome: "touched", registry, fingerprint: fp };
  }

  if (registry.devices.length >= MAX_DEVICES) {
    return { outcome: "limit_reached", registry, fingerprint: fp };
  }

  registry.devices.push({
    id: fp,
    agent: (input.userAgent ?? "unknown").slice(0, 160),
    firstSeen: now,
    lastSeen: now,
    sessionExpiresAt: input.sessionExpiresAt,
  });
  await writeCache(key, registry, REGISTRY_TTL, "devices");
  return { outcome: "registered", registry, fingerprint: fp };
}

/** Count of live devices for the account, for the settings page. */
export async function deviceSummary(
  email: string,
): Promise<{
  active: number;
  max: number;
  devices: { id: string; agent: string; lastSeen: number }[];
}> {
  const stored = await readCache<DeviceRegistry>(registryKey(email), true);
  const now = Date.now();
  const devices = (
    Array.isArray(stored?.value?.devices) ? stored.value.devices : []
  ).filter(
    (device) =>
      device.lastSeen > now - DEVICE_SEEN_TTL && device.sessionExpiresAt > now,
  );
  return {
    active: devices.length,
    max: MAX_DEVICES,
    devices: devices.map((device) => ({
      id: device.id.slice(0, 8),
      agent: device.agent,
      lastSeen: device.lastSeen,
    })),
  };
}
