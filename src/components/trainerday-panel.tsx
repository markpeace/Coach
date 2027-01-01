"use client";
import { CalendarPreference, CalendarWeek } from "./calendar-week";
import type { Week, WeekStatus } from "@/domain/calendar-week";
import { RideControls, type SyncState } from "./ride-results";
import { useEffect, useState } from "react";
import type { AcceptedRide } from "@/domain/cycling";
import type { CoachOperation } from "@/domain/contracts";

type Input = Extract<CoachOperation, { operation: "trainerDay" }>;
type Target = NonNullable<Input["target"]>;
type Receipt = { status: string; title: string; date: string; issues?: string[]; target: Target };
type Response = Partial<Receipt> &
  Partial<WeekStatus> & {
    weekCode?: string;
    rideSync?: SyncState;
    enabled?: boolean;
    connected?: boolean;
    ready?: boolean;
    environment?: "production" | "preview";
    profile?: string;
    username?: string;
    ftpWatts?: number;
    recent?: Receipt[];
    connectUrl?: string;
    disconnectCode?: string;
    confirm?: string;
    ride?: AcceptedRide;
    advice?: string;
    reason?: string;
    message?: string;
    zwo?: string;
    otherEvents?: number;
  };
type Props = {
  athleteId: string;
  call: (arg: Record<string, unknown>) => Promise<Response>;
  week?: Week;
  rides?: { label: string; target: Target }[];
};
const words: Record<string, string> = {
  verified: "Verified in TrainerDay",
  review: "Check ride details",
  uncertain: "Delivery unconfirmed",
  pending: "Checking delivery",
  rejected: "Request declined",
};
const request = (athleteId: string, action: Input["action"], target?: Target, confirm?: string): Input => ({
  operation: "trainerDay",
  athleteId,
  action,
  target,
  confirm,
  idempotencyKey: crypto.randomUUID(),
});

