import dayjs from 'dayjs';

/** Local calendar days between two times, so that the number agrees with the dates. */
export const calendarDaysBetween = (from: number, to: number): number =>
  dayjs(to).startOf('day').diff(dayjs(from).startOf('day'), 'day');
