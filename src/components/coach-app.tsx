/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";
import {
  cloneElement,
  useRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { RideCards } from "./ride-results";
import { StravaPanel, StravaCards } from "./strava-panel";
import { TrainerDayPanel } from "./trainerday-panel";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell, type Athlete } from "./app-shell";
import { DailyJournal, WeekNotes } from "./daily-journal";
import { activities } from "@/domain/stamps";
import { dayLabel } from "./stamp-book";
import type { Of } from "@/domain/everyday";

import { Everyday } from "./everyday";
import { AdaptSession, WorkoutText } from "./adapt-session";
import { localClock, weekOf } from "@/domain/everyday";
import type { PlanSession } from "@/domain/contracts";
type View = "stamps" | "today" | "plan" | "progress" | "athlete" | "workout";
type ApiEnvelope = {
  ok: boolean;
  data?: any;
  error?: { code: string; message: string; details?: unknown };
};
const idk = (name: string) => `${name}:${crypto.randomUUID()}`;
const today = () => new Date().toISOString().slice(0, 10);
const monday = (value = new Date()) => {
  const d = new Date(value);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
};
const plusDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function apiErrorMessage(body: ApiEnvelope) {
  const base = body.error?.message ?? "Coach operation failed";
  if (body.error?.code !== "VALIDATION" || !Array.isArray(body.error.details)) return base;
  const issue = body.error.details[0] as { path?: Array<string | number>; message?: string } | undefined;
  if (!issue?.message) return base;
  const path = Array.isArray(issue.path) && issue.path.length ? `${issue.path.join(".")}: ` : "";
  return `${base}. ${path}${issue.message}`;
}
async function action(operation: Record<string, unknown>): Promise<any> {
  const response = await fetch("/api/v1/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(operation),
  });
  const body = (await response.json()) as ApiEnvelope;
  if (!body.ok) throw Object.assign(new Error(apiErrorMessage(body)), { code: body.error?.code });
  return body.data;
}

