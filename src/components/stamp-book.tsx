"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BookHeart, EyeOff, X } from "lucide-react";
import Link from "next/link";
import { catalogue, type Award, type StampId } from "@/domain/stamps";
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
type Choice = { id: StampId; award?: Award };
export function StampBook({
  stamps,
  compact = false,
  toggle,
  busy,
}: {
  stamps: Award[] | null;
  compact?: boolean;
  toggle?: (enabled: boolean) => void;
  busy?: boolean;
}) {
  const [picked, pick] = useState<Choice | null>(null);
  if (stamps === null)
    return compact ? null : (
      <section className="card stamp-off">
        <EyeOff />
        <h2>Your stamps are hidden</h2>
        <p>Keep logging as usual. You can bring the collection back whenever you like.</p>
        <button className="button" disabled={busy} onClick={() => toggle?.(true)}>
          Show stamps
        </button>
      </section>
    );
  const kinds = Object.keys(catalogue) as StampId[];
  const earned = stamps.map((award) => ({ id: award.id, award }));
  const others = kinds.filter((k) => !stamps.some((s) => s.id === k)).map((id) => ({ id }));
  const list = (items: Choice[]) => (
    <div className="prints">
      {items.map((c) => (
        <button
          className={"print" + (c.award ? " earned" : " example")}
          key={c.id + c.award?.date}
          onClick={() => pick(c)}
        >
          <Postage id={c.id} />
          <strong>{catalogue[c.id][0]}</strong>
          {!compact && <small>{c.award ? dayLabel(c.award.date) : "How to collect"}</small>}
        </button>
      ))}
    </div>
  );
  return (
    <>
      {compact ? (
        <section className="card stamp-teaser">
          <div className="row-head">
            <h2>Stamp book</h2>
            <Link href="/stamps" className="inline-link">
              View all <ArrowRight size={16} />
            </Link>
          </div>
          <p className="muted">
            {stamps.length ? stamps.length + " collected so far" : "A few moments you can collect"}
          </p>
          {list([...earned, ...others].slice(0, 3))}
        </section>
      ) : (
        <>
          <section className="album-header">
            <p className="eyebrow">
              <BookHeart size={17} /> Your collection
            </p>
            <h1>Stamp book</h1>
            <p>Keep a little reminder of the things you’ve done. Pick a stamp to see its story.</p>
          </section>
          {earned.length > 0 && (
            <section className="card album">
              <h2>
                Collected <span className="count">{earned.length}</span>
              </h2>
              {list(earned)}
            </section>
          )}
          {others.length > 0 && (
            <section className="card album uncollected">
              <h2>To discover</h2>
              <p className="muted">Take your time. There are no deadlines or streaks to keep up.</p>
              {list(others)}
            </section>
          )}
          <div className="book-footer">
            <div>
              <strong>Prefer a quieter Coach?</strong>
              <p>
                Stamps follow your saved entries, including corrections. Hiding them leaves your records in
                place.
              </p>
            </div>
            <button className="button ghost" disabled={busy} onClick={() => toggle?.(false)}>
              <EyeOff size={16} /> Hide stamps
            </button>
          </div>
        </>
      )}
      {picked && (
        <Sheet title={catalogue[picked.id][0]} close={() => pick(null)}>
          <div className="proof">
            <Postage id={picked.id} />
            <p className="eyebrow">
              {picked.award ? "Collected · " + dayLabel(picked.award.date) : "To discover"}
            </p>
            <p>{picked.award?.reason ?? catalogue[picked.id][1]}</p>
            {picked.id === "rhythm" && <p className="muted">You can collect this one each month.</p>}
            {picked.award && (
              <Link className="button" onClick={() => pick(null)} href={"/today?date=" + picked.award.date}>
                Visit that day <ArrowRight size={17} />
              </Link>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}
