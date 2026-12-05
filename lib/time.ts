const ZONE = "America/New_York";

export function easternOffset(date = new Date()): string {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    timeZoneName: "longOffset",
  })
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName")?.value;

  return name?.match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-05:00";
}

export function easternLabel(date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export function parseDeliverAt(input: string): Date {
  const value = input.trim();
  if (!value) throw new Error("A delivery time is required.");

  const hasZone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  const date = hasZone ? new Date(value) : wallClockInEastern(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("That time is not a valid date.");
  }

  const now = Date.now();
  if (date.getTime() < now - 2 * 60 * 1000) {
    throw new Error("That time is already in the past.");
  }
  if (date.getTime() > now + 30 * 24 * 60 * 60 * 1000) {
    throw new Error("Schedule it within the next 30 days.");
  }
  return date;
}

function wallClockInEastern(local: string): Date {
  const match = local.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!match) return new Date(NaN);

  const [, year, month, day, hour, minute] = match;
  let utc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );

  for (let pass = 0; pass < 2; pass += 1) {
    utc = Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
    ) - offsetMs(new Date(utc));
  }

  return new Date(utc);
}

function offsetMs(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  const clockAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return clockAsUtc - date.getTime();
}
