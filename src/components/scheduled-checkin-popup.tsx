"use client";

import { useState } from "react";
import MaterialIcon from "@/components/material-icon";
import { localDateString } from "@/lib/habit-history";
import { ScheduledCheckIn } from "@/lib/types";

type Decision = "completed" | "missed";

export default function ScheduledCheckInPopup({
  checkIns,
  onResolve,
  onLater,
}: {
  checkIns: ScheduledCheckIn[];
  onLater: () => void;
  onResolve: (checkIn: ScheduledCheckIn, decision: Decision) => Promise<void>;
}) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const allAnswered = checkIns.every((checkIn) => decisions[checkIn.id]);

  async function saveAnswers() {
    if (!allAnswered || saving) return;
    setSaving(true);
    setError("");
    try {
      for (const checkIn of checkIns)
        await onResolve(checkIn, decisions[checkIn.id]);
    } catch (resolveError) {
      console.error("Failed to resolve scheduled check-in:", resolveError);
      setError("Couldn’t save your check-in. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onLater();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 400,
        display: "grid",
        placeItems: "center",
        padding: 20,
        background: "rgba(0, 0, 0, 0.64)",
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="scheduled-checkin-title"
        style={{
          width: "min(520px, 100%)",
          maxHeight: "min(680px, calc(100dvh - 40px))",
          overflowY: "auto",
          padding: 22,
          border: "1px solid var(--border)",
          borderRadius: 23,
          background: "var(--surface)",
          boxShadow: "0 26px 80px rgba(0, 0, 0, 0.42)",
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            display: "grid",
            placeItems: "center",
            marginBottom: 14,
            borderRadius: 14,
            background: "#41e987",
            color: "#073019",
          }}
        >
          <MaterialIcon name="checklist" size={25} />
        </div>
        <p
          style={{
            margin: "0 0 5px",
            color: "#2e9a5b",
            fontSize: 11,
            fontWeight: 850,
            letterSpacing: "0.09em",
            textTransform: "uppercase",
          }}
        >
          Your check-in
        </p>
        <h2
          id="scheduled-checkin-title"
          style={{
            margin: "0 0 7px",
            color: "var(--primary)",
            fontSize: 23,
            fontWeight: 850,
          }}
        >
          Did you do these?
        </h2>
        <p
          style={{
            margin: "0 0 19px",
            color: "var(--secondary)",
            fontSize: 14,
            lineHeight: 1.5,
          }}
        >
          Confirm what you completed, or mark it missed. You can schedule it
          again whenever you&apos;re ready.
        </p>
        {checkIns.some((item) => item.scheduledForDate < localDateString()) && (
          <p style={{ color: "var(--secondary)", fontSize: 13 }}>
            Confirming a past habit updates its history for the date shown.
          </p>
        )}
        <div className="flex flex-col" style={{ gap: 10 }}>
          {checkIns.map((checkIn) => {
            const decision = decisions[checkIn.id];
            const isStretch = checkIn.sourceType === "stretch_routine";
            return (
              <article
                key={checkIn.id}
                style={{
                  padding: "14px",
                  border:
                    decision === "completed"
                      ? "1px solid #2e9a5b"
                      : decision === "missed"
                      ? "1px solid #d9534f77"
                      : "1px solid var(--border)",
                  borderRadius: 16,
                  background:
                    decision === "completed"
                      ? "#2e9a5b10"
                      : decision === "missed"
                      ? "#d9534f0c"
                      : "var(--background)",
                }}
              >
                <div className="flex items-center" style={{ gap: 11 }}>
                  <span
                    style={{
                      width: 37,
                      height: 37,
                      display: "grid",
                      placeItems: "center",
                      flexShrink: 0,
                      borderRadius: 12,
                      background: "var(--surface-variant)",
                      color: isStretch ? "#2e9a5b" : "var(--secondary)",
                    }}
                  >
                    <MaterialIcon
                      name={isStretch ? "self_improvement" : "task_alt"}
                      size={21}
                    />
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong
                      style={{
                        display: "block",
                        overflow: "hidden",
                        color: "var(--primary)",
                        fontSize: 15,
                        fontWeight: 800,
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {checkIn.sourceNameSnapshot}
                    </strong>
                    <small style={{ color: "var(--secondary)", fontSize: 12 }}>
                      {isStretch ? "Stretching routine" : "Habit"} ·{" "}
                      {new Date(
                        checkIn.scheduledForDate + "T12:00:00"
                      ).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </small>
                  </div>
                </div>
                <div className="flex" style={{ gap: 8, marginTop: 13 }}>
                  <button
                    type="button"
                    onClick={() =>
                      setDecisions((current) => ({
                        ...current,
                        [checkIn.id]: "completed",
                      }))
                    }
                    style={{
                      flex: 1,
                      padding: "10px 9px",
                      border:
                        decision === "completed"
                          ? "1px solid #2e9a5b"
                          : "1px solid var(--border)",
                      borderRadius: 10,
                      background:
                        decision === "completed" ? "#2e9a5b" : "var(--surface)",
                      color:
                        decision === "completed" ? "white" : "var(--primary)",
                      fontSize: 13,
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    <span
                      className="flex items-center justify-center"
                      style={{ gap: 5 }}
                    >
                      <MaterialIcon name="check" size={17} />
                      Completed
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDecisions((current) => ({
                        ...current,
                        [checkIn.id]: "missed",
                      }))
                    }
                    style={{
                      flex: 1,
                      padding: "10px 9px",
                      border:
                        decision === "missed"
                          ? "1px solid #d9534f"
                          : "1px solid var(--border)",
                      borderRadius: 10,
                      background:
                        decision === "missed" ? "#d9534f" : "var(--surface)",
                      color: decision === "missed" ? "white" : "var(--primary)",
                      fontSize: 13,
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    <span
                      className="flex items-center justify-center"
                      style={{ gap: 5 }}
                    >
                      <MaterialIcon name="close" size={17} />
                      Missed
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        {error && (
          <p
            role="alert"
            style={{ margin: "13px 0 0", color: "#d9534f", fontSize: 13 }}
          >
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={!allAnswered || saving}
          onClick={() => void saveAnswers()}
          style={{
            width: "100%",
            minHeight: 52,
            marginTop: 18,
            border: "none",
            borderRadius: 14,
            background: "var(--primary)",
            color: "var(--background)",
            fontSize: 15,
            fontWeight: 850,
            cursor: allAnswered && !saving ? "pointer" : "not-allowed",
            opacity: allAnswered && !saving ? 1 : 0.4,
          }}
        >
          {saving ? "Saving…" : "Save check-in"}
        </button>
        <button type="button" disabled={saving} onClick={onLater}
          style={{ width: "100%", padding: 12, color: "var(--secondary)", cursor: "pointer" }}>
          Ask again in 15 minutes
        </button>
      </section>
    </div>
  );
}
