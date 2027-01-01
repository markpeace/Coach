"use client";
import { useEffect, useState } from "react";
import type { Week, WeekStatus, WeekRow } from "@/domain/calendar-week";

type Call = (args: Record<string, unknown>) => Promise<Partial<WeekStatus> & { weekCode?: string }>;
function request(athleteId: string, action: string, extra: Record<string, unknown> = {}) {
  return { operation: "trainerDay", action, athleteId, idempotencyKey: crypto.randomUUID(), ...extra };
}
type Common = { athleteId: string; call: Call };
export function CalendarPreference({
  athleteId,
  call,
  automatic,
  code,
}: { automatic: boolean; code: string } & Common) {
  const [chosen, change] = useState({ automatic, code });
  const [error, warn] = useState(""),
    [busy, lock] = useState(false);
  async function toggle() {
    lock(true);
    warn("");
    try {
      const next = await call(
        request(athleteId, "setAutoWeeks", {
          automatic: !chosen.automatic,
          accepted: true,
          confirm: chosen.code,
        }),
      );
      if (!next.weekCode || next.automatic === undefined) throw Error();
      change({ automatic: next.automatic, code: next.weekCode });
    } catch {
      warn("Refresh the connection before changing this setting.");
    } finally {
      lock(false);
    }
  }
  return (
    <div style={{ marginBlock: "1.25rem" }}>
      <h3>Weekly programme</h3>
      <p>
        {chosen.automatic
          ? "Coach sends your structured rides when you agree the week. Changes you accept update those rides. Switching this off also stops updates to current weeks."
          : "Choose when to send a week, or let Coach send future weeks as you agree them. Only structured rides are eligible."}
      </p>
      <button className="button secondary" type="button" disabled={busy} onClick={toggle}>
        {chosen.automatic ? "Turn off weekly sync" : "Sync future weeks automatically"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

const labels: Record<WeekRow["status"], string> = {
  sent: "Sent",
  updated: "Updated",
  unchanged: "In sync",
  skipped: "Kept back",
  review: "Check",
  failed: "Retry",
  uncertain: "Unconfirmed",
  removed: "Removed",
};
export function CalendarWeek({
  athleteId,
  week,
  call,
  hasRides,
}: Common & { week: Week; hasRides: boolean }) {
  const [state, set] = useState<Partial<WeekStatus>>({});
  const [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [choice, choose] = useState<string>();
  const { planId, version } = week;
  useEffect(() => {
    let current = true;
    call(request(athleteId, "weekStatus", { week: { planId, version } }))
      .then((v) => {
        if (current) set(v);
      })
      .catch(() => {
        if (current) warn("Could not check the week. Refresh before sending.");
      });
    return () => {
      current = false;
    };
  }, [athleteId, call, planId, version]);
  async function act(action: string, r?: WeekRow) {
    lock(true);
    warn("");
    choose(undefined);
    try {
      const result = await call(
        request(athleteId, action, {
          week,
          accepted: true,
          ...(r
            ? {
                target: { type: "plan", ...week, sessionKey: r.key },
                resolution: r.resolution,
                confirm: r.confirm,
              }
            : {}),
        }),
      );
      set(result);
    } catch (e) {
      warn(e instanceof Error ? e.message : "Refresh this week before trying again.");
    } finally {
      lock(false);
    }
  }
  if (!hasRides && !state.report?.rows.length) return null;
  const rows = state.report?.rows ?? [];
  const outstanding = rows.some((r) => ["failed", "uncertain"].includes(r.status));
  return (
    <div style={{ marginBlock: "1.25rem" }} aria-live="polite">
      <h3>{state.tracking ? "Keeping this week in sync" : "Send the week together"}</h3>
      <p>
        {state.pending
          ? "Checking the calendar. Refresh for the latest result."
          : state.tracking
            ? "Agreed changes update the rides below. Removing an event always needs your confirmation."
            : "Send the structured rides and keep them up to date when you change your plan. Other sessions stay in Coach."}
      </p>
      {rows.map((r) => (
        <div key={r.key} style={{ paddingBlock: 12, borderTop: "1px solid #dedcd2" }}>
          <strong>{r.title}</strong> · {r.previousDate && r.previousDate + " → "}
          {r.date}
          <p>
            <span className="pill">{labels[r.status]}</span> {r.message}
          </p>
          {r.resolution &&
            (choice === r.key ? (
              <div className="row">
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => act("resolveCalendar", r)}
                >
                  {r.resolution === "remove"
                    ? "Confirm removal from TrainerDay"
                    : "Confirm replacing the TrainerDay edit"}
                </button>
                <button type="button" className="button secondary" onClick={() => choose(undefined)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => choose(r.key)}
              >
                {r.resolution === "remove" ? "Review removal" : "Use the Coach version"}
              </button>
            ))}
        </div>
      ))}
      {state.report?.message && <p>{state.report.message}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="actions" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button
          type="button"
          className="button"
          disabled={busy || state.tracking === undefined}
          onClick={() => act("syncWeek")}
        >
          {busy
            ? "Checking…"
            : outstanding
              ? "Check and retry outstanding rides"
              : state.tracking
                ? "Check this week"
                : "Send and sync this week"}
        </button>
        {state.tracking && (
          <button type="button" className="button secondary" disabled={busy} onClick={() => act("stopWeek")}>
            Stop syncing this week
          </button>
        )}
      </div>
    </div>
  );
}
