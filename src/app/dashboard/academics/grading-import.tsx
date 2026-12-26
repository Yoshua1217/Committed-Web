import { useMemo, useRef, useState } from "react";
import { TbCheck, TbDownload, TbFileImport } from "react-icons/tb";
import type { Course } from "@/lib/academics";
import {
  buildPlan, eligible, formatWeight, methods, outlineLimit, parseOutline, selections, syllabusEstimate,
  type Component, type Outline, type Selection,
} from "@/lib/academics-grading";
import example from "../../../../skills/extract-syllabus-grades/references/example.json";
import { CourseLabel, Modal, type View } from "./ui";
import s from "./academics.module.css";

const methodNames = { single: "One assignment", equal: "Equal shares", points: "Pool points", weighted: "Nested weights", exclude: "Excluded" };
const pretty = (outline: unknown) => JSON.stringify(outline, null, 2);
function downloadPath(name: string) {
  const script = document.querySelector<HTMLScriptElement>('script[src*="/_next/"]');
  const prefix = script ? new URL(script.src).pathname.split("/_next/")[0] : "";
  return prefix + "/academics/" + name;
}

function Rules({ parts, unit, edit }: { parts: Component[]; unit: string; edit: (parts: Component[]) => void }) {
  return <div className={s.ruleTree}>{parts.map((part, i) => {
    const set = (values: Partial<Component>) => edit(parts.map((p, index) => index === i ? { ...part, ...values } : p));
    return <div className={s.rule} key={i}>
      <div className={s.ruleHead}>
        <strong>{part.name}</strong>
        <label><span className={s.meta}>{unit}</span>
          <input type="number" step="any" min={0} className={s.input} aria-label={"Weight for " + part.name}
            value={part.weight ?? ""} onChange={e => set({ weight: e.target.value ? Number(e.target.value) : null })} />
        </label>
        <select className={s.select} aria-label={"Method for " + part.name} value={part.method ?? ""}
          onChange={e => set({ method: (e.target.value || null) as Component["method"] })}>
          <option value="">Choose method</option>
          {methods.map(m => <option key={m} value={m}>{methodNames[m]}</option>)}
        </select>
      </div>
      <span className={s.meta}>{part.evidence || "Source missing"}</span>
      {(part.count || part.pointsEach || part.dropLowest) ? <span className={s.meta}>
        {[part.count && part.count + " items", part.pointsEach && part.pointsEach + " pts each", part.dropLowest && "Drop lowest " + part.dropLowest].filter(Boolean).join(" · ")}
      </span> : null}
      {part.children && <Rules parts={part.children} unit="% of parent" edit={children => set({ children })} />}
    </div>;
  })}</div>;
}

