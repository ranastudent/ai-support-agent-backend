/** The current day in UTC, in the form that a `date` column uses. */
export function today(): Date {
  return new Date(new Date().toISOString().slice(0, 10));
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export const toDay = (date: Date): string => date.toISOString().slice(0, 10);
