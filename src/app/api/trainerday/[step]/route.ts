import { NextRequest, NextResponse } from "next/server";
import {
  activate,
  begin,
  enabled,
  exchange,
  nonce,
  origin,
  production,
  ticketDetails,
} from "@/integrations/trainerday-oauth";
import { DomainError } from "@/domain/invariants";

export const dynamic = "force-dynamic";
export const maxDuration = 50;
const cookie = "__Host-coach-trainerday";
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  // A form POST needs its Origin. Send only the origin, never a ticket or callback query.
  "Referrer-Policy": "strict-origin",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://api.trainerday.com https://app.trainerday.com; base-uri 'none'; frame-ancestors 'none'",
};
const escape = (v: string) =>
  v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function page(
  title: string,
  body: string,
  form?: { step: string; value: string; label: string },
  status = 200,
) {
  const action = form
    ? `<form method="post" action="/api/trainerday/${form.step}"><input type="hidden" name="challenge" value="${escape(form.value)}"><button>${form.label}</button></form>`
    : "";
  return new NextResponse(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Coach | TrainerDay</title><style>body{background:#f8f4ec;color:#193d37;font:1.1rem/1.55 system-ui;margin:0;padding:8vw 5vw}main{margin:auto;max-width:28rem;border-radius:24px;background:white;padding:clamp(20px,5vw,48px);overflow-wrap:anywhere}b{color:#a64221}h1{font:2.25rem/1.1 Georgia}button{font:inherit;font-weight:bold;color:white;background:#145447;border:0;padding:14px 22px;border-radius:30px;margin:14px 0;cursor:pointer}a{color:#145447;font-size:.96rem}</style><main><b>${production() ? "Coach" : "Coach Preview"} · TrainerDay</b><h1>${escape(title)}</h1><p>${escape(body)}</p>${action}<a href="/athlete">Back to Coach</a></main></html>`,
    { status, headers },
  );
}
function problem(e: unknown) {
  return page(
    "Connection paused",
    e instanceof DomainError
      ? e.message
      : "Could not verify the TrainerDay response. Start a new connection from Coach.",
    undefined,
    400,
  );
}
type Context = { params: Promise<{ step: string }> };
function ready(r: NextRequest) {
  return enabled() && r.nextUrl.origin === origin();
}
export async function GET(r: NextRequest, ctx: Context) {
  if (!ready(r)) return new Response(null, { status: 404 });
  const { step } = await ctx.params,
    q = r.nextUrl.searchParams;
  try {
    if (step === "connect") {
      const value = q.get("ticket") ?? "";
      const { name, rides } = await ticketDetails(value);
      return page(
        (rides ? "Read completed rides for " : "Connect ") + name + "?",
        rides
          ? "Keep your existing calendar access and let Coach retrieve rides recorded in TrainerDay from now on. Coach stores ride summaries for your training record and shares summary measures with Coach chat. No routes or activity files. Pause at any time in Profile."
          : "Coach will check your TrainerDay profile and FTP, read the calendar and send rides you approve. Activity imports are off.",
        { step: "start", value, label: "Continue to TrainerDay" },
      );
    }
    if (step === "callback") {
      const p = await exchange(q.get("state") ?? "", r.cookies.get(cookie)?.value ?? "", q.get("code") ?? "");
      return page(
        "Pair these profiles?",
        p.name +
          (production() ? " in Coach with " : " in Coach Preview with ") +
          p.username +
          " in TrainerDay. " +
          (p.ftp ? "TrainerDay FTP is " + p.ftp + " W." : "No FTP was returned.") +
          (p.rides ? " Enable automatic ride summaries for this account." : " Connecting sends no workouts."),
        { step: "confirm", value: p.next, label: "Confirm connection" },
      );
    }
    return new Response(null, { status: 404 });
  } catch (e) {
    return problem(e);
  }
}
export async function POST(r: NextRequest, ctx: Context) {
  if (!ready(r) || r.headers.get("origin") !== origin()) return new Response(null, { status: 403 });
  const { step } = await ctx.params;
  try {
    const value = String((await r.formData()).get("challenge") ?? "");
    if (step === "start") {
      const browser = nonce(),
        url = await begin(value, browser);
      const response = NextResponse.redirect(url, { status: 303, headers });
      response.cookies.set(cookie, browser, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 1200,
      });
      return response;
    }
    if (step === "confirm") {
      const name = await activate(value, r.cookies.get(cookie)?.value ?? "");
      const response = page(
        "Connected",
        name + " is connected. Review your permissions and ride results in Coach. You can close this tab.",
      );
      response.cookies.set(cookie, "", {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      });
      return response;
    }
    return new Response(null, { status: 404 });
  } catch (e) {
    return problem(e);
  }
}
