export const MIAMI_TZ = 'America/New_York';

function miamiParts(d = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: MIAMI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return map;
}

export function miamiYmd(d = new Date()) {
  const p = miamiParts(d);
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDaysYmd(ymd: string, days: number) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function miamiTomorrowYmd(d = new Date()) {
  return addDaysYmd(miamiYmd(d), 1);
}

/** True in the 8:00-8:20pm Miami window so a 15-minute cron does not skip 8pm. */
export function isMiamiEightPmWindow(d = new Date()) {
  const p = miamiParts(d);
  const hour = parseInt(p.hour, 10);
  const minute = parseInt(p.minute, 10);
  return hour === 20 && minute <= 20;
}

export function formatPrettyDate(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}
