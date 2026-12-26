import { demoSnapshot } from "../../src/lib/academics-demo.ts";
import type { Material } from "../../src/lib/academics.ts";

async function sampleFile(file: Material) {
  if (file.type === "Text") return Buffer.from("Configure the compiler and run the example program in a clean directory. Check for memory leaks with Valgrind.");
  if (file.type !== "PDF") return null;
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText(file.title, { x: 45, y: 720, size: 16 });
  page.drawText("Sample reading. Make a glossary of the central ideas before the tutorial.", { x: 45, y: 670, size: 11 });
  return pdf.save();
}

// The mock companion goes through exactly the same HTTP reader and cache as
// the live one. No network fallback, even for unrecognized requests.
export function mockCanvas(now = new Date()): typeof fetch {
  const { courses } = demoSnapshot(now);
  const files = new Map<string, Uint8Array>();
  const user_id = "9901";
  const json = (value: unknown, status = 200) => Response.json(value, { status });
  return async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== "https://canvas.ualberta.ca" || init?.method !== "GET") return json({}, 400);
    const download = url.pathname.match(/^\/files\/(\d+)\/download$/);
    if (download) {
      const bytes = files.get(download[1]);
      return bytes ? new Response(new Uint8Array(bytes), {
        headers: { "Content-Type": download[1] === "52" ? "text/plain" : "application/pdf" },
      }) : json({}, 404);
    }
    const path = url.pathname.slice("/api/v1/".length);
    if (path === "users/self/profile") return json({ id: user_id });
    if (path === "users/self/enrollments") return json(courses.map(c => ({
      course_id: c.id, user_id, type: "StudentEnrollment", enrollment_state: "active", grades: { current_score: c.reported },
    })));
    if (path === "courses") return json(courses.map(c => ({
      id: c.id, course_code: c.code, name: c.title, term: { name: c.term }, workflow_state: "available",
      apply_assignment_group_weights: c.weighted, syllabus_body: "<p>" + c.syllabus + "</p>",
    })));
    const context_code = url.searchParams.get("context_codes[]");
    const course_id = context_code?.replace(/^course_/, "") ?? path.split("/")[1];
    const course = courses.find(c => c.id === course_id);
    if (!course) return json({}, 404);
    if (path === "announcements") return json(course.announcements.map(a => ({
      id: a.id, title: a.title, message: "<p>" + a.body + "</p>", context_code, posted_at: a.posted,
    })));
    if (path === "calendar_events") return json(course.events.map(e => ({
      id: e.id, title: e.title, start_at: e.start, end_at: e.end, location_name: e.location, context_code,
    })));
    const prefix = "courses/" + course_id + "/";
    if (path === prefix + "assignment_groups") return json(course.groups.map(g => ({
      id: g.id, name: g.name, group_weight: g.weight, rules: g.specialRules ? { drop_lowest: 1 } : {},
    })));
    if (path === prefix + "assignments") return json(course.assignments.map(a => ({
      id: a.id, course_id, assignment_group_id: a.groupId, name: a.title, description: a.description,
      points_possible: a.points, grading_type: a.gradingType, due_at: a.due,
      rubric: a.rubric.map(r => ({ description: r.title, points: r.points })),
      submission: {
        user_id, assignment_id: a.id, workflow_state: a.state === "open" ? "unsubmitted" : a.state,
        submitted_at: a.submitted, score: a.score, posted_at: a.score === null ? null : a.submitted,
      },
    })));
    if (path === prefix + "files" || path.startsWith(prefix + "files/")) {
      const list = [];
      for (const material of course.materials) {
        const id = material.fileId;
        if (!id) continue;
        if (!files.has(id)) {
          const generated = await sampleFile(material);
          if (generated) files.set(id, generated);
        }
        list.push({
          id, display_name: material.title, size: files.get(id)?.byteLength ?? material.size, updated_at: material.updated,
          url: url.origin + "/files/" + id + "/download?download_frd=1",
          "content-type": material.type === "PDF" ? "application/pdf" : material.type === "Text" ? "text/plain" : "text/csv",
        });
      }
      if (path === prefix + "files") return json(list);
      const item = list.find(f => path === prefix + "files/" + f.id);
      return item ? json(item) : json({}, 404);
    }
    if (path === prefix + "modules") return json(course.materials.map((m, index) => ({
      id: index + 1, name: m.module, items_count: 1, items: [{
        id: m.id.split("-")[1], module_id: index + 1, type: m.fileId ? "File" : "Page", title: m.title, content_id: m.fileId,
      }],
    })));
    return json({}, 404);
  };
}
