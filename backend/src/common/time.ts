/** Offset (local minus UTC, in ms) of an IANA time zone at a given instant. */
export function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(instant / 1000) * 1000;
}

/** Converts a wall-clock time (`YYYY-MM-DD` + minutes after midnight) in `timeZone` to a UTC Date. */
export function zonedTimeToUtc(day: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const wallClockAsUtc = Date.UTC(y, m - 1, d, 0, minutes);
  let utc = wallClockAsUtc - zoneOffsetMs(wallClockAsUtc, timeZone);
  // Re-check once to settle instants near a DST transition.
  const corrected = wallClockAsUtc - zoneOffsetMs(utc, timeZone);
  if (corrected !== utc) utc = corrected;
  return new Date(utc);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Postgres `time` value ("09:30:00") to minutes after midnight. */
export function pgTimeToMinutes(value: string): number {
  const [h, m] = String(value).split(':').map(Number);
  return h * 60 + m;
}

/** Wall-clock time ("HH:MM", 24 h) of an instant in `timeZone`. */
export function localTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant);
}

/** Calendar date ("YYYY-MM-DD") of an instant in `timeZone`. */
export function localDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}
