"use client";
import { useEffect, useState } from "react";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  where,
  type Transaction,
} from "firebase/firestore";
import { db } from "./firebase";
import {
  emptyJournal,
  importDays,
  setChapterDone,
  type Journal,
  type Reading,
} from "./bible";
import { books } from "./bible-books";
import {
  completionData,
  habitFromFirestore,
  habitToFirestore,
} from "./habits-service";
import {
  isPaused,
  localDateString,
  preserveHabitHistory,
} from "./habit-history";
import type { HabitCompletion, ScheduledCheckIn } from "./types";

const settings = (uid: string) => doc(db, "userSettings", uid);
export function useJournal(uid?: string) {
  const [state, set] = useState<{
    uid: string;
    journal: Journal;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      settings(uid),
      (snap) =>
        set({ uid, journal: snap.data()?.bibleJournal ?? emptyJournal }),
      () => set({ uid, journal: emptyJournal, error: true })
    );
  }, [uid]);
  return {
    journal: state?.uid === uid ? state?.journal ?? emptyJournal : emptyJournal,
    ready: !!state && state.uid === uid && !state.error,
    error: state?.uid === uid && state?.error,
  };
}
// Only merge this field. Concurrent readings retry against the latest log.
export function changeJournal(
  uid: string,
  update: (j: Journal, tx: Transaction) => Journal | Promise<Journal>
) {
  return runTransaction(db, async (tx) => {
    const ref = settings(uid);
    const snapshot = await tx.get(ref);
    const journal = await update(
      snapshot.data()?.bibleJournal ?? emptyJournal,
      tx
    );
    tx.set(ref, { bibleJournal: journal }, { merge: true });
  });
}
export function logReading(
  uid: string,
  entry: Reading,
  source?: {
    challenge?: string;
    done?: boolean;
    completion?: HabitCompletion;
    checkIn?: ScheduledCheckIn;
  }
) {
  return changeJournal(uid, async (j, tx) => {
    if (
      !entry.date ||
      entry.date > localDateString() ||
      !entry.chapters.length ||
      entry.chapters.some((n) => !books[entry.book]?.verses[n - 1])
    )
      throw Error("Choose a valid reading and date.");
    if (source?.checkIn?.reading) {
      const item = source.checkIn;
      const ref = doc(db, "scheduled_check_ins", item.id);
      const latest = (await tx.get(ref)).data();
      if (latest?.status !== "pending" || latest.createdAt !== item.createdAt)
        return j;
      const now = Date.now();
      tx.update(ref, { status: "completed", resolvedAt: now, updatedAt: now });
      const { cursor, book, chapter } = source.checkIn.reading;
      if (
        j.log
          .slice(cursor)
          .some(
            (r) =>
              r.date === entry.date &&
              r.book === book &&
              r.chapters.includes(chapter)
          )
      )
        return j;
    }
    if (source?.challenge) {
      const plan = j.challenges.find(
        (p) => p.id === source.challenge && !p.until
      );
      if (!plan || plan.book !== entry.book || entry.date !== localDateString())
        throw Error("This challenge changed. Check today's reading again.");
      return setChapterDone(
        j,
        plan,
        entry.date,
        entry.chapters[0],
        source.done ?? true
      );
    }
    if (source?.completion) {
      const c = source.completion;
      if (c.userId !== uid || !j.linked.includes(c.habitId))
        throw Error("This habit is no longer linked.");
      tx.set(
        doc(db, "habit_completions", c.id),
        completionData({ ...c, includedInDay: true })
      );
      // Rechecking the same linked habit shouldn't count its chapters twice.
      const recorded = new Set(
        j.log
          .filter((r) => r.completionId === c.id && r.book === entry.book)
          .flatMap((r) => r.chapters)
      );
      const chapters = entry.chapters.filter((n) => !recorded.has(n));
      return chapters.length
        ? { ...j, log: [...j.log, { ...entry, chapters, completionId: c.id }] }
        : j;
    }
    return { ...j, log: [...j.log, entry] };
  });
}
export type ImportAction = "pause" | "stop" | "link" | "copy";
export async function importHistory(
  uid: string,
  id: string,
  action: ImportAction
) {
  const history = await getDocs(
    query(
      collection(db, "habit_completions"),
      where("userId", "==", uid),
      where("habitId", "==", id)
    )
  );
  const today = localDateString();
  const dates = history.docs
    .map((d) => d.data())
    .filter((c) => c.completed && c.date <= today)
    .map((c) => String(c.date));
  await changeJournal(uid, async (j, tx) => {
    const ref = doc(db, "habits", id);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists() || snapshot.data().userId !== uid)
      throw Error("Habit unavailable.");
    const h = habitFromFirestore({ ...snapshot.data(), id });
    if (
      !h.deletedOn &&
      (action === "stop" || (action === "pause" && !isPaused(h, today)))
    ) {
      const proposed =
        action === "stop"
          ? { ...h, deletedOn: today }
          : {
              ...h,
              pausePeriods: [
                ...h.pausePeriods,
                { startedOn: today, endedOn: null },
              ],
            };
      tx.set(ref, habitToFirestore(preserveHabitHistory(h, proposed, today)));
    }
    return importDays(j, id, dates, action === "link");
  });
  return new Set(dates).size;
}
