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
  if (data.error || data.result.isError)
    throw Error(JSON.stringify(data.error || data.result).slice(0, 480));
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
assert.equal(guide.data.behaviouralContractRevision, "coach-trails-v1");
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
const onDate = "2026-12-31";
const win = {
  kind: "moment",
  activity: "win",
  id: randomUUID(),
  date: onDate,
  note: "Set aside some quiet time",
  retired: false,
};
await call("coach_write", {
  operation: "saveEveryday",
  athleteId,
  accepted: true,
  expectedVersion: 0,
  idempotencyKey: randomUUID(),
  entry: win,
});
const fromToday = (await call("coach_get_today", { athleteId, date: onDate })).data;
assert.deepEqual(fromToday.journal.stamps, []);
assert.equal(
  fromToday.everyday.rows.some((r) => r.payload.note === win.note),
  true,
);
assert(names.tools.some((t) => t.name === "coach_get_stamp"));
assert(guide.data.stampCoaching.length);
const save = (entry, expectedVersion = 0) => ({
  operation: "saveEveryday",
  athleteId,
  accepted: true,
  expectedVersion,
  idempotencyKey: randomUUID(),
  entry,
});
const write = async (entry, v) => (await call("coach_write", save(entry, v))).data;
const read = async () => (await call("coach_get_today", { athleteId, date: onDate })).data;
const offered = {
  kind: "trail",
  id: randomUUID(),
  title: "After hours",
  why: "Protect some time to yourself",
  step: 1,
  status: "offered",
  quiet: false,
  invitation: "Try taking a moment before switching tasks.",
  criterion: "Reported making time to pause",
};
assert.equal((await write(offered)).version, 1);
assert.equal((await read()).journal.trails[0].status, "offered");
const active = { ...offered, status: "active" };
await write(active, 1);
const award = {
  kind: "stamp",
  id: randomUUID(),
  title: "A still point",
  inscription: "You made that quiet space yours.",
  retired: false,
  series: active.title,
  forStep: { trailId: active.id, step: 1, version: 2 },
  source: { type: "entry", key: "moment:" + win.id, version: 1 },
  art: {
    background: "#48334c",
    alt: "A pale moon above a lilac hill",
    caption: "STILL",
    layers: [
      { ink: "#ffe7a2", x: 62, y: 39, r: 23 },
      { ink: "#9a7dbe", path: "M0 90 Q60 40 100 80 L100 100 L0 100 Z" },
    ],
  },
};
const request = save(award);
const issue = () => rpc("tools/call", { name: "coach_write", arguments: request });
const receipt = await issue();
assert.equal(receipt.structuredContent.data.stamp.title, award.title);
function proof(result) {
  const picture = result.content.find((c) => c.type === "image");
  assert.equal(picture?.mimeType, "image/png");
  const bytes = Buffer.from(picture.data, "base64");
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  assert.equal(bytes.readUInt32BE(16), 420);
  assert.equal(bytes.readUInt32BE(20), 486);
  return picture.data;
}
const ink = proof(receipt);
assert.deepEqual((await issue()).structuredContent, receipt.structuredContent);
const later = await rpc("tools/call", {
  name: "coach_get_stamp",
  arguments: { athleteId, stampId: award.id },
});
assert.equal(proof(later), ink);
const recall = (date) => rpc("tools/call", { name: "coach_get_today", arguments: { athleteId, date } });
assert.equal(proof(await recall(onDate)), ink);
const anotherDay = await recall("2026-12-27");
assert.equal(anotherDay.content.length, 1);
assert.equal(anotherDay.structuredContent.data.journal.stamps[0].art.alt, award.art.alt);
assert.equal(
  anotherDay.structuredContent.data.everyday.rows.some((r) => r.payload.kind === "stamp"),
  false,
);
assert.equal(
  (await read()).everyday.rows.find((r) => r.itemKey === "stamp:" + award.id).payload.art.layers.length,
  award.art.layers.length,
);
assert.equal((await read()).journal.stamps.length, 1);
assert.equal((await read()).journal.stamps[0].date, onDate);
assert.equal((await read()).journal.trails[0].awarded, true);
await write({ ...award, feedback: "I liked the moon." }, 1);
const next = {
  ...active,
  step: 2,
  invitation: "Take that pause outside if you fancy it.",
  criterion: "Tried the pause outdoors",
  feedback: "A smaller step worked.",
};
await write(next, 2);
await write({ ...next, status: "paused" }, 3);
assert.equal((await read()).journal.trails[0].status, "paused");
await write(next, 4);
await write({ kind: "motivation", style: "mixed", preferences: "I like illustrated skies." });
const laterContext = (await call("coach_get_athlete_context", { athleteId })).data.everyday;
assert.equal(laterContext.rows.find((r) => r.payload.kind === "trail").payload.invitation, next.invitation);
assert.equal(laterContext.book.recent[0].feedback, "I liked the moon.");
assert.equal(
  laterContext.rows.find((r) => r.payload.kind === "motivation").payload.preferences,
  "I like illustrated skies.",
);
await write({ ...next, status: "closed" }, 5);
assert.deepEqual((await read()).journal.trails, []);
const hidden = { ...active, id: randomUUID(), title: "Things in bloom", quiet: true };
await write(hidden);
assert.deepEqual((await read()).journal.trails, []);
const other = { ...win, id: randomUUID(), note: "Noticed a flower." };
await write(other);
const surprise = {
  ...award,
  id: randomUUID(),
  title: "A change of season",
  inscription: "You noticed the first flower by the door.",
  series: hidden.title,
  forStep: { trailId: hidden.id, version: 1, step: 1 },
  source: { type: "entry", key: "moment:" + other.id, version: 1 },
  art: {
    background: "#0f5949",
    caption: "BLOOM",
    alt: "A golden flower",
    layers: [
      { ink: "#87ad67", path: "M48 98 L52 45", stroke: 4 },
      { ink: "#fad268", x: 54, y: 40, r: 22 },
      { ink: "#ae382c", x: 54, y: 40, r: 6 },
    ],
  },
};
await write(surprise);
assert.equal((await read()).journal.stamps.length, 2);
await write({ ...surprise, retired: true }, 1);
assert.equal((await read()).journal.stamps.length, 1);
await write({ kind: "recognition", enabled: false });
assert.equal((await read()).journal.stamps, null);
assert.equal((await recall(onDate)).content.length, 1);
await assert.rejects(call("coach_get_stamp", { athleteId, stampId: award.id }), /NOT_FOUND/);
await write({ kind: "recognition", enabled: true }, 1);
assert.equal((await read()).journal.stamps[0].id, award.id);
console.log(
  "Local OAuth + MCP guide, fallback, ledger, trail, award, PNG, repeat, feedback, new clue, pause, surprise, withdrawal and hide passed",
  init.serverInfo,
  names.tools.length,
);
