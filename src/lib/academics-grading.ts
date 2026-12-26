import { z } from "zod";
import type { Assignment, Course, Scenarios } from "./academics.ts";

// One runtime schema for the skill export, the file picker and the protected
// loopback service. A null means the source did not settle the question.
export const outlineLimit = 64 * 1024;
const label = (size: number) => z.string().min(1).max(size).regex(/^(?!.*[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069])\S(?:.*\S)?$/);
const evidence = label(320);
const componentId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const unit = z.number().positive().max(1_000_000);
export const methods = ["single", "equal", "points", "weighted", "exclude"] as const;
const part = z.strictObject({
  id: componentId,
  name: label(100),
  weight: z.number().min(0).max(1_000_000).nullable(),
  method: z.enum(methods).nullable(),
  count: z.int().positive().max(500).nullable().optional(),
  pointsEach: unit.nullable().optional(),
  dropLowest: z.int().min(0).max(499).optional(),
  evidence: evidence.nullable(),
  get children(): z.ZodOptional<z.ZodArray<typeof part>> {
    return z.array(part).min(1).max(80).optional();
  },
});
const finding = z.strictObject({ message: label(350), evidence: evidence.nullable() });
export const outlineSchema = z.strictObject({
  version: z.literal(1),
  course: z.strictObject({
    code: label(90).nullable(), term: label(80).nullable(), year: z.int().min(1900).max(2200).nullable(),
    section: label(80).nullable().optional(), evidence: evidence.nullable(),
  }),
  basis: z.enum(["percent", "points"]).nullable(),
  total: unit.nullable(),
  components: z.array(part).max(80),
  rounding: z.strictObject({
    mode: z.enum(["half-up", "floor", "ceil"]), decimals: z.int().min(0).max(4), evidence,
  }).nullable(),
  cutoffs: z.strictObject({
    bands: z.array(z.strictObject({ label: label(24), min: z.number().min(0).max(100) })).min(1).max(30), evidence,
  }).nullable(),
  policies: z.array(finding.extend({ impact: z.enum(["info", "unsupported"]) })).max(30),
  issues: z.array(finding).max(40),
});
export type Outline = z.infer<typeof outlineSchema>;
export type Component = z.infer<typeof part>;
const canvasId = z.string().regex(/^[1-9]\d{0,19}$/);
const planSchema = z.strictObject({
  courseId: canvasId, code: z.string().max(300), term: z.string().max(300),
  outline: outlineSchema,
  links: z.array(z.strictObject({ assignmentId: canvasId, componentId, signature: z.string().max(800) })).max(500),
  unlisted: z.array(componentId).max(80),
});
export type GradingPlan = z.infer<typeof planSchema>;
export type Selection = Record<string, string>;
export type Leaf = { component: Component; path: string; weight: number; items: Assignment[] };
export function formatWeight(value: number) { return Number(value.toFixed(4)) + "%"; }

// JSON.parse alone silently keeps the last duplicate key. Inspect string
// tokens, including escaped keys, before materializing an untrusted document.
function checkedJson(raw: string) {
  const stack: Set<string>[] = [];
  for (const token of raw.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{}]/g)) {
    const value = token[0];
    if (value === "{" || value === "[") {
      if (stack.length >= 14) throw new Error("The file is nested too deeply.");
      stack.push(new Set());
    } else if (value === "}" || value === "]") {
      stack.pop();
    } else if (/^\s*:/.test(raw.slice(token.index + value.length))) {
      const key = JSON.parse(value);
      const keys = stack.at(-1);
      if (keys?.has(key)) throw new Error("A JSON property appears twice. Keep one value for each property.");
      keys?.add(key);
    }
  }
  return JSON.parse(raw);
}

export function parseOutline(text: string): { outline: Outline | null; error: string } {
  if (text.length > outlineLimit || new TextEncoder().encode(text).length > outlineLimit) {
    return { outline: null, error: "Choose a grading JSON file up to 64 KiB." };
  }
  try {
    const value = checkedJson(text.replace(/^\uFEFF/, ""));
    if (value?.version !== 1) return { outline: null, error: "Expected Committed grading JSON version 1." };
    const parsed = outlineSchema.safeParse(value);
    if (parsed.success) return { outline: parsed.data, error: "" };
    const first = parsed.error.issues[0];
    return { outline: null, error: "Check " + (first.path.join(".") || "the document") + ". " + first.message.slice(0, 210) };
  } catch (error) {
    return { outline: null, error: error instanceof Error && !(error instanceof SyntaxError) ? error.message :
      "This is not valid JSON. Use the file from ChatGPT without Markdown fences or surrounding text." };
  }
}

export const eligible = (item: Assignment) => !item.excluded && item.state !== "excused";
const signature = (item: Assignment) => JSON.stringify([item.groupId, item.title, item.points, item.gradingType]);
export function buildPlan(course: Course, outline: Outline, selected: Selection, unlisted: string[] = []): GradingPlan {
  return {
    courseId: course.id, code: course.code, term: course.term, outline, unlisted,
    links: course.assignments.filter(item => eligible(item) && selected[item.id]).map(item => ({
      assignmentId: item.id, componentId: selected[item.id], signature: signature(item),
    })),
  };
}

