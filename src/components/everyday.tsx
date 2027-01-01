"use client";
import { useState, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { type Context } from "@/domain/everyday-service";
import {
  type Entry,
  type Of,
  type Measure,
  type Goal,
  type Portion,
  type RecordView,
  active,
  group,
  due,
  localClock,
  units,
  measures,
  nutrients,
  describeGoal,
  key,
  offset,
  weekday,
  amountOn,
} from "@/domain/everyday";

type Save = (entry: Entry) => Promise<boolean>;
type View = "athlete" | "today" | "plan" | "progress";
type Call = (op: Record<string, unknown>) => Promise<Context>;
const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (date: string) =>
  new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const num = (value: number) => Number(value.toFixed(2));
function field(f: FormData, k: string) {
  return String(f.get(k) ?? "").trim();
}
const optional = (f: FormData, k: string) => field(f, k) || undefined;
const number = (f: FormData, k: string) => (field(f, k) === "" ? undefined : Number(field(f, k)));
function form(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return new FormData(e.currentTarget);
}
function Line({
  label,
  name,
  content,
  type = "text",
  required = false,
  min,
  max,
  placeholder,
}: {
  label: string;
  name: string;
  content?: string | number;
  type?: string;
  required?: boolean;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  return (
    <label className="field">
      {label}
      <input
        type={type}
        name={name}
        required={required}
        defaultValue={content}
        step={type === "number" ? "any" : undefined}
        min={min}
        max={max}
        placeholder={placeholder ?? (!required ? "Optional" : undefined)}
      />
    </label>
  );
}
function Button({
  children,
  click,
  main = false,
}: {
  children: ReactNode;
  click: () => void;
  main?: boolean;
}) {
  return (
    <button type="button" className={main ? "button" : "button secondary"} onClick={click}>
      {children}
    </button>
  );
}
function GoalForm({ initial, today, save }: { initial?: Goal; today: string; save: Save }) {
  const [measure, setMeasure] = useState<Measure>(initial?.measure ?? "habit");
  const [rule, setRule] = useState<Goal["rule"]>(initial?.rule ?? "minimum");
  const [remind, setRemind] = useState(!!initial?.reminder);
  const [log, setLog] = useState(initial?.mode === "log");
  const count = ["habit", "free", "lunch"].includes(measure);
  const support = measure === "reflection";
  const alcohol = measure === "units";
  const chosen = alcohol ? "ceiling" : count ? "minimum" : support ? "reflect" : rule;
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = form(e);
    const goal: Goal = {
      kind: "goal",
      id: initial?.id ?? crypto.randomUUID(),
      measure,
      title: field(f, "title"),
      why: field(f, "why"),
      start: field(f, "start"),
      end: optional(f, "end"),
      focus: support ? (field(f, "focus") as Goal["focus"]) : undefined,
      mode: support ? "support" : log ? "log" : "coach",
      style: field(f, "style") as Goal["style"],
      paused: initial?.paused ?? false,
      period: count || support ? "week" : (field(f, "period") as Goal["period"]),
      rule: chosen,
      days: f.getAll("days").map(Number),
      target: number(f, "target"),
      upper: number(f, "upper"),
      unit: optional(f, "unit"),
      reminder:
        remind && (!log || support)
          ? { at: field(f, "at"), quietFrom: field(f, "quietFrom"), quietTo: field(f, "quietTo") }
          : undefined,
    };
    await save(goal);
  }
  return (
    <form onSubmit={submit} className="ed-form">
      {!initial && (
        <label className="field">
          What would you like to work on?
          <select
            value={measure}
            onChange={(e) => {
              setMeasure(e.target.value as Measure);
              setRule("minimum");
            }}
          >
            {Object.entries(measures).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      )}
      <Line label="My goal" name="title" required content={initial?.title} placeholder="In your own words" />
      <Line label="Why it matters to me" name="why" required content={initial?.why} />
      <div className="ed-pair">
        <Line label="Starts" name="start" type="date" required content={initial?.start ?? today} />
        <Line label="Ends" name="end" type="date" content={initial?.end} />
      </div>
      <fieldset className="ed-days">
        <legend>Which days?</legend>
        {names.map((n, i) => (
          <label key={n}>
            <input
              type="checkbox"
              name="days"
              value={i + 1}
              defaultChecked={initial?.days.includes(i + 1) ?? true}
            />
            {n}
          </label>
        ))}
      </fieldset>
      {support ? (
        <>
          <p>Coach can help you plan and reflect without recording daily results.</p>
          <label className="field">
            Topic
            <select name="focus" defaultValue={initial?.focus ?? "action"}>
              <option value="action">Personal routine</option>
              <option value="meals">Nutrition</option>
              <option value="drinks">Alcohol</option>
            </select>
          </label>
        </>
      ) : (
        <>
          {!count && (
            <div className="ed-pair">
              {alcohol ? (
                <div className="field">
                  Limit<span>UK units</span>
                </div>
              ) : (
                <label className="field">
                  Target type
                  <select value={rule} onChange={(e) => setRule(e.target.value as Goal["rule"])}>
                    <option value="minimum">At least</option>
                    <option value="ceiling">At most</option>
                    <option value="range">Range</option>
                  </select>
                </label>
              )}
              <label className="field">
                Period
                <select
                  name="period"
                  defaultValue={initial?.period ?? (measure in nutrients ? "day" : "week")}
                >
                  <option value="week">Week</option>
                  <option value="day">Day</option>
                </select>
              </label>
            </div>
          )}
          <div className="ed-pair">
            <Line
              label={
                count
                  ? "Days per week"
                  : chosen === "range"
                    ? "Lower bound"
                    : chosen === "ceiling"
                      ? "Ceiling"
                      : "Minimum"
              }
              type="number"
              min={count ? 1 : 0}
              max={count ? 7 : 100000}
              name="target"
              required
              content={initial?.target}
            />
            {chosen === "range" && (
              <Line
                label="Upper bound"
                name="upper"
                type="number"
                min={0}
                required
                content={initial?.upper}
              />
            )}
            {measure === "quantity" &&
              (initial ? (
                <input type="hidden" name="unit" value={initial.unit} />
              ) : (
                <Line label="Unit" name="unit" required />
              ))}
          </div>
          {measure in nutrients && (
            <small>
              Use {measure === "energy" ? "kcal" : "grams"}. You can also choose coaching without tracking.
            </small>
          )}
          {group(measure) === "drinks" && (
            <p className="muted">
              If you experience withdrawal, get medical advice before reducing or stopping.{" "}
              <a
                className="ed-link"
                href="https://www.nhs.uk/conditions/alcohol-use-disorder/"
                target="_blank"
                rel="noreferrer"
              >
                NHS support
              </a>
            </p>
          )}
          <label className="ed-check">
            <input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} />
            Just log this goal, without coaching
          </label>
        </>
      )}
      {(!log || support) && (
        <>
          <label className="field">
            How should Coach help?
            <select name="style" defaultValue={initial?.style ?? "curious"}>
              <option value="curious">Ask what’s going on</option>
              <option value="practical">Offer practical suggestions</option>
              <option value="direct">Be direct with me</option>
            </select>
          </label>
          <label className="ed-check">
            <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
            Invite a check-in on selected days
          </label>
          {remind && (
            <>
              <small>
                Appears in Today and in relevant Coach conversations. Uses your profile time zone. No push
                notifications.
              </small>
              <div className="ed-pair">
                <Line
                  name="at"
                  label="Check in from"
                  type="time"
                  required
                  content={initial?.reminder?.at ?? "17:00"}
                />
                <Line
                  name="quietFrom"
                  label="Quiet from"
                  type="time"
                  required
                  content={initial?.reminder?.quietFrom ?? "21:00"}
                />
                <Line
                  name="quietTo"
                  label="Quiet until"
                  type="time"
                  required
                  content={initial?.reminder?.quietTo ?? "08:00"}
                />
              </div>
            </>
          )}
        </>
      )}
      {log && !support && <input type="hidden" name="style" value={initial?.style ?? "curious"} />}
      <button className="button">{initial ? "Save changes" : "Agree goal"}</button>
    </form>
  );
}

const samples = {
  drinks: [
    [
      "Finishing work",
      "Keep the ritual",
      "When work ends, put on a favourite record and pour an alcohol-free drink you enjoy.",
      "Take a short walk to mark the end of work.",
    ],
    [
      "Joining in",
      "Choose the first round",
      "Choose my own first drink so I can join the toast without an explanation.",
      "Let one friend know what I’d like.",
    ],
    [
      "Automatic top-ups",
      "Make it my choice",
      "Ask to pour my own drink so I decide when I want another.",
      "Order by the glass instead of sharing a bottle.",
    ],
  ],
  meals: [
    [
      "No time",
      "Protect a break",
      "Check the first free gap before the meeting and put lunch there.",
      "Bring something ready to eat.",
    ],
    [
      "Nothing prepared",
      "Make lunch easier",
      "Pick up a favourite lunch on the way in.",
      "Keep a backup I like at work.",
    ],
    [
      "Low energy",
      "Keep it simple",
      "Keep ingredients for a quick familiar meal within reach.",
      "Use a ready meal I enjoy.",
    ],
  ],
  action: [
    [
      "Time gets away",
      "Make the first step small",
      "Choose a version I can do in a short gap.",
      "Try again at the next natural break.",
    ],
    [
      "I forget",
      "Link it to a routine",
      "Pair the action with something I already do each day.",
      "Leave a visible reminder.",
    ],
    [
      "I’d like company",
      "Ask for support",
      "Invite someone I enjoy spending time with.",
      "Arrange a phone call instead.",
    ],
  ],
};
function Strategies({ g, ctx, save }: { g: Goal; ctx: Context; save: Save }) {
  const [example, choose] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);
  const trials = ctx.rows
    .flatMap((r) => (r.payload.kind === "strategy" && r.payload.goalId === g.id ? [r.payload] : []))
    .sort((a, b) => b.review.localeCompare(a.review));
  const type = g.focus ?? group(g.measure);
  if (g.mode === "log" || g.paused) return null;
  async function agree(e: FormEvent<HTMLFormElement>) {
    const f = form(e);
    await save({
      kind: "strategy",
      id: crypto.randomUUID(),
      goalId: g.id,
      cue: field(f, "cue"),
      action: field(f, "action"),
      fallback: optional(f, "fallback"),
      review: field(f, "review"),
      feedback: "pending",
      retired: false,
    });
  }
  return (
    <div className="ed-coach">
      {trials.map((t) => (
        <div key={t.id} className="ed-trial">
          <span className="eyebrow">
            {t.feedback === "pending"
              ? ctx.now.date >= t.review
                ? "Ready to review"
                : "Our plan"
              : { unhelpful: "Didn’t help", helped: "Helped", untested: "Not tried" }[t.feedback]}
          </span>
          <h3>{t.cue}</h3>
          <p>{t.action}</p>
          {t.comment && <p className="muted">{t.comment}</p>}
          {t.fallback && (
            <p>
              {t.feedback === "unhelpful" ? "Try a different approach? " : "Fallback · "}
              {t.fallback}
            </p>
          )}
          <details>
            <summary>Review or change · {short(t.review)}</summary>
            <form
              onSubmit={(e) => {
                const f = form(e);
                void save({
                  ...t,
                  feedback: field(f, "feedback") as typeof t.feedback,
                  comment: optional(f, "comment"),
                  review: field(f, "review"),
                });
              }}
            >
              <label className="field">
                Did this idea help?
                <select name="feedback" defaultValue={t.feedback}>
                  <option value="pending">Still trying it</option>
                  <option value="helped">It helped</option>
                  <option value="unhelpful">It didn’t help</option>
                  <option value="untested">I didn’t try it</option>
                </select>
              </label>
              <Line name="comment" label="What would you like Coach to remember?" content={t.comment} />
              <Line name="review" label="Review date" type="date" required content={t.review} />
              <div className="row">
                <button className="button">Save feedback</button>
                <Button click={() => void save({ ...t, retired: true })}>Retire idea</Button>
              </div>
            </form>
          </details>
          {t.feedback === "unhelpful" && t.fallback && (
            <Button
              click={() => {
                choose([t.cue, "", t.fallback!, ""]);
                setWriting(true);
              }}
            >
              Plan the alternative
            </Button>
          )}
        </div>
      ))}
      <details open={writing} onToggle={(e) => setWriting(e.currentTarget.open)}>
        <summary>{trials.length ? "Try another approach" : "Help me plan"}</summary>
        <p>
          {g.style === "curious"
            ? "What do you want to keep about the way things are now?"
            : g.style === "direct"
              ? "What’s most likely to get in the way?"
              : "Here are a few situations to plan for."}
        </p>
        <div className="row">
          {samples[type]
            .filter((x) => !trials.some((t) => t.feedback === "unhelpful" && t.action === x[2]))
            .map((x) => (
              <Button key={x[0]} click={() => choose(x)}>
                {x[0]}
              </Button>
            ))}
          <Button click={() => choose([])}>My own idea</Button>
        </div>
        <form key={example.join()} onSubmit={agree}>
          <Line name="cue" label="When this happens" required content={example[0]} />
          <label className="field">
            What I’ll try
            <textarea name="action" required maxLength={400} defaultValue={example[2]} />
          </label>
          <Line name="fallback" label="If that doesn’t work" content={example[3]} />
          <Line name="review" label="Review on" type="date" required content={offset(ctx.now.date, 7)} />
          <button className="button">Agree this experiment</button>
        </form>
      </details>
    </div>
  );
}

