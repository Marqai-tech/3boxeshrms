/**
 * Attendance sync stub — the leave route dynamically imports this module.
 * If attendance sync is not needed, this is a safe no-op.
 * The real implementation can be added later without changing the import path.
 */

export async function syncAttendanceForLeave(..._args: unknown[]): Promise<void> {
  // No-op stub — attendance sync is handled by the cron jobs
  return;
}
