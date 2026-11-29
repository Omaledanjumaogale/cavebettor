import type { SessionUser } from '#lib/server/auth';
import type { SubscriptionRecord } from '#lib/server/subscriptions';

declare global {
  namespace App {
    interface Locals {
      user: SessionUser | null;
      /** Live subscription state for the signed-in account, when present. */
      subscription: SubscriptionRecord | null;
    }
  }
}

export {};
