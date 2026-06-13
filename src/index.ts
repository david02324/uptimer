/**
 * Uptimer — a Cloudflare Worker that pings registered URLs on a schedule.
 *
 * - A single cron trigger fires every minute (see wrangler.jsonc).
 * - Each registered monitor stores its own interval (in minutes); on every
 *   tick we run only the monitors that are due.
 * - A password-protected web admin (served from the same Worker) lets you
 *   create / edit / delete / toggle monitors and see their last result.
 */

import { ADMIN_HTML } from "./ui";

export interface Env {
  UPTIMER_KV: KVNamespace;
  /** Admin password — set via `wrangler secret put ADMIN_PASSWORD`. */
  ADMIN_PASSWORD: string;
}

interface Monitor {
  id: string;
  name: string;
  url: string;
  method: "GET" | "HEAD" | "POST";
  intervalMinutes: number;
  expectStatus: number; // 0 = accept any 2xx/3xx
  enabled: boolean;
  // run state
  lastRun: number | null; // epoch ms
  lastStatus: number | null; // HTTP status of last check
  lastOk: boolean | null;
  lastDurationMs: number | null;
  lastError: string | null;
}

const MONITORS_KEY = "monitors:v1";
const COOKIE_NAME = "uptimer_auth";

/* -------------------------------------------------------------------------- */
/* Storage                                                                    */
/* -------------------------------------------------------------------------- */

