import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, hkdfSync } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { athletes, tdAuth, tdLinks, tdSync } from "@/db/schema";
import { DomainError } from "@/domain/invariants";
import { env } from "@/env";

const productionOrigin = "https://coach-mark-peaces-projects-a5248ac1.vercel.app";
const previewOrigin = "https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app";
export const production = () => process.env.COACH_RUNTIME_ENV === "production";
export const origin = () => (production() ? productionOrigin : previewOrigin);
const callback = () => origin() + "/api/trainerday/callback";
const api = "https://api.trainerday.com";
const scopes = ["athlete:read", "calendar:read", "calendar:write"];
export function enabled() {
  const {
    VERCEL_ENV,
    VERCEL_GIT_COMMIT_REF,
    COACH_RUNTIME_ENV,
    TRAINERDAY_CLIENT_ID,
    TRAINERDAY_CLIENT_SECRET,
  } = process.env;
  if (!TRAINERDAY_CLIENT_ID || !TRAINERDAY_CLIENT_SECRET) return false;
  if (production()) return VERCEL_ENV === "production" && VERCEL_GIT_COMMIT_REF === "main";
  return (
    (!COACH_RUNTIME_ENV || COACH_RUNTIME_ENV === "preview") &&
    VERCEL_ENV === "preview" &&
    VERCEL_GIT_COMMIT_REF === "preview/coach-mvp-owner"
  );
}
export function fail(message: string): never {
  throw new DomainError("CONFLICT", message);
}
export const nonce = () => randomBytes(32).toString("base64url");
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function key() {
  return Buffer.from(hkdfSync("sha256", env().SESSION_SECRET, origin(), "trainerday-grants-v1", 32));
}
type Grant = { access: string; refresh: string; expires: number };
type Identity = { userId: string; account: string; username: string; ftp: number | null };
type Pair = { grant: Grant; identity: Identity };
function seal(data: Pair, aad: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(data)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64url");
}
function open(box: string, aad: string): Pair {
  const b = Buffer.from(box, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(b.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(b.subarray(12, -16)), cipher.final()]).toString());
}
export async function provider(path: string, init: RequestInit) {
  if (!enabled()) fail("TrainerDay is disabled in this environment");
  return fetch(api + path, {
    ...init,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(9500),
  });
}
function form(path: string, fields: Record<string, string>) {
  return provider(path, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...fields,
      client_id: process.env.TRAINERDAY_CLIENT_ID!,
      client_secret: process.env.TRAINERDAY_CLIENT_SECRET!,
    }),
  });
}
async function token(fields: Record<string, string>, rides = false): Promise<Grant> {
  const res = await form("/oauth/token", fields);
  if (!res.ok) fail("TrainerDay declined authorisation. Reconnect from Coach.");
  const t = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      expires_in: z.coerce.number().positive().default(21600),
      scope: z.string().optional(),
    })
    .parse(await res.json());
  if (
    t.scope &&
    !(rides ? [...scopes, "activities:read"] : scopes).every((s) => t.scope!.split(/[ ,]+/).includes(s))
  )
    fail("TrainerDay permission was incomplete");
  return {
    access: t.access_token,
    refresh: t.refresh_token ?? fields.refresh_token ?? "",
    expires: Date.now() + t.expires_in * 1000,
  };
}
export const bearer = (access: string) => ({ Authorization: "Bearer " + access });
async function identity(access: string): Promise<Identity> {
  const res = await provider("/api/v1/athlete", { headers: bearer(access) });
  if (!res.ok) fail("TrainerDay could not verify this account. Check your connection.");
  const p = z
    .object({
      userId: z.union([z.int().positive(), z.string().min(1)]),
      athleteId: z.union([z.int().nonnegative(), z.string().min(1)]).optional(),
      username: z.string().nullish(),
      ftp: z.coerce.number().nullish(),
    })
    .parse(await res.json());
  return {
    userId: String(p.userId),
    account: digest(JSON.stringify([String(p.userId), String(p.athleteId ?? "")])),
    username: p.username || "TrainerDay rider " + String(p.userId).slice(-4),
    ftp: p.ftp && p.ftp > 0 ? p.ftp : null,
  };
}
const expiry = () => new Date(Date.now() + 10 * 60000);
export async function ticket(athleteId: string, upgradeRevision: string | null = null) {
  const ticket = nonce();
  await db().delete(tdAuth).where(lt(tdAuth.expiresAt, new Date()));
  const v = {
    athleteId,
    upgradeRevision,
    phase: "ticket",
    challenge: digest(ticket),
    expiresAt: expiry(),
    browserHash: null,
    pending: null,
  };
  await db().insert(tdAuth).values(v).onConflictDoUpdate({ target: tdAuth.athleteId, set: v });
  return { connectUrl: origin() + "/api/trainerday/connect?ticket=" + ticket, expiresInMinutes: 10 };
}
async function athleteName(id: string) {
  const [a] = await db()
    .select({ name: athletes.displayName })
    .from(athletes)
    .where(and(eq(athletes.id, id), eq(athletes.active, true)));
  if (!a) fail("Select an active Coach profile");
  return a.name;
}
function match(challenge: string, phase: string, browser?: string) {
  if (!challenge || (phase !== "ticket" && !browser)) fail("Start a new connection from Coach");
  return and(
    eq(tdAuth.challenge, digest(challenge)),
    eq(tdAuth.phase, phase),
    gt(tdAuth.expiresAt, new Date()),
    browser ? eq(tdAuth.browserHash, digest(browser)) : undefined,
  );
}
export async function ticketDetails(value: string) {
  const [row] = await db().select().from(tdAuth).where(match(value, "ticket"));
  if (!row) fail("This link has expired. Start again from Coach.");
  return { name: await athleteName(row.athleteId), rides: !!row.upgradeRevision };
}
export async function showTicket(value: string) {
  return (await ticketDetails(value)).name;
}
export async function begin(value: string, browser: string) {
  const state = nonce();
  const [row] = await db()
    .update(tdAuth)
    .set({ phase: "state", challenge: digest(state), browserHash: digest(browser), expiresAt: expiry() })
    .where(match(value, "ticket"))
    .returning();
  if (!row) fail("This link has already been used or has expired.");
  const url = new URL(api + "/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: process.env.TRAINERDAY_CLIENT_ID!,
    redirect_uri: callback(),
    response_type: "code",
    scope: (row.upgradeRevision ? [...scopes, "activities:read"] : scopes).join(" "),
    state,
  }).toString();
  return url;
}
export async function exchange(state: string, browser: string, code: string) {
  const next = nonce();
  const [row] = await db()
    .update(tdAuth)
    .set({ phase: "pair", challenge: digest(next) })
    .where(match(state, "state", browser))
    .returning();
  if (!row || !code) fail("Approval was cancelled or expired. Reopen Coach to try again.");
  const name = await athleteName(row.athleteId);
  const grant = await token(
    { grant_type: "authorization_code", code, redirect_uri: callback() },
    !!row.upgradeRevision,
  );
  const profile = await identity(grant.access);
  if (row.upgradeRevision) {
    const link = await linkFor(row.athleteId);
    if (link?.revision !== row.upgradeRevision || link.account !== profile.account)
      fail("Select the same TrainerDay account to enable ride results.");
    const day = new Date().toISOString().slice(0, 10);
    const probe = await provider(
      "/api/v2/activities?page=1&pageSize=1&startDate=" + day + "&endDate=" + day,
      { headers: bearer(grant.access) },
    );
    if (!probe.ok || !Array.isArray((await probe.json()).data))
      fail("Could not verify activity access. Check TrainerDay permissions.");
  }
  const [saved] = await db()
    .update(tdAuth)
    .set({
      pending: seal({ grant, identity: profile }, "pair:" + row.athleteId + ":" + browser),
      expiresAt: expiry(),
    })
    .where(match(next, "pair", browser))
    .returning({ id: tdAuth.athleteId });
  if (!saved) fail("Connection expired. Reopen Coach to try again.");
  return { name, username: profile.username, ftp: profile.ftp, next, rides: !!row.upgradeRevision };
}
export async function activate(value: string, browser: string) {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .delete(tdAuth)
      .where(match(value, "pair", browser))
      .returning();
    if (!row?.pending) fail("Pairing expired. Start again from Coach.");
    const pair = open(row.pending, "pair:" + row.athleteId + ":" + browser);
    const [active] = await tx
      .select({ name: athletes.displayName })
      .from(athletes)
      .where(and(eq(athletes.id, row.athleteId), eq(athletes.active, true)))
      .for("update");
    if (!active) fail("Choose an active Coach profile");
    const account = pair.identity.account;
    if (row.upgradeRevision) {
      const revision = crypto.randomUUID();
      const [upgraded] = await tx
        .update(tdLinks)
        .set({ revision, grantBox: seal(pair, "grant:" + row.athleteId + ":" + account) })
        .where(
          and(
            eq(tdLinks.athleteId, row.athleteId),
            eq(tdLinks.revision, row.upgradeRevision),
            eq(tdLinks.account, account),
          ),
        )
        .returning({ id: tdLinks.athleteId });
      if (!upgraded) fail("The paired account changed. Start again.");
      await tx
        .insert(tdSync)
        .values({ athleteId: row.athleteId, revision })
        .onConflictDoUpdate({
          target: tdSync.athleteId,
          set: { revision, active: true, lease: null, issue: null, attemptedAt: null },
        });
      return active.name;
    }
    const [saved] = await tx
      .insert(tdLinks)
      .values({
        athleteId: row.athleteId,
        account,
        grantBox: seal(pair, "grant:" + row.athleteId + ":" + account),
      })
      .onConflictDoNothing()
      .returning({ id: tdLinks.athleteId });
    if (!saved) fail("Already connected. Check the paired profiles in Coach first.");
    return active.name;
  });
}
export type Link = typeof tdLinks.$inferSelect;
export async function linkFor(id: string) {
  const [link] = await db().select().from(tdLinks).where(eq(tdLinks.athleteId, id));
  return link;
}
export async function disconnect(link: Link) {
  const [out] = await db().transaction(async (tx) => {
    await tx.delete(tdAuth).where(eq(tdAuth.athleteId, link.athleteId));
    return tx
      .delete(tdLinks)
      .where(and(eq(tdLinks.athleteId, link.athleteId), eq(tdLinks.revision, link.revision)))
      .returning();
  });
  if (!out) fail("Check the current connection");
  let revoked = false;
  try {
    const { grant } = open(out.grantBox, "grant:" + out.athleteId + ":" + out.account);
    revoked = (
      await form("/oauth/token/revoke", {
        token: grant.refresh || grant.access,
        token_type_hint: grant.refresh ? "refresh_token" : "access_token",
      })
    ).ok;
  } catch {
    /* The local grant is already gone. */
  }
  return {
    connected: false,
    revoked,
    advice: revoked
      ? "Coach disconnected. Existing rides remain in your calendar."
      : "Coach disconnected. Also remove the app from TrainerDay to complete revocation.",
  };
}
export async function session(link: Link) {
  const pair = await db().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(tdLinks)
      .where(and(eq(tdLinks.athleteId, link.athleteId), eq(tdLinks.revision, link.revision)))
      .for("update");
    if (!row) fail("The connection has changed");
    const aad = "grant:" + row.athleteId + ":" + row.account;
    const pair = open(row.grantBox, aad);
    if (pair.grant.expires < Date.now() + 120000) {
      if (!pair.grant.refresh) fail("Reconnect TrainerDay to renew access");
      pair.grant = await token({ grant_type: "refresh_token", refresh_token: pair.grant.refresh });
      await tx
        .update(tdLinks)
        .set({ grantBox: seal(pair, aad) })
        .where(eq(tdLinks.athleteId, row.athleteId));
    }
    return pair;
  });
  const profile = await identity(pair.grant.access);
  if (profile.account !== link.account) fail("TrainerDay rider changed. Disconnect and check the pairing.");
  return { ...profile, headers: bearer(pair.grant.access) };
}
