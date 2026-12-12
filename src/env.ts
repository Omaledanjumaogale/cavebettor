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
});
