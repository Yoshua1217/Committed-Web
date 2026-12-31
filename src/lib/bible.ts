import { books } from "./bible-books";

export type Reading = {
  date: string;
  book: number;
  chapters: number[];
  undone?: number[];
  retracted?: number[];
  completionId?: string;
};
export type Challenge = {
  id: string;
  name?: string;
  book: number;
  start: string;
  end: string;
  pace: number;
  cursor: number;
  from: string;
  until?: string;
};
export type Journal = {
  log: Reading[];
  challenges: Challenge[];
  imports: string[];
  linked: string[];
};
export const emptyJournal: Journal = {
  log: [],
  challenges: [],
  imports: [],
  linked: [],
};
export const shift = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export const distance = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export const formatDay = (
  date: string,
  opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }
) => new Date(date + "T12:00:00").toLocaleDateString("en", opts);
export const chaptersOf = (book: number) =>
  Array.from({ length: books[book].size }, (_, i) => i + 1);
export function finish(start: string, book: number, pace: number) {
  return shift(start, Math.ceil(books[book].size / pace) - 1);
}
export function paceFor(start: string, end: string, book: number) {
  return Math.ceil(books[book].size / (distance(start, end) + 1));
}
export function readingDays(j: Journal) {
  return new Set([
    ...j.imports,
    ...j.log.filter((r) => r.chapters.length).map((r) => r.date),
  ]);
}
export function streak(days: Set<string>, today: string) {
  let d = days.has(today) ? today : shift(today, -1),
    n = 0;
  while (days.has(d)) {
    n++;
    d = shift(d, -1);
  }
  return n;
}
export function totals(j: Journal) {
  const counts = books.map((b) => Array<number>(b.size + 1).fill(0));
  for (const { book, chapters } of j.log)
    for (const ch of chapters) counts[book][ch]++;
  return counts;
}

// A run only sees readings appended after creation. A prior read, even
// earlier the same day, stays in lifetime totals without completing a reread.
export function schedule(plan: Challenge, j: Journal, day: string) {
  const all = chaptersOf(plan.book);
  const read = new Map<number, string>();
  for (let i = plan.cursor; i < j.log.length; i++) {
    const r = j.log[i];
    if (r.book !== plan.book || r.date < plan.start || r.date > day) continue;
    for (const ch of r.chapters)
      if (!read.has(ch) || read.get(ch)! > r.date) read.set(ch, r.date);
  }
  const pending = all.filter((ch) => !read.has(ch) || read.get(ch) === day);
  const span = distance(plan.start, plan.end) + 1;
  // Explicit pace fills each day. A custom deadline spreads any shorter days
  // across the interval, including rest days when the interval exceeds the book.
  const fixed = span === Math.ceil(all.length / plan.pace);
  function offset(i: number) {
    if (fixed) return Math.floor(i / plan.pace);
    if (span <= all.length) return Math.floor((i * span) / all.length);
    return all.length === 1
      ? 0
      : Math.floor((i * (span - 1)) / (all.length - 1));
  }
  const first = pending[0];
  let base = plan.start;
  if (first) {
    const yesterday = [...read]
      .filter(([ch, d]) => ch < first && d < day)
      .map(([, d]) => d)
      .sort()
      .at(-1);
    const gap =
      first > 1 ? Math.max(1, offset(first - 1) - offset(first - 2)) : 0;
    const earliest = yesterday ? shift(yesterday, gap) : plan.start;
    base = earliest > day ? earliest : day;
  }
  const due =
    base !== day
      ? []
      : fixed
      ? pending.slice(0, plan.pace)
      : pending.filter((ch) => offset(ch - 1) === offset(first - 1));
  const remaining = all.filter((ch) => !read.has(ch));
  const calendar = new Map<string, number[]>();
  function add(d: string, ch: number) {
    const list = calendar.get(d) ?? [];
    list.push(ch);
    calendar.set(d, list);
  }
  read.forEach((d, ch) => add(d, ch));
  const todayLeft = due.filter((ch) => !read.has(ch));
  todayLeft.forEach((ch) => add(day, ch));
  const later = remaining.filter((ch) => !due.includes(ch));
  if (later.length) {
    const start =
      base > day
        ? base
        : shift(day, Math.max(1, offset(later[0] - 1) - offset(later[0] - 2)));
    later.forEach((ch, index) =>
      add(
        shift(
          start,
          fixed
            ? Math.floor(index / plan.pace)
            : offset(ch - 1) - offset(later[0] - 1)
        ),
        ch
      )
    );
  }
  const projected = [...calendar.keys()].sort().at(-1) ?? plan.end;
  return {
    plan,
    read,
    due,
    calendar,
    projected,
    next: remaining[0],
    complete: remaining.length === 0,
  };
}
export type Run = ReturnType<typeof schedule>;

