import type { PageServerLoad } from "./$types";
import { safeNext } from "#lib/server/auth";

export const load: PageServerLoad = ({ locals, url }) => {
  // A signed-in session that somehow reaches this page has already been
  // cleared by the hook; send a lingering valid session back to the app.
  if (locals.user) {
    return { next: safeNext(url.searchParams.get("next")) };
  }
  return { next: safeNext(url.searchParams.get("next")) };
};
