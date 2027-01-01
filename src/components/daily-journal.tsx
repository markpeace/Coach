"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bike,
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Dumbbell,
  Footprints,
  Leaf,
  NotebookPen,
  Pencil,
  Plus,
  Route,
  Sparkles,
  Sun,
  Utensils,
  GlassWater,
  Trash2,
  PartyPopper,
  type LucideIcon,
} from "lucide-react";
import type { PlanSession } from "@/domain/contracts";
import type { Context } from "@/domain/everyday-service";
import { active, group, key, offset, weekOf, type Entry, type Of } from "@/domain/everyday";
import type { Journal } from "@/domain/journal";
import { activities, catalogue } from "@/domain/stamps";
import type { Athlete } from "./app-shell";
import { StampBook, Sheet, dayLabel } from "./stamp-book";
import { Landscape } from "./landscape";
import { WorkoutText } from "./adapt-session";
import { Everyday } from "./everyday";

type Moment = Of<"moment">;
type TodayEntry = {
  plan: { id: string; weekStart: string; status: string };
  session: PlanSession;
  workout: { status: string } | null;
  adapted: boolean;
};
type TodayData = {
  athleteId: string;
  date: string;
  sessions: TodayEntry[];
  missing?: string;
  journal: Journal;
  everyday: Context;
};
type Props = {
  data: TodayData | null;
  error: string;
  athlete?: Athlete;
  date: string;
  setDate: (s: string) => void;
  book: boolean;
  refresh: () => Promise<TodayData | undefined>;
  call: (op: Record<string, unknown>) => Promise<Context>;
};
const icons: Record<Moment["activity"], LucideIcon> = {
  strength: Dumbbell,
  cycle: Bike,
  run: Route,
  walk: Footprints,
  rest: Leaf,
  win: Sparkles,
  other: Sun,
};

