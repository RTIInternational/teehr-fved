import { parseUtcTime } from '@/shared/utils/dates';

/**
 * The index of the timestep the map shows for the user's chosen time: the latest
 * when none is chosen, else the closest on the chosen UTC day, else the closest
 * overall. -1 when there are no timesteps. Times are naive UTC, sorted ascending.
 */
export const resolveTimestepIndex = (timesteps: string[], selectedTime: string | null) => {
  if (timesteps.length === 0) return -1;
  if (!selectedTime) return timesteps.length - 1;

  const target = parseUtcTime(selectedTime);
  const day = selectedTime.slice(0, 10);
  // A day with data keeps the chosen date even when another day's time is closer
  const hasDay = timesteps.some((t) => t.startsWith(day));

  let closest = -1;
  let closestDiff = Infinity;
  timesteps.forEach((t, i) => {
    if (hasDay && !t.startsWith(day)) return;
    const diff = Math.abs(parseUtcTime(t) - target);
    if (diff < closestDiff) {
      closest = i;
      closestDiff = diff;
    }
  });
  return closest;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;

/**
 * How far one UTC day ("YYYY-MM-DD") is from another, e.g. "3 days earlier" or
 * "16 months later": days under two months, months under two years, then years.
 */
export const describeDayGap = (fromDay: string, toDay: string) => {
  const days = Math.round((parseUtcTime(toDay) - parseUtcTime(fromDay)) / DAY_MS);
  const direction = days < 0 ? 'earlier' : 'later';
  const abs = Math.abs(days);
  const amount =
    abs < 60
      ? plural(abs, 'day')
      : abs < 730
        ? plural(Math.round(abs / 30.44), 'month')
        : plural(Math.round(abs / 365.25), 'year');
  return `${amount} ${direction}`;
};
