import { samplePdf } from "../../src/lib/academics-sample-pdf.ts";

// Fictional catalog, sections, deadlines and marks. No live Canvas requests.
export function campusApi(now = new Date()) {
  const owner = "86544";
  const host = "https://canvas.ualberta.ca";
  const at = (offset, hour = 18) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, 0).toISOString();
  const year = now.getFullYear();
  const term = (now.getMonth() < 4 ? "Winter " : now.getMonth() < 8 ? "Summer " : "Fall ") + year;
  const last = "Fall " + (year - 1);
  const catalog = [
    ["ASTR 247 LEC C9", "DARK SKY SURVEY TECHNIQUES"],
    ["EAR S 244 LAB D2", "OCEAN &amp; CLIMATE MODELLING"],
    ["EAR S 244 LEC A5", "OCEAN &amp; CLIMATE MODELLING"],
    ["CIV E 314 LEC B7", "WATER SYSTEMS AND MUNICIPAL INFRASTRUCTURE DESIGN"],
    ["MUSIC 291 SEM W1", "SOUND IN THE CITY"],
    ["ASTR 247 LAB G2", "DARK SKY SURVEY TECHNIQUES"],
    ["", "Field station orientation and workshop safety"],
    ["LIT 319 LEC F8", "CONTEMPORARY FICTION AND PLACE"],
  ];
  const courses = catalog.map(([code, title], n) => {
    const name = n === 7 ? last : term;
    const full = code ? [code, name, title].join(" - ") : title;
    return {
      id: String(n + 701), name: full, course_code: full, hide_final_grades: false,
      workflow_state: "available", apply_assignment_group_weights: false,
      term: { name, start_at: at(n === 7 ? -400 : -75), end_at: at(n === 7 ? -325 : 41) },
      syllabus_body: n === 0 ? '<p>Optional reading <a href="/courses/701/files/36/download?wrap=1">Instrument reference.pdf</a></p>' : "",
    };
  });
  const enrollments = courses.map((course, n) => ({
    course_id: course.id, user_id: owner, type: "StudentEnrollment", enrollment_state: "active",
    grades: { current_score: [81.5, null, 76, 93.4, 87, null, null, 72][n] },
  }));
  function assignment(id, title, day, method, fields = {}) {
    return {
      id, course_id: "701", assignment_group_id: 1, name: title, points_possible: 10,
      submission_types: [method], grading_type: "points", due_at: at(day),
      submission: fields === null ? null : { user_id: owner, assignment_id: id, workflow_state: "unsubmitted", ...fields },
    };
  }
  const work = [
    assignment(11, "Telescope alignment log", 1, "online_upload"),
    assignment(12, "Submitted sky quiz", 2, "online_quiz", { missing: true, workflow_state: "submitted", submitted_at: at(-1) }),
    assignment(13, "In-person practical", -5, "on_paper"),
    assignment(14, "External simulator", -3, "external_tool"),
    assignment(15, "Night sky observation", 3, "online_quiz", { workflow_state: "graded", posted_at: null, score: 6 }),
    assignment(16, "Unverified participation", 4, "online_text_entry", null),
    assignment(17, "Closed quiz", -2, "online_quiz", { workflow_state: "graded", score: 0, posted_at: at(-1) }),
    assignment(18, "Excused presentation", -4, "online_upload", { excused: true }),
    assignment(19, "Faculty assessment", -1, "none"),
    assignment(20, "Lens calibration report", -2, "online_text_entry", { missing: true }),
    assignment(21, "Quiz pending review", -1, "online_quiz", { workflow_state: "pending_review" }),
    assignment(22, "Previously attempted quiz", 1, "online_quiz", { attempt: 1 }),
    assignment(23, "Overdue observation from closed activity", -4, "online_text_entry"),
    assignment(24, "Private grade pending", -6, "online_quiz", { graded_at: at(-1) }),
    assignment(25, "Paper observing journal", 5, "on_paper"),
  ];
  work.find(a => a.id === 23).lock_at = at(-1);
  const links = ["Observatory handbook.pdf", "Sky chart.pdf", "Night vision.pdf", "Optics guide.pdf", "Field guide.pdf", "Instrument reference.pdf"];
  const calls = [];
  const docs = new Map();
  const makeFile = async fileId => {
    const name = links[Number(fileId) - 31];
    if (!name) return null;
    if (!docs.has(fileId)) docs.set(fileId, await samplePdf(name));
    const bytes = docs.get(fileId);
    return { id: fileId, course_id: "701", display_name: name, filename: name, "content-type": "application/pdf",
      updated_at: at(-18), size: bytes.byteLength, url: host + "/files/" + fileId + "/download?download_frd=1" };
  };
  const reply = (data, status = 200) => Response.json(data, { status });
  const request = async (url, options) => {
    if (options.method !== "GET" || url.origin !== host || options.redirect !== "manual") throw new Error("Unexpected request");
    const path = url.pathname.replace(/^\/api\/v1\//, "");
    calls.push(path);
    if (path === "users/self/profile") return reply({ id: owner });
    if (path === "users/self/enrollments") return reply(enrollments);
    if (path === "courses") return reply(courses);
    const context_code = url.searchParams.get("context_codes[]");
    if (path === "announcements") {
      if (context_code === "course_704") return reply({}, 403);
      if (context_code === "course_701") return reply([{ context_code, id: 41, title: "Observatory hours for the break",
        posted_at: at(-39, 9), message: "<p>The rooftop deck will reopen for evening observations on Thursday.</p>" }]);
      return reply([]);
    }
    if (path.endsWith("discussion_topics")) {
      if (url.searchParams.get("only_announcements") !== "true") return reply({}, 403);
      return reply(path === "courses/702/discussion_topics" ? [
        { id: 42, title: "New data for the ocean lab", posted_at: at(-2, 11), is_announcement: true, published: true,
          message: "Use the updated buoy readings in your analysis. Bring a draft graph to the next lab." },
      ] : []);
    }
    if (path === "calendar_events") return reply(context_code === "course_703" ? [
      { id: 45, context_code, title: "Coastal modelling workshop", start_at: at(2, 15), end_at: at(2, 16) },
    ] : []);
    if (path.endsWith("/assignment_groups")) return reply([{ id: 1, name: "Coursework", group_weight: 0 }]);
    if (path.endsWith("/assignments")) {
      const course_id = path.split("/")[1];
      if (course_id === "701") return reply(work);
      const index = Number(course_id) - 702;
      const item = ["Map the surface current", "Compare the drift models", "Bridge design worksheet", "", "", "", "Archived essay"][index];
      return reply(item ? [{ ...assignment(50 + index, item, index > 4 ? -330 : index + 2, "online_upload"), course_id }] : []);
    }
    if (path.endsWith("/files")) return reply({}, path.includes("708") ? 404 : 403);
    if (path.endsWith("/modules")) return reply(path === "courses/701/modules" ?
      [{ id: 6, name: "Unit 2 · Telescope optics", items_count: 5, items: links.slice(0, 5).map((title, n) =>
        ({ id: 60 + n, title, module_id: 6, type: "File", content_id: 31 + n })) }] : []);
    const fileId = path.match(/^courses\/701\/files\/(\d+)$/)?.[1];
    if (fileId) {
      if (fileId === "32") return reply({}, 403);
      const file = await makeFile(fileId);
      return file ? reply(file) : reply({}, 404);
    }
    const download = path.match(/^\/files\/(\d+)\/download$/)?.[1];
    if (download && docs.has(download)) {
      if (options.headers.Authorization) throw new Error("Credentials on file request");
      if (download === "34") return new Response(null, { status: 302, headers: { Location: "https://outside.invalid" } });
      return new Response(docs.get(download), { headers: { "Content-Type": "application/pdf" } });
    }
    return reply({}, 404);
  };
  return { request, calls, owner, courses, work, enrollments, at, makeFile, docs };
}