function exportOutline(outline: Outline) {
  const url = URL.createObjectURL(new Blob([pretty(outline)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "syllabus.grading.json";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function GradingImport({ course, view, close }: { course: Course; view: View; close: () => void }) {
  const previous = course.grading;
  const [raw, setRaw] = useState(() => previous ? pretty(previous.outline) : "");
  const [mapping, setMapping] = useState<Selection>(() => previous ? selections(course, previous) : {});
  const [unlisted, setUnlisted] = useState<string[]>(previous?.unlisted ?? []);
  const [confirmed, setConfirmed] = useState(false);
  const [restore, setRestore] = useState(false);
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { outline, error } = useMemo(() => parseOutline(raw), [raw]);
  const plan = outline && buildPlan(course, outline, mapping, unlisted);
  const result = plan && syllabusEstimate(course, plan);
  const assignments = course.assignments.filter(eligible);
  const omitted = course.assignments.filter(item => !eligible(item));
  const groups = [...new Set(assignments.map(a => a.groupId))];
  const ephemeral = view.model.mode === "demo" || view.model.mode === "mock";
  const canApply = !reading && !view.busy && !fileError && result && !result.errors.length && confirmed;

  function edit(text: string, fresh = false) {
    setFileError("");
    setConfirmed(false);
    setRestore(false);
    setRaw(text);
    if (fresh) { setMapping({}); setUnlisted([]); }
  }

  async function load(file: File) {
    setReading(true);
    setConfirmed(false);
    try {
      if (file.size > outlineLimit || !file.name.toLowerCase().endsWith(".json")) {
        setFileError("Choose a .json file up to 64 KiB. Keep the syllabus PDF out of this field.");
        return;
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!text.trim()) { setFileError("The selected file is empty."); return; }
      edit(text, true);
    } catch {
      setFileError("Could not read the file. Choose a UTF-8 .json file.");
    } finally { setReading(false); }
  }

  function select(ids: string[], target: string) {
    setConfirmed(false);
    setMapping(old => ({ ...old, ...Object.fromEntries(ids.map(id => [id, target])) }));
  }

  async function apply(reset = false) {
    if (!reset && (!canApply || !plan)) return;
    if (await view.model.applyGrading(course.id, reset ? null : plan)) close();
  }

  return <Modal title={previous ? "Review syllabus" : "Import syllabus"} close={close} wide>
    <div>
      <CourseLabel course={course} />
      <p className={s.meta}>{course.title} · {course.term || "Term unavailable"} · Canvas course {course.id}</p>
    </div>
    <details className={s.helpBox} open={!previous && !raw}>
      <summary>Get the grading JSON from ChatGPT</summary>
      <p>Download the instructions. Attach them and a syllabus you can share to ChatGPT. Ask for a Committed grading JSON file. Leave out personal grades, tokens and student details.</p>
      <div className={s.actions}>
        <a href={downloadPath("syllabus-instructions.txt")} download className={s.link}><TbDownload />ChatGPT instructions</a>
        <a href={downloadPath("extract-syllabus-grades.zip")} download className={s.link}>Skill ZIP</a>
      </div>
    </details>
    <div className={s.actions}>
      <input aria-label="Grading JSON file" ref={fileInput} type="file" accept=".json,application/json" hidden
        onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (file) void load(file); }} />
      <button className={s.primary} disabled={reading || view.busy} onClick={() => fileInput.current?.click()}>
        <TbFileImport size={17} />{reading ? "Reading…" : "Choose JSON file"}
      </button>
      {ephemeral && course.id === "101" && <button className={s.secondary} onClick={() => {
        const [term, year] = course.term.split(" ");
        edit(pretty({ ...example, course: { ...example.course, term, year: Number(year), evidence: "Fictional example · " + course.term } }), true);
      }}>Try sample</button>}
      {outline && <button className={s.link} onClick={() => exportOutline(outline)}>Save corrected JSON</button>}
    </div>
    <details className={s.jsonBox} open={!!raw && !outline}>
      <summary>Paste or edit JSON</summary>
      <p className={s.meta}>Edit course details, sources, item counts, drop rules and issues here after checking the original. Keep the sources for corrections.</p>
      <textarea value={raw} onChange={e => edit(e.target.value)} disabled={reading || view.busy} aria-label="Grading JSON"
        spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="none" className={s.input} placeholder="Paste version 1 JSON here" />
    </details>
    {(fileError || (raw && error)) && <p role="alert" className={s.error}>{fileError || error}</p>}
    {outline && result && !fileError && <>
      <section className={s.stack}>
        <h3>Check the outline</h3>
        <strong>{[outline.course.code, outline.course.section, outline.course.term, outline.course.year].filter(Boolean).join(" · ")}</strong>
        <span className={s.meta}>{outline.course.evidence || "Course source missing"}</span>
        <div className={s.spread}>
          <span>Course total</span>
          <strong>{Number(outline.components.reduce((v, c) => v + (c.weight ?? 0), 0).toFixed(6))} / {outline.total ?? "?"} {outline.basis ?? "unknown"}</strong>
        </div>
        <Rules parts={outline.components} unit={outline.basis === "points" ? "Points" : "% of course"}
          edit={components => edit(pretty({ ...outline, components }))} />
        {outline.rounding && <p className={s.meta}>Final rounding · {outline.rounding.mode}, {outline.rounding.decimals} decimal {outline.rounding.decimals === 1 ? "place" : "places"} · {outline.rounding.evidence}</p>}
        {outline.cutoffs && <p className={s.meta}>Minimums · {outline.cutoffs.bands.map(b => b.label + " ≥ " + b.min + "%").join(", ")} · {outline.cutoffs.evidence}</p>}
        {outline.policies.map((p, i) => <p className={s.meta} key={i}>{p.message} · {p.evidence}</p>)}
      </section>
      <section className={s.stack}>
        <h3>Match Canvas assignments</h3>
        <p className={s.meta}>Choose a group to match all its assignments, or select each separately. The percentages show each category’s share of the whole course.</p>
        {groups.map(id => {
          const name = course.groups.find(g => g.id === id)?.name || "Other assignments";
          const items = assignments.filter(a => a.groupId === id);
          const selected = new Set(items.map(a => mapping[a.id] ?? ""));
          const options = result.rows.map((row, i) => <option key={i} value={row.component.id}>
            {row.path} · {row.component.method === "exclude" ? "Excluded" : formatWeight(row.weight)}
          </option>);
          return <div className={s.matches} key={id}>
            <label><strong>{name}</strong>
              <select className={s.select} aria-label={"Match Canvas group " + name}
                value={selected.size === 1 ? [...selected][0] : "mixed"} onChange={e => select(items.map(a => a.id), e.target.value)}>
                <option value="">Match whole group</option>
                {selected.size > 1 && <option value="mixed" disabled>Individual matches</option>}{options}
              </select>
            </label>
            {items.map(item => <label key={item.id}>
              <span>{item.title}<span className={s.meta}> · {item.points ?? "?"} pts</span></span>
              <select className={s.select} aria-label={"Match assignment " + item.title} value={mapping[item.id] ?? ""}
                onChange={e => select([item.id], e.target.value)}>
                <option value="">Choose category</option>{options}
              </select>
            </label>)}
          </div>;
        })}
        {!!omitted.length && <p className={s.meta}>Already excused or excluded by Canvas · {omitted.map(a => a.title).join(", ")}</p>}
        {result.rows.filter(row => row.component.method !== "exclude" && (unlisted.includes(row.component.id) ||
          row.items.length < (row.component.count || 1))).map(({ component, path }, i) =>
          <label className={s.check} key={i}>
            <input type="checkbox" checked={unlisted.includes(component.id)} onChange={event => {
              setConfirmed(false);
              setUnlisted(event.target.checked ? [...unlisted, component.id] : unlisted.filter(id => id !== component.id));
            }} />{path} has work that is not yet listed in Canvas.
          </label>)}
      </section>
      <section className={s.planPreview} aria-live="polite">
        <h3>{result.errors.length ? "Resolve before applying" : "Preview"}</h3>
        {result.errors.slice(0, 8).map(msg => <p key={msg} className={s.error}>{msg}</p>)}
        {result.errors.length > 8 && <p>And {result.errors.length - 8} more. Resolve these first.</p>}
        {!result.errors.length && <div className={s.spread}>
          <span>Canvas · {course.reported === null ? "—" : formatWeight(course.reported)}</span>
          <strong>Syllabus · {result.value === null ? "No scores yet" : formatWeight(result.value)}</strong>
        </div>}
        {result.warnings.map(msg => <p key={msg} className={s.meta}>{msg}</p>)}
      </section>
      <label className={s.check}>
        <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
        I checked this offering, the syllabus rules and every match for {course.code} · {course.term || outline.course.year}.
      </label>
      <p className={s.meta}>{ephemeral ? "This example lasts for the current session." : "Saved only in this profile’s protected snapshot."} Canvas scores stay unchanged.</p>
      <button className={s.primary} disabled={!canApply} onClick={() => void apply()}><TbCheck />{view.busy ? "Saving…" : "Apply locally"}</button>
    </>}
    {previous && (restore ? <div className={s.stack}>
      <p>Remove this local outline and its matches? This will restore the Canvas calculation.</p>
      <div className={s.actions}>
        <button disabled={view.busy} className={s.danger} onClick={() => void apply(true)}>Confirm restore</button>
        <button className={s.link} onClick={() => setRestore(false)}>Cancel</button>
      </div>
    </div> : <button className={s.link} disabled={view.busy} onClick={() => setRestore(true)}>Restore Canvas calculation</button>)}
    {view.model.error && <p role="alert" className={s.error}>{view.model.error}</p>}
  </Modal>;
}
