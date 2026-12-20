const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });
const UNITS = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1],
] as const;

export const format = {
  timeAgo(iso: string, now: number) {
    const seconds = Math.round((new Date(iso).getTime() - now) / 1_000);
    const [unit, size] = UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? UNITS[3];
    return relative.format(Math.round(seconds / size), unit);
  },

  dateTime(iso: string) {
    return new Date(iso).toLocaleString();
  },

  shortId(id: string) {
    return id.slice(0, 8);
  },
};
