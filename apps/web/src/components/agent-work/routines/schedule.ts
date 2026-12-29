export type Frequency = "daily" | "weekdays" | "weekly" | "custom";

export type Schedule = {
  frequency: Frequency;
  hours: number[];
  minute: number;
  cronWeekday: number;
  cron: string;
};

export const weekdayNames = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const pad = (value: number) => String(value).padStart(2, "0");

const fieldNumber = (field: string, max: number) =>
  /^\d{1,2}$/.test(field) && Number(field) <= max ? Number(field) : undefined;

export function parseSchedule(cron: string): Schedule {
  const fields = cron.trim().split(/\s+/);
  const custom: Schedule = {
    frequency: "custom",
    hours: [9],
    minute: 0,
    cronWeekday: 1,
    cron: cron.trim(),
  };
  if (fields.length !== 5) return custom;
  const [minuteField = "", hourField = "", dayOfMonth = "", month = "", dayOfWeek = ""] = fields;
  const minute = fieldNumber(minuteField, 59);
  const hours = hourField.split(",").map((value) => fieldNumber(value, 23));
  if (minute === undefined || dayOfMonth !== "*" || month !== "*") return custom;
  if (!hours.every((hour) => hour !== undefined) || new Set(hours).size !== hours.length)
    return custom;
  const base = { ...custom, hours, minute };
  if (dayOfWeek === "*") return { ...base, frequency: "daily" };
  if (dayOfWeek === "1-5") return { ...base, frequency: "weekdays" };
  const cronWeekday = /^[0-7]$/.test(dayOfWeek) ? Number(dayOfWeek) % 7 : undefined;
  if (cronWeekday !== undefined) return { ...base, frequency: "weekly", cronWeekday };
  return custom;
}

export function scheduleCron(schedule: Schedule) {
  if (schedule.frequency === "custom") return schedule.cron.trim();
  const time = `${schedule.minute} ${schedule.hours.join(",")}`;
  if (schedule.frequency === "daily") return `${time} * * *`;
  if (schedule.frequency === "weekdays") return `${time} * * 1-5`;
  return `${time} * * ${schedule.cronWeekday}`;
}

function formatClock(time: string) {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 || 12}:${pad(minute)} ${suffix}`;
}

export function clockValue(hour: number, minute: number) {
  return `${pad(hour)}:${pad(minute)}`;
}

export function timeOptions(current: string, hours: number[] = []) {
  if (hours.length > 1) {
    const minute = Number(current.slice(3));
    return Array.from({ length: 24 }, (_, hour) => hour)
      .filter((hour) => !hours.includes(hour) || clockValue(hour, minute) === current)
      .map((hour) => {
        const value = clockValue(hour, minute);
        return { value, label: formatClock(value) };
      });
  }
  const times = Array.from({ length: 96 }, (_, index) => {
    const minutes = index * 15;
    return clockValue(Math.floor(minutes / 60), minutes % 60);
  });
  const all = times.includes(current) ? times : [...times, current].sort();
  return all.map((value) => ({ value, label: formatClock(value) }));
}

const list = new Intl.ListFormat("en-GB");

export function describeSchedule(cron: string, mode: "short" | "full" = "full") {
  const hourly = /^0 \*\/(1|2|3|4|6|8|12) \* \* \*$/.exec(cron.trim());
  if (hourly) return hourly[1] === "1" ? "Every hour" : `Every ${hourly[1]} hours`;
  const minutes = /^\*\/(2|3|4|5|6|10|12|15|20|30) \* \* \* \*$/.exec(cron.trim());
  if (minutes) return `Every ${minutes[1]} minutes`;
  const days = /^([0-5]?\d) ([01]?\d|2[0-3]) \* \* ([0-7](?:,[0-7])+)$/.exec(cron.trim());
  if (days) {
    const names = days[3]!.split(",").map((day) => weekdayNames[Number(day) % 7]!.slice(0, 3));
    return `${list.format(names)} at ${formatClock(`${days[2]}:${days[1]}`)}`;
  }
  const schedule = parseSchedule(cron);
  const times = schedule.hours
    .toSorted((a, b) => a - b)
    .map((hour) => formatClock(`${hour}:${schedule.minute}`));
  const at = list.format(times);
  const compact = mode === "short" && times.length > 1;
  switch (schedule.frequency) {
    case "daily":
      return compact ? `${times.length} times a day` : `Every day at ${at}`;
    case "weekdays":
      return compact ? `${times.length} times each weekday` : `Weekdays at ${at}`;
    case "weekly":
      return compact
        ? `${times.length} times each ${weekdayNames[schedule.cronWeekday]}`
        : `Every ${weekdayNames[schedule.cronWeekday]} at ${at}`;
    case "custom":
      return mode === "short" ? "Custom schedule" : `Custom schedule (${schedule.cron})`;
  }
}

export function timeZones(current: string) {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes(current) ? zones : [current, ...zones];
}
