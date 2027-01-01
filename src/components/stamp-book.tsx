"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BookHeart, Copy, Check, EyeOff, X, Feather } from "lucide-react";
import Link from "next/link";
import type { Award, Invitation } from "@/domain/stamps";
import { Postage } from "./postage";

export function dayLabel(
  date: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
) {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}
export function Sheet({
  children,
  title,
  close,
  locked = false,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) close();
      }}
    >
      <div className="sheet">
        <button className="plain close" aria-label="Close" disabled={locked} onClick={close}>
          <X size={20} />
        </button>
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
function Letter() {
  return (
    <svg className="letter" aria-hidden="true" viewBox="0 0 330 210" fill="none">
      <path
        stroke="#ffdda4"
        strokeWidth="1.6"
        strokeDasharray="4 6"
        strokeLinecap="round"
        d="M-8 139C22 91 83 131 63 148C42 165 19 93 94 90M216 84C267 86 273 17 248 24C220 31 268 91 331 26"
      />
      <g transform="rotate(-9 171 114)">
        <path fill="#200e33" opacity=".35" d="M74 94L171 24L267 94V197H74Z" />
        <path fill="#d06747" d="M72 85L157 17Q167 9 177 17L263 85V188H72Z" />
        <rect x="89" y="44" width="157" height="117" rx="4" fill="#fff1cf" />
        <path d="M98 52H237V154H98Z" fill="#ffc278" />
        <circle cx="184" cy="84" r="24" fill="#fff7ba" />
        <path d="M98 94Q145 68 178 95Q211 114 237 75V151H98Z" fill="#c96b52" />
        <path d="M98 81Q120 115 190 103Q224 98 237 87V151H98Z" fill="#76405a" />
        <path d="M98 107Q135 98 181 120L228 145H98Z" fill="#392c50" />
        <path d="M72 85L164 143L263 85V187H72Z" fill="#ff986e" />
        <path d="M72 185L158 124Q167 118 176 124L263 185V189H72Z" fill="#ffbe84" />
        <path d="M72 185L157 124Q167 118 176 124L263 185" stroke="#ffebbb" strokeWidth="2" />
        <circle cx="167" cy="132" r="19" fill="#963545" />
        <circle cx="167" cy="132" r="14.5" stroke="#ffb671" />
        <path d="M167 121Q167 132 178 132Q167 132 167 143Q167 132 156 132Q167 132 167 121" fill="#ffdb90" />
      </g>
      <path
        fill="#ffe3a4"
        d="M60 21Q60 37 76 37Q60 37 60 53Q60 37 44 37Q60 37 60 21M284 135Q284 147 296 147Q284 147 284 159Q284 147 272 147Q284 147 284 135"
      />
    </svg>
  );
}
function FirstPage({ surprises }: { surprises: boolean }) {
  const [copy, setCopy] = useState<"copy" | "done" | "select">("copy");
  const words = surprises
    ? "Coach, surprise me when you notice something worth keeping."
    : "Coach, invent a little trail for me. Give me just the first clue.";
  return (
    <section className="first-page">
      <div>
        <p className="eyebrow">
          <Feather size={16} /> A note from Coach
        </p>
        <h2>{surprises ? "I’ll keep an eye out." : "Where shall we begin?"}</h2>
        <p>
          {surprises
            ? "We’ll leave the next stamp a surprise. I’ll draw it for you when something in our conversation catches my eye."
            : "Tell me what you’re working on. I’ll give you one small thing to try and draw a stamp for a moment worth keeping."}
        </p>
        <p className="invite-quote">“{words}”</p>
        <button
          className="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(words);
              setCopy("done");
            } catch {
              setCopy("select");
            }
          }}
        >
          {copy === "done" ? <Check size={17} /> : <Copy size={17} />}
          <span aria-live="polite">
            {copy === "done"
              ? "Copied for Coach chat"
              : copy === "select"
                ? "Select the words above to copy"
                : "Copy for Coach chat"}
          </span>
        </button>
      </div>
      <Letter />
    </section>
  );
}

function Clue({ item, compact }: { item: Invitation; compact: boolean }) {
  const paused = item.status === "paused";
  return (
    <div className={compact ? "next-clue" : "next-clue card"}>
      <p className="eyebrow">
        <Feather size={15} />
        {paused
          ? "On pause"
          : item.status === "offered"
            ? "An invitation"
            : item.awarded
              ? "A moment to keep"
              : "Your next clue"}
      </p>
      <h3>{item.title}</h3>
      <p>
        {paused
          ? "Pick this up in chat whenever you like."
          : item.awarded
            ? "You’ve done this one. Tell Coach how it felt when you’re ready."
            : item.invitation}
      </p>
      {!compact && !paused && !item.awarded && <p className="muted">{item.why}</p>}
    </div>
  );
}

