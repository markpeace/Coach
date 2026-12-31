"use client";
import { useState } from "react";
import type { PlanSession } from "@/domain/contracts";
import { adaptSession, copyable } from "@/domain/adapt";

export function WorkoutText({ session }: { session: PlanSession }) {
  const [status, setStatus] = useState("Copy workout");
  const text = copyable(session);
  return (
    <>
      <pre className="ed-workout">{text}</pre>
      <button
        type="button"
        className="button secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus("Copied");
          } catch {
            setStatus("Select the text above to copy");
          }
        }}
      >
        {status}
      </button>
    </>
  );
}
export function AdaptSession({
  sessions,
  started,
  accept,
  busy,
}: {
  sessions: PlanSession[];
  started: string[];
  accept: (s: PlanSession, reason: string) => void;
  busy: boolean;
}) {
  const available = sessions.filter((s) => !started.includes(s.key));
  const [chosen, setChosen] = useState("");
  const s = available.find((x) => x.key === chosen) ?? available[0];
  if (!s) return <p className="muted">All sessions have already started.</p>;
  return (
    <details>
      <summary>Adapt accepted week</summary>
      <label className="field">
        Session to adapt
        <select value={s.key} onChange={(e) => setChosen(e.target.value)}>
          {available.map((x) => (
            <option value={x.key} key={x.key}>
              {x.date} · {x.title}
            </option>
          ))}
        </select>
      </label>
      <ChangeForm key={s.key} session={s} accept={accept} busy={busy} />
    </details>
  );
}
function ChangeForm({
  session: s,
  accept,
  busy,
}: {
  session: PlanSession;
  accept: (s: PlanSession, r: string) => void;
  busy: boolean;
}) {
  const [date, move] = useState(s.date);
  const [minutes, shorten] = useState(s.durationMinutes);
  const exercises = s.modality === "strength" ? s.prescription.exercises : [];
  const [count, keep] = useState(exercises.length);
  const [sets, limit] = useState(0);
  const [index, pick] = useState(0);
  const [replacement, swap] = useState("");
  const revised = adaptSession(s, {
    date,
    minutes,
    exerciseCount: count,
    sets: sets || undefined,
    exerciseIndex: index,
    replacement: replacement.trim(),
  });
  const changed = JSON.stringify(revised) !== JSON.stringify(s);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) accept(revised, String(new FormData(e.currentTarget).get("reason")));
      }}
    >
      <div className="ed-pair">
        <label className="field">
          Session date
          <input type="date" required value={date} onChange={(e) => move(e.target.value)} />
        </label>
        <label className="field">
          Minutes available
          <input
            type="number"
            min={1}
            max={s.durationMinutes}
            required
            value={minutes || ""}
            onChange={(e) => {
              const next = Number(e.target.value);
              shorten(next);
              if (exercises.length && next > 0) {
                keep(
                  Math.min(
                    exercises.length,
                    Math.max(1, Math.floor((exercises.length * next) / s.durationMinutes)),
                  ),
                );
                pick(0);
                swap("");
              }
            }}
          />
        </label>
      </div>
      {exercises.length > 0 && (
        <>
          <p>Keep the first movements and reduce volume if needed. Allow time for warm-ups and rest.</p>
          <div className="ed-pair">
            <label className="field">
              Keep first exercises
              <select
                value={count}
                onChange={(e) => {
                  keep(Number(e.target.value));
                  pick(0);
                  swap("");
                }}
              >
                {exercises.map((x, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1} · through {x.exerciseName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Sets per exercise
              <select value={sets} onChange={(e) => limit(Number(e.target.value))}>
                <option value={0}>As planned</option>
                {Array.from({ length: Math.max(...exercises.map((x) => x.sets.length)) - 1 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    Up to {i + 1}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            Exercise to swap
            <select
              value={index}
              onChange={(e) => {
                pick(Number(e.target.value));
                swap("");
              }}
            >
              {exercises.slice(0, count).map((x, i) => (
                <option key={i} value={i}>
                  {x.exerciseName}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Replacement exercise
            <input
              placeholder="Optional"
              maxLength={120}
              value={replacement}
              onChange={(e) => swap(e.target.value)}
            />
          </label>
          {replacement.trim() && <small>The previous load won’t transfer to a different exercise.</small>}
        </>
      )}
      {changed && (
        <div className="card">
          <h3>Proposed session</h3>
          <WorkoutText session={revised} />
        </div>
      )}
      <label className="field">
        Reason for change
        <input required maxLength={500} name="reason" />
      </label>
      <button className="button" disabled={busy || !changed}>
        Accept adaptation
      </button>
    </form>
  );
}
