import { useState } from "react";
import { BibleDialog, BookSelect } from "@/components/bible-log";
import { books } from "@/lib/bible-books";
import {
  range,
  distance,
  finish,
  formatDay,
  paceFor,
  revise,
  schedule,
  shift,
  type Challenge,
  type Journal,
  type Run,
} from "@/lib/bible";
import { changeJournal } from "@/lib/bible-service";
import { generateId } from "@/lib/habits-service";

function Calendar({ run, today }: { run: Run; today: string }) {
  const { plan, calendar, read, projected } = run;
  const [offset, setOffset] = useState(0);
  const anchor =
    plan.start > today ? plan.start : projected < today ? projected : today;
  const month = new Date(anchor + "T12:00:00Z");
  month.setUTCDate(1);
  month.setUTCMonth(month.getUTCMonth() + offset);
  const start = month.toISOString().slice(0, 10);
  const end = new Date(
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)
  )
    .toISOString()
    .slice(0, 10);
  return (
    <section className="calendar">
      <div className="row">
        <button
          aria-label="Previous month"
          disabled={start <= plan.start}
          onClick={() => setOffset(offset - 1)}
        >
          ‹
        </button>
        <strong>{formatDay(start, { month: "long", year: "numeric" })}</strong>
        <button
          aria-label="Next month"
          disabled={end >= projected && end >= plan.end}
          onClick={() => setOffset(offset + 1)}
        >
          ›
        </button>
      </div>
      <div className="month">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <small key={d}>{d}</small>
        ))}
        {Array.from({ length: distance(start, end) + 1 }, (_, i) => {
          const date = shift(start, i),
            numbers = calendar.get(date) ?? [];
          const done = numbers.filter((n) => read.has(n));
          return (
            <div
              key={date}
              style={
                i === 0 ? { gridColumnStart: month.getUTCDay() + 1 } : undefined
              }
              className={[
                numbers.length
                  ? done.length === numbers.length
                    ? "logged"
                    : "planned"
                  : "",
                date === today ? "current" : "",
                date === projected ? "finish" : "",
              ].join(" ")}
              title={
                numbers.length
                  ? books[plan.book].name + " " + range(numbers)
                  : date
              }
            >
              {i + 1}
              {numbers.length > 0 && <b>{range(numbers)}</b>}
            </div>
          );
        })}
      </div>
      <p>
        Chapter numbers appear below each date. Green marks readings and the
        outline marks your finish.
      </p>
    </section>
  );
}

export function ChallengeDialog({
  uid,
  journal,
  today,
  existing,
  close,
}: {
  uid: string;
  journal: Journal;
  today: string;
  existing?: Challenge;
  close: () => void;
}) {
  const [draft, set] = useState<Challenge>(
    () =>
      existing ?? {
        id: generateId(),
        book: 41,
        start: today,
        end: finish(today, 41, 1),
        pace: 1,
        cursor: journal.log.length,
        from: today,
      }
  );
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const { start, end, pace, book } = draft;
  const size = books[book].size;
  const valid =
    !!start &&
    !!end &&
    start <= end &&
    pace >= 1 &&
    pace <= size &&
    Number.isInteger(pace) &&
    end < "9999-01-01";
  const current = {
    ...draft,
    cursor: existing?.book === book ? existing.cursor : journal.log.length,
  };
  const run = valid ? schedule(current, journal, today) : null;
  function adjust(next: Challenge) {
    set({
      ...next,
      end:
        next.start &&
        next.pace > 0 &&
        next.pace <= books[next.book].size &&
        next.start < "9999-01-01"
          ? finish(next.start, next.book, next.pace)
          : "",
    });
  }
  async function save(remove = false) {
    setBusy(true);
    try {
      await changeJournal(uid, (j) =>
        revise(j, existing, remove ? null : draft, today)
      );
      close();
    } catch {
      setBusy(false);
      setError(
        "Could not save. Check your connection and reopen the challenge."
      );
    }
  }
  return (
    <BibleDialog
      title={existing ? "Edit challenge" : "New challenge"}
      close={close}
      busy={busy}
    >
      {confirm ? (
        <>
          <p>
            Delete this challenge? All reading history and chapter counts will
            stay in your library.
          </p>
          <div className="row">
            <button disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => save(true)}
            >
              Delete challenge
            </button>
          </div>
        </>
      ) : (
        <>
          <label>
            Challenge name (optional)
            <input
              type="text"
              placeholder={books[book].name}
              value={draft.name ?? ""}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <div className="fields">
            <label>
              Book
              <BookSelect
                value={book}
                onChange={(id) =>
                  adjust({
                    ...draft,
                    book: id,
                    pace: Math.min(books[id].size, pace || 1),
                  })
                }
              />
            </label>
            <label>
              Chapters per day
              <input
                type="number"
                min={1}
                max={size}
                value={pace || ""}
                onChange={(e) =>
                  adjust({ ...draft, pace: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Start date
              <input
                type="date"
                value={start}
                onChange={(e) => adjust({ ...draft, start: e.target.value })}
              />
            </label>
            <label>
              Target finish
              <input
                type="date"
                value={end}
                min={start}
                max={size === 1 ? start : undefined}
                onChange={(e) => {
                  const date = e.target.value;
                  set({
                    ...draft,
                    end: size === 1 ? start : date,
                    pace:
                      date && start && date >= start
                        ? paceFor(start, date, book)
                        : pace,
                  });
                }}
              />
            </label>
          </div>
          {run ? (
            <>
              <div className="row">
                <strong>
                  {size} chapter{size === 1 ? "" : "s"}
                </strong>
                <strong>
                  {run.complete ? "Finished" : "Projected finish"}{" "}
                  {formatDay(run.projected, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </strong>
              </div>
              {end !== finish(start, book, pace) && (
                <p>Up to {pace} chapters a day, spaced to match your target.</p>
              )}
              <Calendar
                key={start + book + run.projected}
                run={run}
                today={today}
              />
            </>
          ) : (
            <p role="alert">Choose valid dates and a pace from 1 to {size}.</p>
          )}
          {existing && existing.book !== book && (
            <p>
              Changing books starts a fresh run. Past readings stay in your
              library.
            </p>
          )}
          <div className="row">
            {existing ? (
              <button
                className="danger"
                disabled={busy}
                onClick={() => setConfirm(true)}
              >
                Delete
              </button>
            ) : (
              <small>Each challenge starts fresh.</small>
            )}
            <button
              className="primary"
              disabled={!valid || busy}
              onClick={() => save()}
            >
              {busy
                ? "Saving…"
                : existing
                ? "Save changes"
                : "Create challenge"}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </BibleDialog>
  );
}
