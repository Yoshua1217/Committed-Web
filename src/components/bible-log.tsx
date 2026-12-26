"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { books } from "@/lib/bible-books";
import { chaptersOf, totals, undoReading, type Journal } from "@/lib/bible";
import { changeJournal, logReading } from "@/lib/bible-service";
import type { HabitCompletion } from "@/lib/types";
import "./bible.css";

// Native dialogs report both the backdrop and the dialog padding as the dialog.
function isBackdrop(event: React.MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right ||
    event.clientY < top || event.clientY >= bottom;
}

export function BibleDialog({
  title,
  close,
  children,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const startedOutside = useRef(false);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="bible bibleDialog"
      aria-labelledby="bibleTitle"
      onPointerDownCapture={(event) => {
        startedOutside.current = !busy && isBackdrop(event);
      }}
      onClick={(event) => {
        if (!busy && startedOutside.current && isBackdrop(event)) close();
        startedOutside.current = false;
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="row">
        <h2 id="bibleTitle">{title}</h2>
        <button disabled={busy} onClick={close}>
          Close
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function BookSelect({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <select
      aria-label="Book"
      value={value}
      onChange={(e) => onChange(+e.target.value)}
    >
      {books.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </select>
  );
}
export function ReadingDialog({
  uid,
  journal,
  today,
  initial = 41,
  selected = [],
  date = today,
  completion,
  close,
}: {
  uid: string;
  journal: Journal;
  today: string;
  initial?: number;
  selected?: number[];
  date?: string;
  completion?: HabitCompletion;
  close: () => void;
}) {
  const [id, setId] = useState(initial);
  const [day, setDay] = useState(date);
  const [chosen, setChosen] = useState(selected);
  const [occurrence, setOccurrence] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const counts = totals(journal)[id];
  const prior =
    !completion && chosen.length === 1 && counts[chosen[0]]
      ? journal.log
          .map((r, index) => ({ r, index }))
          .filter(({ r }) => r.book === id && r.chapters.includes(chosen[0]))
          .sort((a, b) => b.r.date.localeCompare(a.r.date) || b.index - a.index)
      : [];
  const target = prior.find((p) => p.index === occurrence) ?? prior[0];
  const reread = chosen.length > 0 && chosen.every((n) => counts[n] > 0);
  async function undo() {
    if (!target) return;
    setBusy(true);
    try {
      await changeJournal(uid, (j) =>
        undoReading(j, target.index, id, chosen[0], target.r.date)
      );
      close();
    } catch {
      setError("Unable to uncheck this chapter. Reopen it and try again.");
      setBusy(false);
    }
  }
  const all = chaptersOf(id);
  const focus =
    selected[0] && id === initial
      ? selected[0]
      : all.find((n) => !counts[n]) ?? 1;
  useEffect(() => {
    const el = panel.current!;
    const child = el.children[focus - 1] as HTMLElement;
    el.scrollTop = Math.max(
      0,
      child.offsetTop - (el.firstElementChild as HTMLElement).offsetTop - 68
    );
  }, [id, focus]);
  async function save() {
    setBusy(true);
    try {
      await logReading(
        uid,
        { date: day, book: id, chapters: [...chosen].sort((a, b) => a - b) },
        { completion }
      );
      close();
    } catch {
      setError(
        "Could not save this reading. Check your connection and try again."
      );
      setBusy(false);
    }
  }
  return (
    <BibleDialog
      title={completion ? "What did you read?" : "Log reading"}
      close={close}
      busy={busy}
    >
      <p>
        {target
          ? "Uncheck a previous reading or log a reread on the date below."
          : "Choose chapters. ×1 means read once."}
      </p>
      <div className="fields">
        <BookSelect
          value={id}
          onChange={(n) => {
            setId(n);
            setOccurrence(null);
            setChosen([]);
          }}
        />
        <input
          aria-label="Reading date"
          type="date"
          value={day}
          max={today}
          disabled={!!completion}
          onChange={(e) => setDay(e.target.value)}
        />
      </div>
      <div className="chapters" ref={panel}>
        {all.map((n) => (
          <button
            key={n}
            disabled={busy}
            aria-label={`Chapter ${n}, read ${counts[n]} times, ends at verse ${
              books[id].verses[n - 1]
            }`}
            title={`Chapter ${n} ends at verse ${books[id].verses[n - 1]}`}
            className={counts[n] ? "read" : ""}
            aria-pressed={chosen.includes(n)}
            onClick={() =>
              setChosen(
                chosen.includes(n)
                  ? chosen.filter((k) => k !== n)
                  : [...chosen, n]
              )
            }
          >
            {n}
            {counts[n] > 0 && <sup>×{counts[n]}</sup>}
          </button>
        ))}
      </div>
      {chosen.length === 1 && (
        <p>
          {books[id].name} {chosen[0]} ends at verse{" "}
          {books[id].verses[chosen[0] - 1]}.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {target && (
        <div className="row undoRow">
          {prior.length > 1 ? (
            <select
              aria-label="Reading to uncheck"
              value={target.index}
              onChange={(e) => setOccurrence(Number(e.target.value))}
            >
              {prior.map(({ r, index }, i) => (
                <option key={index} value={index}>
                  {r.date} (read {prior.length - i})
                </option>
              ))}
            </select>
          ) : (
            <small>Read {target.r.date}</small>
          )}
          <button className="danger" disabled={busy} onClick={undo}>
            Uncheck chapter
          </button>
        </div>
      )}
      <div className="row">
        <button
          disabled={busy}
          onClick={() => setChosen(chosen.length === all.length ? [] : all)}
        >
          {chosen.length === all.length
            ? "Clear selection"
            : "Select whole book"}
        </button>
        <button
          className="primary"
          disabled={!chosen.length || busy || !day || day > today}
          onClick={save}
        >
          {busy
            ? "Saving…"
            : reread && !completion
            ? "Log reread"
            : chosen.length
            ? `Log ${chosen.length} chapter${chosen.length === 1 ? "" : "s"}`
            : "Log reading"}
        </button>
      </div>
    </BibleDialog>
  );
}