/** Undo one occurrence without shifting the log cursors of later challenges. */
export function undoReading(
  j: Journal,
  index: number,
  book: number,
  chapter: number,
  date: string
) {
  const entry = j.log[index];
  if (
    entry?.book !== book ||
    entry.date !== date ||
    !entry.chapters.includes(chapter)
  )
    throw Error("This chapter changed. Reopen it to try again.");
  const log = j.log.slice();
  log[index] = {
    ...entry,
    chapters: entry.chapters.filter((n) => n !== chapter),
    retracted: [...(entry.retracted ?? []), chapter],
  };
  return { ...j, log };
}

// Keep log positions stable: challenge cursors distinguish same-day rereads.
// Retract only this chapter, never the other chapters in the same reading.
export function setChapterDone(
  j: Journal,
  plan: Challenge,
  date: string,
  chapter: number,
  done: boolean
) {
  const run = schedule(plan, j, date);
  if (!run.due.includes(chapter) || run.read.has(chapter) === done) return j;
  let changed = false;
  const log = j.log.map((entry, index) => {
    if (index < plan.cursor || entry.book !== plan.book || entry.date !== date)
      return entry;
    const undone = entry.undone ?? [];
    if (!(done ? undone : entry.chapters).includes(chapter)) return entry;
    changed = true;
    return {
      ...entry,
      chapters: done
        ? [...entry.chapters, chapter].sort((a, b) => a - b)
        : entry.chapters.filter((n) => n !== chapter),
      undone: done ? undone.filter((n) => n !== chapter) : [...undone, chapter],
    };
  });
  if (done && !changed)
    log.push({ book: plan.book, date, chapters: [chapter] });
  return { ...j, log };
}
export function isActiveChallenge(run: Run, today: string) {
  return !run.plan.until && run.plan.start <= today && !run.complete;
}

// Keep historical totals intact when a challenge ends.
export function daily(j: Journal, day: string, today?: string) {
  const runs = j.challenges
    .filter(
      (p) => p.start <= day && p.from <= day && (!p.until || day < p.until)
    )
    .map((p) => schedule(p, j, day))
    .filter((r) => r.due.length && (day !== today || isActiveChallenge(r, day)));
  const progress = runs.reduce(
    (sum, r) => sum + r.due.filter((c) => r.read.has(c)).length / r.due.length,
    0
  );
  return {
    runs,
    progress,
    scheduled: runs.length,
    completed: runs.filter((r) => r.due.every((c) => r.read.has(c))).length,
  };
}
export function readingLabel(plan: Challenge, chapters: number[]) {
  const passage = books[plan.book].name + " " + range(chapters);
  return plan.name ? passage + " · " + plan.name : passage;
}

export function revise(
  j: Journal,
  original: Challenge | undefined,
  draft: Challenge | null,
  today: string
) {
  const plans = j.challenges.slice();
  if (original) {
    const index = plans.findIndex((p) => p.id === original.id && !p.until);
    if (
      index < 0 ||
      plans[index].name !== original.name ||
      Object.keys(original).some(
        (key) =>
          plans[index][key as keyof Challenge] !==
          original[key as keyof Challenge]
      )
    )
      throw Error("This challenge changed. Reopen it to try again.");
    if (original.from < today) plans[index] = { ...original, until: today };
    else plans.splice(index, 1);
  }
  if (draft) {
    if (
      !draft.start ||
      !draft.end ||
      draft.start > draft.end ||
      !Number.isInteger(draft.pace) ||
      draft.pace < 1 ||
      draft.pace > books[draft.book].size
    )
      throw Error("Check the dates and daily pace.");
    plans.push({
      ...draft,
      name: draft.name?.trim() ?? "",
      from: today,
      cursor:
        original && original.book === draft.book
          ? original.cursor
          : j.log.length,
    });
  }
  return { ...j, challenges: plans };
}
export function importDays(
  j: Journal,
  id: string,
  dates: string[],
  link: boolean
) {
  return {
    ...j,
    imports: [...new Set([...j.imports, ...dates])].sort(),
    linked: [...j.linked.filter((h) => h !== id), ...(link ? [id] : [])],
  };
}

export function range(numbers: number[]) {
  const pieces: string[] = [];
  const sorted = [...numbers].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    pieces.push(first === sorted[i] ? String(first) : first + "–" + sorted[i]);
  }
  return pieces.join(", ");
}
