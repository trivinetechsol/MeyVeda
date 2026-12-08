import "server-only";

import type { NextRequest } from "next/server";
import { AvailabilityRepository, type PractitionerSettingsInput } from "../repo/availability.repo";
import { writeAuditLog } from "@/shared/security/audit-log";
import { getRequestIp, getRequestUserAgent } from "@/shared/security/request-meta";
import {
  formatTime12,
  WEEKDAY_LABELS,
  type DateOverride,
  type TimeRange,
  type WeeklyDay,
} from "@/shared/availability/schedule";
import type { AuthUser } from "@/shared/auth/auth.types";

/**
 * Audit trail for doctor availability.
 *
 * Every create / update / remove of a doctor's availability (weekly hours,
 * date overrides and leave, booking switch, slot & fee settings) writes one
 * row to the append-only `audit_logs` table with the doctor, the action and
 * the value before and after the change. Rows are only ever inserted, never
 * updated or deleted by the app; the database rejects UPDATE/DELETE on that
 * table (migration 20261207000000_audit_logs_append_only.sql).
 */

export type AvailabilityChangeAction = "created" | "updated" | "removed";

export type AvailabilityChangeItem = {
  scope: "weekly" | "date" | "bookings" | "settings";
  /** What was changed, e.g. "Monday", "Wed, 10 Dec 2026", "Slot duration". */
  target: string;
  action: AvailabilityChangeAction;
  previous: string | null;
  updated: string | null;
};

export type AvailabilitySnapshot = {
  weekly: WeeklyDay[];
  dates: DateOverride[];
};

function ranges(list: TimeRange[] | undefined): string {
  return (list ?? [])
    .filter((r) => r?.start && r?.end)
    .map((r) => `${formatTime12(r.start)}–${formatTime12(r.end)}`)
    .join(", ");
}

function describeHours(start: string | null, end: string | null, breaks: TimeRange[] | undefined, op: TimeRange[] | undefined): string {
  const parts = [`${formatTime12(start)} – ${formatTime12(end)}`];
  const b = ranges(breaks);
  if (b) parts.push(`breaks ${b}`);
  const o = ranges(op);
  if (o) parts.push(`OP ${o}`);
  return parts.join(" · ");
}

function describeWeekly(day: WeeklyDay | undefined): string | null {
  if (!day) return null;
  if (!day.isActive) return "Off (not available)";
  return describeHours(day.startTime, day.endTime, day.breaks, day.opTimings);
}

function describeDate(override: DateOverride | undefined): string | null {
  if (!override) return null;
  if (override.is_leave) return "On leave (not available)";
  if (override.is_holiday) return "Holiday (not available)";
  return describeHours(override.working_start, override.working_end, override.breaks, override.op_timings);
}

function isUnavailable(text: string | null): boolean {
  return text !== null && text.includes("not available");
}

function displayDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function itemAction(previous: string | null, updated: string | null): AvailabilityChangeAction {
  // Taking leave / turning a day off removes availability, even if that date had no override before.
  if (updated === null || isUnavailable(updated)) return isUnavailable(previous) ? "updated" : "removed";
  if (previous === null || isUnavailable(previous)) return "created";
  return "updated";
}

/** Reads the doctor's weekly hours plus the overrides for `dates`, for a before/after comparison. */
export async function captureAvailability(practitionerId: string, dates: string[]): Promise<AvailabilitySnapshot> {
  const sorted = [...new Set(dates.filter(Boolean))].sort();
  const start = sorted[0] ?? "1970-01-01";
  const end = sorted[sorted.length - 1] ?? "1970-01-01";
  const { weekly, overrides } = await AvailabilityRepository.loadScheduleInputs(practitionerId, start, end);
  return {
    weekly: [...weekly].sort((a, b) => a.dayOfWeek - b.dayOfWeek),
    dates: sorted.map((d) => overrides.get(d)).filter((o): o is DateOverride => Boolean(o)),
  };
}

