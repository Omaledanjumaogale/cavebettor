import { defineEnvVars } from '@sveltejs/kit/env';

const optionalPublic = {
	public: true,
	static: false,
	schema: (value: string | undefined) => value ?? ''
};

// Runtime-public configuration (safe in the client bundle). Provider secrets
// stay server-side in Convex / Pages env, never declared public.
export const variables = defineEnvVars({
	PUBLIC_CONVEX_URL: optionalPublic,
	PUBLIC_SITE_URL: optionalPublic,
	ADMIN_SESSION_SECRET: { schema: (value: string | undefined) => value },
	AGNES_AI_KEY: { schema: (value: string | undefined) => value },
	AGNES_API_BASE_URL: { schema: (value: string | undefined) => value },
	AGNES_MODEL: { schema: (value: string | undefined) => value },
	API_FOOTBALL_KEY: { schema: (value: string | undefined) => value },
	BALLDONTLIE_KEY: { schema: (value: string | undefined) => value },
	CAVEBETTOR_CACHE_DIR: { schema: (value: string | undefined) => value },
	CAVEBETTOR_DATA: { schema: (value: string | undefined) => value },
	CAVEBETTOR_SYNC_SECRET: { schema: (value: string | undefined) => value },
	CLOUDFLARE_AI_TOKEN: { schema: (value: string | undefined) => value },
	EWIN_CONVEX_SITE_URL: { schema: (value: string | undefined) => value },
	EWIN_SITE_URL: { schema: (value: string | undefined) => value },
	EWIN_WALLET_KEY_CAVEBETTOR: { schema: (value: string | undefined) => value },
	GITHUB_CLIENT_ID: { schema: (value: string | undefined) => value },
	GITHUB_CLIENT_SECRET: { schema: (value: string | undefined) => value },
	GOOGLE_CLIENT_ID: { schema: (value: string | undefined) => value },
	GOOGLE_CLIENT_SECRET: { schema: (value: string | undefined) => value },
	GURUBOT_API_KEY: { schema: (value: string | undefined) => value },
	GURUBOT_URL: { schema: (value: string | undefined) => value },
	ODD_API_KEY: { schema: (value: string | undefined) => value },
	OPENAI_API_KEY: { schema: (value: string | undefined) => value },
	OPENAI_MODEL: { schema: (value: string | undefined) => value },
	PAYSTACK_SECRET_KEY: { schema: (value: string | undefined) => value },
	R2_ACCESS_KEY_ID: { schema: (value: string | undefined) => value },
	R2_BUCKET: { schema: (value: string | undefined) => value },
	RESEND_API_KEY: { schema: (value: string | undefined) => value },
	RESEND_FROM_EMAIL: { schema: (value: string | undefined) => value },
	SCRAPER_MODE: { schema: (value: string | undefined) => value },
	SCRAPER_USER_AGENT: { schema: (value: string | undefined) => value },
	SESSION_SECRET: { schema: (value: string | undefined) => value },
	SPORTSDB_KEY: { schema: (value: string | undefined) => value },
	SUPER_ADMIN_EMAIL: { schema: (value: string | undefined) => value },
	SUPER_ADMIN_PASSWORD: { schema: (value: string | undefined) => value },
	THE_ODDS_API_KEY: { schema: (value: string | undefined) => value },
});
