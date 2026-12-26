"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { useAuth } from "@/lib/auth-context";
import {
  subscribeToHabits,
  subscribeToCompletionsForDate,
  todayString,
} from "@/lib/habits-service";
import { subscribeToTasks } from "@/lib/tasks-service";
import ScheduledCheckInPopup from "@/components/scheduled-checkin-popup";
import {
  resolveScheduledCheckIn,
  subscribeToScheduledCheckIns,
} from "@/lib/scheduled-checkins-service";
import { buildReminderPlan, reminderDueAt } from "@/lib/reminder-plan";
import {
  isAndroidReminders,
  ReminderNotifications,
  type ReminderStatus,
} from "@/lib/reminder-notifications";
import type {
  Habit,
  HabitCompletion,
  ScheduledCheckIn,
  Task,
} from "@/lib/types";

// One queue spans effect lifetimes so an old account can never overwrite a newer one.
let queue = Promise.resolve();

function destination(kind: string) {
  return kind === "checkin"
    ? "/dashboard"
    : kind === "habit"
    ? "/dashboard/habits"
    : "/dashboard/tasks";
}

export function BrowserReminderSetting({ userId }: { userId: string }) {
  const [permission, setPermission] = useState<NotificationPermission>();
  const [enabled, setEnabled] = useState(false);
  const key = "browser-reminders:" + userId;
  useEffect(() => {
    if (isAndroidReminders() || !("Notification" in window)) return;
    const refresh = () => {
      setPermission(Notification.permission);
      setEnabled(
        Notification.permission === "granted" &&
          localStorage.getItem(key) === "on"
      );
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [key]);
  if (!permission) return null;
  async function toggle() {
    const result = enabled ? Notification.permission : await Notification.requestPermission();
    setPermission(result);
    const next = !enabled && result === "granted";
    localStorage.setItem(key, next ? "on" : "off");
    setEnabled(next);
    window.dispatchEvent(new Event("reminder-settings"));
  }
  return (
    <section
      style={{
        marginBottom: 24,
        padding: 20,
        borderRadius: 16,
        background: "var(--surface)",
        border: "1px solid var(--border)",
      }}
    >
      <label className="flex items-center justify-between gap-3 font-semibold">
        Browser reminders
        <input
          type="checkbox"
          disabled={permission === "denied"}
          checked={enabled}
          onChange={() => void toggle()}
        />
      </label>
      <p style={{ color: "var(--secondary)", fontSize: 13, marginTop: 6 }}>
        {permission === "denied"
          ? "Allow notifications in your browser’s site settings to turn on reminders."
          : "Get habit, task and check-in alerts while this tab is open."}
      </p>
    </section>
  );
}

export default function Reminders() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [deferred, setDeferred] = useState<string[]>([]);
  useEffect(() => {
    if (!deferred.length) return;
    const timer = window.setTimeout(() => setDeferred([]), 15 * 60_000);
    return () => window.clearTimeout(timer);
  }, [deferred]);
  const [due, setDue] = useState<ScheduledCheckIn[]>([]);
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [hasReminders, setHasReminders] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const changed = () => setRetry((value) => value + 1);
    window.addEventListener("reminder-settings", changed);
    return () => window.removeEventListener("reminder-settings", changed);
  }, []);

  useEffect(() => {
    if (loading) return;
    const android = isAndroidReminders();
    let checkIns: ScheduledCheckIn[] | null = null;
    let wake: number;
    const updateDue = () => {
      window.clearTimeout(wake);
      const now = Date.now();
      const pending =
        checkIns?.filter((item) => item.status === "pending") ?? [];
      const ready = pending.filter((item) => item.dueAt <= now);
      setDue((previous) => previous.length === ready.length && previous.every((item, i) => item === ready[i]) ? previous : ready);
      const next = pending.find((item) => item.dueAt > now);
      if (next)
        wake = window.setTimeout(
          updateDue,
          Math.min(next.dueAt - now, 86400000)
        );
    };
    let active = true;
    let habits: Habit[] | null = null;
    let tasks: Task[] | null = null;
    let completions: HabitCompletion[] | null = null;
    let asked = false;
    let sourceFailed = false;
    let lastPlan = "";
    const userId = user?.uid ?? "";
    const enqueue = (work: () => Promise<void>) => {
      queue = queue
        .then(async () => {
          if (active) await work();
        })
        .catch((cause) => {
          console.error("Could not synchronize reminders:", cause);
          if (active) setError(true);
        });
    };
    const refresh = () =>
      enqueue(async () => {
        if (!habits || !tasks || !completions || !checkIns) return;
        const plan = buildReminderPlan(habits, tasks, completions, checkIns);
        if (!android) {
          if (
            !("Notification" in window) ||
            Notification.permission !== "granted" ||
            localStorage.getItem("browser-reminders:" + userId) !== "on"
          )
            return;
          const now = Date.now();
          for (const rule of plan) {
            const at = reminderDueAt(rule, todayString());
            if (at === null || !Number.isFinite(at) || at > now || now - at >= 300_000) continue;
            const key = `alert:${userId}:${rule.key}`;
            if (localStorage.getItem(key) === String(at)) continue;
            const alert = new Notification(rule.title, {
              tag: key,
              body:
                rule.kind === "checkin"
                  ? "Did you complete this?"
                  : rule.kind === "habit"
                  ? "Time for your habit"
                  : "Task reminder",
            });
            alert.onclick = () => {
              window.focus();
              if (active) router.push(destination(rule.kind));
              alert.close();
            };
            localStorage.setItem(key, String(at));
          }
          return;
        }
        setHasReminders(plan.length > 0);
        // Persist first, even when permission is blocked, so settings can restore alarms.
        const serialized = JSON.stringify(plan);
        if (lastPlan !== serialized) {
          await ReminderNotifications.sync({ userId, reminders: plan });
          lastPlan = serialized;
        }
        if (plan.length && !asked) {
          asked = true;
          const permission = await LocalNotifications.checkPermissions();
          if (
            permission.display === "prompt" ||
            permission.display === "prompt-with-rationale"
          ) {
            await LocalNotifications.requestPermissions();
          }
        }
        const nextStatus = await ReminderNotifications.status();
        if (active) {
          setStatus(nextStatus);
          if (!sourceFailed) setError(false);
        }
      });
    enqueue(async () => {
      if (android) await ReminderNotifications.setOwner({ userId });
      if (active) {
        setHasReminders(false);
        setStatus(null);
        setError(false);
      }
    });
    if (!userId)
      return () => {
        active = false;
      };
    const failed = () => {
      sourceFailed = true;
      if (active) setError(true);
    };
    const stopCheckIns = subscribeToScheduledCheckIns(
      userId,
      (items) => {
        checkIns = items;
        updateDue();
        refresh();
      },
      failed
    );
    if (
      !android &&
      localStorage.getItem("browser-reminders:" + userId) !== "on"
    ) {
      document.addEventListener("visibilitychange", updateDue);
      window.addEventListener("focus", updateDue);
      return () => {
        active = false;
        window.clearTimeout(wake);
        stopCheckIns();
        document.removeEventListener("visibilitychange", updateDue);
        window.removeEventListener("focus", updateDue);
      };
    }
    const stopHabits = subscribeToHabits(
      userId,
      (items) => {
        habits = items;
        refresh();
      },
      { onError: failed, keepPreviousOnError: true }
    );
    const stopTasks = subscribeToTasks(
      userId,
      (items) => {
        tasks = items;
        refresh();
      },
      false,
      failed
    );
    let date = todayString();
    const loadCompletions = () =>
      subscribeToCompletionsForDate(
        userId,
        date,
        (items) => {
          completions = items;
          refresh();
        },
        failed
      );
    let stopCompletions = loadCompletions();
    const resume = () => {
      if (document.visibilityState !== "hidden") updateDue();
      if (android && document.visibilityState === "hidden") return;
      if (date !== todayString()) {
        date = todayString();
        completions = null;
        stopCompletions();
        stopCompletions = loadCompletions();
      }
      refresh();
    };
    const timer = window.setInterval(resume, android ? 60_000 : 15_000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    const listener =
      android &&
      ReminderNotifications.addListener("opened", (data) => {
        if (active && data.userId === userId)
          router.push(destination(data.kind));
      });
    return () => {
      active = false;
      window.clearTimeout(wake);
      stopCheckIns();
      stopHabits();
      stopTasks();
      stopCompletions();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      if (listener)
        void listener.then((handle) => handle.remove()).catch(console.error);
    };
  }, [user?.uid, loading, router, retry]);

  const pending = due.filter((item) => item.userId === user?.uid && !deferred.includes(item.id));
  if (pending.length)
    return (
      <ScheduledCheckInPopup
        checkIns={pending}
        onLater={() => setDeferred(pending.map((item) => item.id))}
        onResolve={resolveScheduledCheckIn}
      />
    );
  if (
    !user ||
    (!error && (!hasReminders || !status || (status.enabled && status.exact)))
  )
    return null;
  const fix = async () => {
    try {
      if (error) {
        setRetry((value) => value + 1);
        return;
      }
      await ReminderNotifications.openSettings({
        exact: status?.enabled ?? false,
      });
    } catch {
      setError(true);
    }
  };
  return (
    <div
      role="status"
      style={{
        position: "fixed",
        bottom: "calc(80px + env(safe-area-inset-bottom))",
        left: 16,
        right: 16,
        zIndex: 100,
        padding: 14,
        borderRadius: 12,
        background: "var(--surface)",
        border: "1px solid var(--border)",
        boxShadow: "0 4px 24px #0004",
        fontSize: 13,
      }}
    >
      {error
        ? "Reminders could not be updated."
        : !status?.enabled
        ? "Notifications are blocked in Android settings."
        : "Allow Alarms & reminders in Android settings to receive reminders on time."}
      <button
        onClick={() => void fix()}
        style={{ marginLeft: 12, color: "var(--primary)", fontWeight: 700 }}
      >
        {error ? "Retry" : "Open settings"}
      </button>
    </div>
  );
}
