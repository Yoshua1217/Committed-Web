"use client";

import { useDeferredValue, useRef, useState } from "react";
import { TbAlertCircle, TbFlask2, TbLock, TbPlug, TbRefresh, TbSearch, TbSettings, TbWifiOff, TbX } from "react-icons/tb";
import { useAuth } from "@/lib/auth-context";
import { staleAfter } from "@/lib/academics";
import { localSetupMode } from "@/lib/academics-setup";
import { useAcademics } from "./use-academics";
import { Connection } from "./connection";
import { DetailDialog, Empty, tabs, when, type Detail, type Tab, type View } from "./ui";
import Overview from "./overview";
import Calendar from "./calendar";
import { Assignments, Grades } from "./coursework";
import { Announcements, Materials, Search } from "./library";
import s from "./academics.module.css";

const sections = { Overview, Assignments, Grades, Materials, Announcements, Calendar };
const modeLabel = { mock: "Mock sync", live: "Private connection", offline: "Offline cache", demo: "Sample data" };

function Workspace({ user }: { user: { uid: string } }) {
  const model = useAcademics(user);
  const { snapshot, pending, error, mode, now, run, mark, dismiss } = model;
  const [tab, setTab] = useState<Tab>("Overview");
  const [courseId, setCourseId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [settings, setSettings] = useState(() => mode === "demo" && !!localSetupMode());
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim());
  const searchRef = useRef<HTMLInputElement>(null);
  const demo = mode === "demo";
  const real = mode === "live" || mode === "offline";
  const canSync = mode === "live" || mode === "mock";
  const stale = !!snapshot && !demo && now - Date.parse(snapshot.syncedAt) > staleAfter;
  const active = snapshot?.courses.some(c => c.id === courseId) ? courseId : "";
  const courses = snapshot?.courses.filter(c => !active || c.id === active) ?? [];
  const unread = courses.reduce((n, c) => n + c.announcements.filter(a => !a.read).length, 0);
  const unavailable = courses.filter(c => c.unavailable.length);
  const ModeIcon = mode === "offline" ? TbWifiOff : real ? TbLock : TbFlask2;

  function go(next: Tab, course?: string) {
    setTab(next);
    setDetail(null);
    setQuery("");
    if (course !== undefined) setCourseId(course);
  }

  function configure() {
    dismiss();
    setSettings(true);
  }

  const view: View | null = snapshot && { courses, snapshot, real, now, go, open: setDetail, mark, busy: !!pending, model };
  const Panel = sections[tab];
  return <div className={s.page} onKeyDown={event => {
    if (event.key === "Escape" && !settings && !detail) setQuery("");
  }}>
    <header className={s.header}>
      <div className={s.heading}>
        <h1>Academics</h1>
        <div className={s.connection}>
          <ModeIcon size={15} aria-hidden /> Canvas · {modeLabel[mode]}
          {!demo && snapshot && <span> · {when(snapshot.syncedAt)}</span>}
        </div>
      </div>
      <label className={s.search}>
        <TbSearch size={18} aria-hidden />
        <input ref={searchRef} aria-label="Search academics" placeholder="Search academics" value={query}
          autoComplete="off" spellCheck={false} onChange={event => setQuery(event.target.value)} />
        {query && <button aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><TbX size={16} /></button>}
      </label>
      <div className={s.actions}>
        {canSync && <button className={s.primary} onClick={() => void run("sync")} disabled={!!pending}>
          <TbRefresh size={17} className={pending === "sync" ? s.spin : ""} />{pending === "sync" ? "Syncing…" : "Sync now"}
        </button>}
        <button className={demo ? s.primary : s.iconButton} aria-label={demo ? "Connect Canvas" : "Connection settings"} onClick={configure} disabled={!!pending}>
          {demo ? <><TbPlug size={17} />Connect Canvas</> : <TbSettings size={19} />}
        </button>
      </div>
      {!!view?.snapshot.courses.length && <>
        <nav aria-label="Academics sections" className={s.tabs}>
          {tabs.map(name => <button key={name} aria-current={tab === name && !search ? "page" : undefined}
            onClick={() => go(name)}>{name}{name === "Announcements" && unread > 0 && <span aria-label={unread + " unread"}>{unread}</span>}</button>)}
        </nav>
        <select className={s.select} aria-label="Filter courses" value={active} onChange={event => setCourseId(event.target.value)}>
          <option value="">All courses</option>
          {view.snapshot.courses.map(c => <option key={c.id} value={c.id}>{c.code}</option>)}
        </select>
      </>}
    </header>

    {error && !settings && !detail && <div className={s.banner} role="alert">
      <TbAlertCircle size={18} />
      <span>{error} {snapshot && !demo && "Showing the last local copy."}</span>
      <button className={s.link} onClick={configure}>Settings</button>
      <button className={s.iconButton} aria-label="Dismiss error" onClick={dismiss}><TbX size={16} /></button>
    </div>}
    {stale && <div className={s.banner} role="status">
      <TbWifiOff size={18} />This copy is over 12 hours old. {canSync ? "Sync for the latest changes." : "Reconnect in personal test mode to refresh."}
    </div>}
    {pending === "sync" && <div className={s.loading} role="status">Reading your courses. The last complete snapshot stays available.</div>}
    {view && view.snapshot.courses.length ? <>
      {unavailable.length > 0 && <div className={s.banner} role="status"><TbAlertCircle size={18} />
        <span>Unavailable in Canvas · {unavailable.map(c => c.code + " (" + c.unavailable.join(", ") + ")").join(", ")}</span>
      </div>}
      {search ? <Search query={search} view={view} /> : <Panel view={view} key={active + mode} />}
      {detail && <DetailDialog detail={detail} view={view} close={() => setDetail(null)} />}
    </> : pending ? <div className={s.skeleton} role="status">Loading local academics…</div> :
      <Empty title={snapshot ? "No active student courses" : canSync ? "Ready for a first sync" : "No local snapshot"}>
        {snapshot ? "Check your active enrollments in Canvas." : canSync ? "Choose Sync now to read your courses." :
          "Disconnect and start the companion in personal test mode to create a fresh cache."}
      </Empty>}
    {settings && <Connection model={model} close={() => setSettings(false)} reset={() => {
      setSettings(false);
      go("Overview", "");
    }} />}
  </div>;
}

export default function AcademicsPage() {
  const { user } = useAuth();
  return user ? <Workspace key={user.uid} user={user} /> : null;
}
