"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { TbArrowLeft, TbChevronRight, TbFileTypePdf, TbLock, TbSchool } from "react-icons/tb";
import { useAuth } from "@/lib/auth-context";
import type { NoteInfo } from "@/lib/academics-pdf";
import { openPdf } from "@/lib/note-pdf";
import { notebookFor } from "../../academics/use-academics";
import type { LocalNotebook } from "../../academics/local-notebook";
import NotebookEditor from "./editor";
import "@/components/note-workspace.css";
import { courseName } from "@/lib/academics-courses";
import s from "./canvas.module.css";

const date = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function privacy(book: LocalNotebook) {
  if (book.mode === "demo") return "Sample · resets on reload";
  if (book.mode === "mock") return "Mock · kept until the service stops";
  return "Private on this computer";
}

function provenance(note: NoteInfo) {
  const course = courseName({ id: note.courseId, code: note.code, title: note.code, term: note.term });
  return [course.label, course.term, note.module, (note.localCopy ? "Added " : "Updated ") + date.format(new Date(note.updated))].filter(Boolean).join(" · ");
}

function Shelf({ book, choose }: { book: LocalNotebook; choose: (note: NoteInfo) => void }) {
  const [notes, setNotes] = useState<NoteInfo[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      book.list().then(items => { if (active) setNotes(items); })
        .catch(e => { if (active) setError(e.message); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [book]);
  return <section className={s.shelf}>
    <Link href="/dashboard/notes" prefetch={false} className={s.link}><TbArrowLeft />Notes</Link>
    <header className={s.row}>
      <h1>Canvas PDFs</h1>
      <Link className={s.action} href="/dashboard/academics"><TbSchool size={18} />Academics</Link>
    </header>
    <p className={s.small}><TbLock size={15} />{privacy(book)}</p>
    <p className={s.explain}>{book.mode === "demo"
      ? "Pair the local service in Academics to see your saved PDFs. You can also try the sample documents in this tab."
      : "Original PDFs and annotations stay separate from synced Notes. New Canvas versions open as separate copies."}</p>
    {error ? <p className={s.error} role="alert">{error}</p> : !notes ? <p role="status">Checking local copies…</p>
      : notes.length ? <div className={s.list}>{notes.map(note =>
        <button className={s.item} key={note.id} onClick={() => choose(note)}>
          <TbFileTypePdf size={26} />
          <span><strong>{note.filename}</strong><span>{provenance(note)}</span></span>
          <TbChevronRight size={18} />
        </button>)}</div> : <div className={s.empty}>
        <TbFileTypePdf size={36} /><h2>No PDFs here yet</h2>
        <p>In Academics, go to Materials and choose <strong>Open in Notes</strong> beside a PDF.</p>
      </div>}
  </section>;
}

function DocumentView({ book, note, close }: { book: LocalNotebook; note: NoteInfo; close: () => void }) {
  const [pdf, setPdf] = useState<Awaited<ReturnType<typeof openPdf>>>();
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    let active = true;
    let opened: Awaited<ReturnType<typeof openPdf>> | undefined;
    const timer = window.setTimeout(async () => {
      try {
        const blob = await book.file(note);
        if (!active) return;
        const doc = await openPdf(blob, true).catch(() => null);
        if (!doc || !active || doc.numPages !== note.pages) {
          await doc?.loadingTask.destroy();
          if (active) setError("This PDF could not be rendered. Reopen the local copy or check the original in Canvas.");
          return;
        }
        opened = doc;
        setPdf(doc);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "The local PDF could not be opened.");
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (opened) void opened.loadingTask.destroy().catch(() => {});
    };
  }, [book, note]);

  return <section className={"ink-ui " + s.workspace} aria-label="Canvas PDF notebook">
    <header className={s.header}>
      <button className={s.back} aria-label="Canvas PDFs" disabled={dirty} onClick={close}><TbArrowLeft size={18} /><span>Canvas PDFs</span></button>
      <div className={s.title}>
        <h1 title={note.filename}>{note.filename}</h1>
        <p title={provenance(note)}>{provenance(note)}</p>
      </div>
      <span className={s.small}><TbLock size={15} />{privacy(book)}</span>
    </header>
    {error ? <p role="alert" className={s.error}>{error}</p> :
      pdf ? <NotebookEditor book={book} note={note} pdf={pdf} onDirty={setDirty} />
        : <div className={s.empty} role="status">Opening local PDF…</div>}
  </section>;
}

function PrivateWorkspace({ book }: { book: LocalNotebook }) {
  const [note, choose] = useState(() => book.current);
  const [expired, setExpired] = useState(() => book.expired());
  useEffect(() => {
    // Consume the in-memory handoff once. A later visit from Notes opens the shelf.
    book.clearSelection();
    const check = () => { if (book.expired()) setExpired(true); };
    const timer = window.setInterval(check, 5_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [book]);
  if (expired) return <section className={s.shelf}>
    <h1>Local session ended</h1>
    <p>Pair the local service again in <Link className={s.link} href="/dashboard/academics">Academics</Link> to reopen your notes.</p>
  </section>;
  return note ? <DocumentView book={book} note={note} close={() => choose(null)} /> : <Shelf book={book} choose={choose} />;
}

export default function CanvasNotes() {
  const { user } = useAuth();
  return user ? <PrivateWorkspace key={user.uid} book={notebookFor(user)} /> : null;
}
