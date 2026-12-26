import Link from "next/link";
import { TbPencil } from "react-icons/tb";
import { books } from "@/lib/bible-books";
import { chaptersOf, distance, formatDay, range, type Run } from "@/lib/bible";
import BookIcon from "./bible-book-icon";
import styles from "./reading-card.module.css";

export function ChapterTrack({
  id,
  read,
  due = [],
}: {
  id: number;
  read: ReadonlySet<number>;
  due?: number[];
}) {
  const book = books[id];
  return (
    <span
      className={styles.chapterTrack}
      aria-hidden="true"
      style={{ gap: book.size > 60 ? 0 : 2 }}
    >
      {chaptersOf(book.id).map((n) => (
        <i
          key={n}
          className={
            due.includes(n)
              ? styles.dueChapter
              : read.has(n)
              ? styles.readChapter
              : undefined
          }
        />
      ))}
    </span>
  );
}
export function ChallengeCard({
  run,
  today,
  log,
  edit,
}: {
  run: Run;
  today: string;
  log: (p: { book: number; chapters: number[] }) => void;
  edit?: () => void;
}) {
  const { plan, read, due, projected, complete, next } = run;
  const book = books[plan.book];
  const title = plan.name || book.name;
  const passage = plan.name ? book.name + " " : due.length > 1 ? "Chapters " : "Chapter ";
  const left = distance(today, projected);
  const remaining = due.filter((n) => !read.has(n));
  const future = plan.start > today;
  const status = complete
    ? "Finished"
    : future
    ? "Starts " + formatDay(plan.start)
    : left === 0
    ? "Finish today"
    : left === 1
    ? "1 day left"
    : left + " days left";
  const label = due.length
    ? (remaining.length ? "Today" : "Read today") +
      " · " +
      passage +
      range(due)
    : future
    ? passage + "1"
    : complete
    ? "All chapters read"
    : "Rest day";
  const body = (
    <>
      <div
        className={styles.readingHead}
        style={edit ? { paddingRight: 38 } : undefined}
      >
        <BookIcon id={plan.book} variant="ribbon" />
        <strong>{title}</strong>
        <span>{status}</span>
      </div>
      <div className={styles.assignment}>
        {plan.name && !due.length && !future && book.name + " · "}
        {label}
      </div>

      <ChapterTrack id={book.id} read={new Set(read.keys())} due={remaining} />
      <div className={styles.readingFoot}>
        <span>
          {read.size}/{book.size} read (
          {Math.round((read.size / book.size) * 100)}%)
        </span>
        <span>
          {complete ? "Finished" : "Finish"}{" "}
          {formatDay(projected, {
            month: "short",
            day: "numeric",
            ...(projected.slice(0, 4) !== today.slice(0, 4)
              ? { year: "numeric" }
              : {}),
          })}
        </span>
      </div>
      {edit && !complete && projected !== plan.end && (
        <div className={styles.target}>
          Original target {formatDay(plan.end)}
        </div>
      )}
    </>
  );

  const manage = future || complete;
  return (
    <div className={styles.wrap}>
      {manage && !edit ? (
        <Link className={styles.readingCard} href="/dashboard/bible">
          {body}
        </Link>
      ) : (
        <button
          className={styles.readingCard}
          onClick={() =>
            manage
              ? edit?.()
              : log({
                  book: book.id,
                  chapters: remaining.length ? remaining : [next],
                })
          }
        >
          {body}
        </button>
      )}
      {edit && (
        <button
          className={styles.manage}
          aria-label={"Manage " + title + " challenge"}
          onClick={edit}
        >
          <TbPencil size={17} />
        </button>
      )}
    </div>
  );
}
