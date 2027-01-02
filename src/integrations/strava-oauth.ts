import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { athletes, stravaLinks as links, stravaPairings as pairs } from "@/db/schema";
import { DomainError } from "@/domain/invariants";
import { env } from "@/env";

export const live = () => process.env.COACH_RUNTIME_ENV === "production";
export const host = () =>
  live()
    ? "https://coach-mark-peaces-projects-a5248ac1.vercel.app"
    : "https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app";
export function available() {
  const { VERCEL_ENV, VERCEL_GIT_COMMIT_REF, COACH_RUNTIME_ENV } = process.env;
  return live()
    ? VERCEL_ENV === "production" && VERCEL_GIT_COMMIT_REF === "main"
    : (!COACH_RUNTIME_ENV || COACH_RUNTIME_ENV === "preview") &&
        VERCEL_ENV === "preview" &&
        VERCEL_GIT_COMMIT_REF === "preview/coach-mvp-owner";
}
export const refuse = (message: string): never => {
  throw new DomainError("CONFLICT", message);
};
export const random = () => randomBytes(32).toString("base64url");
export const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const key = () => Buffer.from(hkdfSync("sha256", env().SESSION_SECRET, host(), "strava-private-v1", 32));
export function seal(data: unknown, aad: string) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(aad));
  return Buffer.concat([iv, c.update(JSON.stringify(data)), c.final(), c.getAuthTag()]).toString("base64url");
}
export function unseal<T>(box: string, aad: string): T {
  const bytes = Buffer.from(box, "base64url"),
    d = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(bytes.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(bytes.subarray(12, -16)), d.final()]).toString("utf8"));
}
const clientSchema = z.object({
  client_id: z
    .string()
    .trim()
    .regex(/^[1-9]\d{0,14}$/),
  client_secret: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._~-]{16,256}$/),
});
type Client = z.infer<typeof clientSchema>;
type Choices = { includePrivate: boolean; historyEnabled: boolean };
type Setup = { client: Client; choices: Choices };
export type Grant = { client: Client; owner: number; access: string; refresh: string; expires: number };
export type Link = typeof links.$inferSelect;
const callback = () => host() + "/api/strava/callback";
const service = "https://www.strava.com";
export async function provider(path: string, init: RequestInit) {
  if (!available() || !path.startsWith("/")) return refuse("Strava is unavailable in this environment.");
  return fetch(service + path, {
    ...init,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(6500),
  });
}
export class Denied extends Error {}
export class RateLimit extends Error {
  constructor(public until: Date) {
    super("Rate limited");
  }
}
export async function decode(res: Response) {
  if (res.status === 429) {
    const limit = res.headers.get("x-readratelimit-limit") ?? res.headers.get("x-ratelimit-limit");
    const usage = res.headers.get("x-readratelimit-usage") ?? res.headers.get("x-ratelimit-usage");
    const daily = limit && usage && Number(usage.split(",")[1]) >= Number(limit.split(",")[1]);
    const period = daily ? 86400000 : 900000;
    throw new RateLimit(new Date((Math.floor(Date.now() / period) + 1) * period + 1000));
  }
  if (res.status === 401 || res.status === 403) throw new Denied();
  if (!res.ok) throw Error("Strava request failed");
  return res.json();
}
function checkScope(scope: string, includePrivate: boolean) {
  const scopes = scope.split(/[ ,]+/).filter(Boolean);
  const expected = includePrivate ? "activity:read_all" : "activity:read";
  if (!scopes.includes(expected) || scopes.some((s) => !["activity:read", expected, "read"].includes(s)))
    refuse("Activity permissions did not match your selection. Reconnect and check the privacy choice.");
}
export async function tokens(
  client: Client,
  code: string,
  owner?: number,
  includePrivate = false,
): Promise<Grant> {
  const body = new URLSearchParams({
    ...client,
    ...(owner
      ? { grant_type: "refresh_token", refresh_token: code }
      : { grant_type: "authorization_code", code }),
  });
  const res = await provider("/oauth/token", { method: "POST", body });
  if (owner && res.status === 400) {
    const reject = await res.json().catch(() => ({}));
    if (
      reject?.error === "invalid_grant" ||
      reject?.errors?.some?.((e: { field?: string }) => e.field === "refresh_token")
    )
      throw new Denied();
    throw Error("Refresh was not accepted");
  }
  const t = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1),
      expires_at: z.int().positive(),
      scope: z.string().optional(),
      athlete: z.object({ id: z.int().positive() }).nullish(),
    })
    .parse(await decode(res));
  if (t.scope) checkScope(t.scope, includePrivate);
  const id = t.athlete?.id ?? owner;
  if (!id || (owner && owner !== id) || t.expires_at * 1000 <= Date.now()) throw new Denied();
  return {
    client,
    owner: id,
    access: t.access_token,
    refresh: t.refresh_token,
    expires: t.expires_at * 1000,
  };
}
export async function revoke(grant: Grant) {
  const basic = Buffer.from(grant.client.client_id + ":" + grant.client.client_secret).toString("base64");
  const res = await provider("/oauth/revoke", {
    method: "POST",
    headers: { Authorization: "Basic " + basic },
    body: new URLSearchParams({ token: grant.refresh, token_type_hint: "refresh_token" }),
  });
  return res.status === 200;
}
export async function profile(athleteId: string) {
  const [a] = await db()
    .select({ name: athletes.displayName, zone: athletes.timezone })
    .from(athletes)
    .where(and(eq(athletes.id, athleteId), eq(athletes.active, true)));
  if (!a) return refuse("Choose an active Coach profile.");
  return a;
}
export async function linkFor(id: string) {
  return (await db().select().from(links).where(eq(links.athleteId, id)))[0] as Link | undefined;
}
export const grantId = (l: Pick<Link, "athleteId" | "account">) => "grant:" + l.athleteId + ":" + l.account;
const expires = () => new Date(Date.now() + 10 * 60000);
const aad = (id: string, browser: string, phase: string) => phase + ":" + id + ":" + browser;
export async function begin(
  athleteId: string,
  credentials: unknown,
  browser: string,
  choices: Choices = { includePrivate: false, historyEnabled: false },
) {
  if (!available() || !browser) return refuse("Strava setup is unavailable here.");
  await profile(athleteId);
  if (await linkFor(athleteId)) return refuse("Disconnect this profile before pairing another account.");
  const client = clientSchema.safeParse(credentials);
  if (!client.success) return refuse("Check the Client ID and Client Secret from your Strava API settings.");
  const state = random();
  const fields = {
    athleteId,
    challenge: hash(state),
    browserHash: hash(browser),
    phase: "authorize",
    box: seal({ client: client.data, choices }, aad(athleteId, browser, "authorize")),
    expiresAt: expires(),
  };
  await db().delete(pairs).where(lt(pairs.expiresAt, new Date()));
  await db().insert(pairs).values(fields).onConflictDoUpdate({ target: pairs.athleteId, set: fields });
  const url = new URL(service + "/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: client.data.client_id,
    response_type: "code",
    redirect_uri: callback(),
    scope: choices.includePrivate ? "read,activity:read_all" : "read,activity:read",
    state,
    approval_prompt: "force",
  }).toString();
  return url;
}
function condition(value: string, browser: string, phase: string) {
  if (!value || !browser || !available()) return refuse("Reopen Coach and start the connection again.");
  return and(
    eq(pairs.challenge, hash(value)),
    eq(pairs.browserHash, hash(browser)),
    eq(pairs.phase, phase),
    gt(pairs.expiresAt, new Date()),
  );
}
export async function exchange(state: string, browser: string, code: string, scope: string) {
  const nonce = random();
  const [p] = await db()
    .update(pairs)
    .set({ challenge: hash(nonce) })
    .where(condition(state, browser, "authorize"))
    .returning();
  if (!p || !code) return refuse("Consent was cancelled or timed out. Start again from Profile.");
  try {
    const { client, choices } = unseal<Setup>(p.box, aad(p.athleteId, browser, "authorize"));
    checkScope(scope, choices.includePrivate);
    const person = await profile(p.athleteId);
    const grant = await tokens(client, code, undefined, choices.includePrivate);
    const confirm = random();
    const [updated] = await db()
      .update(pairs)
      .set({
        phase: "confirm",
        challenge: hash(confirm),
        box: seal({ grant, choices }, aad(p.athleteId, browser, "confirm")),
        expiresAt: expires(),
      })
      .where(condition(nonce, browser, "authorize"))
      .returning({ id: pairs.athleteId });
    if (!updated) return refuse("This pairing has expired. Start again.");
    return { ...choices, name: person.name, accountSuffix: String(grant.owner).slice(-4), confirm };
  } catch (e) {
    await db()
      .delete(pairs)
      .where(eq(pairs.challenge, hash(nonce)));
    throw e;
  }
}
export async function activate(confirm: string, browser: string) {
  return db().transaction(async (tx) => {
    const [p] = await tx
      .delete(pairs)
      .where(condition(confirm, browser, "confirm"))
      .returning();
    if (!p) return refuse("Pairing expired. Start again.");
    const [person] = await tx
      .select({ id: athletes.id })
      .from(athletes)
      .where(and(eq(athletes.id, p.athleteId), eq(athletes.active, true)))
      .for("update");
    if (!person) return refuse("Choose an active Coach profile.");
    const { grant, choices } = unseal<{ grant: Grant; choices: Choices }>(
      p.box,
      aad(person.id, browser, "confirm"),
    );
    const v = { athleteId: person.id, account: hash("strava:" + grant.owner) };
    const [saved] = await tx
      .insert(links)
      .values({ ...v, ...choices, grantBox: seal(grant, grantId(v)) })
      .onConflictDoNothing()
      .returning({ id: links.athleteId });
    if (!saved) return refuse("This profile or Strava account is already linked. Check Profile.");
    return saved.id;
  });
}
