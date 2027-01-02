"use client";
import { useEffect, useState } from "react";
import type { StravaEvidence } from "@/domain/strava-evidence";
import type { CoachOperation } from "@/domain/contracts";

import type { intervals } from "@/integrations/strava-details";
import type { ActivitySummary } from "@/integrations/strava-activities";

type Action = Extract<CoachOperation, { operation: "strava" }>["action"];
type Report = {
  available: boolean;
  includesPrivate?: boolean;
  historyEnabled?: boolean;
  summary?: ActivitySummary;
  recordId?: string;
  series?: ReturnType<typeof intervals>;
  connected: boolean;
  setupUrl?: string;
  profile?: string;
  confirm?: string;
  feed?: StravaEvidence;
  scheduled?: boolean;
  revoked?: boolean;
  result?: string;
  retryAt?: string;
};
type Props = { athleteId: string; call: (op: Record<string, unknown>) => Promise<Report> };
const activityDate = (d: string) =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const minutes = (seconds: number) => (seconds < 60 ? seconds + " sec" : Math.round(seconds / 60) + " min");
const label = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2");
function Metrics({ s }: { s: ActivitySummary }) {
  const value = (n: number | null, suffix: string) => (n != null ? Math.round(n) + suffix : null);
  return (
    <div>
      {[
        s.metres != null ? (s.metres / 1000).toFixed(1) + " km" : null,
        s.movingSeconds > 0 && s.elapsedSeconds !== s.movingSeconds
          ? minutes(s.movingSeconds) + " moving"
          : null,
        value(s.meanBpm, " bpm average"),
        value(s.peakBpm, " bpm peak"),
        value(s.meanWatts, " W average"),
        value(s.weightedWatts, " W weighted"),
        value(s.peakWatts, " W peak"),
        s.meanSpeedMps != null ? (s.meanSpeedMps * 3.6).toFixed(1) + " km/h average" : null,
        s.peakSpeedMps != null ? (s.peakSpeedMps * 3.6).toFixed(1) + " km/h peak" : null,
        value(s.meanCadence, s.sport.endsWith("Ride") ? " rpm" : " cadence (Strava)"),
        value(s.ascentMetres, " m climbed"),
        value(s.workKj, " kJ of work"),
        value(s.caloriesKcal, " kcal estimated"),
        value(s.reportedEffort, "/10 effort"),
      ]
        .filter(Boolean)
        .join(" · ")}
      {s.powerSource !== "device" &&
        (s.meanWatts != null || s.peakWatts != null || s.weightedWatts != null) && (
          <p className="muted">Power is estimated or its source is unknown.</p>
        )}
    </div>
  );
}
const timing = (time: number) => Math.floor(time / 60) + "m " + String(time % 60).padStart(2, "0") + "s";
function Session({ detail }: { detail: Report }) {
  const series = detail.series;
  if (!series)
    return (
      <p role="status">
        Strava didn’t return a usable sensor trace for this activity. The summary is still available.
      </p>
    );
  return (
    <div>
      <p>
        <strong>Inside this session</strong> · {series.binMinutes} min intervals
      </p>
      <p className="muted">
        Averages show the time each sensor covered. Gaps over ten seconds are skipped.{" "}
        {series.excludesRecordedStops ? "Recorded stops are excluded." : "Strava didn’t identify stops."}{" "}
        {detail.summary?.powerSource !== "device" ? "Any power shown may be estimated." : ""}
      </p>
      <ol
        style={{ padding: 0, listStyle: "none", maxHeight: 330, overflowY: "auto" }}
        aria-label="Session intervals"
        tabIndex={0}
      >
        {series.windows.map((w) => {
          const show = (sample: typeof w.bpm, unit: string, mult = 1) =>
            sample.mean != null
              ? (mult * sample.mean).toFixed(mult === 1 ? 0 : 1) + unit + " (" + sample.seconds + "s)"
              : null;
          const info = [
            show(w.bpm, " bpm"),
            show(w.watts, " W"),
            show(w.cadence, " cadence"),
            show(w.speedMps, " km/h", 3.6),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={w.fromSecond} style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
              <strong>
                {timing(w.fromSecond)} to {timing(w.toSecond)}
              </strong>
              <br />
              {info || "No measurements"}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
function Rows({
  feed,
  inspect,
  detail,
  busy,
}: {
  feed: StravaEvidence;
  inspect?: (id: string) => void;
  detail?: Report;
  busy?: boolean;
}) {
  return (
    <>
      {[...feed.activities].reverse().map(({ summary, day, start, recordId, possibleDuplicateOf }, i) => {
        const selected = !!recordId && recordId === detail?.recordId;
        const s = selected && detail?.summary ? detail.summary : summary;
        return (
          <article
            key={recordId ?? start + i}
            style={{ padding: "14px 0", borderTop: "1px solid var(--line)" }}
          >
            <span className="eyebrow">
              {activityDate(day)}
              {feed.timezone &&
                " · " +
                  new Date(start).toLocaleTimeString("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: feed.timezone,
                  })}
              {s.onlyYou ? " · Only You" : ""}
              {s.commute ? " · Commute" : ""}
              {s.manual ? " · Manually entered" : ""}
              {s.trainer ? " · Indoor" : ""}
            </span>
            <h3>
              {label(s.sport)} · {minutes(s.elapsedSeconds)}
            </h3>
            <Metrics s={s} />
            {possibleDuplicateOf && (
              <p className="muted">May already be in {possibleDuplicateOf}. Left out of extra activity.</p>
            )}
            {recordId && inspect && (
              <button
                className="button secondary"
                style={{ marginTop: 10 }}
                aria-expanded={selected}
                disabled={busy}
                onClick={() => inspect(recordId)}
              >
                {selected ? "Hide session" : "View session"}
              </button>
            )}
            {selected && detail && <Session detail={detail} />}
          </article>
        );
      })}
    </>
  );
}
export function StravaCards({ feed }: { feed?: StravaEvidence }) {
  if (!feed?.active || (!feed.activities.length && !feed.issue)) return null;
  return (
    <section className="card" aria-label="Strava activity summaries">
      <p className="eyebrow">Strava · Recent activity</p>
      {feed.issue && <p role="status">{feed.issue}</p>}
      <Rows feed={feed} />
      {feed.more && <p>Showing the latest 24 activities. Browse history in Profile for earlier sessions.</p>}
      <a href="/athlete#strava">Check Strava in Profile</a>
    </section>
  );
}

export function StravaPanel({ athleteId, call }: Props) {
  const [data, setData] = useState<Report>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [stop, setStop] = useState(false),
    [historyChange, setHistoryChange] = useState(false),
    [past, setPast] = useState<StravaEvidence>(),
    [filters, setFilters] = useState<Record<string, string>>({}),
    [detail, setDetail] = useState<Report>(),
    [bin, setBin] = useState(5);
  useEffect(() => {
    let current = true;
    call({ operation: "strava", athleteId, action: "status", idempotencyKey: crypto.randomUUID() })
      .then((r) => {
        if (!current) return;
        setData(r);
        if (window.location.hash === "#strava")
          requestAnimationFrame(() => document.getElementById("strava")?.scrollIntoView({ block: "start" }));
      })
      .catch(() => {
        if (current) setError("Could not check the connection. Reopen Profile to try again.");
      });
    return () => {
      current = false;
    };
  }, [athleteId, call]);
  async function act(action: Action, options: Record<string, unknown> = {}) {
    if (busy) return;
    if (action === "inspect" && detail?.recordId === options.recordId) {
      setDetail(undefined);
      return;
    }
    setDetail(undefined);
    setError("");
    setBusy(true);
    try {
      const next = await call({
        operation: "strava",
        athleteId,
        action,
        ...options,
        confirm: data?.confirm,
        idempotencyKey: crypto.randomUUID(),
      });
      if (action === "inspect" && next.result === "inspected") {
        setDetail(next);
        return;
      }
      if (action === "history" && next.connected && next.feed?.active) {
        setPast(next.feed);
        return;
      }
      setPast(undefined);
      setHistoryChange(false);
      if (next.result === "removed") {
        setError("Strava no longer shares that activity. Coach has removed it.");
        setData(
          await call({
            operation: "strava",
            athleteId,
            action: "status",
            idempotencyKey: crypto.randomUUID(),
          }),
        );
      } else setData(next);
      setStop(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check your connection.");
    } finally {
      setBusy(false);
    }
  }
  if (!error && !data?.available) return null;
  const f = data?.feed;
  const history = f?.history;
  const inspect = (recordId: string) => act("inspect", { recordId, binMinutes: bin });
  const extra = f?.activities.filter((row) => !row.possibleDuplicateOf) ?? [];
  return (
    <section
      className="card"
      id="strava"
      aria-label="Strava"
      style={{ marginBlock: 16, overflowWrap: "anywhere", scrollMarginTop: 94 }}
    >
      <p className="eyebrow">Connected training · Read only</p>
      <h2>Strava</h2>
      {error && <p role="alert">{error}</p>}
      {data?.connected && f ? (
        <>
          <p>
            <strong>{data.profile}</strong> ·{" "}
            {f.active ? (data.scheduled ? "Daily and on request" : "On request") : "Paused"}
          </p>
          <p className="muted" role="status">
            {f.checking || busy
              ? "Checking…"
              : (f.issue ??
                (f.lastSuccess
                  ? "Last checked " +
                    new Date(f.lastSuccess).toLocaleString("en-GB", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : f.active
                    ? "Ready for the first check."
                    : "Checks are paused. Your Strava activities are hidden."))}
          </p>
          {data.retryAt ? (
            <p>Try again after {new Date(data.retryAt).toLocaleString("en-GB")}.</p>
          ) : (
            data.result === "deferred" && (
              <p>Another check is active or just finished. Allow a minute before retrying.</p>
            )
          )}
          <div className="actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {f.active && (
              <button className="button" disabled={busy} onClick={() => act("sync")}>
                Check now
              </button>
            )}
            {f.active && !past && !f.more && f.lastSuccess && !f.issue && (
              <span className="muted" style={{ alignSelf: "center" }}>
                {extra.length} extra {extra.length === 1 ? "activity" : "activities"}
              </span>
            )}
          </div>
          {f.active && (
            <>
              <p className="muted">
                {data.includesPrivate
                  ? "Includes activities set to Only You."
                  : "Excludes activities set to Only You."}
              </p>
              {history && (
                <>
                  <div style={{ borderBlock: "1px solid var(--line)", paddingBlock: 14 }}>
                    <p className="eyebrow">Exercise history</p>
                    <h3>
                      {history.count.toLocaleString("en-GB")}{" "}
                      {history.count === 1 ? "activity" : "activities"} saved
                    </h3>
                    {history.oldest && history.latest && (
                      <p>
                        {activityDate(history.oldest)} to {activityDate(history.latest)}
                      </p>
                    )}
                    <p className="muted">
                      {history.inProgress
                        ? history.completedAt
                          ? "Rechecking older activities."
                          : "Import in progress. Older activities will appear as checks finish."
                        : "History checked " +
                          new Date(history.completedAt!).toLocaleDateString("en-GB")}{" "}
                      {history.inProgress &&
                        (data.scheduled
                          ? "The next daily check will pick up where this one stopped."
                          : "Use Check now to continue after a minute.")}
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fields = new FormData(e.currentTarget);
                        const q = Object.fromEntries(
                          [...fields].filter(([, v]) => v).map(([k, v]) => [k, String(v)]),
                        );
                        setFilters(q);
                        void act("history", q);
                      }}
                    >
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,145px),1fr))",
                          gap: 10,
                        }}
                      >
                        <label>
                          From
                          <input name="from" type="date" style={{ minWidth: 0, maxWidth: "100%" }} />
                        </label>
                        <label>
                          To
                          <input name="to" type="date" style={{ minWidth: 0, maxWidth: "100%" }} />
                        </label>
                        <label>
                          Sport
                          <select name="sport" aria-label="Sport">
                            <option value="">All activities</option>
                            <option value="cycle">Cycling</option>
                            <option value="run">Running</option>
                            <option value="strength">Weights</option>
                            {["Walk", "Hike", "Swim", "Yoga", "Workout", "Rowing", "Pilates"].map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Intervals
                          <select
                            aria-label="Intervals"
                            value={bin}
                            onChange={(e) => {
                              setBin(+e.target.value);
                              setDetail(undefined);
                            }}
                            disabled={busy}
                          >
                            {[1, 2, 5, 10, 15, 30].map((n) => (
                              <option key={n} value={n}>
                                {n} min
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <button
                        style={{ marginTop: 12 }}
                        className="button secondary"
                        type="submit"
                        disabled={busy}
                      >
                        Browse history
                      </button>
                      {past && (
                        <button
                          className="button ghost"
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPast(undefined);
                            setDetail(undefined);
                          }}
                        >
                          Back to recent
                        </button>
                      )}
                    </form>
                  </div>
                </>
              )}
              <h3 aria-live="polite">{past ? "Matching activities" : "This week and last"}</h3>
              {(past ?? f).activities.length > 0 ? (
                <Rows feed={past ?? f} inspect={history ? inspect : undefined} detail={detail} busy={busy} />
              ) : past || (f.lastSuccess && !f.issue) ? (
                <p>No activities found in this period so far.</p>
              ) : null}
              {past?.nextCursor && (
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => act("history", { ...filters, cursor: past.nextCursor })}
                >
                  Older activities
                </button>
              )}
              {!past && f.more && <p>Showing the latest 24. Browse history to see earlier sessions.</p>}
            </>
          )}
          <details>
            <summary>Manage connection</summary>
            <p className="muted">
              Pausing stops checks and hides saved history. Your programme and workout logs stay unchanged.
              Disconnect and reconnect to change access to Only You activities.
            </p>
            <div className="actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => act(f.active ? "pause" : "resume")}
              >
                {f.active ? "Pause checks" : "Resume"}
              </button>
              <button
                className="button ghost"
                disabled={busy}
                onClick={() => {
                  setStop(!stop);
                  setHistoryChange(false);
                }}
              >
                {stop ? "Cancel" : "Disconnect Strava"}
              </button>
            </div>
            {(f.active || data.historyEnabled) && (
              <>
                <button
                  className="button ghost"
                  disabled={busy}
                  onClick={() => {
                    setStop(false);
                    setHistoryChange(!historyChange);
                  }}
                >
                  {historyChange
                    ? "Keep current setting"
                    : data.historyEnabled
                      ? "Remove history"
                      : "Import history"}
                </button>
                {historyChange && (
                  <>
                    <p>
                      {data.historyEnabled
                        ? "Delete imported history from Coach and go back to temporary checks of this week and last. Strava keeps the originals."
                        : "Keep your available exercise history in Coach for web and chat until removed or disconnected. Strava restricts retention and AI use. Access could be withdrawn."}
                    </p>
                    <button
                      className="button warn"
                      disabled={busy}
                      onClick={() => act(data.historyEnabled ? "forgetHistory" : "importHistory")}
                    >
                      {data.historyEnabled ? "Delete imported history" : "Confirm history import"}
                    </button>
                  </>
                )}
              </>
            )}
            {stop && (
              <>
                <p>
                  This removes the connection and every imported Strava record from Coach. It leaves your
                  workouts in both apps alone.
                </p>
                <button className="button warn" disabled={busy} onClick={() => act("disconnect")}>
                  Confirm disconnect
                </button>
              </>
            )}
          </details>{" "}
        </>
      ) : (
        data?.available && (
          <>
            {data.revoked === false && (
              <p role="alert">Disconnected here. Revoke access under My Apps on Strava as well.</p>
            )}
            {data.revoked === true && (
              <p role="status">Strava disconnected. Imported activities have been removed.</p>
            )}
            {data.result === "reconnect" && (
              <p role="alert">Access was lost. Reconnect to start a fresh check.</p>
            )}
            <p>
              Bring walks, commutes and other activities into your week. Coach checks for overlap with
              TrainerDay and your own log.
            </p>
            <details>
              <summary>Set up Strava for {data.profile}</summary>
              <p>
                This personal trial uses Strava’s ordinary API. Its{" "}
                <a rel="noreferrer" target="_blank" href="https://www.strava.com/legal/api_policy">
                  published policy
                </a>{" "}
                restricts storage and prohibits this use of activity data in AI and combined reviews. Strava
                could revoke access.
              </p>
              <p>
                With a Strava subscription, open{" "}
                <a href="https://www.strava.com/settings/api" target="_blank" rel="noreferrer">
                  My API Application
                </a>
                . Use a dedicated personal application. Set the authorisation callback domain to{" "}
                <strong>{data.setupUrl && new URL(data.setupUrl).hostname}</strong>.
              </p>
              <p>
                Enter the app details only here. Coach keeps them encrypted. Never send secrets, access tokens
                or authorisation codes in chat.
              </p>
              <form action="/api/strava/start" method="post" autoComplete="off">
                <input type="hidden" name="athleteId" value={athleteId} />
                <label>
                  Client ID
                  <input name="client_id" inputMode="numeric" required autoComplete="off" maxLength={15} />
                </label>
                <label>
                  Client Secret
                  <input
                    type="password"
                    name="client_secret"
                    autoComplete="new-password"
                    required
                    maxLength={256}
                  />
                </label>
                <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    name="history"
                    value="import"
                    defaultChecked
                    style={{ width: "auto" }}
                  />
                  Import my exercise history and keep it in Coach until I remove it or disconnect.
                </label>
                <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    name="visibility"
                    value="all"
                    defaultChecked
                    style={{ width: "auto" }}
                  />
                  Include activities set to Only You on Strava.
                </label>
                <p>
                  Coach can read dates, sports, distances and measurements such as heart rate and power.
                  Without history, only this week and last are available temporarily. Routes, photos, titles
                  and descriptions are discarded.
                </p>
                <p>
                  Anyone with access to this Coach profile in the app or chat can see imported activities,
                  including private ones. Disconnecting clears the import. Previous conversations are
                  separate.
                </p>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <input name="consent" type="checkbox" style={{ width: "auto" }} required value="personal" />
                  I accept the risk and want to use these summaries with my personal Coach.
                </label>
                <button type="submit" className="button">
                  Continue to Strava
                </button>
              </form>
            </details>
          </>
        )
      )}
    </section>
  );
}
