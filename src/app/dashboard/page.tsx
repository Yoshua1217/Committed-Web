"use client";
import { daily } from "@/lib/bible";
import { useJournal } from "@/lib/bible-service";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import type { Habit, HabitCompletion, Bucket, Goal } from "@/lib/types";
import { subscribeToHabits, subscribeToCompletionsForDate } from "@/lib/habits-service";
import { subscribeToBuckets } from "@/lib/buckets-service";
import { subscribeToGoals } from "@/lib/goals-service";
import { generateNotesId, saveMarkdownNote, saveNoteFolder, subscribeToMarkdownNotes, subscribeToNoteFolders, type MarkdownNote, type NoteFolder } from "@/lib/notes-service";
import { recentHomeNotes } from "@/lib/home-dashboard";
import { habitDay } from "@/lib/habit-history";
import { useToday } from "@/lib/use-today";
import TodayHabitsSidebar from "@/components/today-habits-sidebar";
import HomeWorkout from "@/components/home-workout";
import HomeBible from "@/components/home-bible";
import HomeTrainingWeekCard from "@/components/home-training-week-card";
import HomeEvents from "@/components/home-events";
import IdeaCapture from "@/components/idea-capture";
import ProgressCard from "@/components/progress-card";
import MaterialIcon from "@/components/material-icon";
import styles from "./home.module.css";