export function StampBook({
  stamps,
  trails,
  style,
  held,
  compact = false,
  toggle,
  busy,
}: {
  stamps: Award[] | null;
  trails: Invitation[];
  held: boolean;
  style: "mixed" | "surprises" | "invitations";
  compact?: boolean;
  toggle?: (enabled: boolean) => void;
  busy?: boolean;
}) {
  const [chosen, pick] = useState<string | null>(null);
  if (stamps === null)
    return compact ? null : (
      <section className="card stamp-off">
        <EyeOff />
        <h2>Your stamps are hidden</h2>
        <p>Your collection is safe. Show it again whenever you like.</p>
        <button className="button" disabled={busy} onClick={() => toggle?.(true)}>
          Show stamps
        </button>
      </section>
    );
  const picked = stamps.find((s) => s.id === chosen);
  const groups = new Map<string | undefined, Award[]>();
  for (const stamp of stamps) groups.set(stamp.series, [...(groups.get(stamp.series) ?? []), stamp]);
  const list = (items: Award[]) => (
    <div className="prints">
      {items.map((s) => (
        <button key={s.id} className="print" onClick={() => pick(s.id)}>
          <Postage art={s.art} />
          <strong>{s.title}</strong>
          {!compact && <small>{dayLabel(s.date)}</small>}
        </button>
      ))}
    </div>
  );
  const next =
    trails.find((t) => t.status === "active" && !t.awarded) ?? trails.find((t) => t.status !== "paused");
  return (
    <>
      {compact ? (
        <section className="card stamp-teaser">
          <div className="row-head">
            <h2>Stamp book</h2>
            <Link href="/stamps" className="inline-link">
              Open book <ArrowRight size={16} />
            </Link>
          </div>
          {next && <Clue item={next} compact />}
          {stamps.length > 0
            ? list(stamps.slice(0, 3))
            : !next && (
                <Link className="empty-teaser" href="/stamps">
                  <Letter />
                  <span>
                    {held
                      ? "An entry changed. Check your book."
                      : style === "surprises"
                        ? "Your next stamp is a surprise."
                        : trails.length
                          ? "Your trail is on pause."
                          : "Ask Coach for a little trail in chat."}
                  </span>
                </Link>
              )}
        </section>
      ) : (
        <>
          <section className="album-header">
            <p className="eyebrow">
              <BookHeart size={17} /> Your collection
            </p>
            <h1>Stamp book</h1>
            <p>
              {stamps.length
                ? "Open a stamp to read the story behind it."
                : "A place for the moments you and Coach pick out together."}
            </p>
          </section>
          {held && (
            <div className="next-clue card">
              <h3>An entry changed</h3>
              <p>
                Coach has set aside the stamps linked to changed entries. In chat, ask Coach to check them
                with you.
              </p>
            </div>
          )}
          {!held && !trails.length && !stamps.length && (
            <FirstPage surprises={style === "surprises"} />
          )}
          {trails.map((item) => (
            <Clue key={item.id} item={item} compact={false} />
          ))}
          {[...groups.entries()].map(([name, items]) => (
            <section key={name ? "s:" + name : "other"} className="card album">
              <h2>
                {name ?? "Collected moments"} <span className="count">{items.length}</span>
              </h2>
              {list(items)}
            </section>
          ))}
          <div className="book-footer">
            <div>
              <strong>Prefer a quieter Coach?</strong>
              <p>Pause a trail in chat, or hide your whole book. Everything stays saved.</p>
            </div>
            <button className="button ghost" disabled={busy} onClick={() => toggle?.(false)}>
              <EyeOff size={16} /> Hide stamps
            </button>
          </div>
        </>
      )}
      {picked && (
        <Sheet title={picked.title} close={() => pick(null)}>
          <div className="proof">
            <Postage art={picked.art} />
            <p className="eyebrow">
              {picked.series ?? "Collected"} · {dayLabel(picked.date)}
            </p>
            <p>{picked.inscription}</p>
            <Link className="button" onClick={() => pick(null)} href={"/today?date=" + picked.date}>
              Visit that day <ArrowRight size={17} />
            </Link>
          </div>
        </Sheet>
      )}
    </>
  );
}