export function TrainerDayPanel({ athleteId, call, rides, week }: Props) {
  const [link, setLink] = useState<Response>(),
    [result, setResult] = useState<Response>(),
    [selected, setSelected] = useState<Target>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [stopping, setStopping] = useState(false);
  useEffect(() => {
    let active = true;
    call(request(athleteId, "status"))
      .then((v) => {
        if (active) setLink(v);
      })
      .catch(() => {
        if (active) setError("Could not check TrainerDay.");
      });
    return () => {
      active = false;
    };
  }, [athleteId, call]);
  async function act(action: Input["action"], target?: Target, confirm?: string) {
    setBusy(true);
    setError("");
    setResult(undefined);
    setStopping(false);
    setSelected(target);
    try {
      const value = await call(request(athleteId, action, target, confirm));
      if (value.connectUrl) {
        window.location.assign(value.connectUrl);
        return;
      }
      if (action === "status") setLink(value);
      else {
        setResult(value);
        if (action !== "preview") setLink(await call(request(athleteId, "status")));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check TrainerDay before trying again.");
    } finally {
      setBusy(false);
    }
  }
  if (link?.enabled === false || (!link && !error) || (rides && !rides.length && !week)) return null;
  const ride = result?.ride;
  return (
    <section className="card" aria-label="TrainerDay" style={{ marginBlock: 16, overflowWrap: "anywhere" }}>
      <p className="eyebrow">Connected training{link?.environment === "preview" ? " · Preview" : ""}</p>
      <h2>TrainerDay</h2>
      {link?.connected ? (
        <p>
          {link.ready ? (
            <>
              <strong>{link.profile}</strong> connected to <strong>{link.username}</strong> ·{" "}
              {link.ftpWatts ? link.ftpWatts + " W FTP" : "Check FTP"}
            </>
          ) : (
            link.message
          )}
        </p>
      ) : (
        <p>Send a cycling session from your agreed week to your TrainerDay calendar.</p>
      )}
      <p className="muted">
        {link?.ready && !rides
          ? "You can agree your programme in chat or on the Plan page."
          : "Coach checks each ride against your agreed plan."}
      </p>
      {link?.connected && !rides && link.weekCode && (
        <CalendarPreference
          key={athleteId + link.weekCode}
          athleteId={athleteId}
          call={call}
          automatic={!!link.automatic}
          code={link.weekCode}
        />
      )}
      {link?.connected && week && link.weekCode && (
        <CalendarWeek athleteId={athleteId} call={call} week={week} hasRides={!!rides?.length} />
      )}
      {link?.connected && !rides && link.rideSync && (
        <RideControls
          key={athleteId}
          athleteId={athleteId}
          initial={link.rideSync}
          preview={link.environment === "preview"}
          call={call}
        />
      )}
      <div className="actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {link && !link.connected && (
          <button type="button" className="button" disabled={busy} onClick={() => act("connect")}>
            Connect TrainerDay
          </button>
        )}
        {link?.ready &&
          rides?.map((r) => (
            <button className="button" key={r.label} disabled={busy} onClick={() => act("preview", r.target)}>
              Preview {r.label}
            </button>
          ))}
        <button className="button secondary" disabled={busy} onClick={() => act("status")}>
          Refresh
        </button>
        {link?.connected && !rides && (
          <button className="button secondary" disabled={busy} onClick={() => setStopping(!stopping)}>
            {stopping ? "Cancel" : "Disconnect"}
          </button>
        )}
      </div>
      {stopping && (
        <div>
          <p>Stop access for this profile? Calendar entries will stay in TrainerDay.</p>
          <button
            className="button"
            disabled={busy}
            onClick={() => act("disconnect", undefined, link?.disconnectCode)}
          >
            Confirm disconnect
          </button>
        </div>
      )}
      <div role="status">
        {error && <p>{error}</p>}
        {busy && <p>Checking TrainerDay…</p>}
        {result?.advice && <p>{result.advice}</p>}
        {ride && (
          <div>
            <h3>{ride.title}</h3>
            <p>
              {ride.date} · {ride.seconds / 60} min · {ride.ftpWatts} W FTP · {result?.username}
            </p>
            <p>{ride.intent}</p>
            {!!result?.otherEvents && <p>There are other events on this date.</p>}
            <ol>
              {ride.steps.map((s) => (
                <li key={s.start}>
                  <strong>{s.name}</strong> · {s.seconds}s at {s.startPct}
                  {s.startPct !== s.endPct ? " to " + s.endPct : ""}% FTP{" "}
                  {s.rpm ? " · " + s.rpm + " rpm" : ""}
                  {s.notes.map((n) => (
                    <div key={n.timeOffset}>
                      +{n.timeOffset}s · {n.text}
                    </div>
                  ))}
                </li>
              ))}
            </ol>
            {result?.confirm && (
              <button
                className="button"
                disabled={busy}
                onClick={() => act("send", selected, result.confirm)}
              >
                Send to TrainerDay
              </button>
            )}
            {result?.zwo && (
              <p>
                {result.reason}{" "}
                <a
                  download="Coach.zwo"
                  href={"data:application/xml;charset=utf-8," + encodeURIComponent(result.zwo)}
                >
                  Download ZWO
                </a>
              </p>
            )}
          </div>
        )}
        {result?.status && words[result.status] && (
          <p>
            <strong>{words[result.status]}</strong> · {result.title} {result.issues?.join(". ")}
          </p>
        )}
      </div>
      {!!link?.recent?.length && (
        <>
          <h3>Recent deliveries</h3>
          {link.recent.map((r) => (
            <div key={JSON.stringify(r.target)}>
              <p>
                {r.date} · {r.title}
                <br />
                <strong>{words[r.status]}</strong> {r.issues?.join(". ")}
              </p>
              <button className="button secondary" disabled={busy} onClick={() => act("check", r.target)}>
                Check calendar
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