async function loadMonitors(env: Env): Promise<Monitor[]> {
  const raw = await env.UPTIMER_KV.get(MONITORS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Monitor[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveMonitors(env: Env, monitors: Monitor[]): Promise<void> {
  await env.UPTIMER_KV.put(MONITORS_KEY, JSON.stringify(monitors));
}

/* -------------------------------------------------------------------------- */
/* Auth                                                                       */
/* -------------------------------------------------------------------------- */

/** Constant-time string comparison to avoid timing leaks on the password. */
function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

/** Token stored in the cookie = sha256(password). Verified against the secret. */
async function authToken(password: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`uptimer:${password}`),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.get("Cookie") || "";
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

async function isAuthed(req: Request, env: Env): Promise<boolean> {
  if (!env.ADMIN_PASSWORD) return false;
  const cookie = parseCookies(req)[COOKIE_NAME];
  if (!cookie) return false;
  const expected = await authToken(env.ADMIN_PASSWORD);
  return timingSafeEqual(cookie, expected);
}

/* -------------------------------------------------------------------------- */
/* Pinging                                                                    */
/* -------------------------------------------------------------------------- */

function isDue(m: Monitor, now: number): boolean {
  if (!m.enabled) return false;
  if (m.lastRun == null) return true;
  // Subtract a 5s slack so a 1-minute monitor isn't skipped by tick jitter.
  return now - m.lastRun >= m.intervalMinutes * 60_000 - 5_000;
}

async function pingMonitor(m: Monitor): Promise<Monitor> {
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(m.url, {
      method: m.method,
      redirect: "manual",
      signal: controller.signal,
      headers: { "User-Agent": "Uptimer/1.0 (+Cloudflare Worker)" },
    });
    clearTimeout(timeout);
    const ok =
      m.expectStatus > 0
        ? res.status === m.expectStatus
        : res.status >= 200 && res.status < 400;
    return {
      ...m,
      lastRun: started,
      lastStatus: res.status,
      lastOk: ok,
      lastDurationMs: Date.now() - started,
      lastError: ok ? null : `Unexpected status ${res.status}`,
    };
  } catch (err) {
    return {
      ...m,
      lastRun: started,
      lastStatus: null,
      lastOk: false,
      lastDurationMs: Date.now() - started,
      lastError: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runDueMonitors(env: Env): Promise<void> {
  const monitors = await loadMonitors(env);
  const now = Date.now();
  const due = monitors.filter((m) => isDue(m, now));
  if (due.length === 0) return;

  const results = await Promise.all(due.map(pingMonitor));
  const byId = new Map(results.map((r) => [r.id, r]));
  const merged = monitors.map((m) => byId.get(m.id) ?? m);
  await saveMonitors(env, merged);
}

/* -------------------------------------------------------------------------- */
/* HTTP helpers                                                               */
/* -------------------------------------------------------------------------- */

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function slug(): string {
  return crypto.randomUUID();
}

function sanitizeMonitorInput(body: any): {
  ok: true;
  value: Pick<
    Monitor,
    "name" | "url" | "method" | "intervalMinutes" | "expectStatus" | "enabled"
  >;
} | { ok: false; error: string } {
  const name = String(body?.name ?? "").trim();
  const url = String(body?.url ?? "").trim();
  const method = String(body?.method ?? "GET").toUpperCase();
  const intervalMinutes = Number(body?.intervalMinutes);
  const expectStatus = Number(body?.expectStatus ?? 0);
  const enabled = body?.enabled !== false;

  if (!name) return { ok: false, error: "name is required" };
  if (!url) return { ok: false, error: "url is required" };
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:")
      return { ok: false, error: "url must be http(s)" };
  } catch {
    return { ok: false, error: "url is invalid" };
  }
  if (!["GET", "HEAD", "POST"].includes(method))
    return { ok: false, error: "method must be GET, HEAD or POST" };
  if (!Number.isFinite(intervalMinutes) || intervalMinutes < 1)
    return { ok: false, error: "intervalMinutes must be >= 1" };

  return {
    ok: true,
    value: {
      name,
      url,
      method: method as Monitor["method"],
      intervalMinutes: Math.floor(intervalMinutes),
      expectStatus: Number.isFinite(expectStatus) ? expectStatus : 0,
      enabled,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Router                                                                     */
/* -------------------------------------------------------------------------- */

async function handleApi(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  path: string,
): Promise<Response> {
  if (!(await isAuthed(req, env)))
    return json({ error: "unauthorized" }, 401);

  // /api/monitors
  if (path === "/api/monitors") {
    if (req.method === "GET") {
      return json({ monitors: await loadMonitors(env) });
    }
    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      const parsed = sanitizeMonitorInput(body);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const monitors = await loadMonitors(env);
      const monitor: Monitor = {
        id: slug(),
        ...parsed.value,
        lastRun: null,
        lastStatus: null,
        lastOk: null,
        lastDurationMs: null,
        lastError: null,
      };
      monitors.push(monitor);
      await saveMonitors(env, monitors);
      return json({ monitor }, 201);
    }
    return json({ error: "method not allowed" }, 405);
  }

  // /api/monitors/:id  and  /api/monitors/:id/(toggle|run)
  const m = path.match(/^\/api\/monitors\/([^/]+)(?:\/(toggle|run))?$/);
  if (m) {
    const id = m[1];
    const action = m[2];
    const monitors = await loadMonitors(env);
    const idx = monitors.findIndex((x) => x.id === id);
    if (idx === -1) return json({ error: "not found" }, 404);

    if (action === "toggle" && req.method === "POST") {
      monitors[idx].enabled = !monitors[idx].enabled;
      await saveMonitors(env, monitors);
      return json({ monitor: monitors[idx] });
    }

    if (action === "run" && req.method === "POST") {
      const updated = await pingMonitor(monitors[idx]);
      monitors[idx] = updated;
      await saveMonitors(env, monitors);
      return json({ monitor: updated });
    }

    if (!action && req.method === "PUT") {
      const body = await req.json().catch(() => null);
      const parsed = sanitizeMonitorInput(body);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      monitors[idx] = { ...monitors[idx], ...parsed.value };
      await saveMonitors(env, monitors);
      return json({ monitor: monitors[idx] });
    }

    if (!action && req.method === "DELETE") {
      monitors.splice(idx, 1);
      await saveMonitors(env, monitors);
      return json({ ok: true });
    }
  }

  return json({ error: "not found" }, 404);
}

function loginResponse(token: string): Response {
  const res = new Response(null, { status: 303, headers: { Location: "/" } });
  // 30-day session cookie. Secure + HttpOnly + SameSite=Strict.
  res.headers.append(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}`,
  );
  return res;
}

function logoutResponse(): Response {
  const res = new Response(null, { status: 303, headers: { Location: "/" } });
  res.headers.append(
    "Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
  );
  return res;
}

function loginPage(error?: string): Response {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Uptimer · 로그인</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;height:100vh;margin:0}
  form{background:#1e293b;padding:2rem;border-radius:12px;width:300px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
  h1{font-size:1.25rem;margin:0 0 1rem}
  input{width:100%;box-sizing:border-box;padding:.6rem;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;margin-bottom:.75rem}
  button{width:100%;padding:.6rem;border:0;border-radius:8px;background:#3b82f6;color:#fff;font-weight:600;cursor:pointer}
  .err{color:#f87171;font-size:.85rem;margin-bottom:.5rem}
</style></head><body>
<form method="POST" action="/login">
  <h1>🔭 Uptimer 관리자</h1>
  ${error ? `<div class="err">${error}</div>` : ""}
  <input type="password" name="password" placeholder="비밀번호" autofocus required>
  <button type="submit">로그인</button>
</form></body></html>`;
  return new Response(html, {
    status: error ? 401 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export default {
  async fetch(
    req: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (!env.ADMIN_PASSWORD) {
      return new Response(
        "ADMIN_PASSWORD secret is not set. Run: wrangler secret put ADMIN_PASSWORD",
        { status: 500 },
      );
    }

    // Login / logout
    if (path === "/login" && req.method === "POST") {
      const form = await req.formData();
      const password = String(form.get("password") ?? "");
      if (password && timingSafeEqual(password, env.ADMIN_PASSWORD)) {
        return loginResponse(await authToken(env.ADMIN_PASSWORD));
      }
      return loginPage("비밀번호가 올바르지 않습니다.");
    }
    if (path === "/logout") {
      return logoutResponse();
    }

    // API
    if (path.startsWith("/api/")) {
      return handleApi(req, env, ctx, path);
    }

    // Admin UI (root)
    if (path === "/") {
      if (!(await isAuthed(req, env))) return loginPage();
      return new Response(ADMIN_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(
    _event: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runDueMonitors(env));
  },
} satisfies ExportedHandler<Env>;
