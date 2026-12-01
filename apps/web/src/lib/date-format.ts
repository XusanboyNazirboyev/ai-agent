/**
 * Intl.DateTimeFormat with Uzbek done by hand. Chrome claims "uz" but ships
 * no Uzbek calendar data, so it prints "2026 M12 1" and "Tue" (seen on the
 * billing page, 2026-12-01). Other locales go straight to Intl.
 */
type DateFormat = { format(value: Date | number): string };

const MONTHS_SHORT = [
  'yan',
  'fev',
  'mar',
  'apr',
  'may',
  'iyn',
  'iyl',
  'avg',
  'sen',
  'okt',
  'noy',
  'dek',
];
const MONTHS_LONG = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
];
const WEEKDAYS = ['Yak', 'Dush', 'Sesh', 'Chor', 'Pay', 'Jum', 'Shan'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function dateFormat(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions = {},
): DateFormat {
  if (!locale?.startsWith('uz'))
    return new Intl.DateTimeFormat(locale, options);
  // The calendar fields in the right time zone, read from a locale every engine has.
  const fields = new Intl.DateTimeFormat('en-US', {
    timeZone: options.timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const { dateStyle, timeStyle, month, weekday, year, day, hour } = options;
  return {
    format(value): string {
      const part: Record<string, string> = {};
      for (const p of fields.formatToParts(value)) part[p.type] = p.value;
      const m = Number(part.month) - 1;
      const out: string[] = [];
      if (weekday) out.push(WEEKDAYS[EN_WEEKDAYS.indexOf(part.weekday!)]!);
      if (dateStyle === 'short' || month === 'numeric' || month === '2-digit')
        out.push(
          `${part.day!.padStart(2, '0')}.${String(m + 1).padStart(2, '0')}.${part.year}`,
        );
      else if (dateStyle || month) {
        const name = (
          month === 'long' || dateStyle === 'long' || dateStyle === 'full'
            ? MONTHS_LONG
            : MONTHS_SHORT
        )[m]!;
        const withYear = Boolean(dateStyle) || Boolean(year);
        out.push(
          day || dateStyle
            ? `${Number(part.day)}-${name}${withYear ? `, ${part.year}` : ''}`
            : name,
        );
      } else if (year) out.push(part.year!);
      if (timeStyle || hour) out.push(`${part.hour}:${part.minute}`);
      return out.join(', ');
    },
  };
}
