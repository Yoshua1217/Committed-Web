import type { Assignment, Course, Snapshot } from "./academics";

// Synthetic examples move with the user's calendar, including across DST.
export function demoSnapshot(now: Date): Snapshot {
  function at(days: number, hour = 23, minute = 59) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, minute).toISOString();
  }
  function work(
    id: string, groupId: string, title: string, due: number | null, points: number,
    score: number | null, description: string, submitted = false,
  ): Assignment {
    return {
      id, groupId, title, description, due: due === null ? null : at(due), points, score,
      submitted: submitted || score !== null ? at(due ?? 0, 15, 30) : null,
      state: score !== null ? "graded" : submitted ? "submitted" : "open",
      method: "online", late: false, gradingType: "points", excluded: false,
      rubric: [
        { title: "Approach and reasoning", points: points * .4 },
        { title: "Accuracy", points: points * .5 },
        { title: "Presentation", points: points * .1 },
      ],
    };
  }
  const year = now.getFullYear();
  const term = (now.getMonth() < 4 ? "Winter" : now.getMonth() < 8 ? "Summer" : "Fall") + " " + year;
  const courses: Course[] = [
    {
      id: "101", code: "CMPUT 201", title: "Practical Programming", term,
      syllabus: "Labs are due at the end of each unit. Test on the lab machines before handing in your code. Office hours are on Wednesdays from 2 to 4 pm.",
      weighted: true, reported: 88, gradeCaution: null, unavailable: [],
      groups: [
        { id: "11", name: "Labs", weight: 40, specialRules: false },
        { id: "12", name: "Projects", weight: 60, specialRules: false },
      ],
      assignments: [
        work("1001", "11", "Lab 4 · Memory management", 1, 20, null, "Implement a dynamic array in C. Include tests for resizing, cleanup and empty input."),
        work("1002", "12", "Command line interpreter", 8, 100, null, "Build a small command interpreter. Document your design choices and include a test log."),
        work("1003", "11", "Lab 3 · Pointers", -4, 20, 17, "Trace the lifetime of each pointer and explain the output."),
        work("1004", "12", "Text indexer", -12, 100, 90, "Index a document by word and return line numbers for matches."),
      ],
      materials: [
        { id: "file-51", fileId: "51", title: "Pointers and arrays.pdf", type: "PDF", module: "Unit 4 · Memory", size: 1260000, updated: at(-2) },
        { id: "file-52", fileId: "52", title: "Lab setup.txt", type: "Text", module: "Getting started", size: 2300, updated: at(-30),
          indexed: { at: at(-3, 12, 0), text: "Configure the compiler and check for memory leaks with Valgrind.", truncated: false } },
        { id: "item-53", fileId: null, title: "Debugging with GDB", type: "Page", module: "Unit 4 · Memory", size: null, updated: null },
      ],
      announcements: [
        { id: "21", title: "Extra lab time this week", posted: at(-1, 14, 5), read: false, body: "The lab will stay open until 6 pm on Wednesday. Bring your memory management questions and a failing test case." },
        { id: "22", title: "Project test cases released", posted: at(-6, 11, 0), read: true, body: "The project now includes examples with whitespace and empty lines. Check both before submitting." },
      ],
      events: [{ id: "31", title: "Lab help session", start: at(2, 14, 0), end: at(2, 15, 30), allDay: null, location: "Computing lab 2" }],
    },
    {
      id: "102", code: "STAT 252", title: "Applied Statistics", term,
      syllabus: "Problem sets and quizzes are graded by points. Show your reasoning and report confidence intervals alongside your estimates.",
      weighted: false, reported: 92, gradeCaution: null, unavailable: [],
      groups: [{ id: "13", name: "Problem sets", weight: 0, specialRules: false }, { id: "14", name: "Quizzes", weight: 0, specialRules: false }],
      assignments: [
        work("1005", "13", "Regression problem set", 3, 50, null, "Fit a linear model for the sample data. Interpret the residual plot and explain one limitation."),
        work("1006", "14", "Quiz 3 · Sampling", -1, 10, null, "Use the sampling distribution to compare estimators.", true),
        work("1007", "13", "Confidence intervals", -8, 50, 46, "Explain the margin of error in context."),
        work("1008", "14", "Quiz 4 · Inference", 6, 10, null, "Review hypothesis tests and significance levels."),
      ],
      materials: [
        { id: "file-54", fileId: "54", title: "Regression workbook.xlsx", type: "Spreadsheet", module: "Unit 5 · Regression", size: 120300, updated: at(-1) },
        { id: "file-55", fileId: "55", title: "Sampling distributions.pdf", type: "PDF", module: "Unit 4 · Inference", size: 630000, updated: at(-9) },
      ],
      announcements: [{ id: "23", title: "New regression examples", posted: at(-2, 10, 15), read: false, body: "The workbook has two new examples. Start with the scatterplot before fitting your model." }],
      events: [{ id: "32", title: "Review session", start: at(5, 10, 0), end: at(5, 11, 0), allDay: null, location: "Lecture hall B" }],
    },
    {
      id: "103", code: "ECON 101", title: "Microeconomics", term,
      syllabus: "Read the weekly case before the seminar. The lowest reading response is dropped. Review the course outline for the full assessment policy.",
      weighted: true, reported: 84, gradeCaution: null, unavailable: [],
      groups: [{ id: "15", name: "Reading responses", weight: 30, specialRules: true }, { id: "16", name: "Exams", weight: 70, specialRules: false }],
      assignments: [
        work("1009", "15", "Elasticity case study", 4, 10, null, "Compare a short-run demand response with the long-run response. Cite the assigned case."),
        work("1010", "16", "Midterm", -9, 50, 42, "Units 1 through 4."),
        work("1011", "16", "Final exam", null, 100, null, "The exam schedule will be posted later in the term."),
      ],
      materials: [
        { id: "file-56", fileId: "56", title: "Elasticity and pricing.pdf", type: "PDF", module: "Week 6 · Demand", size: 850000, updated: at(-3) },
        { id: "item-57", fileId: null, title: "Market equilibrium", type: "Page", module: "Week 5 · Markets", size: null, updated: null },
      ],
      announcements: [{ id: "24", title: "Midterm feedback available", posted: at(-3, 9, 0), read: true, body: "Review your feedback before the next seminar. We will discuss common approaches to the demand curve question." }],
      events: [],
    },
  ];
  return {
    syncedAt: now.toISOString(), courses,
    changes: [
      { courseId: "101", assignmentId: "1003", before: null, after: 17, at: at(-1, 13, 0) },
      { courseId: "102", assignmentId: "1007", before: 44, after: 46, at: at(-2, 12, 0) },
    ],
  };
}
