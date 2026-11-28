// =============================================================================
// EMP CLOUD — Working Days Calculator (#1048)
// Counts weekdays between two dates, excluding specified holidays.
// =============================================================================

/**
 * Calculate the number of working days between startDate and endDate (inclusive),
 * excluding weekends (Saturday & Sunday) and the provided holiday dates.
 *
 * @param startDate - Start of the range (inclusive)
 * @param endDate   - End of the range (inclusive)
 * @param holidays  - Array of holiday dates (as Date objects or ISO strings)
 * @returns Number of working days
 */
/** Calendar day key: "YYYY-MM-DD" strings as written, Dates by their UTC day. */
function dayKey(value: Date | string): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

export function calculateWorkingDays(
  startDate: Date | string,
  endDate: Date | string,
  holidays: (Date | string)[] = [],
): number {
  // Work on calendar days in UTC so the result never depends on the server's
  // timezone (the old local/UTC mix shifted holidays by a day outside UTC).
  const current = new Date(`${dayKey(startDate)}T00:00:00Z`);
  const end = new Date(`${dayKey(endDate)}T00:00:00Z`);
  if (end < current) return 0;

  const holidaySet = new Set(holidays.map(dayKey));
  let workingDays = 0;
  while (current <= end) {
    const dayOfWeek = current.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dayOfWeek !== 0 && dayOfWeek !== 6 && !holidaySet.has(current.toISOString().slice(0, 10))) {
      workingDays++;
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return workingDays;
}
