"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { CoachOperation } from "@/domain/contracts";
import type { RideResult } from "@/db/schema";

type Input = Extract<CoachOperation, { operation: "trainerDay" }>;
export type SyncState = {
  enabled: boolean;
  active: boolean;
  checking?: boolean;
  lastSuccess?: string;
  issue?: string;
};
export type Result = {
  rideId: string;
  rideVersion: number;
  date: string;
  decision: string;
  summary: RideResult;
  session?: { title: string; manual: boolean } | null;
  comparison?: {
    plannedMinutes: number;
    targetWatts: number | null;
    targetRpm: number | null;
    observation: string;
  } | null;
  choices?: { date: string; title: string; target: NonNullable<Input["target"]> }[];
};
type Report = { rideSync?: SyncState; results?: Result[]; connectUrl?: string };
type Call = (op: Record<string, unknown>) => Promise<Report>;

function Summary({ row }: { row: Result }) {
  const s = row.summary,
    c = row.comparison;
  return (
    <>
      <p className="eyebrow">{row.date} · TrainerDay</p>
      <h3>
        {row.session?.title ??
          (row.decision === "review"
            ? "Which ride was this?"
            : row.decision === "ignored"
              ? "Set aside"
              : "Extra ride")}
      </h3>
      <p>
        <strong>{Math.round(s.durationMinutes * 10) / 10} min</strong>
        {c ? " of " + c.plannedMinutes + " planned" : ""}
        {s.distanceKm != null ? " · " + s.distanceKm.toFixed(1) + " km" : ""}
      </p>
      <p>
        {[
          s.averagePower != null ? s.averagePower + " W" : "Power unknown",
          s.averageCadence != null ? s.averageCadence + " rpm" : "Cadence unknown",
          s.averageHeartRate != null ? s.averageHeartRate + " bpm" : "Heart rate unknown",
        ].join(" · ")}
      </p>
      {c?.targetWatts != null && (
        <p className="muted">
          Planned average {c.targetWatts} W{c.targetRpm != null ? " · " + c.targetRpm + " rpm" : ""}. Ride
          averages can’t show how individual intervals went.
        </p>
      )}
      {row.session?.manual && <p>Your own log and notes are still in place.</p>}
    </>
  );
}
export function RideCards({ rows }: { rows?: Result[] }) {
  return rows?.map((row) => (
    <section className="card" key={row.rideId}>
      <Summary row={row} />
    </section>
  ));
}

export function RideControls({
  athleteId,
  initial,
  call,
  preview,
}: {
  athleteId: string;
  initial: SyncState;
  call: Call;
  preview: boolean;
}) {
  const [report, set] = useState<Report>({ rideSync: initial }),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  const state = report.rideSync ?? initial;
  useEffect(() => {
    if (!initial.enabled) return;
    let current = true;
    call({ operation: "trainerDay", action: "rideReview", athleteId, idempotencyKey: crypto.randomUUID() })
      .then((v) => {
        if (current) set((old) => (old.results ? old : v));
      })
      .catch(() => {
        if (current) warn("Could not load your ride history.");
      });
    return () => {
      current = false;
    };
  }, [initial.enabled, call, athleteId]);
  async function run(
    action: Input["action"],
    row?: Result,
    decision?: Input["decision"],
    target?: Input["target"],
  ) {
    lock(true);
    warn("");
    try {
      const value = await call({
        operation: "trainerDay",
        athleteId,
        action,
        rideId: row?.rideId,
        rideVersion: row?.rideVersion,
        decision,
        target,
        idempotencyKey: crypto.randomUUID(),
      });
      if (value.connectUrl) {
        window.location.assign(value.connectUrl);
        return;
      }
      set(
        action === "resolveRide"
          ? await call({
              operation: "trainerDay",
              action: "rideReview",
              athleteId,
              idempotencyKey: crypto.randomUUID(),
            })
          : value,
      );
    } catch (e) {
      warn(e instanceof Error ? e.message : "Check the current result before retrying.");
    } finally {
      lock(false);
    }
  }
  return (
    <div style={{ marginBlock: "1.25rem" }}>
      <h3>Completed rides</h3>
      <p aria-live="polite">
        {!state.enabled
          ? "Allow Coach to retrieve new rides recorded in TrainerDay. Chat can use summary measures. No routes or files are kept."
          : state.active
            ? preview
              ? "Preview checks on request."
              : "Checked daily and when you ask Coach about a ride."
            : "Paused. Resuming checks new rides from that point."}
      </p>
      {state.lastSuccess && (
        <p className="muted">Checked through {new Date(state.lastSuccess).toLocaleString("en-GB")}</p>
      )}
      {(state.issue || error) && <p role="alert">{error || state.issue}</p>}
      <div className="actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(!state.enabled || state.issue) && (
          <button className="button" disabled={busy} onClick={() => run("connectRides")}>
            {state.enabled ? "Renew permission" : "Allow ride summaries"}
          </button>
        )}
        {state.enabled && (
          <>
            {state.active && (
              <button className="button" disabled={busy} onClick={() => run("syncRides")}>
                {busy ? "Checking…" : "Check rides now"}
              </button>
            )}
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => run(state.active ? "pauseRides" : "resumeRides")}
            >
              {state.active ? "Pause retrieval" : "Resume retrieval"}
            </button>
          </>
        )}
      </div>
      {report.results?.length === 0 && (
        <p className="muted">
          No ride summaries yet. Save your ride in TrainerDay and check again after it syncs.
        </p>
      )}
      {report.results?.map((row) => (
        <div key={row.rideId} style={{ paddingBlock: 16, borderBottom: "1px solid #ddd" }}>
          <Summary row={row} />
          {row.decision === "review" ? (
            <>
              <p>
                Choose an agreed session to link this ride to. A saved manual entry keeps its notes and effort
                rating.
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {row.choices?.map((c) => (
                  <button
                    className="button"
                    key={c.target.planId + c.target.sessionKey}
                    disabled={busy}
                    onClick={() => run("resolveRide", row, "link", c.target)}
                  >
                    Link to {c.title} · {c.date}
                  </button>
                ))}
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => run("resolveRide", row, "unplanned")}
                >
                  Save as extra ride
                </button>
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => run("resolveRide", row, "ignore")}
                >
                  Set aside
                </button>
              </div>
            </>
          ) : (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => run("resolveRide", row, "reopen")}
            >
              {row.decision === "linked" ? "Unlink and review" : "Review again"}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function RideCheck({
  athleteId,
  refresh,
  call,
}: {
  athleteId: string;
  refresh: () => Promise<unknown>;
  call: Call;
}) {
  const [note, setNote] = useState("");
  useEffect(() => {
    let current = true;
    call({ operation: "trainerDay", athleteId, action: "syncRides", idempotencyKey: crypto.randomUUID() })
      .then((v) => {
        if (!current) return;
        const pending = v.results?.some((r) => r.decision === "review");
        if (pending || v.rideSync?.issue)
          setNote(pending ? "Review your TrainerDay ride" : "Check your TrainerDay connection");
        if (v.results?.length) void refresh();
      })
      .catch(() => {
        if (current) setNote("Check your TrainerDay connection");
      });
    return () => {
      current = false;
    };
  }, [athleteId, call, refresh]);
  return note ? (
    <Link className="card" href="/athlete">
      {note}
    </Link>
  ) : null;
}
