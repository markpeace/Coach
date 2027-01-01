// This adapter has no HTTP client, database, external account or durable credentials.
import { localClock } from "../../src/domain/everyday";
import { planPayloadSchema, isoDate, feedbackSchema } from "../../src/domain/contracts";
import { adaptLocked, lockDraft, type PlanState } from "../../src/domain/invariants";
import { acceptedRide, type AcceptedRide } from "../../src/domain/cycling";
import {
  calendarCandidate,
  differences,
  readActivity,
  type Readback,
} from "../../src/integrations/trainerday";
import { compareRide, coachingView, type Comparison, type RideResult } from "../../src/domain/ride-evidence";
import { draft, connection, rideKey, type recording } from "./fiction";

type Binding = typeof connection;
type MockEvent = { id: string; account: number; workoutId: number; body: Readback; completed: boolean };
export type DecodedXml = {
  title: string;
  rows: { tag: string; attrs: Record<string, string>; notes: { message: string; timeoffset: string }[] }[];
};
export type Decoder = (xml: string) => DecodedXml;
type Input = Omit<ReturnType<typeof recording>, "raw" | "source" | "alignment"> & {
  raw: unknown;
  source: "fixture" | "unknown" | "strava";
  alignment: "active-time" | "unknown";
};
export function asCalendar(ride: AcceptedRide, decode: Decoder) {
  const candidate = calendarCandidate(ride);
  const { title, rows } = decode(candidate.privateWorkout.zwo);
  let elapsed = 0;
  const steps = rows.map(({ attrs: a, notes, tag }) => {
    const start = elapsed;
    const seconds = Number(a.Duration);
    elapsed += seconds;
    const percent = (s: string) => Math.round(Number(s) * 1e6) / 1e4;
    if (!["SteadyState", "Ramp", "Warmup", "Cooldown"].includes(tag)) throw Error("Unexpected element");
    return {
      start,
      seconds,
      mode: "erg",
      directionKnown: true,
      startPct: percent(a.Power ?? a.PowerLow),
      endPct: percent(a.Power ?? a.PowerHigh),
      rpm: a.Cadence ? Number(a.Cadence) : null,
      notes: notes.map((n) => ({ text: n.message, timeOffset: Number(n.timeoffset) })),
    };
  });
  return { title, date: candidate.inline.calendarDate, seconds: elapsed, ftpWatts: ride.ftpWatts, steps };
}

type Feedback = ReturnType<typeof feedbackSchema.parse>;
type Matched = { session: string; feedback?: Feedback; result?: RideResult; comparison?: Comparison };
type Delivery = { id: string; workoutId: number; ride: AcceptedRide };
type Attempt = { desired: AcceptedRide; prior?: Delivery; idsBefore: string[] };
const sameScope = (caller: Binding, scope: Binding) =>
  caller.athlete === scope.athlete && caller.account === scope.account;
const sameRide = (a: AcceptedRide, b: AcceptedRide) =>
  JSON.stringify({ ...a, version: 0 }) === JSON.stringify({ ...b, version: 0 });

export class RideLab {
  readonly baseline: PlanState;
  plan: PlanState;
  readonly scope: Binding;
  connected = true;
  calendar: MockEvent[] = [];
  delivered: Delivery[] = [];
  pending?: Attempt;
  actuals: Matched[] = [];
  writes = 0;
  checks = 0;
  private decode: Decoder;