export function CoachApp({ view }: { view: View }) {
  const [ready, setReady] = useState(false);
  const [athletes, setAthletes] = useState<Athlete[]>([]);
  const [athleteId, setAthleteId] = useState("");
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const params = useSearchParams();
  const [weekStart, setWeekStart] = useState(() => {
    const requested = view === "plan" || view === "progress" ? params.get("weekStart") : null;
    return requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && Number.isFinite(Date.parse(requested))
      ? requested
      : monday();
  });
  const dated = params.get("date");
  const requestedDay =
    view === "today" &&
    dated &&
    /^\d{4}-\d{2}-\d{2}$/.test(dated) &&
    Number.isFinite(Date.parse(dated)) &&
    plusDays(dated, 0) === dated
      ? dated
      : null;
  const [selectedDate, setSelectedDate] = useState(requestedDay ?? today());
  const daily = view === "today" || view === "stamps";
  const scope = useRef("");
  const request = useRef(0);
  const changeScope = useCallback(
    (id: string, list: Athlete[]) => {
      if (scope.current === id) return;
      scope.current = id;
      request.current++;
      const date = localClock(list.find((a) => a.id === id)?.timezone ?? "UTC").date;
      setSelectedDate(requestedDay ?? date);
      if ((view !== "plan" && view !== "progress") || !params.get("weekStart")) setWeekStart(weekOf(date));
      setAthleteId(id);
      setData(null);
      setMessage("");
      setError("");
    },
    [params, requestedDay, view],
  );
  const loadAthletes = useCallback(async () => {
    try {
      const list = (await action({ operation: "listAthletes" })) as Athlete[];
      setAthletes(list);
      setReady(true);
      const saved = localStorage.getItem("coach-athlete");
      const next = list.some((a) => a.id === saved) ? saved : (list[0]?.id ?? "");
      changeScope(list.some((a) => a.id === scope.current) ? scope.current : (next ?? ""), list);
    } catch (e) {
      setError((e as Error).message);
      setReady(true);
    }
  }, [changeScope]);
  const load = useCallback(async () => {
    if (!athleteId || scope.current !== athleteId) return;
    const n = ++request.current;
    const display = (value: unknown) => {
      if (request.current === n) setData(value);
    };
    setError("");
    try {
      if (view === "athlete") display(await action({ operation: "getAthleteContext", athleteId }));
      if (view === "plan")
        display(
          await action({ operation: "getPlan", athleteId, weekStart }).catch((e: any) =>
            e.code === "NOT_FOUND" ? null : Promise.reject(e),
          ),
        );
      if (view === "progress")
        display(
          await action({
            operation: "getProgress",
            athleteId,
            periodStart: weekStart,
            periodEnd: plusDays(weekStart, 6),
            historyStart: plusDays(weekStart, -180),
          }),
        );
      if (view === "workout") {
        const planId = params.get("planId");
        const sessionKey = params.get("sessionKey");
        if (!planId || !sessionKey) throw new Error("Workout link is incomplete");
        const plan = await action({ operation: "getPlan", athleteId, planId });
        let workout = plan.workouts.find((w: any) => w.sessionKey === sessionKey);
        if (request.current !== n) return;
        if (!workout)
          workout = await action({
            operation: "startWorkout",
            athleteId,
            planId,
            sessionKey,
            expectedPlanVersion: plan.plan.version,
            idempotencyKey: `start-workout:${athleteId}:${planId}:${sessionKey}`,
          });
        if (request.current !== n) return;
        const session = plan.current.payload.sessions.find((s: any) => s.key === sessionKey);
        display({ plan, session, workout });
      }
    } catch (e) {
      if (request.current === n) {
        setError((e as Error).message);
        setData(null);
      }
    }
  }, [athleteId, params, view, weekStart]);
  useEffect(() => {
    void loadAthletes();
  }, [loadAthletes]);
  const refreshDay = useCallback(async () => {
    if (!athleteId || scope.current !== athleteId) return;
    const n = ++request.current;
    setError("");
    try {
      const next = await action({ operation: "getToday", athleteId, date: selectedDate });
      if (request.current === n && next.athleteId === athleteId && next.date === selectedDate) {
        setData(next);
        return next;
      }
    } catch (e) {
      if (request.current === n) {
        setData(null);
        setError((e as Error).message);
      }
    }
  }, [athleteId, selectedDate]);
  useEffect(() => {
    if (requestedDay) setSelectedDate(requestedDay);
  }, [requestedDay]);
  useEffect(() => {
    if (!athleteId) return;
    localStorage.setItem("coach-athlete", athleteId);
    if (daily) void refreshDay();
    else void load();
    const invalidate = () => {
      request.current++;
    };
    return invalidate;
  }, [athleteId, load, daily, refreshDay]);
  async function run(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      if (scope.current !== athleteId) return;
      setMessage(success);
      await load();
      await loadAthletes();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const selected = athletes.find((a) => a.id === athleteId);
  const currentDate =
    view === "today"
      ? selectedDate
      : view === "athlete"
        ? localClock(selected?.timezone ?? "UTC").date
        : weekStart;
  function changeWeek(value: string) {
    if (!value || weekStart === value) return;
    request.current++;
    setWeekStart(value);
    setData(null);
    setMessage("");
  }
  const ed =
    selected && view !== "workout" && view !== "today" && view !== "stamps" ? (
      <Everyday
        key={view + athleteId + currentDate}
        call={action}
        view={view}
        date={currentDate}
        athleteId={athleteId}
      />
    ) : null;
  if (!ready)
    return (
      <p className="loading" role="status">
        Opening Coach…
      </p>
    );
  if (error && !athletes.length)
    return (
      <main className="app">
        <p role="alert" className="error">
          {error}
        </p>
        <button className="button" onClick={() => window.location.reload()}>
          Try again
        </button>
      </main>
    );
  return (
    <AppShell athletes={athletes} athleteId={athleteId} onAthlete={(id) => changeScope(id, athletes)}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {view === "athlete" && (
        <AthleteView
          key={athleteId}
          everyday={ed}
          data={data}
          athleteId={athleteId}
          busy={busy}
          run={run}
        />
      )}
      {view === "plan" && (
        <PlanView
          key={athleteId + weekStart}
          data={data}
          athleteId={athleteId}
          weekStart={weekStart}
          setWeekStart={changeWeek}
          busy={busy}
          run={run}
        />
      )}
      {daily && (
        <DailyJournal
          key={athleteId + selectedDate}
          book={view === "stamps"}
          data={data}
          error={error}
          athlete={selected}
          date={selectedDate}
          setDate={(d) => {
            if (d !== selectedDate) {
              request.current++;
              setSelectedDate(d);
            }
          }}
          call={action}
          refresh={refreshDay}
        />
      )}
      {view === "workout" && (
        <WorkoutView
          key={athleteId + (data?.workout?.id ?? "")}
          data={data}
          athleteId={athleteId}
          busy={busy}
          run={run}
          router={router}
        />
      )}
      {view === "progress" && (
        <ProgressView
          key={athleteId + weekStart}
          everyday={ed}
          data={data}
          athleteId={athleteId}
          weekStart={weekStart}
          setWeekStart={changeWeek}
          busy={busy}
          run={run}
        />
      )}
      {view === "plan" && ed}
    </AppShell>
  );
}

type Run = (work: () => Promise<unknown>, message: string) => Promise<void>;
function Field({
  label,
  name,
  type = "text",
  defaultValue,
  required = true,
  children,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  required?: boolean;
  placeholder?: string;
  children?: ReactNode;
}) {
  const id = `field-${useId().replaceAll(":", "")}`;
  const control =
    children && isValidElement(children) ? (
      cloneElement(children as ReactElement<{ id?: string; required?: boolean }>, { id, required })
    ) : (
      <input id={id} name={name} type={type} defaultValue={defaultValue} required={required} />
    );
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {control}
    </div>
  );
}
function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button className="button" disabled={busy}>
      {busy ? "Saving…" : children}
    </button>
  );
}
function formData(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

function AthleteView({
  data,
  athleteId,
  busy,
  run,
  everyday,
}: {
  everyday: ReactNode;
  data: any;
  athleteId: string;
  busy: boolean;
  run: Run;
}) {
  const entries: any[] = data?.entries ?? [];
  const goals = entries.filter((e) => e.kind === "goal");
  async function create(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    await run(
      () =>
        action({
          operation: "createAthlete",
          name: f.get("name"),
          displayName: f.get("name"),
          timezone: f.get("timezone"),
          idempotencyKey: idk("create-athlete"),
        }),
      "Athlete created. Select them above to continue.",
    );
  }
  async function persona(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    await run(
      () =>
        action({
          operation: "upsertPersona",
          athleteId,
          persona: {
            coachName: f.get("coachName"),
            styleBrief: f.get("styleBrief"),
            warmth: f.get("warmth"),
            explanation: f.get("explanation"),
            challenge: f.get("challenge"),
          },
          idempotencyKey: idk("persona"),
        }),
      "Coach persona saved",
    );
  }
  async function addContext(kind: string, e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    let payload: any;
    if (kind === "priority")
      payload = { area: f.get("area"), level: f.get("level"), note: f.get("note") || undefined };
    if (kind === "preference") payload = { text: f.get("text") };
    if (kind === "goal")
      payload = {
        title: f.get("title"),
        description: f.get("description"),
        type: f.get("type"),
        priority: f.get("priority"),
        status: "active",
        baseline: f.get("baseline") || undefined,
        targetValue: f.get("targetValue") ? Number(f.get("targetValue")) : undefined,
        targetUnit: f.get("targetUnit") || undefined,
        qualitativeTarget: f.get("qualitativeTarget") || undefined,
        targetDate: f.get("targetDate") || undefined,
        indicators: String(f.get("indicators") || "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      };
    if (kind === "event")
      payload = {
        name: f.get("name"),
        type: f.get("type"),
        date: f.get("date"),
        details: f.get("details") || undefined,
        targetOutcome: f.get("targetOutcome") || undefined,
        linkedGoalIds: f.get("goalId") ? [f.get("goalId")] : [],
      };
    if (kind === "location")
      payload = {
        name: f.get("name"),
        kind: f.get("type"),
        temporary: f.get("temporary") === "on",
        equipment: String(f.get("equipment") || "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
          .map((name) => ({ name, type: "other", attributes: {} })),
      };
    await run(
      () =>
        action({
          operation: "addContext",
          athleteId,
          kind,
          data: payload,
          idempotencyKey: idk(`add-${kind}`),
        }),
      `${kind[0].toUpperCase() + kind.slice(1)} saved`,
    );
  }
  async function defineMetric(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    await run(
      () =>
        action({
          operation: "defineMetric",
          athleteId,
          definition: { key: f.get("key"), displayName: f.get("displayName"), unit: f.get("unit") },
          idempotencyKey: idk("define-metric"),
        }),
      "Metric added",
    );
  }
  async function recordMetric(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    await run(
      () =>
        action({
          operation: "recordMetric",
          athleteId,
          reading: {
            definitionId: f.get("definitionId"),
            measuredAt: new Date(String(f.get("date"))).toISOString(),
            value: Number(f.get("value")),
            source: { kind: "manual", label: "Coach app" },
          },
          idempotencyKey: idk("record-metric"),
        }),
      "Metric reading recorded",
    );
  }
  async function retireContext(contextId: string) {
    if (!window.confirm("Remove this entry from active athlete context?")) return;
    await run(
      () =>
        action({ operation: "retireContext", athleteId, contextId, idempotencyKey: idk("retire-context") }),
      "Context entry removed",
    );
  }
  async function deactivateAthlete() {
    if (
      !window.confirm(
        "Deactivate this athlete? Their history will be retained, but they will no longer appear in the selector.",
      )
    )
      return;
    await run(
      () =>
        action({
          operation: "updateAthlete",
          athleteId,
          active: false,
          idempotencyKey: idk("deactivate-athlete"),
        }),
      "Athlete deactivated",
    );
  }
  const personaEntry = entries.find((e) => e.kind === "persona");
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Your profile</p>
          <h1>{data?.athlete?.displayName ?? "Who is Coach training?"}</h1>
          <p>Choose what you want to work on and how you’d like to be coached.</p>
        </div>
        {data?.athlete && (
          <div className="card accent">
            <span className="eyebrow" style={{ color: "#ffcd96" }}>
              Your trainer
            </span>
            <h2 style={{ marginTop: 8 }}>
              {personaEntry?.data?.coachName ? "Coach " + personaEntry.data.coachName : "Meet your coach"}
            </h2>
            <p className="muted">
              {personaEntry?.data?.styleBrief ?? "Choose a name and coaching style below."}
            </p>
          </div>
        )}
      </section>
      {athleteId && data?.athlete?.id===athleteId && <TrainerDayPanel key={athleteId} athleteId={athleteId} call={action} />}
      {athleteId && data?.athlete?.id===athleteId && <StravaPanel key={athleteId} athleteId={athleteId} call={action} />}
      {everyday}
      <div className="settings">
        <details className="card" open={!athleteId}>
          <summary>Add an athlete</summary>
          <form onSubmit={create}>
            <Field label="Athlete name" name="name" />
            <Field label="Timezone" name="timezone" defaultValue="Europe/London" />
            <Submit busy={busy}>Create athlete</Submit>
          </form>
        </details>
        {!athleteId ? (
          <section className="card">
            <h2>Select an athlete</h2>
            <p className="muted">Create an athlete, then choose them from the selector above.</p>
          </section>
        ) : (
          <>
            <details className="card">
              <summary>Coaching style</summary>
              <form onSubmit={persona}>
                <Field
                  label="Coach forename"
                  name="coachName"
                  defaultValue={personaEntry?.data?.coachName}
                />
                <Field label="Style brief" name="styleBrief">
                  <textarea
                    id="styleBrief"
                    name="styleBrief"
                    defaultValue={
                      personaEntry?.data?.styleBrief ??
                      "Warm, direct and grounded. Explain the reason for important choices."
                    }
                  />
                </Field>
                <div className="grid">
                  <Field label="Warmth" name="warmth">
                    <select name="warmth" id="warmth">
                      <option value="balanced">Balanced</option>
                      <option value="high">High</option>
                      <option value="low">Low</option>
                    </select>
                  </Field>
                  <Field label="Explanation" name="explanation">
                    <select name="explanation" id="explanation">
                      <option value="balanced">Balanced</option>
                      <option value="concise">Concise</option>
                      <option value="detailed">Detailed</option>
                    </select>
                  </Field>
                  <Field label="Challenge" name="challenge">
                    <select name="challenge" id="challenge">
                      <option value="balanced">Balanced</option>
                      <option value="challenging">Challenging</option>
                      <option value="restrained">Restrained</option>
                    </select>
                  </Field>
                </div>
                <Submit busy={busy}>Save persona</Submit>
              </form>
            </details>
            <details className="card">
              <summary>Training priorities</summary>
              <EntryList
                entries={entries.filter((e) => e.kind === "priority")}
                onRetire={retireContext}
                busy={busy}
              />
              <form onSubmit={(e) => addContext("priority", e)}>
                <Field label="Area" name="area" />
                <Field label="Emphasis" name="level">
                  <select id="level" name="level">
                    <option value="primary">Primary</option>
                    <option value="develop">Develop</option>
                    <option value="maintain">Maintain</option>
                    <option value="not_prioritised">Not currently prioritised</option>
                  </select>
                </Field>
                <Field label="Note" name="note" required={false} />
                <Submit busy={busy}>Add priority</Submit>
              </form>
            </details>
            <details className="card">
              <summary>Preferences</summary>
              <EntryList
                entries={entries.filter((e) => e.kind === "preference")}
                onRetire={retireContext}
                busy={busy}
              />
              <form onSubmit={(e) => addContext("preference", e)}>
                <Field label="Explicit training preference" name="text" />
                <Submit busy={busy}>Add preference</Submit>
              </form>
            </details>
            <details className="card">
              <summary>Training goals</summary>
              <EntryList entries={goals} onRetire={retireContext} busy={busy} />
              <form onSubmit={(e) => addContext("goal", e)}>
                <Field label="Goal title" name="title" />
                <Field label="Description" name="description">
                  <textarea id="description" name="description" />
                </Field>
                <Field label="Goal type" name="type">
                  <select id="type" name="type">
                    <option value="performance">Performance</option>
                    <option value="physique">Physique</option>
                    <option value="health_fitness">Health / fitness</option>
                    <option value="body_composition">Body composition</option>
                    <option value="capability">Capability</option>
                  </select>
                </Field>
                <Field label="Priority" name="priority">
                  <select id="priority" name="priority">
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </Field>
                <Field label="Baseline (optional)" name="baseline" required={false} />
                <div className="grid">
                  <Field label="Numeric target" name="targetValue" type="number" required={false} />
                  <Field label="Unit" name="targetUnit" required={false} />
                </div>
                <Field label="Qualitative target" name="qualitativeTarget" required={false} />
                <Field label="Target date" name="targetDate" type="date" required={false} />
                <Field label="Progress indicators, comma separated" name="indicators" required={false} />
                <Submit busy={busy}>Add goal</Submit>
              </form>
            </details>
            <details className="card">
              <summary>Events</summary>
              <EntryList
                entries={entries.filter((e) => e.kind === "event")}
                onRetire={retireContext}
                busy={busy}
              />
              <form onSubmit={(e) => addContext("event", e)}>
                <Field label="Event name" name="name" />
                <Field label="Event type" name="type" defaultValue="Race" />
                <Field label="Date" name="date" type="date" />
                <Field label="Details" name="details" required={false} />
                <Field label="Target outcome" name="targetOutcome" required={false} />
                {goals.length > 0 && (
                  <Field label="Linked goal" name="goalId" required={false}>
                    <select id="goalId" name="goalId">
                      <option value="">None</option>
                      {goals.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.data.title}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Submit busy={busy}>Add event</Submit>
              </form>
            </details>
            <details className="card">
              <summary>Locations & equipment</summary>
              <EntryList
                entries={entries.filter((e) => e.kind === "location")}
                onRetire={retireContext}
                busy={busy}
              />
              <form onSubmit={(e) => addContext("location", e)}>
                <Field label="Location name" name="name" />
                <Field label="Location type" name="type">
                  <select id="type" name="type">
                    <option value="home">Home</option>
                    <option value="gym">Gym</option>
                    <option value="outdoors">Outdoors</option>
                    <option value="travel">Travel</option>
                    <option value="other">Other</option>
                  </select>
                </Field>
                <Field label="Equipment, comma separated" name="equipment" required={false} />
                <label className="row">
                  <input name="temporary" type="checkbox" style={{ width: "auto" }} /> Temporary / travel
                  location
                </label>
                <br />
                <Submit busy={busy}>Add location</Submit>
              </form>
            </details>
            <details className="card">
              <summary>Manage athlete</summary>
              <p className="muted">
                Deactivate an accidental or no-longer-used athlete without deleting their history.
              </p>
              <button type="button" className="button warn" onClick={deactivateAthlete} disabled={busy}>
                Deactivate athlete
              </button>
            </details>
            <details className="card">
              <summary>Measurements</summary>
              <p className="muted">
                Only add measurements that help you. You can follow strength, waist or other changes over
                time without a weight goal.
              </p>
              {(data?.metrics ?? []).map((m: any) => (
                <div className="item" key={m.id}>
                  <strong>{m.displayName}</strong> <span className="pill">{m.unit}</span>
                  {m.readings?.[0] && (
                    <p>
                      <span className="metric">{m.readings[0].value}</span> {m.unit}
                      <br />
                      <small className="muted">
                        {new Date(m.readings[0].measuredAt).toLocaleDateString()} · {m.readings[0].source}
                      </small>
                    </p>
                  )}
                </div>
              ))}
              <details>
                <summary>Add metric definition</summary>
                <form onSubmit={defineMetric}>
                  <Field label="Key, e.g. body_weight" name="key" />
                  <Field label="Display name" name="displayName" />
                  <Field label="Unit" name="unit" />
                  <Submit busy={busy}>Add metric</Submit>
                </form>
              </details>
              {data?.metrics?.length > 0 && (
                <details>
                  <summary>Record a reading</summary>
                  <form onSubmit={recordMetric}>
                    <Field label="Metric" name="definitionId">
                      <select id="definitionId" name="definitionId">
                        {data.metrics.map((m: any) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName} ({m.unit})
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Value" name="value" type="number" />
                    <Field label="Date" name="date" type="date" defaultValue={today()} />
                    <Submit busy={busy}>Record reading</Submit>
                  </form>
                </details>
              )}
            </details>
          </>
        )}
      </div>
    </>
  );
}

function EntryList({
  entries,
  onRetire,
  busy = false,
}: {
  entries: any[];
  onRetire?: (contextId: string) => Promise<void>;
  busy?: boolean;
}) {
  return (
    <div className="list">
      {entries.map((entry) => (
        <div key={entry.id} className="item">
          <div className="spread">
            <div>
              <strong>
                {entry.data.title ??
                  entry.data.area ??
                  entry.data.name ??
                  entry.data.text ??
                  "Untitled entry"}
              </strong>
              {entry.data.level && (
                <>
                  {" "}
                  <span className="pill">{String(entry.data.level).replaceAll("_", " ")}</span>
                </>
              )}
            </div>
            {onRetire && (
              <button
                type="button"
                className="button ghost small"
                disabled={busy}
                onClick={() => void onRetire(entry.id)}
              >
                Remove
              </button>
            )}
          </div>
          <p className="muted">
            {entry.data.description ??
              entry.data.qualitativeTarget ??
              entry.data.note ??
              entry.data.details}
            {entry.data.equipment?.length
              ? ` · ${entry.data.equipment.map((x: any) => x.name).join(", ")}`
              : ""}
          </p>
        </div>
      ))}
    </div>
  );
}

function PlanView({
  data,
  athleteId,
  weekStart,
  setWeekStart,
  busy,
  run,
}: {
  data: any;
  athleteId: string;
  weekStart: string;
  setWeekStart: (v: string) => void;
  busy: boolean;
  run: Run;
}) {
  async function weekly(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    const kind = String(f.get("kind"));
    const date = String(f.get("date"));
    await run(
      () =>
        action({
          operation: "setWeeklyContext",
          athleteId,
          entry: {
            kind,
            weekStart,
            effectiveFrom: date,
            effectiveTo: kind === "temporary" ? String(f.get("to")) : date,
            data: {
              date,
              durationMinutes: f.get("duration") ? Number(f.get("duration")) : undefined,
              window: f.get("window") || undefined,
              title: f.get("title") || undefined,
              note: f.get("note") || undefined,
            },
          },
          idempotencyKey: idk("weekly-context"),
        }),
      "Weekly context saved",
    );
  }
  async function draft(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    const modality = String(f.get("modality"));
    const common = {
      key: `${modality}-${String(f.get("date"))}`,
      date: f.get("date"),
      title: f.get("title"),
      intendedStimulus: f.get("stimulus"),
      durationMinutes: Number(f.get("duration")),
      coachCue: f.get("cue") || undefined,
      rationale: f.get("sessionRationale") || undefined,
    };
    let session: any;
    if (modality === "strength")
      session = {
        ...common,
        modality,
        prescription: {
          exercises: [
            {
              exerciseName: f.get("exercise") || "Dumbbell bench press",
              cue: "Controlled reps with a stable shoulder position",
              sets: [
                {
                  reps: Number(f.get("reps") || 10),
                  load: Number(f.get("load") || 0),
                  unit: "kg",
                  restSeconds: 90,
                },
                {
                  reps: Number(f.get("reps") || 10),
                  load: Number(f.get("load") || 0),
                  unit: "kg",
                  restSeconds: 90,
                },
                {
                  reps: Number(f.get("reps") || 10),
                  load: Number(f.get("load") || 0),
                  unit: "kg",
                  restSeconds: 90,
                },
              ],
            },
          ],
        },
      };
    if (modality === "run")
      session = {
        ...common,
        modality,
        prescription: {
          durationMinutes: Number(f.get("duration")),
          intensity: f.get("intensity") || "Easy conversational effort",
        },
      };
    if (modality === "cycle")
      session = {
        ...common,
        modality,
        prescription: {
          durationMinutes: Number(f.get("duration")),
          intensity: f.get("intensity") || "Steady aerobic",
          zwiftWorkout: f.get("zwift") || undefined,
        },
      };
    await run(
      () =>
        action({
          operation: "createDraftPlan",
          athleteId,
          weekStart,
          plan: { rationale: f.get("planRationale"), sessions: [session] },
          idempotencyKey: idk("draft-plan"),
        }),
      "Draft week created",
    );
  }
  async function lock(trainerDay?: "syncWeek"|"coachOnly") {
    await run(
      () =>
        action({
          operation: "lockPlan",
          athleteId,
          planId: data.plan.id,
          expectedVersion: data.plan.version,
          confirmation: "lock",
          trainerDay,
          idempotencyKey: idk("lock-plan"),
        }),
      "Week locked. This version is now the accepted baseline.",
    );
  }
  async function revise(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    await run(
      () =>
        action({
          operation: "reviseDraftPlan",
          athleteId,
          planId: data.plan.id,
          expectedVersion: data.plan.version,
          plan: { ...data.current.payload, rationale: f.get("rationale") },
          idempotencyKey: idk("revise-plan"),
        }),
      "Draft revised",
    );
  }
  async function adapt(updated: PlanSession, reason: string) {
    const sessions = data.current.payload.sessions.map((s: PlanSession) =>
      s.key === updated.key ? updated : s,
    );
    await run(
      () =>
        action({
          operation: "adaptPlan",
          athleteId,
          planId: data.plan.id,
          expectedVersion: data.plan.version,
          reason,
          plan: { ...data.current.payload, sessions },
          accepted: true,
          idempotencyKey: idk("adapt-plan"),
        }),
      "Changes accepted. Original plan kept.",
    );
  }
  const plan = data?.plan;
  const current = data?.current?.payload;
  const adapted = plan?.baselineVersion && plan.version !== plan.baselineVersion;
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Plan</p>
          <h1>Your week</h1>
          <p>Choose a week to see your sessions or make room for a change of plans.</p>
        </div>
        <div className="card">
          <Field label="Week starting" name="week">
            <input id="week" type="date" value={weekStart} onChange={(e) => setWeekStart(e.target.value)} />
          </Field>
          <button
            className="button secondary"
            onClick={() => setWeekStart(monday(new Date(`${weekStart}T12:00:00Z`)))}
          >
            Go to Monday
          </button>
        </div>
      </section>
      {!athleteId ? (
        <p className="notice">Create or select an athlete first.</p>
      ) : (
        <div className="stack">
          <details className="card">
            <summary>Add availability or a change of plans</summary>
            <form onSubmit={weekly}>
              <Field label="Kind" name="kind">
                <select id="kind" name="kind">
                  <option value="availability">Availability</option>
                  <option value="anchor">Fixed anchor</option>
                  <option value="temporary">Temporary context</option>
                </select>
              </Field>
              <Field label="Date / start" name="date" type="date" defaultValue={weekStart} />
              <Field
                label="End date (for temporary context)"
                name="to"
                type="date"
                defaultValue={plusDays(weekStart, 6)}
                required={false}
              />
              <Field label="Available duration (minutes)" name="duration" type="number" required={false} />
              <Field label="Window" name="window" placeholder={undefined} required={false} />
              <Field label="Title" name="title" required={false} />
              <Field label="Context or constraint" name="note" required={false} />
              <Submit busy={busy}>Save availability</Submit>
            </form>
          </details>
          {!plan ? (
            <section className="card make-plan">
              <h2>A fresh week</h2>
              <p className="muted">Plan the week in chat with Coach or start with one session here.</p>
              <details>
                <summary>Plan a session</summary>
                <form onSubmit={draft}>
                  <Field
                    label="Why this week works"
                    name="planRationale"
                    defaultValue="A realistic week shaped around the athlete's priorities and available recovery."
                  />
                  <Field label="Session date" name="date" type="date" defaultValue={weekStart} />
                  <Field label="Modality" name="modality">
                    <select id="modality" name="modality">
                      <option value="strength">Strength</option>
                      <option value="run">Run</option>
                      <option value="cycle">Cycle</option>
                    </select>
                  </Field>
                  <Field label="Session title" name="title" defaultValue="Primary training session" />
                  <Field
                    label="Purpose of the session"
                    name="stimulus"
                    defaultValue="Progress the primary goal with recoverable work"
                  />
                  <Field label="Duration (minutes)" name="duration" type="number" defaultValue={45} />
                  <Field label="Coach cue" name="cue" required={false} />
                  <Field label="Session rationale" name="sessionRationale" required={false} />
                  <Field
                    label="Strength exercise"
                    name="exercise"
                    defaultValue="Dumbbell bench press"
                    required={false}
                  />
                  <div className="grid">
                    <Field
                      label="Target reps"
                      name="reps"
                      type="number"
                      defaultValue={10}
                      required={false}
                    />
                    <Field label="Load (kg)" name="load" type="number" defaultValue={12} required={false} />
                  </div>
                  <Field label="Run/cycle intensity" name="intensity" required={false} />
                  <Field label="Named Zwift workout" name="zwift" required={false} />
                  <Submit busy={busy}>Create draft week</Submit>
                </form>
              </details>
            </section>
          ) : (
            <section className="card" style={{ gridColumn: "1 / -1" }}>
              <div className="spread">
                <div>
                  <span className="pill">{plan.status}</span>
                  {adapted && <span className="pill adapted">adapted</span>}
                  <h2 style={{ marginTop: 10 }}>Week of {dayLabel(plan.weekStart)}</h2>
                  <p className="muted">
                    Version {plan.version}
                    {plan.baselineVersion ? ` · accepted baseline v${plan.baselineVersion}` : ""}
                  </p>
                </div>
                {plan.status === "draft" && (
                  data.calendarConnected && current.sessions.some((s:PlanSession)=>s.modality==="cycle"&&s.prescription.ride) ?
                  <div className="row">
                    <button className="button" onClick={()=>lock("syncWeek")} disabled={busy}>Lock and sync rides</button>
                    <button className="button secondary" onClick={()=>lock("coachOnly")} disabled={busy}>Lock in Coach only</button>
                  </div> :
                  <button className="button" onClick={()=>lock()} disabled={busy}>Lock week</button>
                )}
              </div>
              <p>{current.rationale}</p>
              {plan.status==="locked" && (data.calendarTracked||current.sessions.some((s:PlanSession)=>s.modality==="cycle"&&s.prescription.ride)) && (
                <TrainerDayPanel key={[athleteId,plan.id,plan.version].join("/")} athleteId={athleteId} call={action} week={{planId:plan.id,version:plan.version}}
                  rides={current.sessions.filter((s: PlanSession)=>s.modality==="cycle"&&s.prescription.ride).map((s:PlanSession)=>({
                    label:s.date+" · "+s.title,target:{type:"plan",planId:plan.id,version:plan.version,sessionKey:s.key}
                  }))} />
              )}
              <div className="grid">
                {current.sessions.map((s: any) => (
                  <SessionCard key={s.key} session={s} plan={plan} />
                ))}
              </div>
              {plan.status === "draft" && (
                <form onSubmit={revise}>
                  <Field label="Revise plan rationale" name="rationale" defaultValue={current.rationale} />
                  <Submit busy={busy}>Save revision</Submit>
                </form>
              )}
              {plan.status === "locked" && (
                <AdaptSession
                  key={plan.version}
                  sessions={current.sessions}
                  started={data.workouts.map((w: any) => w.sessionKey)}
                  accept={adapt}
                  busy={busy}
                />
              )}
              {data.baseline && (
                <details>
                  <summary>Accepted baseline</summary>
                  <p>{data.baseline.payload.rationale}</p>
                  {data.baseline.payload.sessions.map((s: PlanSession) => (
                    <article key={s.key}>
                      <h3>
                        {dayLabel(s.date)} · {s.title}
                      </h3>
                      <WorkoutText session={s} />
                    </article>
                  ))}
                </details>
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}

function SessionCard({ session, plan }: { session: any; plan: any }) {
  return (
    <article className="card session">
      <div className="spread">
        <span className="pill">{session.modality}</span>
        <small className="muted">
          {dayLabel(session.date, { weekday: "short", day: "numeric", month: "short" })} ·{" "}
          {session.durationMinutes} min
        </small>
      </div>
      <h3 style={{ marginTop: 12 }}>{session.title}</h3>
      <p>
        <strong>{session.intendedStimulus}</strong>
      </p>
      <p className="muted">{session.coachCue}</p>
      <details>
        <summary>Prescription</summary>
        <WorkoutText session={session} />
      </details>
      {plan.status === "locked" && (
        <a
          className="button secondary"
          style={{ marginTop: 12 }}
          href={`/workout?planId=${plan.id}&sessionKey=${encodeURIComponent(session.key)}`}
        >
          Open workout
        </a>
      )}
    </article>
  );
}

function WorkoutView({
  data,
  athleteId,
  busy,
  run,
  router,
}: {
  data: any;
  athleteId: string;
  busy: boolean;
  run: Run;
  router: ReturnType<typeof useRouter>;
}) {
  const [exerciseIndex, pickExercise] = useState(0);
  const [timer, setTimer] = useState(0);
  useEffect(() => {
    if (timer <= 0) return;
    const t = setInterval(() => setTimer((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [timer]);
  const workout = data?.workout;
  const session = data?.session;
  async function logSet(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    await run(
      () =>
        action({
          operation: "logSet",
          athleteId,
          workoutId: workout.id,
          expectedVersion: workout.version,
          exerciseName: f.get("exerciseName"),
          setIndex: Number(f.get("setIndex")),
          reps: f.get("reps") ? Number(f.get("reps")) : undefined,
          load: f.get("load") ? Number(f.get("load")) : undefined,
          unit: "kg",
          idempotencyKey: idk("log-set"),
        }),
      "Set logged",
    );
    setTimer(Number(f.get("rest") || 0));
  }
  async function complete(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    const evidence = f.get("evidenceDescription")
      ? {
          source: {
            kind: "athlete_evidence",
            label: String(f.get("evidenceLabel") || "Athlete-provided screenshot/file"),
            confidence: f.get("confidence") || undefined,
          },
          description: f.get("evidenceDescription"),
          fields: String(f.get("evidenceFields") || "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
          retainedRaw: false,
        }
      : undefined;
    await run(
      () =>
        action({
          operation: "completeWorkout",
          athleteId,
          workoutId: workout.id,
          expectedVersion: workout.version,
          outcome: f.get("outcome"),
          actual: {
            durationMinutes: f.get("duration") ? Number(f.get("duration")) : undefined,
            distanceKm: f.get("distance") ? Number(f.get("distance")) : undefined,
            pace: f.get("pace") || undefined,
            averageHeartRate: f.get("hr") ? Number(f.get("hr")) : undefined,
            averagePower: f.get("power") ? Number(f.get("power")) : undefined,
            result: f.get("result") || undefined,
            source: { kind: f.get("source"), label: f.get("sourceLabel") || "Coach app" },
          },
          feedback: f.get("difficulty")
            ? { difficulty: f.get("difficulty"), note: f.get("feedback") || undefined }
            : undefined,
          evidence: evidence ? [evidence] : [],
          coachInterpretation: f.get("interpretation") || undefined,
          idempotencyKey: idk("complete-workout"),
        }),
      "Workout saved",
    );
  }
  if (!session || !workout) return <p className="notice">Opening workout…</p>;
  if (["completed", "partial", "skipped", "missed"].includes(workout.status))
    return (
      <>
        <p className="eyebrow">Workout saved</p>
        <h1>{session.title}</h1>
        <section className="card">
          <span className="pill">{workout.status}</span>
          <h2>Saved to your training history</h2>
          <p className="muted">
            {workout.status.replaceAll("_", " ")} · {workout.actual?.result ?? session.intendedStimulus}
          </p>
          <button className="button" onClick={() => router.push("/progress")}>
            View progress
          </button>
        </section>
      </>
    );
  const exercise =
    session.modality === "strength"
      ? (session.prescription.exercises[exerciseIndex] ?? session.prescription.exercises[0])
      : null;
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Active workout · {session.modality}</p>
          <h1>{session.title}</h1>
          <p>{session.intendedStimulus}</p>
        </div>
        <div className="card accent">
          <p className="eyebrow" style={{ color: "#ffcd96" }}>
            Rest timer
          </p>
          <div className="timer">
            {Math.floor(timer / 60)}:{String(timer % 60).padStart(2, "0")}
          </div>
          <div className="row">
            <button className="button secondary" onClick={() => setTimer(60)}>
              1:00
            </button>
            <button className="button secondary" onClick={() => setTimer(90)}>
              1:30
            </button>
            <button className="button ghost" style={{ color: "white" }} onClick={() => setTimer(0)}>
              Clear
            </button>
          </div>
        </div>
      </section>
      <div className="grid workout">
        {!exercise && (
          <section className="card">
            <h2>Your session</h2>
            <WorkoutText session={session} />
          </section>
        )}
        {exercise && (
          <section key={exerciseIndex} className="card">
            {session.prescription.exercises.length > 1 && (
              <label className="field">
                Exercise
                <select value={exerciseIndex} onChange={(e) => pickExercise(Number(e.target.value))}>
                  {session.prescription.exercises.map((ex: any, i: number) => (
                    <option key={i} value={i}>
                      {i + 1}. {ex.exerciseName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <h2>{exercise.exerciseName}</h2>
            <p className="muted">{exercise.cue}</p>
            <div className="list">
              {exercise.sets.map((s: any, i: number) => (
                <div className="item" key={i}>
                  Set {i + 1}:{" "}
                  <strong>
                    {s.reps} reps{s.load !== undefined ? ` · ${s.load} ${s.unit ?? ""}` : ""}
                  </strong>{" "}
                  · {s.restSeconds ?? 0}s rest
                </div>
              ))}
            </div>
            <form onSubmit={logSet}>
              <input type="hidden" name="exerciseName" value={exercise.exerciseName} />
              <Field label="Set number" name="setIndex" type="number" defaultValue={1} />
              <div className="grid">
                <Field label="Actual reps" name="reps" type="number" />
                <Field label="Actual load" name="load" type="number" />
              </div>
              <Field
                label="Start rest timer (seconds)"
                name="rest"
                type="number"
                defaultValue={exercise.sets[0]?.restSeconds ?? 90}
              />
              <Submit busy={busy}>Log set</Submit>
            </form>
          </section>
        )}
        <section className="card">
          <h2>Complete or close session</h2>
          <form onSubmit={complete}>
            <Field label="Outcome" name="outcome">
              <select id="outcome" name="outcome">
                <option value="completed">Completed</option>
                <option value="partial">Partially completed</option>
                <option value="skipped">Deliberately skipped</option>
                <option value="missed">Missed</option>
              </select>
            </Field>
            <Field
              label="Actual duration (minutes)"
              name="duration"
              type="number"
              defaultValue={session.durationMinutes}
              required={false}
            />
            {session.modality === "run" && (
              <>
                <Field label="Distance (km)" name="distance" type="number" required={false} />
                <Field label="Pace" name="pace" required={false} />
                <Field label="Average heart rate" name="hr" type="number" required={false} />
              </>
            )}
            {session.modality === "cycle" && (
              <>
                <Field label="Average power (W)" name="power" type="number" required={false} />
                <Field label="Average heart rate" name="hr" type="number" required={false} />
              </>
            )}
            <Field label="Result note" name="result" required={false} />
            <Field label="Actual source" name="source">
              <select id="source" name="source">
                <option value="manual">Entered directly</option>
                <option value="conversation">Logged conversationally</option>
                <option value="athlete_evidence">Extracted from athlete evidence</option>
              </select>
            </Field>
            <Field label="Source label" name="sourceLabel" defaultValue="Coach app" />
            <Field label="Difficulty" name="difficulty">
              <select id="difficulty" name="difficulty">
                <option value="about_right">About right</option>
                <option value="easy">Easy</option>
                <option value="hard">Hard</option>
                <option value="very_hard">Very hard</option>
              </select>
            </Field>
            <Field label="Athlete feedback" name="feedback" required={false} />
            <details>
              <summary>Details from a file or screenshot</summary>
              <Field label="Evidence label" name="evidenceLabel" required={false} />
              <Field label="What was recorded" name="evidenceDescription" required={false} />
              <Field label="Fields extracted, comma separated" name="evidenceFields" required={false} />
              <Field label="Extraction confidence" name="confidence" required={false}>
                <select id="confidence" name="confidence">
                  <option value="">Not stated</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </Field>
            </details>
            <Field label="Coach’s notes" name="interpretation" required={false} />
            <Submit busy={busy}>Save workout</Submit>
          </form>
        </section>
      </div>
    </>
  );
}

function numeric(value: unknown) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}
function compactNumber(value: number) {
  return Math.abs(value) >= 100
    ? value.toFixed(0)
    : Math.abs(value) >= 10
      ? value.toFixed(1).replace(/\\.0$/, "")
      : value.toFixed(2).replace(/0+$/, "").replace(/\\.$/, "");
}
function actualSummary(session: any) {
  const actual = session?.workout?.actual;
  if (!actual) return "";
  const facts: string[] = [];
  const duration = numeric(actual.durationMinutes);
  if (duration !== null)
    facts.push(
      `${Math.round(duration)} min${session.plannedDurationMinutes ? ` vs ${session.plannedDurationMinutes} planned` : ""}`,
    );
  const distance = numeric(actual.distanceKm);
  if (distance !== null) facts.push(`${compactNumber(distance)} km`);
  const power = numeric(actual.averagePower);
  if (power !== null) facts.push(`${Math.round(power)} W avg`);
  const hr = numeric(actual.averageHeartRate);
  if (hr !== null) facts.push(`${Math.round(hr)} bpm avg`);
  if (facts.length === 0 && typeof actual.result === "string" && actual.result.trim())
    facts.push(actual.result.trim());
  return facts.slice(0, 2).join(" · ");
}
function dateLabel(value: string) {
  const d = new Date(`${value}T12:00:00Z`);
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(d);
}
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const width = 120,
    height = 34,
    pad = 3;
  const min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = pad + (index / (values.length - 1)) * (width - pad * 2);
      const y = height - pad - ((value - min) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      className="sparkline"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Recorded metric trend"
    >
      <polyline points={points} />
    </svg>
  );
}
function MetricTrend({ series }: { series: any }) {
  const readings: any[] = series.readings ?? [];
  const latest = readings.at(-1);
  const previous = readings.length > 1 ? readings.at(-2) : null;
  const values = readings.map((r) => numeric(r.value)).filter((v): v is number => v !== null);
  const latestValue = numeric(latest?.value);
  const previousValue = numeric(previous?.value);
  const change = latestValue !== null && previousValue !== null ? latestValue - previousValue : null;
  return (
    <article className="metric-card">
      <div className="spread">
        <div>
          <p className="eyebrow">{series.displayName}</p>
          <div className="metric">
            {latestValue === null ? "No value" : compactNumber(latestValue)}{" "}
            <span className="metric-unit">{series.unit}</span>
          </div>
        </div>
        <Sparkline values={values} />
      </div>
      <p className="muted">
        {readings.length === 0
          ? "No readings yet"
          : readings.length === 1
            ? "Baseline only"
            : `${change !== null && change !== 0 ? (change > 0 ? "+" : "") + compactNumber(change) : "No change"} since previous · ${readings.length} readings`}
      </p>
      {latest && (
        <details>
          <summary>Latest source</summary>
          <p className="muted">
            {new Date(latest.measuredAt).toLocaleDateString()} · {latest.source}
          </p>
          {latest.context && <p className="muted">{latest.context}</p>}
        </details>
      )}
    </article>
  );
}
function StrengthAnchor({ anchor }: { anchor: any }) {
  const sets: any[] = anchor.latestSets ?? [];
  const setText = sets
    .map((set) => {
      const load = numeric(set.load);
      const reps = numeric(set.reps);
      if (load !== null && reps !== null)
        return `${compactNumber(load)} ${set.unit ?? ""} × ${compactNumber(reps)}`;
      if (reps !== null) return `${compactNumber(reps)} reps`;
      return "recorded set";
    })
    .join(", ");
  return (
    <article className="anchor-card">
      <div className="spread">
        <div>
          <p className="eyebrow">Strength</p>
          <h3>{anchor.exerciseName}</h3>
        </div>
        <span className="pill">
          {anchor.sessionCount} session{anchor.sessionCount === 1 ? "" : "s"}
        </span>
      </div>
      <p>{setText || "No completed sets recorded"}</p>
      <p className="muted">
        {anchor.sessionCount < 2
          ? "History starting"
          : `Latest completed session · ${new Date(anchor.latestCompletedAt).toLocaleDateString()}`}
      </p>
    </article>
  );
}
function LineReview({ id, title }: { id: string; title: string }) {
  return (
    <label className="field">
      Notes on {title}
      <input name={"comment" + id} maxLength={400} placeholder="Optional" />
    </label>
  );
}
function ProgressView({
  data,
  athleteId,
  weekStart,
  setWeekStart,
  busy,
  run,
  everyday,
}: {
  everyday: ReactNode;
  data: any;
  athleteId: string;
  weekStart: string;
  setWeekStart: (v: string) => void;
  busy: boolean;
  run: Run;
}) {
  const summary = data?.factualSummary;
  const goals = [
    ...(data?.goalsAndEvents ?? []).filter((x: any) => x.kind === "goal"),
    ...(data?.everyday?.rows ?? [])
      .filter(
        (r: any) =>
          r.payload.kind === "goal" &&
          r.payload.mode !== "log" &&
          r.payload.start <= data.period.end &&
          (!r.payload.end || r.payload.end >= data.period.start),
      )
      .map((r: any) => ({
        id: r.payload.id,
        kind: "goal",
        data: { title: r.payload.title, description: r.payload.why },
      })),
  ];
  const latest = data?.coachReviews?.[0];
  const sessions: any[] = data?.planReality ?? [];
  const metricSeries: any[] = data?.metricSeries ?? [];
  const strengthAnchors: any[] = data?.strengthAnchors ?? [];
  const orderedMetrics = [...metricSeries].sort((a, b) => {
    const ar = a.readings?.length ?? 0,
      br = b.readings?.length ?? 0;
    if (br > 1 !== ar > 1) return br > 1 ? 1 : -1;
    const ad = a.readings?.at(-1)?.measuredAt ?? "",
      bd = b.readings?.at(-1)?.measuredAt ?? "";
    return String(bd).localeCompare(String(ad));
  });
  const visibleMetrics = orderedMetrics.slice(0, 6);
  const extraMetrics = orderedMetrics.slice(6);
  async function review(e: FormEvent<HTMLFormElement>) {
    const f = formData(e);
    const assessments = goals
      .filter((g: any) => f.get("status" + g.id))
      .map((g: any) => ({
        goalId: g.id,
        status: f.get("status" + g.id),
        summary: String(f.get("comment" + g.id) || f.get("summary")).slice(0, 400),
      }));
    await run(
      () =>
        action({
          operation: "createReview",
          athleteId,
          periodStart: weekStart,
          periodEnd: plusDays(weekStart, 6),
          summary: f.get("summary"),
          goalAssessments: assessments,
          recommendedDirection: f.get("direction"),
          evidenceRefs: [
            ...new Set([
              ...String(f.get("evidenceRefs") || "")
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean),
              ...(data?.everyday?.rows ?? [])
                .filter((r: any) =>
                  assessments.some((a: any) => r.payload.id === a.goalId || r.payload.goalId === a.goalId),
                )
                .map((r: any) => "everyday:" + r.itemKey + ":v" + r.version),
            ]),
          ].slice(0, 40),
          idempotencyKey: idk("review"),
        }),
      "Coach review saved and available to next-week planning",
    );
  }
  const notes = (data?.activeObservations ?? [])
    .map((n: any) => ({
      id: n.id,
      text: n.text,
      date: localClock(data.everyday.zone, new Date(n.createdAt)).date,
    }))
    .filter((n: any) => n.date >= weekStart && n.date <= plusDays(weekStart, 6));
  const moments: Of<"moment">[] = (data?.everyday?.rows ?? [])
    .map((r: any) => r.payload)
    .filter(
      (m: Of<"moment">) => m.kind === "moment" && m.date >= weekStart && m.date <= plusDays(weekStart, 6),
    )
    .sort((a: Of<"moment">, b: Of<"moment">) => a.date.localeCompare(b.date));
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Progress</p>
          <h1>Your week in review</h1>
          <p>Look back at what you recorded and decide what to take into next week.</p>
        </div>
        <div className="card">
          <Field label="Week starting" name="progress-week">
            <input
              id="progress-week"
              type="date"
              value={weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
            />
          </Field>
          <p className="muted">
            {weekStart} to {plusDays(weekStart, 6)}
          </p>
        </div>
      </section>
      {everyday}
      <RideCards rows={data?.rideResults}/>
      <StravaCards feed={data?.stravaFeed}/>
      <div className="stack">
        {latest && (
          <section className="card">
            <h2>Weekly reflection</h2>
            <p>{latest.summary}</p>
            <p className="muted">{latest.recommendedDirection}</p>
          </section>
        )}
        {!!moments.length && (
          <section className="card">
            <h2>Journal</h2>
            {moments.map((m) => (
              <div className="entry" key={m.id}>
                <time>{dateLabel(m.date)}</time>
                <div>
                  <strong>
                    {activities[m.activity]}
                    {m.minutes ? " · " + m.minutes + " min" : ""}
                  </strong>
                  <p>{m.note}</p>
                </div>
              </div>
            ))}
          </section>
        )}
        <WeekNotes notes={notes} />
        <section className="card">
          <div className="spread">
            <div>
              <p className="eyebrow">This week</p>
              <h2>Planned sessions</h2>
            </div>
            {summary?.planned > 0 && (
              <div className="metric compact">
                {summary.completed} / {summary.planned}
              </div>
            )}
          </div>
          {sessions.length === 0 ? (
            <p className="muted">
              No agreed sessions for this week. Your journal and coaching notes are separate.
            </p>
          ) : (
            <div className="progress-list">
              {sessions.map((session) => (
                <div className="progress-session" key={`${session.planId}:${session.sessionKey}`}>
                  <div>
                    <strong>
                      {dateLabel(session.date)} · {session.title}
                    </strong>
                    <p className="muted">
                      {session.modality} · {session.status}
                    </p>
                    {actualSummary(session) && <p>{actualSummary(session)}</p>}
                  </div>
                  <span className="pill">{session.status}</span>
                </div>
              ))}
            </div>
          )}
          {summary?.planned > 0 && (
            <p className="muted week-summary">
              {summary.partial} partial · {summary.skipped} skipped · {summary.missed} missed ·{" "}
              {summary.inProgress} in progress
            </p>
          )}
        </section>
        <section>
          <div className="section-heading">
            <p className="eyebrow">Measured evidence</p>
            <h2>Metric trends</h2>
            <p className="muted">
              Recorded values only. Coach does not assign good/bad meaning from the chart itself.
            </p>
          </div>
          {visibleMetrics.length === 0 ? (
            <section className="card">
              <p className="muted">No metric readings in the current history window.</p>
            </section>
          ) : (
            <div className="metric-cards">
              {visibleMetrics.map((series) => (
                <MetricTrend key={series.definitionId} series={series} />
              ))}
            </div>
          )}
          {extraMetrics.length > 0 && (
            <details className="card more-metrics">
              <summary>
                {extraMetrics.length} more tracked metric{extraMetrics.length === 1 ? "" : "s"}
              </summary>
              <div className="metric-cards nested">
                {extraMetrics.map((series) => (
                  <MetricTrend key={series.definitionId} series={series} />
                ))}
              </div>
            </details>
          )}
        </section>
        <section>
          <div className="section-heading">
            <p className="eyebrow">Actual sets</p>
            <h2>Strength history</h2>
            <p className="muted">
              Derived only from sets recorded against completed workouts, never from prescriptions.
            </p>
          </div>
          {strengthAnchors.length === 0 ? (
            <section className="card">
              <p className="muted">No completed strength-set history yet.</p>
            </section>
          ) : (
            <div className="anchor-grid">
              {strengthAnchors.slice(0, 8).map((anchor) => (
                <StrengthAnchor key={anchor.key} anchor={anchor} />
              ))}
            </div>
          )}
        </section>
        <section className="card">
          <h2>Active goals</h2>
          {goals.map((g: any) => {
            const a = latest?.goalAssessments?.find((x: any) => x.goalId === g.id);
            return (
              <div className="item" key={g.id}>
                <strong>{g.data.title}</strong>
                <p>{a ? a.summary : g.data.description}</p>
                {a && <span className="pill">{a.status.replaceAll("_", " ")}</span>}
              </div>
            );
          })}
          {goals.length === 0 && <p className="muted">No active goals yet.</p>}
          <p className="muted">Choose which goals to assess in your weekly review.</p>
        </section>
        <section className="card">
          <h2>Review your week</h2>
          <p className="muted">
            What helped, what got in the way, and what would you like to change next week?
          </p>
          <form onSubmit={review}>
            <Field label="Coach assessment" name="summary">
              <textarea id="summary" name="summary" required />
            </Field>
            {goals.map((g: any) => (
              <div className="item" key={g.id}>
                <label className="field">
                  Assessment for {g.data.title}
                  <select name={"status" + g.id}>
                    <option value="">Leave unchanged</option>
                    <option value="progressing_well">Progressing well</option>
                    <option value="progressing">Progressing</option>
                    <option value="unclear">Insufficient evidence</option>
                    <option value="stalled">Stalled</option>
                    <option value="needs_review">Needs review</option>
                  </select>
                </label>
                <LineReview id={g.id} title={g.data.title} />
              </div>
            ))}
            <Field label="Recommended direction" name="direction">
              <textarea id="direction" name="direction" required />
            </Field>
            <Field label="Evidence references, comma separated" name="evidenceRefs" required={false} />
            <Submit busy={busy}>Save review</Submit>
          </form>
        </section>
      </div>
    </>
  );
}
