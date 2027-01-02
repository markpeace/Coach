"use client";
import { useState } from "react";
type Bin = [
  number,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  string[],
];
type Series = { binSeconds: number; bins: Bin[] };
const clock = (t: number) => Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
function path(data: Bin[], col: 1 | 2 | 4, max: number) {
  let up = false,
    d = "";
  for (let i = 0; i < data.length; i++) {
    const v = data[i][col];
    if (v == null || data[i][10].some((s) => s === "timer paused" || s === "recording gap")) {
      up = false;
      continue;
    }
    const x = ((i + 0.5) * 600) / data.length,
      y = 150 - (140 * v) / max;
    d += (up ? "L" : "M") + x + " " + y;
    up = true;
  }
  return d;
}
export function RideChart({
  athleteId,
  rideId,
  call,
}: {
  athleteId: string;
  rideId: string;
  call: (input: Record<string, unknown>) => Promise<unknown>;
}) {
  const [series, set] = useState<Series>(),
    [idx, select] = useState(0),
    [busy, lock] = useState(false),
    [error, warn] = useState(false);
  async function load() {
    if (series) {
      set(undefined);
      return;
    }
    warn(false);
    lock(true);
    try {
      const v = (await call({
        operation: "trainerDay",
        athleteId,
        rideId,
        action: "rideDetail",
        query: { view: "chart", limit: 200 },
        idempotencyKey: crypto.randomUUID(),
      })) as { data?: Series };
      if (!v.data?.bins.length) throw Error();
      set(v.data);
      select(0);
    } catch {
      warn(true);
    } finally {
      lock(false);
    }
  }
  const data = series?.bins ?? [],
    b = data[idx],
    maxW = Math.ceil(Math.max(50, ...data.flatMap((r) => [r[1] ?? 0, r[4] ?? 0])) / 25) * 25;
  const maxHr = Math.ceil(Math.max(100, ...data.map((r) => r[2] ?? 0)) / 10) * 10;
  return (
    <div style={{ marginBlock: 14 }}>
      <button
        type="button"
        className="button secondary"
        aria-expanded={!!series}
        disabled={busy}
        onClick={load}
      >
        {busy ? "Loading readings…" : series ? "Close chart" : "Explore ride"}
      </button>
      {error && <p role="alert">Couldn’t open this recording. Check the ride again.</p>}
      {series && b && (
        <figure style={{ margin: "16px 0" }}>
          <figcaption>
            <strong>Power and heart rate</strong>
            <br />
            Averages every {series.binSeconds} s. Dashed line shows prescribed power.
          </figcaption>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
            <span style={{ color: "#116659" }}>0 to {maxW} W</span>
            <span style={{ color: "#a5392e" }}>0 to {maxHr} bpm</span>
          </div>
          <svg
            viewBox="0 0 600 160"
            role="img"
            aria-label="Ride profile, use the slider for measurements"
            style={{ width: "100%", background: "#f6f6ed", borderRadius: 10 }}
          >
            {[10, 45, 80, 115, 150].map((y) => (
              <path key={y} d={"M0 " + y + "H600"} stroke="#d6dcd5" />
            ))}
            {data.map(
              (p, i) =>
                p[10].length > 0 && (
                  <rect
                    key={i}
                    x={(i * 600) / data.length}
                    width={600 / data.length}
                    height="160"
                    fill="#edc78f"
                    opacity=".5"
                  />
                ),
            )}
            <g fill="none" strokeWidth="3">
              <path d={path(data, 4, maxW)} stroke="#617171" strokeDasharray="6 5" />
              <path d={path(data, 1, maxW)} stroke="#116659" />
              <path d={path(data, 2, maxHr)} stroke="#b3332b" />
            </g>
            <path d={"M" + ((idx + 0.5) * 600) / data.length + " 0v160"} stroke="#1b2d30" strokeWidth="2" />
          </svg>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>0:00</span>
            <span>{clock(data.at(-1)![0])}</span>
          </div>
          <input
            style={{ width: "100%" }}
            type="range"
            min={0}
            max={data.length - 1}
            value={idx}
            aria-label="Elapsed time"
            aria-valuetext={clock(b[0])}
            onChange={(e) => select(Number(e.target.value))}
          />
          <output aria-live="polite">
            <strong>{clock(b[0])}</strong> · {b[1] ?? "Unknown"} W{" "}
            {b[4] != null ? "(plan " + b[4] + " W)" : ""} · {b[2] ?? "Unknown"} bpm · {b[3] ?? "Unknown"} rpm
          </output>
          {data.some((v) => v[10].length > 0) && (
            <p className="muted">Shading marks sections to check. {b[10].join(", ")}</p>
          )}
        </figure>
      )}
    </div>
  );
}