export default function DashboardHome() {
  const { user } = useAuth();
  const router = useRouter();
  const today = useToday();
  const { journal } = useJournal(user?.uid);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [completions, setCompletions] = useState<HabitCompletion[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [notes, setNotes] = useState<MarkdownNote[]>([]);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [loaded, setLoaded] = useState({ habits: false, completions: false, notes: false, folders: false });
  const [noteError, setNoteError] = useState("");
  const [creatingNote, setCreatingNote] = useState(false);
  const noteCreating = useRef(false);
  const [workoutSchedule, setWorkoutSchedule] = useState({ today: "", empty: false });

  useEffect(() => {
    if (!user) return;
    const unsubs = [
      subscribeToHabits(user.uid, (items) => { setHabits(items); setLoaded((state) => ({ ...state, habits: true })); }),
      subscribeToBuckets(user.uid, setBuckets), subscribeToGoals(user.uid, setGoals),
      subscribeToMarkdownNotes(user.uid, (items) => { setNotes(items); setLoaded((state) => ({ ...state, notes: true })); }),
      subscribeToNoteFolders(user.uid, (items) => { setFolders(items); setLoaded((state) => ({ ...state, folders: true })); }),
    ];
    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, [user]);
  useEffect(() => {
    if (!user) return;
    return subscribeToCompletionsForDate(user.uid, today, (items) => { setCompletions(items); setLoaded((state) => ({ ...state, completions: true })); });
  }, [user, today]);
  const archivedNotebookIds = new Set(folders.filter((folder) => folder.kind === "notebook" && folder.archived).map((folder) => folder.id));
  const recentNotes = recentHomeNotes(notes.filter((note) => !archivedNotebookIds.has(note.notebookId)));
  const bible = daily(journal, today, today);
  const day = habitDay(habits, completions, today);
  const habitsReady = loaded.habits && loaded.completions;
  const displayName = user?.displayName?.split(" ")[0] || user?.email?.split("@")[0] || "there";

  async function newNote() {
    if (!user || noteCreating.current || !loaded.notes || !loaded.folders) return;
    noteCreating.current = true; setCreatingNote(true); setNoteError("");
    try {
      const now = Date.now();
      let destination = folders.find((folder) => folder.id === recentNotes[0]?.folderId && !archivedNotebookIds.has(folder.notebookId))
        ?? folders.find((folder) => folder.kind === "notebook" && !folder.archived);
      if (!destination) {
        const id = generateNotesId();
        destination = { id, userId: user.uid, name: "Personal", kind: "notebook", parentId: null, notebookId: id, calendarId: null, archived: false, sortOrder: now, createdAt: now, updatedAt: now };
        await saveNoteFolder(destination);
      }
      const note: MarkdownNote = { id: generateNotesId(), userId: user.uid, folderId: destination.id, notebookId: destination.notebookId, title: "Untitled note", content: "", sortOrder: now, createdAt: now, updatedAt: now };
      await saveMarkdownNote(note);
      router.push(`/dashboard/notes?note=${encodeURIComponent(note.id)}&edit=1`);
    } catch { setNoteError("Couldn’t create your note. Please try again."); noteCreating.current = false; setCreatingNote(false); }
  }

  return <div className={`dashboard-home ${styles.page}`}>
    <header className={styles.header}><div><p className={styles.eyebrow}>{new Date(`${today}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p><h1>Your day, {displayName}.</h1></div></header>
    <div className={styles.layout}>
      <div className={styles.main}>
        {habitsReady ? <ProgressCard totalScheduled={day.scheduled + bible.scheduled} progressValue={day.progress + bible.progress} /> : <p className={styles.empty} role="status">Loading today’s progress…</p>}
        {user && <HomeBible key={`bible-${user.uid}-${today}`} uid={user.uid} journal={journal} today={today} />}
        {user && <HomeWorkout key={`workout-${user.uid}`} userId={user.uid} today={today} onScheduleChange={setWorkoutSchedule} />}
        {workoutSchedule.today === today && workoutSchedule.empty && <div className={styles.restDay}><MaterialIcon name="event_busy" size={20} /><span>No scheduled workouts today.</span></div>}
        {user && <HomeEvents key={`events-${user.uid}`} userId={user.uid} today={today} />}
        <section className={styles.section} aria-labelledby="home-notes-title">
          <div className={styles.sectionHeader}><h2 id="home-notes-title">Recent notes</h2><Link className={styles.link} href="/dashboard/notes">All notes<MaterialIcon name="chevron_right" size={16} /></Link></div>
          <div className={styles.panel}>
            <div className={styles.row}><span className={styles.noteIcon}><MaterialIcon name="edit_note" size={26} /></span><div style={{ flex: 1 }}><span className={styles.title}>Open new note</span><span className={styles.meta}>A fresh page in your latest notebook.</span></div><button className={styles.primary} disabled={creatingNote || !loaded.notes || !loaded.folders} onClick={() => void newNote()}>{creatingNote ? "Creating…" : "+ New note"}</button></div>
            {noteError && <p className={styles.error} role="alert">{noteError}</p>}
            {!loaded.notes ? <p className={styles.empty} role="status">Loading your notes…</p> : recentNotes.length ? recentNotes.map((note) => <div className={styles.row} key={note.id}><span className={styles.noteIcon}><MaterialIcon name="description" size={18} /></span><Link href={`/dashboard/notes?note=${encodeURIComponent(note.id)}`} className={styles.rowButton}><span className={styles.title}>{note.title || "Untitled note"}</span><span className={styles.meta}>{folders.find((folder) => folder.id === note.notebookId)?.name || "Notebook"}</span></Link><time className={styles.noteDate} dateTime={new Date(note.updatedAt).toISOString()} title={`Edited ${new Date(note.updatedAt).toLocaleString()}`}>{new Date(note.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time></div>) : <p className={styles.empty}>Your five most recently edited notes will appear here.</p>}
          </div>
        </section>
      </div>
      <div className={styles.sidebar}>
        <div className={styles.sidebarTop}>
          {user && <IdeaCapture userId={user.uid} showToast compact />}
          {user && <HomeTrainingWeekCard key={`training-week-${user.uid}`} userId={user.uid} today={today} />}
        </div>
        {habitsReady && user ? <TodayHabitsSidebar key={`${user.uid}-${today}`} habits={habits} completions={completions} buckets={buckets} goals={goals} today={today} userId={user.uid} journal={journal} bible={bible} onReorder={setHabits} /> : <p className={styles.meta} role="status">Loading today’s habits…</p>}
        <Link href="/dashboard/habits" className={styles.link}>Open habits<MaterialIcon name="arrow_forward" size={16} /></Link>
      </div>
    </div>
  </div>;
}