export function selections(course: Course, plan: GradingPlan): Selection {
  const current = new Map(course.assignments.filter(eligible).map(item => [item.id, signature(item)]));
  return Object.fromEntries(plan.links.filter(l => current.get(l.assignmentId) === l.signature).map(l => [l.assignmentId, l.componentId]));
}

const normalized = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const sameTotal = (a: number, b: number) => Math.abs(a - b) < 0.000001;
export function reviewPlan(course: Course, plan: GradingPlan) {
  const { outline, links, unlisted } = plan;
  const errors: string[] = [];
  const warnings: string[] = [];
  const leaves: Leaf[] = [];
  const declared = outline.course;
  if (course.id !== plan.courseId || course.code !== plan.code || course.term !== plan.term) {
    errors.push("The Canvas course or term has changed. Check the match again.");
  }
  if (!declared.code || !declared.term || !declared.year || !declared.evidence) {
    errors.push("Confirm the syllabus course code, term, year and source.");
  } else {
    const code = normalized(declared.code);
    const target = normalized(course.code);
    if (!code || (code !== target && (!/\d/.test(code) || !target.startsWith(code) || /^\d/.test(target.slice(code.length))))) {
      errors.push("The syllabus code does not match this Canvas course.");
    }
    const years: string[] = course.term.match(/\b(?:19|20|21)\d{2}\b/g) ?? [];
    const seasons = (s: string) => s.toLowerCase().match(/\b(?:winter|spring|summer|fall|autumn)\b/g)?.map(v => v === "autumn" ? "fall" : v) ?? [];
    const term = seasons(course.term);
    const expected = seasons(declared.term);
    if (years.length && !years.includes(String(declared.year))) errors.push("The syllabus year differs from the Canvas term.");
    if (expected.length && term.length && !expected.some(v => term.includes(v))) errors.push("The syllabus and Canvas terms differ.");
    if (!years.length || !term.length || !expected.length || years.length > 1 || term.length > 1) {
      warnings.push("Canvas has no single recognizable term and year. Verify the offering manually.");
    }
    if (code !== target || declared.section) warnings.push("Check the section against the syllabus before applying.");
  }
  if (course.gradeCaution || course.unavailable.includes("Assignments")) {
    errors.push(course.gradeCaution || "Assignments are unavailable.");
  }
  if (!outline.basis || !outline.total) errors.push("The grading basis and total must be explicit.");
  if (outline.basis === "percent" && outline.total !== 100) errors.push("A percentage course must total 100%.");
  if (!outline.components.length) errors.push("No components were found.");
  for (const entry of outline.issues) errors.push(entry.message + (entry.evidence ? " · " + entry.evidence : ""));
  for (const entry of outline.policies) {
    if (!entry.evidence || entry.impact === "unsupported") errors.push("Review this rule before applying. " + entry.message);
  }
  if (outline.cutoffs) {
    const { bands } = outline.cutoffs;
    if (new Set(bands.map(b => b.label.toLowerCase())).size !== bands.length ||
        bands.some((b, index) => index > 0 && b.min >= bands[index - 1].min)) {
      errors.push("Grade bands need unique labels and descending minimum percentages.");
    }
  }
  const ids = new Set<string>();
  function checkParts(parts: Component[], total: number, fraction: number, parent: string, depth: number) {
    if (depth > 4) { errors.push("Use at most four levels of components."); return; }
    const sum = parts.reduce((n, p) => n + (p.weight ?? 0), 0);
    if (!sameTotal(sum, total)) errors.push((parent || "Course") + " adds up to " + Number(sum.toFixed(6)) + " of " + total + ".");
    for (const p of parts) {
      const path = parent ? parent + " / " + p.name : p.name;
      if (ids.has(p.id)) errors.push("Duplicate component ID " + p.id + ".");
      ids.add(p.id);
      if (!p.evidence || !p.method || p.weight === null) errors.push(path + " needs a source, weight and calculation method.");
      if (p.method === "exclude" ? p.weight !== 0 : !p.weight) errors.push(path + " needs a positive weight unless excluded at zero.");
      const weight = (p.weight ?? 0) / total * fraction;
      if (p.method === "weighted") {
        if (!p.children || p.count || p.pointsEach || p.dropLowest) errors.push(path + " needs child weights only.");
        if (p.children) checkParts(p.children, 100, weight, path, depth + 1);
      } else {
        if (p.children) errors.push(path + " must use the weighted method for children.");
        if (p.method === "single" && p.count && p.count !== 1) errors.push(path + " is a single item.");
        if (p.dropLowest && (p.method !== "equal" || !p.count || p.dropLowest >= p.count)) {
          errors.push(path + " can drop the lowest percentages only with an explicit count of equally weighted items.");
        }
        leaves.push({ component: p, path, weight, items: [] });
      }
    }
  }
  checkParts(outline.components, outline.total || 100, 100, "", 1);
  if (ids.size > 80) errors.push("Use at most 80 components in total.");
  const assignments = course.assignments.filter(eligible);
  const current = new Map(assignments.map(a => [a.id, a]));
  const byId = new Map(leaves.map(leaf => [leaf.component.id, leaf]));
  if (new Set(unlisted).size !== unlisted.length || unlisted.some(id => !byId.has(id))) errors.push("Check unlisted syllabus work.");
  const mapped = new Set<string>();
  for (const link of links) {
    const item = current.get(link.assignmentId);
    const leaf = byId.get(link.componentId);
    if (!item || !leaf || link.signature !== signature(item)) { errors.push("An assignment or category changed. Review its match."); continue; }
    if (mapped.has(item.id)) { errors.push("An assignment was counted twice."); continue; }
    mapped.add(item.id);
    leaf.items.push(item);
    if (leaf.component.method === "exclude") continue;
    if (!item.points || item.points < 0 || !["points", "percent"].includes(item.gradingType)) {
      errors.push(item.title + " has no supported point scale.");
    } else if (leaf.component.pointsEach && !sameTotal(leaf.component.pointsEach, item.points)) {
      errors.push(item.title + " has different possible points in Canvas and the syllabus.");
    }
    if (item.score !== null && (item.score < 0 || item.score > (item.points ?? 0))) errors.push(item.title + " may use extra credit.");
  }
  if (mapped.size !== assignments.length) errors.push("Match all " + (assignments.length - mapped.size) + " remaining Canvas assignments.");
  for (const { component: c, path, items } of leaves) {
    const n = items.length;
    const count = c.method === "single" ? 1 : c.count;
    const pending = unlisted.includes(c.id);
    if (c.method === "exclude") {
      if (pending) errors.push("An exclusion cannot have outstanding items.");
      continue;
    }
    if (count && n > count) errors.push(path + " has more assignments than its stated count.");
    if (!n || (count && n < count)) {
      if (!pending) errors.push("Match " + path + " or confirm the missing work is not yet listed.");
      else warnings.push(path + " is incomplete. Its unlisted work receives no score.");
    } else if (pending) errors.push("Review the previously unlisted work in " + path + ".");
    if (!count) warnings.push(path + " has no stated item count. Check all matches.");
  }
  if (assignments.length > 500) errors.push("A course can map up to 500 assignments.");
  if (course.groups.some(g => g.specialRules)) warnings.push("Canvas has custom rules. Only confirmed syllabus rules are used here.");
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)], leaves };
}

