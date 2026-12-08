/**
 * Doctor-side cancellations (dashboard Cancel, Availability-page leave) store
 * their reason with this prefix. Such a cancellation keeps the time blocked —
 * like the in-clinic Close — so another patient cannot book it. Only a
 * patient's own cancellation (or an admin's) reopens the time.
 */
export const DOCTOR_CANCELLATION_PREFIX = "Cancelled by doctor:";

export function doctorCancellationReason(reason: string): string {
  return `${DOCTOR_CANCELLATION_PREFIX} ${reason.trim()}`;
}

export function isDoctorCancellation(reason: string | null | undefined): boolean {
  return typeof reason === "string" && reason.startsWith(DOCTOR_CANCELLATION_PREFIX);
}

/** PostgREST `like` pattern matching doctor-side cancellation reasons. */
export const DOCTOR_CANCELLATION_LIKE = `${DOCTOR_CANCELLATION_PREFIX}%`;