function portionSummary(v: Portion) {
  if (v.kind === "drink") {
    const u = units(v);
    return u === null ? "Amount unknown" : num(u) + " UK units";
  }
  const fields = (Object.keys(nutrients) as (keyof typeof nutrients)[]).flatMap((k) =>
    v[k] === undefined
      ? []
      : [
          num((v[k] * v.share) / v.servings) +
            (k === "energy" ? " kcal" : " g " + nutrients[k].toLowerCase()),
        ],
  );
  return [v.meal, ...fields].join(" · ");
}
function PortionForm({
  initial,
  drink,
  commit,
  cancel,
  future,
  planning,
}: {
  planning: boolean;
  initial?: Portion;
  drink: boolean;
  commit: (v: Portion) => void;
  cancel: () => void;
  future: boolean;
}) {
  const [parts, change] = useState(
    initial?.kind === "drink"
      ? initial.parts.map((p) => ({ ml: String(p.ml), abv: String(p.abv), name: p.name ?? "" }))
      : [{ ml: "", abv: "", name: "" }],
  );
  const [unknown, setUnknown] = useState(initial?.kind === "drink" && !initial.parts.length);
  const [servings, setServings] = useState(String(initial?.servings ?? 1));
  const [share, setShare] = useState(String(initial?.share ?? 1));
  const components = parts.map((p) => ({ ml: Number(p.ml), abv: Number(p.abv), name: p.name || undefined }));
  const total =
    (components.reduce((acc, p) => acc + (p.ml * p.abv) / 1000, 0) * Number(share)) / Number(servings);
  function submit(e: FormEvent<HTMLFormElement>) {
    const f = form(e);
    const common = {
      name: field(f, "name"),
      source: unknown ? ("estimate" as const) : (field(f, "source") as Portion["source"]),
      share: Number(share),
      servings: Number(servings),
    };
    if (drink) commit({ ...common, kind: "drink", parts: unknown ? [] : components });
    else
      commit({
        ...common,
        kind: "food",
        meal: field(f, "meal") as Of<"meals">["items"][number]["meal"],
        planned: future || f.has("planned"),
        ...Object.fromEntries(Object.keys(nutrients).map((k) => [k, number(f, k)])),
      });
  }
  return (
    <form className="ed-form" onSubmit={submit}>
      <Line name="name" label={drink ? "Drink name" : "Food or recipe"} content={initial?.name} required />
      {drink ? (
        <>
          <label className="ed-check">
            <input type="checkbox" checked={unknown} onChange={(e) => setUnknown(e.target.checked)} />I don’t
            know the amount
          </label>
          {!unknown && (
            <>
              <small>
                Include each alcoholic ingredient in the whole drink or batch. Use the ABV percentage on the
                label.
              </small>
              {parts.map((part, i) => (
                <div key={i} className="ed-part">
                  {(["name", "ml", "abv"] as const).map((k) => (
                    <label className="field" key={k}>
                      {k === "name" ? "Ingredient" : k === "ml" ? "Volume (ml)" : "ABV (%)"}
                      <input
                        value={part[k]}
                        onChange={(e) =>
                          change(parts.map((p, j) => (i === j ? { ...p, [k]: e.target.value } : p)))
                        }
                        type={k === "name" ? "text" : "number"}
                        min={k === "name" ? undefined : 0.01}
                        max={k === "ml" ? 50000 : k === "abv" ? 100 : undefined}
                        step="any"
                        required={k !== "name"}
                        placeholder={k === "name" ? "Optional" : ""}
                      />
                    </label>
                  ))}
                  {parts.length > 1 && (
                    <Button click={() => change(parts.filter((_, j) => i !== j))}>Remove ingredient</Button>
                  )}
                </div>
              ))}
              {parts.length < 25 && (
                <Button click={() => change([...parts, { name: "", ml: "", abv: "" }])}>
                  Add ingredient
                </Button>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <label className="field">
            Meal
            <select name="meal" defaultValue={initial?.kind === "food" ? initial.meal : "lunch"}>
              {["breakfast", "lunch", "dinner", "snack"].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="ed-check">
            <input
              type="checkbox"
              name="planned"
              disabled={future}
              defaultChecked={future || (initial?.kind === "food" ? initial.planned : planning)}
            />
            Planned for later
          </label>
          <details>
            <summary>Optional nutrition for the whole recipe</summary>
            <small>Leave unknown amounts blank. Adjust portions below.</small>
            <div className="ed-pair">
              {Object.entries(nutrients).map(([k, v]) => (
                <Line
                  key={k}
                  name={k}
                  label={v + (k === "energy" ? " (kcal)" : " (g)")}
                  type="number"
                  min={0}
                  content={initial?.kind === "food" ? initial[k as keyof typeof nutrients] : undefined}
                />
              ))}
            </div>
          </details>
        </>
      )}
      {!unknown && (
        <>
          <div className="ed-pair">
            <label className="field">
              Servings in recipe
              <input
                type="number"
                required
                step="any"
                min="0.01"
                max="1000"
                value={servings}
                onChange={(e) => setServings(e.target.value)}
              />
            </label>
            <label className="field">
              My servings
              <input
                type="number"
                required
                step="any"
                min="0.01"
                max="1000"
                value={share}
                onChange={(e) => setShare(e.target.value)}
              />
            </label>
          </div>
          {drink && total > 0 && Number.isFinite(total) && (
            <output>{num(total)} UK units in your share</output>
          )}
          <label className="field">
            Source
            <select name="source" defaultValue={initial?.source ?? "reported"}>
              <option value="reported">My record</option>
              <option value="label">Label</option>
              <option value="estimate">Estimate</option>
            </select>
          </label>
        </>
      )}
      <div className="row">
        <button className="button">{initial ? "Update entry" : drink ? "Add drink" : "Add food"}</button>
        <Button click={cancel}>Cancel</Button>
      </div>
    </form>
  );
}
type Diary = Of<"meals"> | Of<"drinks">;
function DiaryEditor({
  date,
  ctx,
  save,
  kind,
  planning = false,
}: {
  date: string;
  ctx: Context;
  save: Save;
  kind: Diary["kind"];
  planning?: boolean;
}) {
  const [editing, edit] = useState<number | null>(null);
  const drink = kind === "drinks",
    future = date > ctx.now.date;
  const current = ctx.rows.find((r) => r.itemKey === kind + ":" + date)?.payload as Diary | undefined;
  const items: Portion[] = current?.items ?? [];
  const favs = ctx.rows.flatMap((r) =>
    r.payload.kind === "favourite" && r.payload.item.kind === (drink ? "drink" : "food") ? [r.payload] : [],
  );
  function update(list: Portion[], complete = false, note = current?.note) {
    return save({ kind, date, items: list, complete, note } as Diary);
  }
  function add(v: Portion) {
    const item = future && v.kind === "food" ? { ...v, planned: true } : v;
    void update([...items, item], item.kind === "food" && item.planned ? current?.complete : false);
  }
  const actual = items.filter((i) => i.kind === "drink" || !i.planned);
  const pours = actual.flatMap((i) => (i.kind === "drink" ? [units(i)] : []));
  return (
    <div className="ed-diary">
      <div className="spread">
        <h3>
          {drink ? "Drinks" : "Meals"} · {short(date)}
        </h3>
        <span className="pill">
          {current?.complete
            ? "Day confirmed"
            : actual.length
              ? "Partial"
              : items.length
                ? "Planned"
                : "Unlogged"}
        </span>
      </div>
      {drink && !!pours.length && (
        <p>
          {pours.every((v) => v === null)
            ? "Amount unknown"
            : num(pours.reduce<number>((s, v) => s + (v ?? 0), 0)) +
              " UK units logged" +
              (pours.includes(null) ? " plus an unknown amount" : "")}
        </p>
      )}
      {items.map((item, i) => (
        <div className="ed-part" key={i}>
          <div className="ed-full">
            <b>{item.name}</b>
            {item.kind === "food" && item.planned && <span className="pill">Planned</span>}
            <div className="muted">
              {portionSummary(item)} · {item.source}
            </div>
          </div>
          <div className="row ed-full">
            {item.kind === "food" && item.planned && !future && (
              <Button
                click={() => void update(items.map((v, j) => (i === j ? { ...item, planned: false } : v)))}
              >
                I ate this
              </Button>
            )}
            <Button click={() => edit(i)}>Edit</Button>
            <Button click={() => void update(items.filter((_, j) => i !== j))}>Remove</Button>
            {!favs.some((v) => v.item.name === item.name) && (
              <Button
                click={() => void save({ kind: "favourite", id: crypto.randomUUID(), item, retired: false })}
              >
                Save favourite
              </Button>
            )}
          </div>
        </div>
      ))}
      {editing !== null ? (
        <PortionForm
          planning={planning}
          key={editing}
          initial={items[editing]}
          drink={drink}
          future={future}
          cancel={() => edit(null)}
          commit={(item) =>
            editing === items.length
              ? add(item)
              : void update(items.map((v, i) => (i === editing ? item : v)))
          }
        />
      ) : (
        <>
          <div className="row">
            <Button main click={() => edit(items.length)}>
              {drink ? "Log a drink" : future ? "Plan a meal" : "Log or plan food"}
            </Button>
            {!future &&
              (!current?.complete ? (
                <Button click={() => void update(items, true)}>
                  {drink && !items.length ? "Alcohol-free today" : "Confirm day complete"}
                </Button>
              ) : (
                <Button click={() => void update(items)}>Reopen day</Button>
              ))}
          </div>
          {!!favs.length && (
            <details>
              <summary>Favourites</summary>
              {favs.map((v) => (
                <div className="row" key={v.id}>
                  <Button
                    click={() => add(v.item.kind === "food" ? { ...v.item, planned: planning } : v.item)}
                  >
                    Add {v.item.name}
                  </Button>
                  <Button click={() => void save({ ...v, retired: true })}>Forget</Button>
                </div>
              ))}
            </details>
          )}
          {current?.complete && !items.length && drink && <p>Alcohol-free day confirmed.</p>}
          <details>
            <summary>{current?.note ?? "Add context"}</summary>
            <form
              onSubmit={(e) => {
                const f = form(e);
                void update(items, current?.complete, optional(f, "note"));
              }}
            >
              <Line label="What happened?" name="note" content={current?.note} />
              <button className="button">Save note</button>
            </form>
          </details>
        </>
      )}
    </div>
  );
}
function ActionEditor({ g, date, save, ctx }: { g: Goal; date: string; save: Save; ctx: Context }) {
  const prev = ctx.rows.find((r) => r.itemKey === "action:" + g.id + ":" + date)?.payload as
    Of<"action"> | undefined;
  const change = (value: number | null, note = prev?.note) =>
    save({ kind: "action", goalId: g.id, date, value, note });
  if (g.measure === "habit")
    return (
      <div className="row">
        <Button main={prev?.value === 1} click={() => void change(1)}>
          I did it
        </Button>
        <Button main={prev?.value === 0} click={() => void change(0)}>
          Not today
        </Button>
        {prev?.value != null && <Button click={() => void change(null)}>Clear</Button>}
      </div>
    );
  return (
    <form
      onSubmit={(e) => {
        const f = form(e);
        void change(number(f, "amount") ?? null, optional(f, "note"));
      }}
    >
      <Line
        label={"Daily amount in " + g.unit}
        type="number"
        min={0}
        name="amount"
        content={prev?.value ?? undefined}
      />
      <Line label="Note" name="note" content={prev?.note} />
      <button className="button">Save daily amount</button>
    </form>
  );
}

function ResultLine({ g, ctx }: { g: Goal; ctx: Context }) {
  const thisWeek = ctx.week.find((w) => w.id === g.id),
    last = ctx.previous.find((w) => w.id === g.id);
  if (!thisWeek || !thisWeek.days.length) return null;
  const unit =
    g.measure in nutrients
      ? g.measure === "energy"
        ? "kcal"
        : "g"
      : g.measure === "units"
        ? "UK units"
        : g.measure === "quantity"
          ? g.unit
          : "days";
  const present = (value: number | null) => (value === null ? "?" : String(num(value)));
  const daily = g.period === "day";
  const qualified = (w: typeof thisWeek) => {
    if (w.total === null) return "No amount recorded";
    const met = w.days.filter((d) => d.status === "met" || d.status === "within").length;
    return (
      (daily
        ? met + (met === 1 ? " day" : " days") + " meeting target"
        : present(w.total) + " " + (unit === "days" && w.total === 1 ? "day" : unit) + " recorded") +
      (w.estimated ? " · Includes estimates" : "")
    );
  };
  return (
    <div className="ed-facts">
      <strong>{qualified(thisWeek)}</strong>
      {thisWeek.agreement !== describeGoal(g) && <small>Agreement that week · {thisWeek.agreement}</small>}
      {!daily && (
        <small>
          {
            {
              met: "Minimum reached",
              within: "Within your chosen limit or range",
              above: "Above your chosen limit or range",
              below: "Below your chosen minimum",
              incomplete: "Some days are still open",
              unknown: "Waiting for entries",
              estimate: "An estimate, not a confirmed result",
              daily: "Daily target",
            }[thisWeek.status]
          }
        </small>
      )}
      <div className="ed-strip">
        {thisWeek.days.map((v) => (
          <div key={v.date}>
            <small>{names[weekday(v.date) - 1]}</small>
            <b>
              {v.date > ctx.now.date
                ? "·"
                : v.value === null
                  ? "?"
                  : (v.estimated ? "≈" : "") + present(v.value) + (v.complete ? "" : "*")}
            </b>
          </div>
        ))}
      </div>
      <small>
        {thisWeek.confirmed} of {thisWeek.days.length} days confirmed · ? unknown · * partial
      </small>
      {last && last.total !== null && (
        <small>
          Previous week · {qualified(last)} · {last.confirmed} days confirmed
        </small>
      )}
    </div>
  );
}
function Entries({ ctx, view, date, save }: { ctx: Context; view: View; date: string; save: Save }) {
  const goals = ctx.rows.flatMap((r) => (r.payload.kind === "goal" ? [r.payload] : []));
  const [planning, setPlanning] = useState(
    ctx.start <= ctx.now.date && ctx.now.date <= offset(ctx.start, 6) ? ctx.now.date : ctx.start,
  );
  const [time, setTime] = useState(ctx.now);
  useEffect(() => {
    if (view !== "today" || !ctx.rows.some((r) => r.payload.kind === "goal" && r.payload.reminder)) return;
    const update = () => setTime(localClock(ctx.zone));
    const timer = setInterval(update, 30000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [ctx, view]);
  const managing = view === "athlete",
    today = view === "today",
    plan = view === "plan";
  if (!managing && !goals.some((g) => !g.paused)) return null;
  const shown = goals.filter((g) => managing || (!g.paused && (!today || active(g, date))));
  const diaries = (["drinks", "meals"] as const).filter(
    (kind) =>
      goals.some(
        (g) => !g.paused && group(g.measure) === kind && g.start <= date && (!g.end || date <= g.end),
      ) &&
      (kind === "meals" || date <= ctx.now.date),
  );
  const planMeals = goals.some(
    (g) =>
      !g.paused &&
      group(g.measure) === "meals" &&
      g.start <= offset(ctx.start, 6) &&
      (!g.end || g.end >= ctx.start),
  );
  if (today && !shown.length && !diaries.length) return null;
  return (
    <section className="ed-block" id={"everyday-"+view} tabIndex={-1}>
      <div className="spread">
        <div>
          <p className="eyebrow">{managing ? "Optional" : "Everyday goals"}</p>
          <h2>
            {managing
              ? "Everyday coaching"
              : today
                ? "Your goals"
                : plan
                  ? "Alongside training"
                  : "How the week went"}
          </h2>
        </div>
      </div>
      {managing && (
        <details className="card">
          <summary>Add everyday goal</summary>
          <p>
            Choose a measure or get support without keeping a diary. Nothing is enabled until you agree a
            goal.
          </p>
          <GoalForm save={save} today={ctx.now.date} />
        </details>
      )}
      <div className="grid">
        {shown.map((g) => {
          const fact = amountOn(g, date, ctx.rows);
          const prompt = today && date === time.date && due(g, time, ctx.rows);
          return (
            <article className="card" key={g.id}>
              <div className="spread">
                <h3>{g.title}</h3>
                {g.paused && <span className="pill">Paused</span>}
              </div>
              <span className="muted">
                {measures[g.measure]} · {describeGoal(g)}
                {g.mode === "log" ? " · Log only" : ""}
              </span>
              {g.mode !== "log" && <p>{g.why}</p>}
              {prompt && (
                <div className="ed-invite">
                  <strong>Time for a check-in?</strong>
                  <p>
                    {g.style === "direct"
                      ? "What’s your next step?"
                      : g.style === "practical"
                        ? "What would make your plan easier today?"
                        : "How are you feeling about this today?"}
                  </p>
                  <Button click={() => void save({ kind: "dismiss", date, goalId: g.id })}>
                    Dismiss for today
                  </Button>
                </div>
              )}
              {managing ? (
                <>
                  <div className="row">
                    <Button click={() => void save({ ...g, paused: !g.paused })}>
                      {g.paused ? "Resume" : "Pause"}
                    </Button>
                    <span className="muted">{g.reminder ? "Check in from " + g.reminder.at : ""}</span>
                  </div>
                  <details>
                    <summary>Edit agreement</summary>
                    <GoalForm initial={g} today={ctx.now.date} save={save} />
                  </details>
                </>
              ) : (
                <>
                  {today && g.mode !== "support" && g.period === "day" && (
                    <p>
                      {fact.value === null
                        ? "No amount recorded"
                        : (fact.estimated ? "Estimated " : "") +
                          num(fact.value) +
                          " recorded" +
                          (fact.complete ? "" : " · partial")}
                    </p>
                  )}
                  {today && g.mode !== "support" && group(g.measure) === "action" && date <= ctx.now.date && (
                    <ActionEditor {...{ g, ctx, date, save }} />
                  )}
                  {(!today || g.period === "week") && !plan && <ResultLine g={g} ctx={ctx} />}
                  <Strategies {...{ g, ctx, save }} />
                </>
              )}
            </article>
          );
        })}
      </div>
      {today &&
        diaries.map((kind) => (
          <article key={kind} className="card" tabIndex={-1} id={"diary-"+kind}>
            <DiaryEditor {...{ date, kind, save, ctx }} />
          </article>
        ))}
      {plan && planMeals && (
        <article className="card">
          <h3>Meal planning</h3>
          <label className="field">
            Choose day
            <select value={planning} onChange={(e) => setPlanning(e.target.value)}>
              {names
                .map((_, i) => offset(ctx.start, i))
                .map((d) => (
                  <option key={d} value={d}>
                    {short(d)}
                  </option>
                ))}
            </select>
          </label>
          {goals.some(
            (g) =>
              group(g.measure) === "meals" &&
              !g.paused &&
              g.start <= planning &&
              (!g.end || g.end >= planning),
          ) ? (
            <DiaryEditor planning key={planning} date={planning} kind="meals" save={save} ctx={ctx} />
          ) : (
            <p>No nutrition goal on this date.</p>
          )}
        </article>
      )}
    </section>
  );
}

export function Everyday({
  athleteId,
  date,
  view,
  call,
  initial,
  onSaved,
}: {
  athleteId: string;
  date: string;
  view: View;
  call: Call;
  initial?: Context;
  onSaved?: () => Promise<unknown>;
}) {
  const [ctx, update] = useState<Context | undefined>(initial);
  const [busy, lock] = useState(false);
  const [error, fail] = useState("");
  const [revision, reset] = useState(0);
  const [message, notify] = useState("");
  const pending = useRef<{ body: string; id: string } | null>(null);
  const current = useRef(0);
  const refresh = async () => {
    const seq = ++current.current;
    try {
      const res = await call({ operation: "getEveryday", athleteId, date });
      if (seq === current.current) {
        update(res);
        reset((n) => n + 1);
        fail("");
      }
    } catch (e) {
      if (seq === current.current) fail((e as Error).message);
    }
  };
  useEffect(() => {
    if (!initial) void refresh();
    // Scope and date are part of the component key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save: Save = async (entry) => {
    if (!ctx || busy) return false;
    lock(true);
    fail("");
    notify("");
    current.current++;
    const expectedVersion = ctx.rows.find((r: RecordView) => r.itemKey === key(entry))?.version ?? 0;
    const body = JSON.stringify({ entry, expectedVersion });
    if (pending.current?.body !== body) pending.current = { body, id: crypto.randomUUID() };
    try {
      await call({
        operation: "saveEveryday",
        athleteId,
        accepted: true,
        entry,
        expectedVersion,
        idempotencyKey: pending.current.id,
      });
      pending.current = null;
      notify("Saved");
      await refresh();
      await onSaved?.();
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      lock(false);
    }
  };
  if (!ctx && !error) return null;
  return (
    <div className="ed-wrap">
      {error && (
        <div role="alert" className="error">
          {error} <Button click={() => void refresh()}>Reload saved entries</Button>
        </div>
      )}
      {message && (
        <small role="status" className="ed-saved">
          {message}
        </small>
      )}
      {ctx && ctx.athleteId === athleteId && (
        <fieldset className="ed-content" disabled={busy}>
          <Entries {...{ ctx, view, date, save }} key={revision} />
        </fieldset>
      )}
    </div>
  );
}