// Revalidate on the server. Neither the client's preview nor its course ID
// authorizes a write to a different profile or to Canvas.
export function validatePlan(course: Course, input: unknown) {
  try {
    const parsed = planSchema.safeParse(input);
    if (!parsed.success || new TextEncoder().encode(JSON.stringify(parsed.data.outline)).length > outlineLimit ||
        reviewPlan(course, parsed.data).errors.length) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function syllabusEstimate(course: Course, plan: GradingPlan, scores: Scenarios = {}) {
  const { errors, warnings, leaves } = reviewPlan(course, plan);
  const rows = leaves.map(leaf => {
    const { component, items } = leaf;
    const graded = items.flatMap(item => {
      const score = scores[item.id] ?? item.score;
      if (score == null || !item.points || component.method === "exclude") return [];
      if (!Number.isFinite(score) || score < 0 || score > item.points) {
        errors.push("Use a score between zero and the points available.");
        return [];
      }
      return [{ id: item.id, earned: score, possible: item.points, ratio: score / item.points }];
    });
    const complete = !plan.unlisted.includes(component.id) && graded.length === items.length;
    const count = complete ? component.dropLowest ?? 0 : 0;
    const sorted = graded.sort((a, b) => a.ratio - b.ratio || a.id.localeCompare(b.id));
    const kept = sorted.slice(count);
    const dropped = sorted.slice(0, count).map(g => g.id);
    const ratio = !kept.length ? null : component.method === "points"
      ? kept.reduce((v, g) => v + g.earned, 0) / kept.reduce((v, g) => v + g.possible, 0)
      : kept.reduce((v, g) => v + g.ratio, 0) / kept.length;
    return { ...leaf, value: ratio === null ? null : ratio * 100, complete, dropped };
  });
  // Effective course weights multiply down the tree. Normalize only scored
  // leaves, so a missing exam cannot be turned into a zero or a sibling's score.
  const active = rows.filter(r => r.value !== null);
  const weight = active.reduce((sum, r) => sum + r.weight, 0);
  const complete = !errors.length && rows.every(r => r.component.method === "exclude" || r.complete);
  let value = !weight || errors.length ? null : active.reduce((sum, r) => sum + r.weight * r.value!, 0) / weight;
  const rule = plan.outline.rounding;
  if (value !== null && complete && rule) {
    const factor = 10 ** rule.decimals;
    const scaled = Number((value * factor).toPrecision(14));
    value = (rule.mode === "floor" ? Math.floor(scaled) : rule.mode === "ceil" ? Math.ceil(scaled) : Math.round(scaled)) / factor;
  }
  const letter = complete && value !== null
    ? plan.outline.cutoffs?.bands.find(b => Number(value!.toPrecision(14)) >= b.min)?.label ?? null : null;
  return { rows, errors, warnings, weight, complete, value, letter };
}
