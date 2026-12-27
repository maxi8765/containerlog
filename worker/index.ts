// ContainerLog API on Cloudflare Workers + D1.
// Ported from the Replit Express server (artifacts/api-server). Request and response shapes are unchanged,
// so the front end in public/app/ talks to it exactly as it did before.

import { Hono, type Context, type Next } from "hono";
import { getSignedCookie, setSignedCookie, deleteCookie } from "hono/cookie";
import { buildPushHTTPRequest } from "@pushforge/builder";
import {
  ListContainersQueryParams,
  GetContainerParams,
  UpsertContainerParams,
  UpsertContainerBody,
  DeleteContainerParams,
  ImportDataBody,
  AddHistoryBody,
} from "./schemas";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_JWK: string;
  VAPID_SUBJECT?: string;
}

type Vars = { householdId: string };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const app = new Hono<{ Bindings: Env; Variables: Vars }>().basePath("/api");

// ---------- helpers ----------

const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONE_YEAR_S = 365 * 24 * 60 * 60;

function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const u = raw.trim().toLowerCase();
  if (u.length < 3 || u.length > 30) return null;
  if (!USERNAME_RE.test(u)) return null;
  return u;
}

function toDateOnly(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function reminderDaysFor(expiryDate: string | null, value: number | null | undefined): number | null {
  if (!expiryDate) return null;
  return value ?? 3;
}

async function readJson(c: C): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

type ContainerRow = {
  id: number;
  sticker_id: string;
  contents: string | null;
  photo: string | null;
  expiry_date: string | null;
  reminder_days: number | null;
  created_at: string;
  updated_at: string;
};

function containerOut(r: ContainerRow) {
  return {
    stickerId: r.sticker_id,
    contents: r.contents,
    photo: r.photo,
    expiryDate: r.expiry_date,
    reminderDays: r.reminder_days,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function setHidCookie(c: C, householdId: string) {
  await setSignedCookie(c, "hid", householdId, c.env.SESSION_SECRET, {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    maxAge: ONE_YEAR_S,
  });
}

async function readHid(c: C): Promise<string | null> {
  const hid = await getSignedCookie(c, c.env.SESSION_SECRET, "hid");
  return typeof hid === "string" && UUID_RE.test(hid) ? hid : null;
}

const UPSERT_SQL = `
  INSERT INTO containers (household_id, sticker_id, contents, photo, expiry_date, reminder_days, created_at, updated_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
  ON CONFLICT (household_id, sticker_id) DO UPDATE SET
    contents = excluded.contents,
    photo = excluded.photo,
    expiry_date = excluded.expiry_date,
    reminder_days = excluded.reminder_days,
    updated_at = excluded.updated_at
  RETURNING *`;

// ---------- health ----------

app.get("/healthz", (c) => c.json({ status: "ok" }));
app.get("/health", (c) => c.json({ status: "ok" }));

// ---------- auth ----------

app.get("/auth/me", async (c) => {
  const hid = await readHid(c);
  if (!hid) {
    deleteCookie(c, "hid", { path: "/" });
    return c.json({ error: "Not authenticated" }, 401);
  }
  const h = await c.env.DB.prepare(
    "SELECT household_id AS householdId, household_username AS householdUsername FROM households WHERE household_id = ?1",
  ).bind(hid).first();
  if (!h) {
    deleteCookie(c, "hid", { path: "/" });
    return c.json({ error: "Household not found" }, 401);
  }
  return c.json(h);
});

// Join an existing household by username
app.post("/auth/login", async (c) => {
  const body = (await readJson(c)) as Record<string, unknown> | undefined;
  const username = normalizeUsername(body?.username);
  if (!username) {
    return c.json({ error: "Username must be 3–30 characters: letters, numbers, hyphens, underscores." }, 400);
  }
  const h = await c.env.DB.prepare(
    "SELECT household_id AS householdId, household_username AS householdUsername FROM households WHERE household_username = ?1 COLLATE NOCASE",
  ).bind(username).first<{ householdId: string; householdUsername: string }>();
  if (!h) return c.json({ error: "No household found with that username." }, 404);
  await setHidCookie(c, h.householdId);
  return c.json(h);
});

// Create a new household
app.post("/auth/register", async (c) => {
  const body = (await readJson(c)) as Record<string, unknown> | undefined;
  const username = normalizeUsername(body?.username);
  if (!username) {
    return c.json({ error: "Username must be 3–30 characters: letters, numbers, hyphens, underscores." }, 400);
  }
  const householdId = crypto.randomUUID();
  try {
    await c.env.DB.prepare(
      "INSERT INTO households (household_id, household_username, created_at) VALUES (?1, ?2, ?3)",
    ).bind(householdId, username, new Date().toISOString()).run();
  } catch (err) {
    if (String(err).includes("UNIQUE")) {
      return c.json({ error: "That username is already taken. Choose another." }, 409);
    }
    throw err;
  }
  await setHidCookie(c, householdId);
  return c.json({ householdId, householdUsername: username }, 201);
});

app.post("/auth/logout", (c) => {
  deleteCookie(c, "hid", { path: "/" });
  return c.body(null, 204);
});

// ---------- everything below needs a household ----------

app.use("*", async (c: C, next: Next) => {
  const hid = await readHid(c);
  if (!hid) return c.json({ error: "Not authenticated" }, 401);
  c.set("householdId", hid);
  await next();
});

// ---------- containers ----------

app.get("/containers", async (c) => {
  const query = ListContainersQueryParams.safeParse(c.req.query());
  if (!query.success) return c.json({ error: query.error.message }, 400);
  const hid = c.get("householdId");
  const q = query.data.q?.trim();
  const stmt = q
    ? c.env.DB.prepare(
        `SELECT * FROM containers WHERE household_id = ?1
           AND (sticker_id LIKE ?2 ESCAPE '\\' OR contents LIKE ?2 ESCAPE '\\')
         ORDER BY updated_at DESC`,
      ).bind(hid, `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`)
    : c.env.DB.prepare("SELECT * FROM containers WHERE household_id = ?1 ORDER BY updated_at DESC").bind(hid);
  const { results } = await stmt.all<ContainerRow>();
  return c.json(results.map(containerOut));
});

app.get("/containers/:stickerId", async (c) => {
  const params = GetContainerParams.safeParse(c.req.param());
  if (!params.success) return c.json({ error: params.error.message }, 400);
  const row = await c.env.DB.prepare("SELECT * FROM containers WHERE household_id = ?1 AND sticker_id = ?2")
    .bind(c.get("householdId"), params.data.stickerId)
    .first<ContainerRow>();
  if (!row) return c.json({ error: "Container not found" }, 404);
  return c.json(containerOut(row));
});

app.put("/containers/:stickerId", async (c) => {
  const params = UpsertContainerParams.safeParse(c.req.param());
  if (!params.success) return c.json({ error: params.error.message }, 400);
  const body = UpsertContainerBody.safeParse(await readJson(c));
  if (!body.success) return c.json({ error: body.error.message }, 400);
  const expiryDate = toDateOnly(body.data.expiryDate);
  const reminderDays = reminderDaysFor(expiryDate, body.data.reminderDays);
  const row = await c.env.DB.prepare(UPSERT_SQL)
    .bind(
      c.get("householdId"),
      params.data.stickerId,
      body.data.contents ?? null,
      body.data.photo ?? null,
      expiryDate,
      reminderDays,
      new Date().toISOString(),
    )
    .first<ContainerRow>();
  return c.json(containerOut(row!));
});

app.delete("/containers/:stickerId", async (c) => {
  const params = DeleteContainerParams.safeParse(c.req.param());
  if (!params.success) return c.json({ error: params.error.message }, 400);
  const row = await c.env.DB.prepare("DELETE FROM containers WHERE household_id = ?1 AND sticker_id = ?2 RETURNING id")
    .bind(c.get("householdId"), params.data.stickerId)
    .first();
  if (!row) return c.json({ error: "Container not found" }, 404);
  return c.body(null, 204);
});

app.get("/stats", async (c) => {
  const { results: all } = await c.env.DB.prepare(
    "SELECT sticker_id, contents, photo IS NOT NULL AS has_photo, expiry_date, reminder_days, updated_at FROM containers WHERE household_id = ?1 ORDER BY updated_at DESC",
  ).bind(c.get("householdId")).all<{
    sticker_id: string; contents: string | null; has_photo: number; expiry_date: string | null; reminder_days: number | null; updated_at: string;
  }>();
  return c.json({
    totalContainers: all.length,
    containersWithPhotos: all.filter((r) => r.has_photo).length,
    containersWithContents: all.filter((r) => r.contents).length,
    recentlyUpdated: all.slice(0, 5).map((r) => ({
      stickerId: r.sticker_id,
      contents: r.contents,
      expiryDate: r.expiry_date,
      reminderDays: r.reminder_days,
      updatedAt: r.updated_at,
    })),
  });
});

app.get("/export", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM containers WHERE household_id = ?1")
    .bind(c.get("householdId"))
    .all<ContainerRow>();
  const data: Record<string, unknown> = {};
  for (const r of results) {
    data[r.sticker_id] = {
      stickerId: r.sticker_id,
      contents: r.contents,
      photo: r.photo,
      expiryDate: r.expiry_date,
      reminderDays: r.reminder_days,
      updatedAt: r.updated_at,
    };
  }
  return c.json({ app: "container-log", exported: new Date().toISOString(), data });
});

app.post("/import", async (c) => {
  const body = ImportDataBody.safeParse(await readJson(c));
  if (!body.success) return c.json({ error: body.error.message }, 400);
  const hid = c.get("householdId");
  const now = new Date().toISOString();
  const stmts = Object.entries(body.data.data).map(([stickerId, entry]) => {
    const expiryDate = toDateOnly(entry.expiryDate);
    return c.env.DB.prepare(UPSERT_SQL).bind(
      hid, stickerId, entry.contents ?? null, entry.photo ?? null,
      expiryDate, reminderDaysFor(expiryDate, entry.reminderDays), now,
    );
  });
  // D1 batches run as one transaction; chunk to keep each batch small.
  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }
  return c.json({ imported: stmts.length });
});

// ---------- history (previous entries) ----------

app.get("/history", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT text, count, updated_at AS updatedAt FROM history WHERE household_id = ?1 ORDER BY count DESC, updated_at DESC",
  ).bind(c.get("householdId")).all();
  return c.json(results);
});

