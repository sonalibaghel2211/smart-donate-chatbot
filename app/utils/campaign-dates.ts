export function parseCampaignDate(
  value: FormDataEntryValue | null,
  isEndDate = false,
): Date | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Campaign dates must use YYYY-MM-DD format.");
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("Enter a valid campaign date.");
  }
  if (isEndDate) date.setUTCHours(23, 59, 59, 999);
  return date;
}

export function campaignDateInputValue(value: Date | null | undefined): string {
  return value?.toISOString().slice(0, 10) ?? "";
}

export function isCampaignDateAvailable(
  startDate: Date | null,
  endDate: Date | null,
  now: Date,
  timeZone = "UTC",
): boolean {
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]));
  const today = `${values.year}-${values.month}-${values.day}`;
  const start = campaignDateInputValue(startDate);
  const end = campaignDateInputValue(endDate);
  return (!start || start <= today) && (!end || end >= today);
}

export function getCalendarDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function getYearMonthInTimeZone(
  date: Date,
  timeZone: string,
): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "numeric",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { year: Number(values.year), month: Number(values.month) };
}

function localMidnightAsUtc(year: number, month: number, timeZone: string): Date {
  const desiredUtc = Date.UTC(year, month - 1, 1);
  let result = new Date(desiredUtc);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(result);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    const renderedAsUtc = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
      Number(values.second),
    );
    result = new Date(result.getTime() + desiredUtc - renderedAsUtc);
  }

  return result;
}

export function getYearRangeInTimeZone(
  year: number,
  timeZone: string,
): { start: Date; end: Date } {
  return {
    start: localMidnightAsUtc(year, 1, timeZone),
    end: localMidnightAsUtc(year + 1, 1, timeZone),
  };
}
