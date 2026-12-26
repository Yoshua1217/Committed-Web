"use client";

import BucketsPage from "@/app/dashboard/buckets/page";
import GoalsPage from "@/app/dashboard/goals/page";

export default function OverviewPage() {
  return (
    <div className="overview-page" style={{ padding: 32, maxWidth: 1040 }}>
      <h1 style={{ fontSize: 28, fontWeight: 700, color: "var(--primary)", margin: "0 0 28px" }}>
        Goals &amp; Buckets
      </h1>

      <section aria-labelledby="goals-heading" style={{ marginBottom: 40 }}>
        <GoalsPage embedded />
      </section>

      <details>
        <summary style={{ cursor: "pointer", fontWeight: 700, paddingBlock: 12 }}>Manage buckets</summary>
        <BucketsPage embedded />
      </details>
    </div>
  );
}
