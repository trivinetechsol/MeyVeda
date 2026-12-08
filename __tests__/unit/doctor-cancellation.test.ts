import { describe, it, expect } from "vitest";
import {
  doctorCancellationReason,
  isDoctorCancellation,
  DOCTOR_CANCELLATION_LIKE,
} from "@/shared/appointments/doctor-cancellation";

describe("doctor cancellation marker", () => {
  it("prefixes and recognises doctor-side reasons", () => {
    const reason = doctorCancellationReason("  Emergency ");
    expect(reason).toBe("Cancelled by doctor: Emergency");
    expect(isDoctorCancellation(reason)).toBe(true);
  });

  it("treats patient, admin and system cancellations as reopening the slot", () => {
    expect(isDoctorCancellation("Change of plans")).toBe(false);
    expect(isDoctorCancellation("Slot was booked by another patient at the same time")).toBe(false);
    expect(isDoctorCancellation(null)).toBe(false);
    expect(isDoctorCancellation(undefined)).toBe(false);
  });

  it("builds a LIKE pattern matching the stored prefix", () => {
    expect(DOCTOR_CANCELLATION_LIKE).toBe("Cancelled by doctor:%");
  });
});