app.post("/history", async (c) => {
  const body = AddHistoryBody.safeParse(await readJson(c));
  if (!body.success) return c.json({ error: body.error.message }, 400);
  const text = body.data.text.trim();
  if (!text) return c.json({ error: "Text cannot be empty" }, 400);
  const row = await c.env.DB.prepare(
    `INSERT INTO history (household_id, text, count, updated_at) VALUES (?1, ?2, 1, ?3)
     ON CONFLICT (household_id, text) DO UPDATE SET count = history.count + 1, updated_at = excluded.updated_at
     RETURNING text, count, updated_at AS updatedAt`,
  ).bind(c.get("householdId"), text, new Date().toISOString()).first();
  return c.json(row);
});

// ---------- notifications ----------

function parseSubscription(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const keys = value.keys as Record<string, unknown> | undefined;
  const endpoint = typeof value.endpoint === "string" ? value.endpoint : "";
  const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh : "";
  const auth = typeof keys?.auth === "string" ? keys.auth : "";
  const timezone = typeof value.timezone === "string" ? value.timezone : "UTC";
  if (!endpoint.startsWith("https://") || !p256dh || !auth) return null;
  return { endpoint, p256dh, auth, timezone: timezone.slice(0, 100) || "UTC" };
}

app.get("/notifications/public-key", (c) => c.json({ publicKey: c.env.VAPID_PUBLIC_KEY }));

