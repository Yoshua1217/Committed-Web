"use client";
import { useState } from "react";
import { readingLabel, type Run } from "@/lib/bible";
import type { ScheduledCheckIn } from "@/lib/types";
import { logReading } from "@/lib/bible-service";
import { scheduleReadingCheckIn } from "@/lib/scheduled-checkins-service";
import HabitCard from "./habit-card";
import BookIcon from "./bible-book-icon";
import ScheduleCheckInModal from "./schedule-checkin-modal";

export function chapterCards(runs: Run[]) {
  return runs.flatMap(({ plan, due, read }) =>
    due.map((chapter) => ({
      id: plan.id + "_" + chapter,
      plan,
      chapter,
      name: readingLabel(plan, [chapter]),
      done: read.has(chapter),
    }))
  );
}
type Card = ReturnType<typeof chapterCards>[number];

export default function BibleHabits({
  uid,
  cards,
  today,
  checkIns,
}: {
  uid: string;
  cards: Card[];
  today: string;
  checkIns: ScheduledCheckIn[];
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [schedule, setSchedule] = useState<Card | null>(null);
  async function record(card: Card, checkIn?: ScheduledCheckIn) {
    setBusy(true);
    setFailed(false);
    try {
      await logReading(
        uid,
        { book: card.plan.book, date: today, chapters: [card.chapter] },
        {
          challenge: card.plan.id,
          done: !card.done,
          checkIn: card.done ? undefined : checkIn,
        }
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {cards.map((card) => {
        const checkIn = checkIns.find(
          (c) =>
            c.sourceType === "bible" &&
            c.sourceId === card.id &&
            c.status === "pending" &&
            c.scheduledForDate === today
        );
        return (
          <HabitCard
            key={card.id}
            habit={{ name: card.name, completionType: "checkbox" }}
            bucket={null}
            icon={<BookIcon id={card.plan.book} variant="habit" />}
            goal={null}
            streak={null}
            completion={null}
            completed={card.done}
            disabled={busy}
            onToggleCheckbox={() => record(card, checkIn)}
            onScheduleCheckIn={() => setSchedule(card)}
            pendingCheckInAt={checkIn?.dueAt}
          />
        );
      })}
      {failed && (
        <p role="alert">
          Could not log reading. Check your connection and retry.
        </p>
      )}
      {schedule && (
        <ScheduleCheckInModal
          title={schedule.name}
          detail="Confirm today’s reading later. Your answer counts toward today, even if you reply tomorrow."
          allowTomorrow
          onClose={() => setSchedule(null)}
          onSchedule={(time, tomorrow) =>
            scheduleReadingCheckIn(
              uid,
              schedule.id,
              schedule.name,
              {
                book: schedule.plan.book,
                chapter: schedule.chapter,
                cursor: schedule.plan.cursor,
              },
              time,
              tomorrow
            )
          }
        />
      )}
    </>
  );
}
