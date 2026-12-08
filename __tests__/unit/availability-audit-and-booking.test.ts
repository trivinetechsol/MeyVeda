import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Minimal chainable stand-in for the Supabase query builder. Every call is
// recorded; awaiting the chain resolves to the next queued result.
const calls: { table: string; ops: [string, unknown[]][] }[] = [];
const results: { data: unknown; error: unknown }[] = [];

function chain(table: string) {
  const entry = { table, ops: [] as [string, unknown[]][] };
  calls.push(entry);
  const proxy: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          const result = results.shift() ?? { data: null, error: null };
          return (resolve: (v: unknown) => void) => resolve(result);
        }
        return (...args: unknown[]) => {
          entry.ops.push([prop, args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}

vi.mock("@/shared/db/supabase.server", () => ({
  createClient: () => ({ from: (table: string) => chain(table) }),
}));

import { diffAvailability, diffSettings } from "@/backend/service/availability-audit";
import { releaseIfDoubleBooked } from "@/backend/repo/booking.repo";
import { publicEmailLinkBase } from "@/shared/config/email-links";

const day = (dayOfWeek: number, isActive = true) => ({
  dayOfWeek,
  startTime: "09:00",
  endTime: "17:00",
  breaks: [{ start: "13:00", end: "14:00" }],
  opTimings: [],
  isActive,
});

describe("availability audit diff", () => {
  it("records created, updated and removed days with before/after values", () => {
    const before = { weekly: [day(0), day(1)], dates: [] };
    const after = {
      weekly: [{ ...day(0), endTime: "18:00" }, day(1, false), day(2)],
      dates: [{ date: "2026-12-10", working_start: null, working_end: null, breaks: [], is_holiday: false, is_leave: true }],
    };
    const items = diffAvailability(before, after, ["2026-12-10"]);

    expect(items.find((i) => i.target === "Monday")).toMatchObject({
      action: "updated",
      previous: expect.stringContaining("5:00 PM"),
      updated: expect.stringContaining("6:00 PM"),
    });
    expect(items.find((i) => i.target === "Tuesday")).toMatchObject({ action: "removed", updated: "Off (not available)" });
    expect(items.find((i) => i.target === "Wednesday")).toMatchObject({ action: "created", previous: null });
    expect(items.find((i) => i.scope === "date")).toMatchObject({ action: "removed", updated: "On leave (not available)" });
    // Unchanged days are not logged.
    expect(items.some((i) => i.target === "Thursday")).toBe(false);
  });

  it("logs a cleared date override as removed", () => {
    const before = {
      weekly: [],
      dates: [{ date: "2026-12-10", working_start: "10:00", working_end: "12:00", breaks: [], is_holiday: false, is_leave: false }],
    };
    const items = diffAvailability(before, { weekly: [], dates: [] }, ["2026-12-10"]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ scope: "date", action: "removed", updated: "Follows weekly schedule" });
  });

  it("logs only the settings that changed", () => {
    const items = diffSettings(
      { baseVideoFee: 500, baseClinicFee: 400, slotDurationMin: 20, bufferMin: 0 },
      { baseVideoFee: 600, baseClinicFee: 400, slotDurationMin: 20, bufferMin: 5 },
    );
    expect(items.map((i) => [i.target, i.previous, i.updated])).toEqual([
      ["Video fee", "₹500", "₹600"],
      ["Buffer between slots", "0 min", "5 min"],
    ]);
  });
});

describe("double-booking guard", () => {
  afterEach(() => {
    calls.length = 0;
    results.length = 0;
  });

  const params = {
    appointmentId: "11111111-1111-1111-1111-111111111111",
    practitionerId: "22222222-2222-2222-2222-222222222222",
    date: "2026-12-10",
    time: "10:00",
  };

  it("keeps the booking when it is the only live appointment at that time", async () => {
    results.push({ data: [], error: null });
    await expect(releaseIfDoubleBooked(params)).resolves.toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("removes the booking that lost the race", async () => {
    results.push({ data: [{ id: "other" }], error: null }, { data: null, error: null });
    await expect(releaseIfDoubleBooked(params)).resolves.toBe(true);
    const del = calls[1];
    expect(del.table).toBe("appointments");
    expect(del.ops.map(([op]) => op)).toContain("delete");
    expect(del.ops).toContainEqual(["eq", ["id", params.appointmentId]]);
  });

  it("checks both practitioner columns and ignores cancelled appointments", async () => {
    results.push({ data: [], error: null });
    await releaseIfDoubleBooked(params);
    const ops = calls[0].ops;
    expect(ops).toContainEqual(["or", [`practitioner_id.eq.${params.practitionerId},doctor_profile_id.eq.${params.practitionerId}`]]);
    expect(ops).toContainEqual(["neq", ["status", "cancelled"]]);
    expect(ops).toContainEqual(["neq", ["id", params.appointmentId]]);
  });
});

describe("email links", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  it("drops localhost / http links", () => {
    process.env.APP_BASE_URL = "http://localhost:3000";
    expect(publicEmailLinkBase()).toBeUndefined();
    process.env.APP_BASE_URL = "https://192.168.1.5";
    expect(publicEmailLinkBase()).toBeUndefined();
  });

  it("keeps a public https base", () => {
    process.env.APP_BASE_URL = "https://app.yurcore.com/";
    expect(publicEmailLinkBase()).toBe("https://app.yurcore.com");
  });
});