app.post("/notifications/subscribe", async (c) => {
  const s = parseSubscription(await readJson(c));
  if (!s) return c.json({ error: "Invalid push subscription" }, 400);
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (household_id, endpoint, p256dh, auth, timezone, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (endpoint) DO UPDATE SET household_id = excluded.household_id, p256dh = excluded.p256dh,
       auth = excluded.auth, timezone = excluded.timezone`,
  ).bind(c.get("householdId"), s.endpoint, s.p256dh, s.auth, s.timezone, new Date().toISOString()).run();
  return c.json({ subscribed: true }, 201);
});

app.post("/notifications/unsubscribe", async (c) => {
  const body = (await readJson(c)) as Record<string, unknown> | undefined;
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
  if (!endpoint) return c.json({ error: "Endpoint is required" }, 400);
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE household_id = ?1 AND endpoint = ?2")
    .bind(c.get("householdId"), endpoint).run();
  return c.body(null, 204);
});

app.all("*", (c) => c.json({ error: "Not found" }, 404));

// ---------- expiry reminders (ported from lib/expiryReminders.ts) ----------

const ONE_DAY = 24 * 60 * 60 * 1000;

export function localDateInTimezone(timezone: string, now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function dateToUtc(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysUntil(expiryDate: string, timezone: string, now = new Date()): number {
  return Math.round((dateToUtc(expiryDate) - dateToUtc(localDateInTimezone(timezone, now))) / ONE_DAY);
}

export function reminderCopy(days: number, contents: string | null, stickerId: string) {
  const item = contents?.trim() || `Container ${stickerId}`;
  if (days === 0) return { title: "Food expires today", body: `${item} expires today.` };
  if (days === 1) return { title: "Food expires tomorrow", body: `${item} expires tomorrow.` };
  return { title: `Food expires in ${days} days`, body: `${item} expires in ${days} days.` };
}

type Candidate = {
  subscription_id: number; endpoint: string; p256dh: string; auth: string; timezone: string;
  container_id: number; sticker_id: string; contents: string | null; expiry_date: string; reminder_days: number | null;
};

export async function deliverExpiryReminders(env: Env, now = new Date()): Promise<{ sent: number; removed: number; failed: number }> {
  const { results } = await env.DB.prepare(
    `SELECT s.id AS subscription_id, s.endpoint, s.p256dh, s.auth, s.timezone,
            c.id AS container_id, c.sticker_id, c.contents, c.expiry_date, c.reminder_days
       FROM push_subscriptions s
       JOIN containers c ON c.household_id = s.household_id
      WHERE c.expiry_date IS NOT NULL AND c.reminder_days IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM notification_deliveries d
                         WHERE d.subscription_id = s.id AND d.container_id = c.id
                           AND d.expiry_date = c.expiry_date AND d.reminder_days = c.reminder_days)`,
  ).all<Candidate>();

  let sent = 0, removed = 0, failed = 0;
  for (const cand of results) {
    const days = daysUntil(cand.expiry_date, cand.timezone, now);
    if (days !== cand.reminder_days) continue;
    try {
      const { endpoint, headers, body } = await buildPushHTTPRequest({
        privateJWK: env.VAPID_PRIVATE_JWK,
        subscription: { endpoint: cand.endpoint, keys: { p256dh: cand.p256dh, auth: cand.auth } },
        message: {
          payload: {
            ...reminderCopy(days, cand.contents, cand.sticker_id),
            stickerId: cand.sticker_id,
            url: `/app/?container=${encodeURIComponent(cand.sticker_id)}`,
          },
          adminContact: env.VAPID_SUBJECT || "https://containerlog.net",
          options: { ttl: 12 * 60 * 60 },
        },
      });
      const res = await fetch(endpoint, { method: "POST", headers, body });
      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?1").bind(cand.subscription_id).run();
        removed++;
        continue;
      }
      if (!res.ok) {
        console.error("Push failed", cand.subscription_id, res.status, await res.text().catch(() => ""));
        failed++;
        continue;
      }
      await env.DB.prepare(
        `INSERT OR IGNORE INTO notification_deliveries (subscription_id, container_id, expiry_date, reminder_days, sent_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      ).bind(cand.subscription_id, cand.container_id, cand.expiry_date, days, new Date().toISOString()).run();
      sent++;
    } catch (err) {
      console.error("Failed to send expiry reminder", cand.subscription_id, err);
      failed++;
    }
  }
  return { sent, removed, failed };
}

// ---------- entry points ----------

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return app.fetch(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(deliverExpiryReminders(env).then((r) => console.log("expiry reminders", JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
