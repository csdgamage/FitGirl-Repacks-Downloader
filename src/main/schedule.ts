// Download schedule: only download between two times of day, on chosen days
// (for example when a mobile plan has free data from 12 AM to 7 AM).
// Times are "HH:MM" in the computer's local time. Days: 0 = Sunday ... 6 = Saturday.
// A window that crosses midnight (23:00 to 06:00) belongs to the day it starts on.

const DAY_MIN = 24 * 60;

type ScheduleSettings = Pick<Settings, 'scheduleEnabled' | 'scheduleStart' | 'scheduleEnd' | 'scheduleDays'>;

export function toMinutes(hhmm: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function isOpen(s: ScheduleSettings, date = new Date()): boolean {
  if (!s.scheduleEnabled) return true;
  const start = toMinutes(s.scheduleStart);
  const end = toMinutes(s.scheduleEnd);
  if (start === null || end === null) return true;
  const days = Array.isArray(s.scheduleDays) ? s.scheduleDays : [0, 1, 2, 3, 4, 5, 6];
  const now = date.getHours() * 60 + date.getMinutes();
  const today = date.getDay();
  const yesterday = (today + 6) % 7;

  if (start === end) return days.includes(today); // whole day
  if (start < end) return days.includes(today) && now >= start && now < end;
  if (now >= start) return days.includes(today); // after the start, before midnight
  if (now < end) return days.includes(yesterday); // after midnight, window began yesterday
  return false;
}

// When the window next opens or closes (ms timestamp), or null if it never changes.
export function nextChange(s: ScheduleSettings, from = new Date()): number | null {
  if (!s.scheduleEnabled) return null;
  const open = isOpen(s, from);
  const t = new Date(from);
  t.setSeconds(0, 0);
  for (let i = 0; i < 8 * DAY_MIN; i++) {
    t.setMinutes(t.getMinutes() + 1);
    if (isOpen(s, t) !== open) return t.getTime();
  }
  return null;
}
