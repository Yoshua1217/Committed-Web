# Academics in Committed

Open [Academics](http://localhost:3000/dashboard/academics) from the dashboard’s graduation-cap icon. On a phone, choose **More → Academics**. With no connection the page shows three fictional courses and makes no requests to Canvas or the companion. The existing Committed sign-in still applies.

## Try it locally

For a personal Windows test, check [private access](#private-access) first. With Node 24 and the project dependencies installed, double-click **Start Canvas.cmd** in the project folder or run `npm run academics:start`. The launcher checks port 3000, reuses Committed if present or starts a loopback-only app, then prompts for private input. After a valid entry it opens the local setup page. Sign in, select **Personal test**, enter only the temporary `AC-` code from that window, then choose **Pair this computer → Sync now**. Keep the terminal open. If you see a port conflict, check the existing terminal before starting another copy.

The [hosted site](https://yoshua1217.github.io/Committed-Web/dashboard/academics) lets you try the sample dashboard, grade calculator and PDF notebook. **Connect Canvas → Open local app** opens the separate app on the same computer after startup. A phone's localhost belongs to the phone. The hosted origin cannot read the companion. GitHub project paths under the same host share a [browser origin](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy).

### After updating the reader

Finish saving any open PDF first. In the existing Canvas terminal, press Ctrl+C once. Open **Start Canvas.cmd** again, enter your permitted token privately, then pair with the fresh code and choose **Sync now**. A running reader keeps its old code until restarted. Older snapshots lack submission methods, linked file details and 180-day history. They remain available without clearing your notes.

### Manual startup and offline use

Use Node 24 in this checkout. If the normal Committed dev server is already running on port 3000, use it. Otherwise start it in one terminal.

```powershell
npm run dev -- --hostname 127.0.0.1
```

Open Committed at `http://localhost:3000` or `http://127.0.0.1:3000` and sign in. In a second private terminal, run one command from the project root.

| Command | Select in Connect Canvas | What happens |
| --- | --- | --- |
| `npm run academics:mock` | Mock sync | Exercises the actual reader, bridge and SQLite cache with synthetic API responses in memory. |
| `npm run academics:live` | Personal test | Windows only. Prompts privately for your own token, then checks your identity during pairing. |
| `npm run academics:offline` | Offline | Windows only. Reads your last protected snapshot without a Canvas request. The Committed app must already be open or available locally. |

1. Open **Connect Canvas**, select the matching mode, then enter only the one-time `AC-` pairing code printed in the terminal. It expires in ten minutes. Treat the code as private.
2. Choose **Sync now** for mock or personal mode. Sync is manual. The page keeps the last complete snapshot if refresh fails. A warning appears after 12 hours.
3. Use the settings gear to disconnect or clear this profile’s local cache. Clearing requires confirmation. Disconnect keeps the protected cache and stops the service. Ctrl+C also stops it. A session expires after 30 minutes without a local request. Restart and pair again after a full reload, sign-out, or expiry.

### Private access

UAlberta confirms [canvas.ualberta.ca as its student Canvas host](https://www.ualberta.ca/en/provost/projects-initiatives/canvas/students.html). Public documentation does not establish whether your student account may create or use personal access tokens. This checkout has been tested with fixtures only.

Only use the personal mode for your own development test if your institution permits it. In Canvas, check **Account → Settings → Approved Integrations** privately. If authorized, choose **New Access Token**, describe the test, choose a short expiry and generate the token. If the control is missing or permission is unclear, stop and use the sample or mock. See [Canvas token settings](https://community.instructure.com/en/instructure/kb/articles/662901-how-do-i-manage-api-access-tokens-in-my-user-account) and [UAlberta Canvas support](https://www.ualberta.ca/en/centre-for-teaching-and-learning/canvas-supports/ask-for-help.html).

A personal token can confer broad permissions even though this reader makes GET requests only. Use a short expiry where available. Enter it only at the hidden terminal prompt. Never paste it into the pairing field, chat, a shell command, an environment file, a support ticket or source control. The companion keeps it in memory for that run, with no saved credential. Stopping the service does not revoke the token in Canvas. Manage revocation privately through Canvas.

Instructure limits manual tokens to personal testing. A multi-user integration requires OAuth and an institutional developer key. See the [OAuth guidance](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth) and [token permissions](https://canvas.ualberta.ca/doc/api/file.permissions_users_manage_access_tokens.html).

## What the page covers

- **Overview** separates the course code, section and title. Open the small icon on a card for the original name, dates, availability and counts. Expand the compact access summary for details across courses. Collapse **My courses** to reach the week quickly. Use the picker to filter by course or term.
- **Organize** lets you drag handles, press the arrow keys or use **Move up** and **Move down**. Enter optional nicknames and choose **Save changes**. On desktop, dragging a card directly saves its position. Personal ordering and nicknames live in this profile’s protected snapshot and follow its retention and clearing rules. A new course appears after existing ones. No course is hidden automatically.
- **Next 7 days** combines confirmed open online submissions and Canvas events. **Due only** hides events. **Past due** requires an unfinished online submission and an elapsed due date. The reader checks the student's own submission, including excused, submitted, pending review, graded and missing evidence. A posted zero counts. A withheld score stays blank. Explicit enrollment, course and term dates prevent past terms filling the overdue list.
- **Assignments** keeps other work visible, including paper exams, external assessments, unknown statuses and closed activities. Find unconfirmed dates under **Other course dates** or **Calendar**. **Mark done here** and **Undo done here** affect only local planning. Use the **Done here** filter to find marked work again. A changed deadline, title, group, method or confirmed submission clears the mark. Use Canvas for submissions, exceptions and extensions.
- **Plan study time** in the overview fits your estimates into a daily study window over the next seven days, earliest deadline first. It skips 15-minute slots that overlap timed Canvas events across all cached courses and flags work that will not fit. Check all-day notices, events without end times, unavailable courses and your own calendar separately. Closing the preview clears it without creating events.
- **Grades** separates the current Canvas total from the local calculation. Enter points to try one or more scores. Blank fields keep already posted scores and skip ungraded work. Zero counts. Excused work and excluded items are omitted. Points-based classes use total points. Weighted classes normalize the weights of groups that have scores. Estimates pause for missing information, hidden totals, known grading periods, drop rules, unusual weights or points, unsupported scales and disagreements with the reported result. Scenarios disappear on reset, switching views or sync. [Canvas describes group weighting here](https://community.instructure.com/en/instructure/kb/articles/660669-how-do-i-weight-the-final-course-grade-based-on-assignment-groups). Use [Bear Tracks for official grade results](https://www.ualberta.ca/en/registrar/examinations/assessment-and-grading/grade-results-and-statements.html).
- **Materials** groups visible files and module items by course and type. Syllabus excerpts match keywords in plain text. They do not set due dates or grading policies. Search covers assignments, rubric headings, syllabi, module and file names, indexed text, events and posts. Links are constructed from the fixed institution host and validated IDs. HTML is reduced to text.
- **Announcements** checks 180 days per course. Select 7, 28, 90 or 180 days and optionally filter to unread. A successful empty feed also checks Canvas’s [announcement-only course topics](https://developerdocs.instructure.com/services/canvas/resources/discussion_topics). A denied feed never triggers that fallback. The page distinguishes access problems, ended terms and empty results. Read status stays local and resets for revised posts.
- **Calendar** combines due dates with course events from 30 days before to 90 days after sync. Times use the computer’s timezone. An explicit `.ics` export saves the selected day or month, including titles, locations and times, to the browser download destination. Keep that file private and choose a local folder. The app never imports it into a calendar.

### Syllabus weights from ChatGPT

In **Academics → Grades**, choose **Import syllabus** on the intended course. You can try a fictional CMPUT 201 example without sharing anything.

1. Download [ChatGPT instructions](../public/academics/syllabus-instructions.txt) from the import panel. Attach this text file and a syllabus you have permission to share to ChatGPT. Remove private information first. You can also paste the instructions into chat. Committed sends nothing to ChatGPT.
2. Ask “Use these instructions on my attached syllabus. Return a downloadable Committed grading JSON file. Cite the pages for each rule and flag anything uncertain.” Download the JSON or copy just the JSON object if file creation is unavailable.
3. Choose **Choose JSON file** or **Paste or edit JSON** in the same course. Check the course, year, term, section, weights and evidence. Edit the weight or method directly. For other corrections, edit the JSON and keep the source for the change. Save corrected JSON to a private folder if you want a separate copy.
4. Match each Canvas group or individual assignment to a syllabus category. Confirm any components that Canvas has yet to publish. Check the preview, tick the offering and mapping confirmation, then choose **Apply locally**. Use **Review syllabus → Restore Canvas calculation** to remove the local override.

The [portable ZIP](../public/academics/extract-syllabus-grades.zip) contains the [skill](../skills/extract-syllabus-grades/SKILL.md), a [versioned schema](../skills/extract-syllabus-grades/references/schema.json), a [fictional outline](../skills/extract-syllabus-grades/references/example-syllabus.txt), [matching JSON](../skills/extract-syllabus-grades/references/example.json) and a local validator. For Codex, extract the folder and ask it to use the SKILL.md at that path on the syllabus you supply. No installation is required for the text-file workflow. For development, run `python scripts/academics/package-skill.py` with Node 24, Python and jsonschema to regenerate both downloads from the shared application schema.

Version 1 accepts percentages or total points. Nested weights are percentages of their parent. The calculator multiplies down to course shares, then normalizes the categories with posted or hypothetical scores. Zero counts. Blank scores stay ungraded. Equally weighted and pooled-point categories are distinct. Explicit lowest-percentage drops wait for the entire equal-weight category. Final rounding and any explicitly supplied letter minimums apply only to a complete calculation. Displayed percentages use up to four decimals. A curve, hurdle, conflicting source, unexplained weight or mismatched point scale requires review. No fabricated letter cutoffs, automatic grade changes or Canvas writes are involved.

Demo changes last in the current view session. Mock changes last in the running companion. Personal and offline changes are protected with the local snapshot and follow its retention rules. A refresh checks assignment IDs, group, name, scale and available points. Changed mappings pause estimates until reviewed. Real Canvas data cannot be paired to a hosted page.

### Files and shared links

An instructor can share material through a module or syllabus when the full Files list is unavailable. The reader checks the course-scoped metadata of visible module files and same-course syllabus file links. It never follows external addresses embedded in posts or syllabi. Up to four additional files per course and 32 overall are checked automatically when the request budget allows. Open an unchecked link and choose **Check file access** for an individual lookup. Wait five seconds between live file requests.

A restricted file remains restricted. **View in Canvas** opens the original through your normal access. When you can download an authorized PDF yourself, choose **Materials → Use downloaded PDF** for that course. Select the file, confirm **Save private copy and open**, then return through **Notes → Canvas PDFs**. This imports a separate local document. It cannot unlock a Canvas link. Identical local copies in the same course and term reopen the saved note. Files with different content are stored separately.

### Canvas PDFs in Notes

In **Academics → Materials**, choose **Open in Notes** beside a PDF or in its details. To continue later, pair using the same account and open **Notes → Canvas PDFs**. The Notes viewer uses Committed's PDF renderer and ink canvas. Choose a pen or highlighter, draw, or use **Add or edit text**. Tap a blank spot to create a label or an existing label to correct or remove it. Undo and redo apply to the current page. Wait for the local save indicator before leaving. If a newer page exists, an older edit cannot replace it.

In personal mode the first open saves a protected copy with the original sanitized filename, course, term, module, file ID and version date. The reader rechecks access, metadata, MIME, file signature and page bounds. Limits include 6 MiB, 200 pages, 32 saved versions, 320 MiB per profile and 1 MiB of annotations per page. Password-protected, damaged, unusually large or redirected files may require the original Canvas viewer. Reopening the same version preserves the local copy. A new version gets a separate entry. No changes are sent to Canvas or synced notebooks.

Offline mode can reopen existing copies. Clearing the sync snapshot or reaching its retention limit leaves saved notes intact. With no active snapshot, offline mode only shows a shelf belonging to a single, unambiguous Canvas identity for this profile. There is no automatic cleanup or in-app deletion of saved PDF versions. The unconnected sample uses fictional pages in tab memory until reload. Mock mode lasts until the mock service stops.

### File text

Sync indexes metadata. **Index text locally** is an explicit, single-file operation for eligible PDFs up to 6 MiB and UTF-8 text files up to 256 KiB. The service rechecks your enrollment, visibility, file ID, date, size, type and name. Only matching direct downloads at the exact institution host are allowed. It sends no Canvas bearer to file URLs and follows no redirects. Canvas installations using a CDN or login redirect will require opening the original in Canvas.

Only extracted text enters the snapshot. Indexing alone discards the original bytes. PDF text extraction runs in a bounded worker with external fetching disabled. Limits are 40 pages, 80,000 characters per file and 25 indexed files per snapshot. Scans, password protection, figures and equations may require the original. Use **Remove indexed text** to forget one item. Changed, expired or no-longer-visible files lose their index on refresh.

## Local boundaries

The static Next.js page talks to a separate Node service bound to `127.0.0.1:47831`. It checks the loopback peer, exact Host, exact local app Origin, one-time pairing code, session capability and a digest of the current Committed account. The test origin on port 3016 is allowed only by mock mode. No request is made to this service before explicit pairing except for restoring the same tab’s in-memory session.

The service verifies the Canvas identity and intersects active student enrollments with the user’s course list. It checks course and submission ownership and never requests a roster. It stores one snapshot per Committed account in `%LOCALAPPDATA%\Committed\Academics\canvas-v1.sqlite`. Windows DPAPI with [CurrentUser protection](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata) protects the payload before it reaches SQLite. Account digests and database structure are visible locally. Use a trusted Windows profile, terminal and browser. Processes running as the same Windows user share that trust boundary.

A different Canvas identity cannot overwrite an existing profile silently. Pair in offline mode and deliberately clear the old cache before switching identities. Snapshots older than 30 days stop opening. The encrypted bytes remain until replacement or explicit clearing. The latest 60 changes within 30 days are retained while their posted scores remain visible. The first sync establishes a baseline. Cache replacement is atomic and limited to 12 MiB per snapshot.

The browser sends local POSTs for pairing, sync and local controls. All upstream requests are GET-only on `https://canvas.ualberta.ca`. The reader uses [self](https://developerdocs.instructure.com/services/canvas/resources/users), [enrollments](https://developerdocs.instructure.com/services/canvas/resources/enrollments), [courses](https://developerdocs.instructure.com/services/canvas/resources/courses), [assignment groups](https://developerdocs.instructure.com/services/canvas/resources/assignment_groups), [assignments with the current submission](https://developerdocs.instructure.com/services/canvas/resources/assignments), [files](https://developerdocs.instructure.com/services/canvas/resources/files), [modules](https://developerdocs.instructure.com/services/canvas/resources/modules), [announcements](https://developerdocs.instructure.com/services/canvas/resources/announcements) and [calendar events](https://developerdocs.instructure.com/services/canvas/resources/calendar_events). Disabled optional tabs are labeled.

Requests are sequential. [Pagination](https://developerdocs.instructure.com/services/canvas/basics/file.pagination) cannot switch host, endpoint or filters. A sync is bounded to 24 courses, 40 pages per list, 240 attempts, 4 MiB per JSON page, 48 MiB total and two minutes. The reader retries transient failures twice with backoff and honors short [rate-limit delays](https://developerdocs.instructure.com/services/canvas/basics/file.throttling). Longer delays return control to the user. Wait at least 30 seconds between live sync attempts.

There are no Canvas writes, automatic sync jobs, course archives, cloud uploads, AI or MCP connections, messages, reminders, or writes to existing notes, tasks and calendars. The normal Committed app still uses its own sign-in and unrelated services. The Academics module gives them no academic data.

## Optional local commands

Append `-- --inspect` to the companion command, for example `npm run academics:mock -- --inspect`. Pair the page and sync first. The read-only terminal uses the exact same snapshot as the page. It has no network listener of its own, no shell evaluation, no query history, and no API for other programs. Output is visible in terminal scrollback. Use a private terminal and keep results out of AI prompts.

```text
list_courses
get_grades 101
list_assignments 101
get_assignment 101 1001
list_announcements
list_files
upcoming_deadlines 7
search_material Valgrind
help
exit
```

## Verification

`npm run test:academics` runs the synthetic API, projection, grading, calendar, local bridge, file handling and cache tests. Windows additionally runs DPAPI and encrypted SQLite restart tests with isolated synthetic data.

For the browser smoke, use Chrome, Java 21, Firebase CLI, and the local Playwright test dependency. Only the demo project and synthetic identity are used. The test blocks all non-loopback browser requests and stores synthetic screenshots under `.next-ink-test/academics-qa`. Start the emulators in one PowerShell terminal.

```powershell
firebase emulators:start --only auth,firestore --project demo-ink-workspace --config firebase.ink-tests.json
```

In a second terminal, start the actual Next.js app in emulator mode. Keep the existing Committed server on port 3000 separate.

```powershell
$env:NEXT_PUBLIC_FIREBASE_EMULATORS = "1"
$env:NEXT_TEST_DIST_DIR = ".next-ink-test"
$env:NEXT_TELEMETRY_DISABLED = "1"
node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3016
```

With test port 47832 free, run the smoke in a third terminal. The browser smoke uses a separate mock port and leaves the personal service on 47831 alone. If Playwright is missing, install it in the ignored test tools folder with `npm install --prefix .next-ink-test/academics-qa/browser-tools --ignore-scripts --no-audit --no-fund playwright@1.64.1`. The app's lint dependencies already provide axe-core.

```powershell
npm run test:academics:browser
node tests/academics-campus.browser.mjs
```

The second browser check uses eight fictional enrollments, a closed term, denied file lists, shared links, touch and keyboard reordering, announcements and a local PDF import. Run the checks in sequence because they use the same isolated mock port. Stop the test processes with Ctrl+C. No real Canvas account, production Firebase login or deployment is required.