function MomentForm({
  initial,
  date,
  close,
  save,
  busy,
  error,
  links,
}: {
  initial?: Moment;
  date: string;
  close: () => void;
  save: (e: Moment) => void;
  busy: boolean;
  error: string;
  links: { id: string; label: string; Icon: LucideIcon }[];
}) {
  const [activity, choose] = useState<Moment["activity"] | undefined>(initial?.activity);
  const [removing, remove] = useState(false);
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const timed = activity !== "win" && activity !== "rest";
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activity || busy) return;
    const form = new FormData(e.currentTarget);
    const note = String(form.get("note") ?? "").trim();
    const minutes = Number(form.get("minutes"));
    save({
      kind: "moment",
      id,
      activity,
      date,
      retired: false,
      ...(note ? { note } : {}),
      ...(minutes && timed ? { minutes } : {}),
    });
  }
  return (
    <Sheet
      title={removing ? "Remove this entry?" : initial ? "Edit your log" : "Quick log"}
      close={close}
      locked={busy}
    >
      <p className="muted">{dayLabel(date, { weekday: "long", day: "numeric", month: "long" })}</p>
      {error && (
        <p role="alert" className="error">
          {error}{" "}
          <button type="button" className="inline-link" onClick={() => window.location.reload()}>
            Reload saved entries
          </button>
        </p>
      )}
      {removing && initial ? (
        <>
          <p>This will update your journal and any stamps earned from this entry.</p>
          <div className="row">
            <button
              className="button warn"
              disabled={busy}
              onClick={() => save({ ...initial, retired: true })}
            >
              Remove entry
            </button>
            <button className="button ghost" onClick={() => remove(false)}>
              Keep it
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <fieldset className="choice-group" disabled={busy}>
            <legend>What happened?</legend>
            <div className="choices">
              {(Object.keys(activities) as Moment["activity"][]).map((k) => {
                const Icon = icons[k];
                return (
                  <button type="button" key={k} aria-pressed={activity === k} onClick={() => choose(k)}>
                    <Icon size={20} />
                    {activities[k]}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {!initial && !activity && links.length > 0 && (
            <div className="daily-links">
              {links.map(({ id, label, Icon }) => (
                <button
                  type="button"
                  className="inline-link"
                  key={id}
                  onClick={() => {
                    close();
                    requestAnimationFrame(() => {
                      const el = document.getElementById(id);
                      el?.focus({ preventScroll: true });
                      el?.scrollIntoView({ block: "center" });
                    });
                  }}
                >
                  <Icon size={17} />
                  {label}
                  <ArrowRight size={16} />
                </button>
              ))}
            </div>
          )}
          {activity && (
            <>
              {timed && (
                <label className="field">
                  Minutes (optional)
                  <input
                    name="minutes"
                    type="number"
                    min="1"
                    max="1440"
                    step="1"
                    inputMode="numeric"
                    defaultValue={initial?.minutes}
                  />
                </label>
              )}
              <label className="field">
                {activity === "win"
                  ? "What felt like a win?"
                  : activity === "other"
                    ? "What did you do?"
                    : "Add a note (optional)"}
                <textarea
                  name="note"
                  rows={3}
                  required={activity === "win" || activity === "other"}
                  maxLength={350}
                  defaultValue={initial?.note}
                />
              </label>
              {timed && (
                <small className="muted">
                  For activity outside your plan. Use the session itself to update a planned workout.
                </small>
              )}
              <button className="button save-log" disabled={busy} type="submit">
                <Check size={17} />
                {busy ? "Saving…" : initial ? "Save changes" : "Save entry"}
              </button>
            </>
          )}
          {initial && (
            <button
              className="inline-link danger"
              disabled={busy}
              type="button"
              onClick={() => remove(true)}
            >
              <Trash2 size={16} />
              Remove from journal
            </button>
          )}
        </form>
      )}
    </Sheet>
  );
}
function Session({ item }: { item: TodayEntry }) {
  const { plan, session, workout, adapted } = item;
  const router = useRouter();
  const draft = plan.status === "draft";
  const status = workout?.status;
  const label = draft
    ? "Review draft plan"
    : status === "in_progress"
      ? "Resume workout"
      : status && status !== "not_started"
        ? "View workout"
        : "Start workout";
  const destination = draft
    ? "/plan?weekStart=" + plan.weekStart
    : "/workout?planId=" + plan.id + "&sessionKey=" + encodeURIComponent(session.key);
  const Icon = icons[session.modality];
  return (
    <section className="card training">
      <div className="row-head">
        <span className="round-icon">
          <Icon size={22} />
        </span>
        <div className="grow">
          <small className="eyebrow">
            {activities[session.modality]} · {session.durationMinutes} min
          </small>
          <h2>{session.title}</h2>
        </div>
        <span className="pill">
          {draft ? "Draft plan" : (status?.replaceAll("_", " ") ?? "Agreed plan")}
        </span>
      </div>
      {adapted && <span className="pill adapted">Plan adapted</span>}
      <p>{session.intendedStimulus}</p>
      {(session.coachCue || session.rationale) && (
        <p className="muted">{session.coachCue ?? session.rationale}</p>
      )}
      <details>
        <summary>Full prescription</summary>
        <WorkoutText session={session} />
      </details>
      <button className="button" onClick={() => router.push(destination)}>
        {label} <ArrowRight size={17} />
      </button>
    </section>
  );
}

export function WeekNotes({ notes, selected }: { notes: Journal["notes"]; selected?: string }) {
  const [all, expand] = useState(false);
  if (!notes.length) return null;
  const ordered = [...notes].sort((a, b) => Number(b.date === selected) - Number(a.date === selected));
  return (
    <section id="notes" className="card saved-notes">
      <div className="row-head">
        <h2>Coaching notes</h2>
        <BookOpen size={20} />
      </div>
      <p className="muted">Saved this week · {notes.length}</p>
      {ordered.slice(0, all ? undefined : 3).map((n) => (
        <details key={n.id}>
          <summary>
            <time>{dayLabel(n.date, { weekday: "short", day: "numeric", month: "short" })}</time>
            <span>{n.text}</span>
          </summary>
        </details>
      ))}
      {ordered.length > 3 && (
        <button className="inline-link" onClick={() => expand((v) => !v)}>
          {all ? "Show less" : "All " + ordered.length + " notes"}
        </button>
      )}
    </section>
  );
}

function Week({
  date,
  now,
  days,
  setDate,
}: {
  date: string;
  now: string;
  days: Journal["days"];
  setDate: Props["setDate"];
}) {
  const start = weekOf(date),
    end = offset(start, 6);
  const range =
    dayLabel(start, { day: "numeric", month: "short" }) +
    " – " +
    dayLabel(end, { day: "numeric", month: "short" });
  return (
    <section className="week card" aria-label="Choose a day">
      <div className="row-head">
        <div className="row">
          <h2>{weekOf(now) === start ? "This week" : range}</h2>
          {weekOf(now) === start && <span className="muted range">{range}</span>}
        </div>
        <div className="row arrows">
          {date !== now && (
            <button className="inline-link" onClick={() => setDate(now)}>
              Today
            </button>
          )}
          <button className="plain" aria-label="Previous week" onClick={() => setDate(offset(date, -7))}>
            <ChevronLeft size={19} />
          </button>
          <label className="plain calendar">
            <CalendarDays size={17} />
            <input
              type="date"
              value={date}
              aria-label="View date"
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
            />
          </label>
          <button className="plain" aria-label="Next week" onClick={() => setDate(offset(date, 7))}>
            <ChevronRight size={19} />
          </button>
        </div>
      </div>
      <div className="week-days">
        {days.map((d) => (
          <button
            key={d.date}
            onClick={() => setDate(d.date)}
            aria-pressed={date === d.date}
            aria-current={now === d.date ? "date" : undefined}
            aria-label={[
              dayLabel(d.date, { weekday: "long", day: "numeric", month: "long" }),
              d.scheduled ? "session planned" : "",
              d.logged ? "entry logged" : "",
              d.noted ? "coaching notes" : "",
            ]
              .filter(Boolean)
              .join(", ")}
          >
            <span>{dayLabel(d.date, { weekday: "short" })}</span>
            <strong>{Number(d.date.slice(-2))}</strong>
            <i>
              {d.logged ? (
                <Check size={14} strokeWidth={3} />
              ) : d.scheduled ? (
                <b />
              ) : d.noted ? (
                <NotebookPen size={12} />
              ) : null}
            </i>
          </button>
        ))}
      </div>
    </section>
  );
}

export function DailyJournal({ data, error, athlete, date, setDate, book, call, refresh }: Props) {
  const [editing, edit] = useState<Moment | "new" | null>(null);
  const [busy, lock] = useState(false);
  const [warning, warn] = useState("");
  const [notice, notify] = useState("");
  const [celebrate, celebration] = useState(false);
  const pending = useRef<{ body: string; id: string } | null>(null);
  useEffect(() => {
    if (!celebrate) return;
    const handle = setTimeout(() => celebration(false), 4800);
    return () => clearTimeout(handle);
  }, [celebrate]);
  if (!athlete)
    return (
      <section className="hero onboarding">
        <div>
          <h1>Welcome to Coach.</h1>
          <p>Set up a profile to see your own plans and journal.</p>
          <Link href="/athlete" className="button">
            Open profile <ArrowRight size={18} />
          </Link>
        </div>
      </section>
    );
  const day = data?.date === date && data.athleteId === athlete.id ? data : null;
  if (!day)
    return error ? (
      <button className="button ghost" onClick={() => void refresh()}>
        Try again
      </button>
    ) : (
      <p className="loading" role="status">
        Opening your day…
      </p>
    );
  const ctx = day.everyday,
    journal = day.journal;
  const now = ctx.now.date,
    future = date > now;
  const moments = ctx.rows.flatMap(({ payload: p }) => (p.kind === "moment" && p.date === date ? [p] : []));
  const goals = ctx.rows.flatMap(({ payload: p }) => (p.kind === "goal" && active(p, date) ? [p] : []));
  const datedNotes = journal.notes.filter((n) => n.date === date);
  const next = journal.scheduled.find((s) => s.date > date);
  const onDay = journal.stamps?.filter((s) => s.date === date) ?? [];
  const hour = Number(ctx.now.time.slice(0, 2));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const open =
    day.sessions.find((s) => s.workout?.status === "in_progress") ??
    day.sessions.find((s) => !s.workout || s.workout.status === "not_started");
  const links: { id: string; label: string; Icon: LucideIcon }[] = [];
  if (goals.some((g) => group(g.measure) === "meals"))
    links.push({ id: "diary-meals", label: "Meals", Icon: Utensils });
  if (goals.some((g) => group(g.measure) === "drinks"))
    links.push({ id: "diary-drinks", label: "Drinks", Icon: GlassWater });
  if (goals.some((g) => group(g.measure) === "action"))
    links.push({ id: "everyday-today", label: "My goals", Icon: ClipboardCheck });
  async function save(entry: Entry) {
    if (busy || !athlete) return;
    const expectedVersion = ctx.rows.find((r) => r.itemKey === key(entry))?.version ?? 0;
    const body = JSON.stringify({ entry, expectedVersion });
    if (pending.current?.body !== body) pending.current = { body, id: crypto.randomUUID() };
    lock(true);
    warn("");
    notify("");
    celebration(false);
    try {
      await call({
        operation: "saveEveryday",
        athleteId: athlete.id,
        entry,
        expectedVersion,
        accepted: true,
        idempotencyKey: pending.current.id,
      });
      pending.current = null;
      edit(null);
      const updated = await refresh();
      if (!updated) return;
      const added =
        entry.kind === "moment" &&
        !entry.retired &&
        updated.journal.stamps?.find(
          (a) =>
            !journal.stamps?.some(
              (old) =>
                old.id === a.id && (a.id !== "rhythm" || old.date.slice(0, 7) === a.date.slice(0, 7)),
            ),
        );
      if (added) {
        notify("New stamp · " + catalogue[added.id][0]);
        celebration(true);
      } else
        notify(
          entry.kind === "recognition"
            ? "Preference saved"
            : entry.kind === "moment" && entry.retired
              ? "Entry removed"
              : "Entry saved",
        );
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const status = (
    <>
      {notice && (
        <div className={"log-notice" + (celebrate ? " sparkle" : "")} role="status">
          {celebrate ? <PartyPopper size={20} /> : <Check size={17} />} {notice}
          {celebrate && <Link href="/stamps">View book</Link>}
        </div>
      )}
      {!editing && warning && (
        <p className="error" role="alert">
          {warning}{" "}
          <button className="inline-link" onClick={() => void refresh()}>
            Reload
          </button>
        </p>
      )}
    </>
  );
  if (book)
    return (
      <>
        {status}
        <StampBook
          stamps={journal.stamps}
          toggle={(enabled) => void save({ kind: "recognition", enabled })}
          busy={busy}
        />
      </>
    );
  const copy = open
    ? open.session.title +
      " · " +
      open.session.durationMinutes +
      " min" +
      (open.plan.status === "draft" ? " proposed" : "")
    : moments.length
      ? "You’ve made a note of " + moments.length + (moments.length === 1 ? " moment." : " moments.")
      : day.sessions.length
        ? "You can revisit your session below."
        : datedNotes.length
          ? "You have " +
            datedNotes.length +
            (datedNotes.length === 1 ? " coaching note" : " coaching notes") +
            " from this day."
          : goals.length
            ? goals.length === 1
              ? "In focus · " + goals[0].title
              : goals.length + " everyday goals in focus."
            : future
              ? "Make a little space for what you’d like to do."
              : "A little space for whatever the day brings.";
  return (
    <>
      <section className="welcome">
        <Landscape />
        <div className="welcome-copy">
          <p className="eyebrow">
            {dayLabel(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
          <h1>
            {date === now ? (
              <>
                {greeting}, <em>{athlete.displayName}.</em>
              </>
            ) : (
              dayLabel(date, { weekday: "long", day: "numeric", month: "long" })
            )}
          </h1>
          <p>{copy}</p>
          <div className="row">
            {!future && (
              <button
                className="button"
                onClick={() => {
                  warn("");
                  edit("new");
                }}
              >
                <Plus size={19} />
                Quick log
              </button>
            )}
            {open ? (
              <a className={"button " + (future ? "" : "soft")} href="#training">
                See session <ArrowRight size={17} />
              </a>
            ) : (
              <Link className={"button " + (future ? "" : "soft")} href={"/plan?weekStart=" + ctx.start}>
                View plan <ArrowRight size={16} />
              </Link>
            )}
          </div>
        </div>
      </section>
      {status}
      <div className="day-layout">
        <div className="day-stack">
          <Week date={date} now={now} days={journal.days} setDate={setDate} />
          <div className="day-stack" id="training">
            {day.sessions.map((item) => (
              <Session item={item} key={item.plan.id + ":" + item.session.key} />
            ))}
            {!!moments.length && (
              <section className="card journal-entries">
                <h2>In your journal</h2>
                {moments.map((m) => {
                  const Icon = icons[m.activity];
                  return (
                    <div className="entry" key={m.id}>
                      <span className="round-icon">
                        <Icon size={19} />
                      </span>
                      <div className="grow">
                        <strong>
                          {activities[m.activity]}
                          {m.minutes ? " · " + m.minutes + " min" : ""}
                        </strong>
                        {m.note && <p>{m.note}</p>}
                      </div>
                      <button
                        className="plain"
                        aria-label={"Edit " + activities[m.activity] + " entry"}
                        onClick={() => {
                          warn("");
                          edit(m);
                        }}
                      >
                        <Pencil size={17} />
                      </button>
                    </div>
                  );
                })}
              </section>
            )}
            {!!onDay.length && (
              <Link href="/stamps" className="stamp-line">
                <Sparkles size={18} />
                <div className="grow">Collected · {onDay.map((a) => catalogue[a.id][0]).join(", ")}</div>
                <ArrowRight size={17} />
              </Link>
            )}
            {!day.sessions.length && !!datedNotes.length && (
              <a href="#notes" className="card saved-today">
                <div className="row-head">
                  <h2>From your notes</h2>
                  <NotebookPen size={20} />
                </div>
                <p>{datedNotes[0].text}</p>
                <span className="inline-link">
                  Read your notes <ArrowRight size={16} />
                </span>
              </a>
            )}
            {!day.sessions.length && !datedNotes.length && !moments.length && !onDay.length && (
              <section className="card open-day">
                <span className="round-icon">
                  <Leaf size={22} />
                </span>
                <div className="grow">
                  <h2>{date === now ? "An open day" : "Your schedule"}</h2>
                  <p className="muted">{day.missing ?? "No session planned for this date"}</p>
                  {date === now && !next && (
                    <p>You can log a walk, a rest day or something you’re pleased with.</p>
                  )}
                  {!future && !moments.length && (
                    <button className="inline-link" onClick={() => edit("new")}>
                      Add to journal <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              </section>
            )}
            {next && (
              <button className="card next-up" onClick={() => setDate(next.date)}>
                <span className="round-icon">
                  <CalendarDays size={20} />
                </span>
                <div className="grow">
                  <small className="eyebrow">
                    {next.draft ? "Proposed" : "Next up"} ·{" "}
                    {dayLabel(next.date, { weekday: "short", day: "numeric", month: "short" })}
                  </small>
                  <strong>{next.title}</strong>
                </div>
                <ChevronRight size={19} />
              </button>
            )}
          </div>
          <Everyday
            key={athlete.id + date}
            call={call}
            view="today"
            date={date}
            athleteId={athlete.id}
            initial={ctx}
            onSaved={refresh}
          />
        </div>
        <aside className="day-stack">
          <StampBook compact stamps={journal.stamps} />
          {journal.notes.length > 0 ? (
            <WeekNotes notes={journal.notes} selected={date} />
          ) : (
            <section className="card start-point">
              <h2>{goals.length ? "Your week so far" : "What matters to you?"}</h2>
              <p className="muted">
                {goals.length
                  ? "See your logs and reflect on how the week is going."
                  : "Choose a goal to work on, or simply use your journal."}
              </p>
              <Link
                className="inline-link"
                href={goals.length ? "/progress?weekStart=" + ctx.start : "/athlete"}
              >
                {goals.length ? "Review week" : "Explore goals"} <ArrowRight size={16} />
              </Link>
            </section>
          )}
        </aside>
      </div>
      {editing && (
        <MomentForm
          date={date}
          links={links}
          initial={editing === "new" ? undefined : editing}
          close={() => {
            edit(null);
            warn("");
          }}
          busy={busy}
          error={warning}
          save={save}
        />
      )}
    </>
  );
}