  constructor(decode: Decoder, binding = connection, plan = lockDraft(draft(), 1)) {
    this.scope = { ...binding };
    this.decode = decode;
    this.baseline = structuredClone(plan);
    this.plan = structuredClone(plan);
  }
  private check(actor: Binding) {
    if (!sameScope(actor, this.scope) || !this.connected)
      throw Error("No active connection for this athlete and account");
  }
  private get receipt() {
    return this.delivered.at(-1);
  }
  private checkReceipt(d: Delivery) {
    const e = this.calendar.find((e) => e.account === this.scope.account && e.id === d.id);
    if (!e || e.workoutId !== d.workoutId) throw Error("Calendar entry changed or removed");
    if (e.completed) throw Error("Preserve a completed ride");
    const diff = differences(d.ride, e.body);
    if (diff.length) throw Error("Changed externally. " + diff.join(", "));
    return e;
  }
  get current() {
    return acceptedRide(this.plan, rideKey, this.plan.version, this.scope.ftp);
  }
  move(actor: Binding, date: string) {
    this.check(actor);
    isoDate.parse(date);
    if (this.pending || this.actuals.length) throw Error("Resolve or preserve the current ride first");
    if (this.receipt) this.checkReceipt(this.receipt);
    const sessions = this.plan.payload.sessions.map((s) => (s.key === rideKey ? { ...s, date } : s));
    this.plan = adaptLocked(
      this.plan,
      this.plan.version,
      planPayloadSchema.parse({ ...this.plan.payload, sessions }),
    );
  }
  send(actor: Binding, version: number, loseResponse = false) {
    this.check(actor);
    const desired = acceptedRide(this.plan, rideKey, version, actor.ftp);
    if (this.actuals.length) throw Error("Preserve completed training");
    if (this.pending) return this.verify(actor);
    const prior = this.receipt;
    const existing = prior ? this.checkReceipt(prior) : null;
    if (prior && sameRide(prior.ride, desired)) return "already_sent";
    const owned = this.calendar.filter((e) => e.account === actor.account);
    if (owned.some((e) => e.id !== prior?.id && !differences(desired, e.body).length)) return "review";
    const body = asCalendar(desired, this.decode);
    const issues = differences(desired, body);
    if (issues.length) throw Error(issues.join(", "));
    this.pending = { desired, prior, idsBefore: owned.map((e) => e.id) };
    this.writes++;
    if (existing) existing.body = body;
    else
      this.calendar.push({
        id: "mock-event-" + this.writes,
        workoutId: 7000 + this.writes,
        account: actor.account,
        body,
        completed: false,
      });
    return loseResponse ? "uncertain" : this.verify(actor);
  }
  verify(actor: Binding) {
    this.check(actor);
    this.checks++;
    const a = this.pending;
    if (!a) {
      if (!this.receipt) return "unsent";
      this.checkReceipt(this.receipt);
      return "verified";
    }
    if (!sameRide(this.current, a.desired)) return "review";
    const candidates = this.calendar.filter(
      (e) =>
        e.account === actor.account &&
        (a.prior ? e.id === a.prior.id && e.workoutId === a.prior.workoutId : !a.idsBefore.includes(e.id)),
    );
    const matching = candidates.filter((e) => !e.completed && !differences(a.desired, e.body).length);
    if (matching.length !== 1) return "review";
    const { id, workoutId } = matching[0];
    if (
      a.prior &&
      a.prior.ride.date !== a.desired.date &&
      this.calendar.some((e) => e.account === actor.account && !differences(a.prior!.ride, e.body).length)
    )
      return "review";
    this.delivered.push({ id, workoutId, ride: structuredClone(a.desired) });
    this.pending = undefined;
    return "verified";
  }
  manual(actor: Binding, feedback: Feedback) {
    this.check(actor);
    const entry = this.actuals[0] ?? { session: rideKey };
    this.actuals = [{ ...entry, feedback: feedbackSchema.parse(feedback) }];
  }
  receive(actor: Binding, input: Input) {
    this.check(actor);
    if (input.source !== "fixture") throw Error("Only the local generator is allowed");
    const result = readActivity(input.raw, actor.account);
    const prior = this.actuals.find((a) => a.result?.activityId === result.activityId);
    if (prior) return "already_imported";
    const day = localClock(this.scope.zone, new Date(result.start)).date;
    // V2 has no guaranteed event foreign key. A single, unchanged candidate only.
    const delivered = this.receipt;
    if (!delivered || this.pending || !sameRide(delivered.ride, this.current)) return "review";
    const options = this.calendar.filter(
      (e) => e.account === actor.account && e.body.date === day && e.body.title === result.title,
    );
    if (
      options.length !== 1 ||
      options[0].id !== delivered.id ||
      options[0].workoutId !== delivered.workoutId ||
      differences(delivered.ride, options[0].body).length ||
      this.actuals.some((a) => a.result)
    )
      return "review";
    if (Math.abs(result.seconds - delivered.ride.seconds) > delivered.ride.seconds * 0.5) return "review";
    const comparison = compareRide(delivered.ride, result, input.samples, input.alignment);
    this.actuals = [{ session: rideKey, feedback: this.actuals[0]?.feedback, result, comparison }];
    options[0].completed = true;
    return "imported";
  }
  view(actor: Binding, level: "none" | "summary" | "intervals" = "none") {
    this.check(actor);
    const c = this.actuals[0]?.comparison;
    return c
      ? coachingView(c, {
          source: "fictional",
          grant: "intervals",
          consent: level,
          connected: this.connected,
        })
      : null;
  }
  disconnect(actor: Binding) {
    this.check(actor);
    this.connected = false;
    this.pending = undefined;
  }
}
