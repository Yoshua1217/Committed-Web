"use client";
import { useEffect, useMemo, useState } from "react";
import { ChallengeCard, ChapterTrack } from "@/components/reading-card";
import { TbCircleCheck, TbBook2, TbBooks, TbCalendarMonth } from "react-icons/tb";
import { useAuth } from "@/lib/auth-context";
import { useToday } from "@/lib/use-today";
import { books, groups, totalChapters } from "@/lib/bible-books";
import {
  range,
  isActiveChallenge,
  chaptersOf,
  formatDay,
  readingDays,
  schedule,
  shift,
  streak,
  totals,
  type Challenge,
  type Journal,
  type Run,
} from "@/lib/bible";
import {
  useJournal,
  importHistory,
  type ImportAction,
} from "@/lib/bible-service";
import { subscribeToHabits } from "@/lib/habits-service";
import type { Habit } from "@/lib/types";
import { BibleDialog, ReadingDialog } from "@/components/bible-log";
import { ChallengeDialog } from "./challenge";
import BookIcon from "@/components/bible-book-icon";

type PickReading = { book: number; chapters?: number[]; date?: string };
function Bar({ value }: { value: number }) {
  return (
    <span className="track">
      <i style={{ width: value * 100 + "%" }} />
    </span>
  );
}


