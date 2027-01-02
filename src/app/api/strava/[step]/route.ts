import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { DomainError } from "@/domain/invariants";
import { hasHouseholdSession } from "@/lib/auth";
import { activate, available, begin, exchange, host, random } from "@/integrations/strava-oauth";
import { strava } from "@/integrations/strava-sync";

export const maxDuration = 90;
export const dynamic = "force-dynamic";
const cookie = "__Host-coach-strava";
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "strict-origin",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://www.strava.com; base-uri 'none'; frame-ancestors 'none'",
};
type Params = { params: Promise<{ step: string }> };
const safe = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function page(title: string, text: string, confirm?: string, status = 200) {
  const form = confirm
    ? `<form method="post" action="/api/strava/confirm"><input type="hidden" name="confirm" value="${safe(confirm)}"><button>Connect and check activities</button></form>`
    : "";
  return new NextResponse(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Coach | Strava</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#f8f4ec;color:#193d37;font:1.06rem/1.6 system-ui;margin:0;padding:8vw 5vw}main{margin:auto;max-width:30rem;border-radius:24px;background:white;padding:clamp(20px,5vw,46px);overflow-wrap:anywhere}b{color:#a64221}h1{font:2rem/1.18 Georgia}button{font:inherit;font-weight:bold;color:white;background:#145447;border:0;padding:14px 22px;border-radius:30px;margin:14px 0;cursor:pointer}a{color:#145447}</style><main><b>Coach · Strava</b><h1>${safe(title)}</h1><p>${safe(text)}</p>${form}<a href="/athlete#strava">Back to Profile</a></main></html>`,
    { status, headers },
  );
}
const problem = (e: unknown) =>
  page(
    "Connection paused",
    e instanceof DomainError
      ? e.message
      : "Coach could not verify this response. Check Profile before trying again.",
    undefined,
    400,
  );
async function authorized(r: NextRequest) {
  return available() && r.nextUrl.origin === host() && (await hasHouseholdSession());
}
const options = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
export async function POST(r: NextRequest, ctx: Params) {
  if (r.headers.get("origin") !== host() || !(await authorized(r)))
    return new Response(null, { status: 403 });
  try {
    const { step } = await ctx.params;
    const data = await r.formData();
    if (step === "start") {
      if (data.get("consent") !== "personal")
        return page(
          "Check permissions",
          "Review the details on your Coach profile before starting.",
          undefined,
          400,
        );
      const browser = random();
      const url = await begin(
        z.uuid().parse(data.get("athleteId")),
        { client_id: data.get("client_id"), client_secret: data.get("client_secret") },
        browser,
        {
          historyEnabled: data.get("history") === "import",
          includePrivate: data.get("visibility") === "all",
        },
      );
      const redirect = NextResponse.redirect(url, { status: 303, headers });
      redirect.cookies.set(cookie, browser, { ...options, maxAge: 1200 });
      return redirect;
    }
    if (step === "confirm") {
      const athleteId = await activate(String(data.get("confirm") ?? ""), r.cookies.get(cookie)?.value ?? "");
      const status = await strava({ athleteId, action: "sync" }).catch(() => undefined);
      const ok = status && "result" in status && status.result === "checked";
      const response = page(
        ok ? "Your activities are ready" : "Check your profile",
        ok
          ? "Open Profile to see the activities and import status. Your programme is unchanged."
          : "The first check did not finish. Open Profile for the latest connection status.",
      );
      response.cookies.set(cookie, "", { ...options, maxAge: 0 });
      return response;
    }
    return new Response(null, { status: 404 });
  } catch (e) {
    return problem(e);
  }
}
export async function GET(r: NextRequest, ctx: Params) {
  if ((await ctx.params).step !== "callback" || !(await authorized(r)))
    return new Response(null, { status: 403 });
  try {
    const q = r.nextUrl.searchParams;
    const p = await exchange(
      q.get("state") ?? "",
      r.cookies.get(cookie)?.value ?? "",
      q.get("code") ?? "",
      q.get("scope") ?? "",
    );
    return page(
      "Is this your account?",
      "Pair " +
        p.name +
        " in Coach with the Strava athlete number ending in " +
        p.accountSuffix +
        (p.includePrivate
          ? ". This includes activities set to Only You."
          : ". Activities set to Only You are excluded.") +
        (p.historyEnabled
          ? " Import all available exercise history and keep its measurements for Coach conversations while connected."
          : " Use a temporary summary of this week and last only.") +
        " You can pause or disconnect in Profile.",
      p.confirm,
    );
  } catch (e) {
    return problem(e);
  }
}
