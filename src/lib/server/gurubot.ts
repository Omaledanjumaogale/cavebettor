import { env as privateEnv } from '$env/dynamic/private';

/**
 * GuruBot — the E-WIN ecosystem's shared AI analyst.
 *
 * CaveBettor sends a grounded fixture brief to GuruBot's public chat action.
 * The model is told to return a small JSON document; CaveBettor still treats
 * the response as untrusted text and validates every field before rendering.
 */

const DEFAULT_URL = 'https://gurubot.ewinproject.org';

export function gurubotUrl(): string {
  return (privateEnv.GURUBOT_URL || process.env.GURUBOT_URL || DEFAULT_URL).replace(/\/$/, '');
}

export function gurubotConfigured(): boolean {
  return Boolean(gurubotUrl());
}

export interface GuruBotAnswer {
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
}

export interface GuruBotHealth {
  ok: boolean;
  status: string;
  version: string;
  url: string;
  latencyMs: number;
  error?: string;
}

async function request(path: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${gurubotUrl()}${path}`, { ...init, signal: controller.signal, headers: { accept: 'application/json', ...(init.headers ?? {}) } });
  } finally {
    clearTimeout(timer);
  }
}

export async function askGuruBot(message: string, timeoutMs = 12_000): Promise<GuruBotAnswer | null> {
  const prompt = message.trim();
  if (!prompt) return null;
  const key = privateEnv.GURUBOT_API_KEY || process.env.GURUBOT_API_KEY || '';
  try {
    const res = await request('/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: `Bearer ${key}` } : {})
      },
      body: JSON.stringify({ message: prompt })
    }, timeoutMs);
    if (!res.ok) return null;
    const body = (await res.json()) as {
      ok?: boolean;
      data?: { text?: string; provider?: string; model?: string; latencyMs?: number };
    };
    const text = body.data?.text?.trim();
    if (!body.ok || !text) return null;
    return {
      text,
      provider: body.data?.provider || 'gurubot',
      model: body.data?.model || 'gurubot',
      latencyMs: body.data?.latencyMs ?? 0
    };
  } catch {
    return null;
  }
}

export async function gurubotHealth(timeoutMs = 3_500): Promise<GuruBotHealth> {
  const started = Date.now();
  try {
    const res = await request('/api/health', { method: 'GET' }, timeoutMs);
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: string;
      version?: string;
      service?: string;
      data?: { status?: string; version?: string; service?: string };
    };
    // Gurubot answers with its state nested under `data`; older builds replied
    // flat. Read both, or a healthy service reports as "unknown".
    const state = body.data ?? body;
    return {
      ok: res.ok && state.status === 'operational',
      status: state.status || (res.ok ? 'unknown' : `http-${res.status}`),
      version: state.version || '',
      url: gurubotUrl(),
      latencyMs: Date.now() - started
    };
  } catch (error) {
    return {
      ok: false,
      status: 'unreachable',
      version: '',
      url: gurubotUrl(),
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : 'GuruBot health check failed'
    };
  }
}