function Library({
  runs,
  counts,
  log,
}: {
  runs: Run[];
  counts: number[][];
  log: (p: PickReading) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedFilter, setFilter] = useState<string>();
  const filter = selectedFilter ?? (runs.length ? "all" : "new");
  const term = search.trim().toLowerCase();
  const visible = books.filter((b) =>
    term
      ? b.name.toLowerCase().includes(term)
      : filter === "all" || (filter === "new" ? b.id >= 39 : b.id < 39)
  );
  const activeIds = new Set(runs.map((run) => run.plan.book));
  const pinned = visible.filter((book) => activeIds.has(book.id));
  const others = visible.filter((book) => !activeIds.has(book.id));
  const sections = [
    { name: "Active challenges", set: pinned, pinned: true },
    ...groups.map((name, index) => ({
      name,
      set: others.filter((book) => book.group === index),
      pinned: false,
    })),
  ].filter(({ set }) => set.length);
  return (
    <section className="panel">
      <div className="tools">
        <h2><TbBooks aria-hidden size={21} className="libraryIcon" />Library</h2>
        <input
          type="search"
          aria-label="Find a book"
          placeholder="Find a book"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Testament"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setSearch("");
          }}
        >
          <option value="new">New Testament</option>
          <option value="old">Old Testament</option>
          <option value="all">All books</option>
        </select>
      </div>
      {!visible.length && <p>No books found.</p>}
      <div className="library">
        {sections.map(({ name, set, pinned }, index) => {
          return (
            <details
              key={name + filter + !!term}
              open={!!term || index === 0}
            >
              <summary>
                {name}
                <small>
                  {
                    set.filter(
                      (b) => counts[b.id].filter(Boolean).length === b.size
                    ).length
                  }{" "}
                  of {set.length} read
                </small>
              </summary>
              {set.map(({ name, id, size }) => {
                const read = counts[id],
                  count = read.filter(Boolean).length;
                const due = runs
                  .filter((r) => r.plan.book === id)
                  .flatMap((r) => r.due.filter((n) => !r.read.has(n)));
                return (
                  <details className="entry" key={id} open={!!term || pinned || books[id].group === 5}>
                    <summary>
                      <BookIcon id={id} />
                      {name}
                      {count === size && <TbCircleCheck size={18} />}
                      <small>
                        {count} of {size}
                      </small>
                      <span className="miniTrack">
                        <ChapterTrack
                          id={id}
                          read={new Set(chaptersOf(id).filter((n) => read[n]))}
                          due={due}
                        />
                      </span>
                    </summary>
                    <div className="numbers">
                      {chaptersOf(id).map((n) => (
                        <button
                          key={n}
                          className={
                            due.includes(n)
                              ? "due"
                              : read[n]
                              ? [
                                  "filled",
                                  !read[n - 1] ? "start" : "",
                                  !read[n + 1] ? "end" : "",
                                ].join(" ")
                              : ""
                          }
                          title={name + " " + n + " • " + read[n] + " reads"}
                          aria-label={
                            name + " " + n + ", read " + read[n] + " times"
                          }
                          onClick={() => log({ book: id, chapters: [n] })}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </details>
                );
              })}
            </details>
          );
        })}
      </div>
    </section>
  );
}
function History({
  journal,
  today,
  log,
  openImport,
}: {
  journal: Journal;
  today: string;
  log: (p: PickReading) => void;
  openImport: () => void;
}) {
  const days = readingDays(journal);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  const end = shift(today, -112 * page);
  const dates = Array.from({ length: 112 }, (_, i) => shift(end, i - 111));
  const earliest = [...days].sort()[0];
  const readings = journal.log.filter(
    (r) => r.date === selected && r.chapters.length
  );
  const current = streak(days, today);
  const daysRead = dates.filter(d => days.has(d)).length;
  return (
    <section className="panel">
      <h2>
        <TbCalendarMonth aria-hidden size={21} className="historyIcon" />
        Reading history
      </h2>
      <div className="row period">
        <button
          aria-label="Earlier weeks"
          disabled={!earliest || earliest >= dates[0]}
          onClick={() => {
            setPage(page + 1);
            setSelected("");
          }}
        >
          ‹
        </button>
        <small>
          {formatDay(dates[0])} –{" "}
          {formatDay(end, { month: "short", day: "numeric", year: "numeric" })}
        </small>
        <button
          aria-label="Later weeks"
          disabled={!page}
          onClick={() => {
            setPage(page - 1);
            setSelected("");
          }}
        >
          ›
        </button>
      </div>
      <div className="heat">
        {dates.map((date) => (
          <button
            key={date}
            aria-label={date + (days.has(date) ? " read" : " unread")}
            aria-pressed={date === selected}
            className={days.has(date) ? "read" : ""}
            data-label={formatDay(date, {
              weekday: "short",
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
            onClick={() => setSelected(date)}
          />
        ))}
      </div>
      <p>
        {daysRead} {daysRead === 1 ? "day" : "days"} read in 16 weeks &nbsp; /
        &nbsp; {current} day streak
      </p>
      {selected && (
        <div className="day">
          <strong>{formatDay(selected)}</strong>
          {readings.map((r, i) => (
            <p key={i}>
              {books[r.book].name} {range(r.chapters)}
            </p>
          ))}
          {!readings.length && (
            <p>
              {days.has(selected)
                ? "Imported reading. Chapters unknown."
                : "No reading logged."}
            </p>
          )}
          <button onClick={() => log({ book: 41, date: selected })}>
            What did you read?
          </button>
        </div>
      )}
      <button className="import" onClick={openImport}>
        Import habit history
      </button>
    </section>
  );
}
function ImportDialog({
  uid,
  close,
  done,
}: {
  uid: string;
  close: () => void;
  done: (n: number) => void;
}) {
  const [habits, setHabits] = useState<Habit[]>([]);
  const [id, setId] = useState("");
  const [action, setAction] = useState<ImportAction>("copy");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(
    () =>
      subscribeToHabits(uid, setHabits, {
        includeDeleted: true,
        onError: () => setError("Unable to load habits."),
      }),
    [uid]
  );
  const habit = habits.find((h) => h.id === id);
  async function save() {
    setBusy(true);
    try {
      done(await importHistory(uid, id, action));
    } catch {
      setBusy(false);
      setError("Unable to import. Check your connection and try again.");
    }
  }
  return (
    <BibleDialog title="Import reading history" busy={busy} close={close}>
      <p>
        Completed dates count toward your heatmap and streak. Select a date
        later to add chapters. Importing again won’t duplicate days.
      </p>
      <label>
        Reading habit
        <select
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setAction("copy");
          }}
        >
          <option value="">Choose a habit</option>
          {habits.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
              {h.deletedOn ? " (stopped)" : ""}
            </option>
          ))}
        </select>
      </label>
      {habit && !habit.deletedOn && (
        <label>
          After import
          <select
            value={action}
            onChange={(e) => setAction(e.target.value as ImportAction)}
          >
            <option value="copy">Keep unlinked</option>
            {habit.completionType === "checkbox" && (
              <option value="link">Link and ask what I read</option>
            )}
            <option value="pause">Pause habit</option>
            <option value="stop">Stop habit permanently</option>
          </select>
        </label>
      )}
      {action === "stop" && (
        <p>
          The old habit will be removed from your active habits. Its past
          history stays.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={!id || busy} onClick={save}>
        {busy
          ? "Importing…"
          : action === "stop"
          ? "Import and stop habit"
          : "Import history"}
      </button>
    </BibleDialog>
  );
}
export default function BiblePage() {
  const { user } = useAuth();
  const today = useToday();
  const { journal, ready, error } = useJournal(user?.uid);
  const [reading, log] = useState<PickReading | null>(null);
  const [editor, edit] = useState<Challenge | "new" | null>(null);
  const [importing, setImport] = useState(false);
  const [message, setMessage] = useState("");
  const counts = useMemo(() => totals(journal), [journal]);
  const runs = useMemo(
    () =>
      journal.challenges
        .filter((p) => !p.until)
        .map((p) => schedule(p, journal, today)),
    [journal, today]
  );
  if (!ready || !user)
    return (
      <div className="bible">
        <p role="status">
          {error
            ? "Unable to load Bible history. Please reconnect."
            : "Loading Bible…"}
        </p>
      </div>
    );
  const amount = counts.reduce((a, row) => a + row.filter(Boolean).length, 0);
  const active = runs.filter((r) => isActiveChallenge(r, today));
  const other = runs.filter((r) => !active.includes(r));
  function card(run: Run) {
    return (
      <ChallengeCard
        key={run.plan.id}
        run={run}
        today={today}
        edit={() => edit(run.plan)}
        log={log}
      />
    );
  }
  return (
    <div className="bible biblePage">
      <header>
        <h1>Bible</h1>
        <div className="row">
          <button onClick={() => log({ book: active[0]?.plan.book ?? 41 })}>
            Log reading
          </button>
          <button className="primary" onClick={() => edit("new")}>
            + New challenge
          </button>
        </div>
      </header>
      {message && <p role="status">{message}</p>}
      <section className="today">
        <h2>Today’s reading</h2>
        <time>
          {formatDay(today, { weekday: "long", month: "long", day: "numeric" })}
        </time>
        <div className="active">
          {active.length ? (
            active.map(card)
          ) : (
            <p>
              Choose a book and a daily pace to start a challenge, or log any
              chapter below.
            </p>
          )}
        </div>
      </section>
      {other.length > 0 && (
        <details className="others" open={!active.length}>
          <summary>Upcoming and finished challenges ({other.length})</summary>
          <div className="active">{other.map(card)}</div>
        </details>
      )}
      <div className="layout">
        <Library runs={active} counts={counts} log={log} />
        <div className="notes">
          <section className="panel stats">
            <div className="row">
              <h2>
                <TbBook2 aria-hidden size={21} className="overviewIcon" />
                My Bible
              </h2>
              <small>CSB</small>
            </div>
            <p>
              <b>{amount}</b> of {totalChapters.toLocaleString("en")} chapters
              read
            </p>
            <Bar value={amount / totalChapters} />
            <p>
              <b>
                {
                  counts.filter(
                    (row, i) => row.filter(Boolean).length === books[i].size
                  ).length
                }
              </b>{" "}
              of 66 books finished
            </p>
          </section>
          <History
            today={today}
            journal={journal}
            openImport={() => setImport(true)}
            log={log}
          />
        </div>
      </div>
      {editor && (
        <ChallengeDialog
          existing={editor === "new" ? undefined : editor}
          uid={user.uid}
          today={today}
          journal={journal}
          close={() => edit(null)}
        />
      )}
      {reading && (
        <ReadingDialog
          uid={user.uid}
          today={today}
          journal={journal}
          initial={reading.book}
          date={reading.date}
          selected={reading.chapters}
          close={() => log(null)}
        />
      )}
      {importing && (
        <ImportDialog
          uid={user.uid}
          close={() => setImport(false)}
          done={(n) => {
            setImport(false);
            setMessage("Imported " + n + " reading days.");
          }}
        />
      )}
    </div>
  );
}