/** Field-level differences between two snapshots; unchanged days/dates are left out. */
export function diffAvailability(
  before: AvailabilitySnapshot,
  after: AvailabilitySnapshot,
  dates: string[],
): AvailabilityChangeItem[] {
  const items: AvailabilityChangeItem[] = [];

  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek++) {
    const previous = describeWeekly(before.weekly.find((d) => d.dayOfWeek === dayOfWeek));
    const updated = describeWeekly(after.weekly.find((d) => d.dayOfWeek === dayOfWeek));
    if (previous === updated) continue;
    items.push({ scope: "weekly", target: WEEKDAY_LABELS[dayOfWeek], action: itemAction(previous, updated), previous, updated });
  }

  for (const date of [...new Set(dates)].sort()) {
    const previous = describeDate(before.dates.find((d) => d.date === date));
    const updated = describeDate(after.dates.find((d) => d.date === date));
    if (previous === updated) continue;
    // A removed override means the date follows the weekly schedule again.
    items.push({
      scope: "date",
      target: displayDate(date),
      action: updated === null ? "removed" : itemAction(previous, updated),
      previous,
      updated: updated ?? "Follows weekly schedule",
    });
  }

  return items;
}

function overallAction(items: AvailabilityChangeItem[], firstSetup: boolean): AvailabilityChangeAction {
  if (firstSetup) return "created";
  if (items.length > 0 && items.every((i) => i.action === "created")) return "created";
  if (items.length > 0 && items.every((i) => i.action === "removed")) return "removed";
  return "updated";
}

const ACTION_NAME: Record<AvailabilityChangeAction, string> = {
  created: "create_availability",
  updated: "update_availability",
  removed: "remove_availability",
};

function describeSettings(s: PractitionerSettingsInput | null): Record<string, string> {
  if (!s) return {};
  return {
    "Video fee": `₹${s.baseVideoFee}`,
    "Clinic fee": `₹${s.baseClinicFee}`,
    "Slot duration": `${s.slotDurationMin} min`,
    "Buffer between slots": `${s.bufferMin} min`,
  };
}

export function diffSettings(
  before: PractitionerSettingsInput | null,
  after: PractitionerSettingsInput | null,
): AvailabilityChangeItem[] {
  const prev = describeSettings(before);
  const next = describeSettings(after);
  return Object.keys({ ...prev, ...next })
    .filter((key) => prev[key] !== next[key])
    .map((key) => ({
      scope: "settings" as const,
      target: key,
      action: prev[key] === undefined ? ("created" as const) : ("updated" as const),
      previous: prev[key] ?? null,
      updated: next[key] ?? null,
    }));
}

/**
 * Writes one availability audit row. Awaited (not deferred) so the record is
 * stored as part of the request that made the change. Never throws: an audit
 * failure is logged and must not undo a change the doctor already saved.
 */
export async function recordAvailabilityAudit(
  req: NextRequest,
  authUser: AuthUser,
  input: {
    practitionerId: string;
    items: AvailabilityChangeItem[];
    firstSetup?: boolean;
    /** Overrides the action derived from `items` (e.g. the bookings switch). */
    action?: string;
    changeType?: AvailabilityChangeAction;
    extra?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    if (input.items.length === 0 && !input.action) return;
    const changeType = input.changeType ?? overallAction(input.items, Boolean(input.firstSetup));
    const doctor = await AvailabilityRepository.getPractitionerContact(input.practitionerId);

    await writeAuditLog({
      userId: authUser.id,
      role: authUser.role,
      action: input.action ?? ACTION_NAME[changeType],
      module: "availability",
      recordId: input.practitionerId,
      ipAddress: getRequestIp(req),
      userAgent: getRequestUserAgent(req),
      metadata: {
        doctorId: input.practitionerId,
        doctorName: doctor.name,
        changeType,
        // An approved assistant can manage the doctor's calendar.
        actedOnBehalf: authUser.role === "assistant",
        changes: input.items,
        ...(input.extra ?? {}),
      },
    });
  } catch (error) {
    console.error("[AvailabilityAudit] Failed to record availability change:", error);
  }
}
