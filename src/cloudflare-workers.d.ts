// Ambient typing for the Workers runtime env module. The real module only
// exists inside the workerd runtime; elsewhere the dynamic import in
// lib/server/cache.ts fails soft to the filesystem cache.
declare module 'cloudflare:workers' {
  export const env: Record<string, unknown> | undefined;
}
