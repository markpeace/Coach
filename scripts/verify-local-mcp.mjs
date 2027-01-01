import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const host = process.env.PLAYWRIGHT_BASE_URL;
assert(host === "http://127.0.0.1:3300");
const redirect_uri = "http://localhost/callback";
const { client_id } = await (
  await fetch(host + "/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirect_uri] }),
  })
).json();
assert(client_id);
const code_verifier = randomUUID() + randomUUID();
const code_challenge = createHash("sha256").update(code_verifier).digest("base64url");
const auth = await fetch(host + "/oauth/authorize", {
  method: "POST",
  redirect: "manual",
  body: new URLSearchParams({
    client_id,
    redirect_uri,
    scope: "coach",
    state: "local",
    passphrase: process.env.HOUSEHOLD_PASSPHRASE,
    code_challenge,
  }),
});
assert.equal(auth.status, 302);
const code = new URL(auth.headers.get("location")).searchParams.get("code");
const { access_token } = await (
  await fetch(host + "/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      code_verifier,
      code,
      redirect_uri,
    }),
  })
).json();
assert(access_token);
let n = 0;
async function rpc(method, params) {
  const response = await fetch(host + "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer " + access_token,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }),
  });
  const body = await response.text();
  if (!response.ok) throw Error(response.status + body.slice(0, 150));
  const data = JSON.parse(
    body.startsWith("{")
      ? body
      : body
          .split("\n")
          .find((x) => x.startsWith("data:"))
          .slice(5),
  );
  if (data.error || data.result.isError) throw Error(JSON.stringify(data.error || data.result).slice(0, 480));
  return data.result;
}
const init = await rpc("initialize", {
  protocolVersion: "2025-11-25",
  capabilities: {},
  clientInfo: { name: "coach-smoke", version: "1" },
});
assert.match(init.instructions, /coach_get_context/);
const names = await rpc("tools/list", {});
assert(names.tools.some((t) => t.name === "coach_get_everyday"));
const call = async (name, args = {}) =>
  (await rpc("tools/call", { name, arguments: args })).structuredContent;
const guide = await call("coach_get_context");
assert.equal(guide.data.behaviouralContractRevision, "coach-journal-v1");
assert.deepEqual((await call("coach_list_athletes")).coach, guide.data);
const athleteId = (
  await call("coach_write", {
    operation: "createAthlete",
    idempotencyKey: randomUUID(),
    name: "Fixture",
    displayName: "MCP local",
    timezone: "Europe/London",
  })
).data.id;
const entry = {
  kind: "goal",
  id: randomUUID(),
  title: "Morning walk",
  why: "Fresh air",
  measure: "habit",
  rule: "minimum",
  period: "week",
  target: 2,
  start: "2026-01-01",
  days: [1, 2, 3, 4, 5, 6, 7],
  mode: "coach",
  style: "direct",
  paused: false,
};
await call("coach_write", {
  operation: "saveEveryday",
  athleteId,
  entry,
  idempotencyKey: randomUUID(),
  expectedVersion: 0,
  accepted: true,
});
assert.equal((await call("coach_get_everyday", { athleteId })).data.rows[0].payload.title, entry.title);
assert.equal(
  (await call("coach_get_today", { athleteId, date: "2026-12-31" })).data.everyday.rows[0].payload.title,
  entry.title,
);
const onDate="2026-12-31";
const win={kind:"moment",activity:"win",id:randomUUID(),date:onDate,note:"Set aside some quiet time",retired:false};
await call("coach_write",{operation:"saveEveryday",athleteId,accepted:true,expectedVersion:0,idempotencyKey:randomUUID(),entry:win});
const fromToday=(await call("coach_get_today",{athleteId,date:onDate})).data;
assert.equal(fromToday.journal.stamps[0].id,"win");
assert.equal(fromToday.journal.stamps[0].date,onDate);
assert.equal(fromToday.everyday.rows.some(r=>r.payload.note===win.note),true);
console.log("Local OAuth + MCP guide, fallback, write + reads passed", init.serverInfo, names.tools.length);
