"use client";
import { ChallengeCard } from "./reading-card";
import Link from "next/link";
import { useMemo, useState } from "react";
import { isActiveChallenge, schedule, type Journal } from "@/lib/bible";

import { ReadingDialog } from "./bible-log";
import MaterialIcon from "./material-icon";
import styles from "@/app/dashboard/home.module.css";

export default function HomeBible({
  journal,
  today,
  uid,
}: {
  journal: Journal;
  today: string;
  uid: string;
}) {
  const [selection, setSelection] = useState<{
    book: number;
    chapters: number[];
  } | null>(null);
  const runs = useMemo(
    () =>
      journal.challenges
        .filter((p) => !p.until)
        .map((p) => schedule(p, journal, today))
        .filter((r) => isActiveChallenge(r, today))
        .sort((a, b) => a.projected.localeCompare(b.projected)),
    [journal, today]
  );
  if (!runs.length) return null;
  return (
    <section className={styles.section} aria-label="Bible challenges">
      <div className={styles.sectionHeader}>
        <h2>Bible challenges</h2>
        <Link className={styles.link} href="/dashboard/bible">
          Open Bible
          <MaterialIcon name="chevron_right" size={16} />
        </Link>
      </div>
      <div className={styles.readingGrid}>
        {runs.map((run) => (
          <ChallengeCard
            key={run.plan.id}
            run={run}
            today={today}
            log={setSelection}
          />
        ))}
      </div>
      {selection && (
        <ReadingDialog
          uid={uid}
          today={today}
          journal={journal}
          initial={selection.book}
          selected={selection.chapters}
          close={() => setSelection(null)}
        />
      )}
    </section>
  );
}
