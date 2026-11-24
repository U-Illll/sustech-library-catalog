import type { LeaveCourse } from "./client.js";

export interface AffectedCourse {
  KCMC: string;
  KCRQ: string;
  RKLS: string;
  jx0404id: string;
  KCSJ: string;
  KKZCMX: string;
}

interface DateParts {
  y: number;
  m: number;
  d: number;
}

/**
 * Calendar overrides hardcoded in the qjgl front-end for the 2026 academic year.
 * Each entry remaps one "probe" date to a display date (`loadDateStr`) while comparing against
 * `editDateStr`; `xweek` widens the scan window. The upstream front-end maintains an equivalent
 * table per year, so this list must be refreshed for later academic years.
 */
interface CalendarOverride {
  probe: DateParts;
  xweek: number;
  editDateStr: string;
  loadDateStr: string;
}

const CALENDAR_OVERRIDES_2026: readonly CalendarOverride[] = [
  { probe: { y: 2026, m: 2, d: 28 }, xweek: 0, editDateStr: "2026/02/23", loadDateStr: "2026/2/28" },
  { probe: { y: 2026, m: 5, d: 9 }, xweek: 0, editDateStr: "2026/05/05", loadDateStr: "2026/5/9" },
  { probe: { y: 2026, m: 9, d: 20 }, xweek: 1, editDateStr: "2026/09/25", loadDateStr: "2026/9/20" },
  { probe: { y: 2026, m: 10, d: 10 }, xweek: 0, editDateStr: "2026/10/07", loadDateStr: "2026/10/10" },
] as const;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function parseIsoDate(value: string): DateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) throw new Error(`Invalid ISO date: ${value}`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function utcDays(parts: DateParts): number {
  return Math.floor(Date.UTC(parts.y, parts.m - 1, parts.d) / 86_400_000);
}

function addDays(parts: DateParts, days: number): DateParts {
  const shifted = new Date((utcDays(parts) + days) * 86_400_000);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() + 1, d: shifted.getUTCDate() };
}

/** Mirrors the front-end `addDate` helper: month/day are NOT zero-padded. */
function formatAddDate(parts: DateParts): string {
  return `${parts.y}/${parts.m}/${parts.d}`;
}

/** Mirrors the front-end `formatDateOnly` helper: month/day ARE zero-padded. */
function formatDateOnly(parts: DateParts): string {
  return `${parts.y}/${pad2(parts.m)}/${pad2(parts.d)}`;
}

export interface AffectedCoursesInput {
  courses: readonly LeaveCourse[];
  /** YYYY-MM-DD (inclusive). */
  from: string;
  /** YYYY-MM-DD (inclusive). */
  to: string;
  /** Semester start date (QSRQ) as YYYY-MM-DD. */
  semesterBeginDate: string;
  /** Raw week number returned by the server for the start date. */
  startWeekRaw: number;
  /** Raw week number returned by the server for the end date. */
  endWeekRaw: number;
  /** Current date, used for the September/October week adjustment applied by the front-end. */
  now: Date;
}

export interface AffectedCoursesResult {
  affected: AffectedCourse[];
  /** Non-fatal notes (e.g. the whole interval sits inside the National Day break). */
  error?: string;
}

/**
 * Computes which courses fall inside a leave interval, replicating the qjgl front-end's
 * `getTableRowInfo` logic, including the National Day handling and per-year calendar overrides.
 */
export function computeAffectedCourses(input: AffectedCoursesInput): AffectedCoursesResult {
  let start = parseIsoDate(input.from);
  const end = parseIsoDate(input.to);
  const begin = parseIsoDate(input.semesterBeginDate);

  // The front-end week adjustment: after September, the server week is shifted by -1 so that the
  // National Day break week is not counted as a teaching week.
  const adjustedWeek = (raw: number): number => (input.now.getMonth() + 1 > 9 ? raw - 1 : raw);
  const startWeek = adjustedWeek(input.startWeekRaw);
  const endWeek = adjustedWeek(input.endWeekRaw);

  // National Day handling (mirrors the front-end): intervals fully inside 10/01-10/07 are void;
  // intervals that start inside it are shortened to 10/08 for table computation.
  // Note: the front-end derives `year` from the current wall clock, not from the interval.
  const year = input.now.getFullYear();
  const holidayStart = { y: year, m: 10, d: 1 };
  const holidayEnd = { y: year, m: 10, d: 7 };
  if (utcDays(start) >= utcDays(holidayStart) && utcDays(end) <= utcDays(holidayEnd)) {
    return { affected: [], error: "The leave interval falls entirely inside the National Day break (10/01-10/07)." };
  }
  if (utcDays(start) >= utcDays(holidayStart) && utcDays(start) <= utcDays(holidayEnd) && utcDays(end) > utcDays(holidayEnd)) {
    start = { y: year, m: 10, d: 8 };
  }

  let xweek = 0;
  let scanOffset = 0;
  let editDateStr: string | undefined;
  let loadDateStr: string | undefined;
  for (const override of CALENDAR_OVERRIDES_2026) {
    const probe = utcDays(override.probe);
    if (probe >= utcDays(start) && probe <= utcDays(end)) {
      // Mirrors `xweek = xweek + N; i = i + xweek;` from the front-end: both the scan start and
      // the scan end shift by the same amount.
      xweek += override.xweek;
      scanOffset += override.xweek;
      editDateStr = override.editDateStr;
      loadDateStr = override.loadDateStr;
    }
  }

  const affected: AffectedCourse[] = [];
  for (let i = startWeek + scanOffset; i <= endWeek + xweek + 1; i += 1) {
    for (const course of input.courses) {
      const weeks = String(course.KKZCMX).split(",");
      if (!weeks.includes(String(i))) continue;
      const KCSJ = String(course.KCSJ);
      const zj = Number(KCSJ.substring(0, 1));
      const jj = KCSJ.substring(1);
      if (!Number.isFinite(zj) || zj < 1 || zj > 7) continue;
      const days = (i - 1) * 7;
      const courseDay = addDays(begin, days + (zj - 1));
      const rawDate = formatAddDate(courseDay);
      let courseDate = `${rawDate}- 第 ${jj} 节`;
      const compareDate = formatDateOnly(courseDay);
      if (editDateStr !== undefined && loadDateStr !== undefined && compareDate === editDateStr) {
        // The front-end splits on "-" and rejoins, producing the historical double-space form
        // ("YYYY/MM/DD-  第 XXXX 节"); keep it byte-identical for the server contract.
        const parts = courseDate.split("-");
        courseDate = `${loadDateStr}- ${parts[1] ?? ""}`;
      } else {
        const compare = utcDays(courseDay);
        if (compare < utcDays(start) || compare > utcDays(end)) continue;
      }
      if (courseDate.includes("2026/2/24")) continue;
      affected.push({
        KCMC: String(course.KCMC),
        KCRQ: courseDate,
        RKLS: String(course.JSXM),
        jx0404id: String(course.JX0404ID),
        KCSJ,
        KKZCMX: String(course.KKZCMX),
      });
    }
  }
  return { affected };
}

/** Inclusive day count between two YYYY-MM-DD dates (1 for the same day). */
export function inclusiveDayCount(from: string, to: string): number {
  return utcDays(parseIsoDate(to)) - utcDays(parseIsoDate(from)) + 1;
}

/** Days from `fromDate` to `toDate` (toDate - fromDate), can be negative. */
export function dayDelta(from: string, to: string): number {
  return utcDays(parseIsoDate(to)) - utcDays(parseIsoDate(from));
}

/** Formats one YYYY-MM-DD date as the server expects for leave timestamps: `YYYY-MM-DD 0:00:00`. */
export function toLeaveTimestamp(isoDate: string): string {
  const parts = parseIsoDate(isoDate);
  return `${parts.y}-${pad2(parts.m)}-${pad2(parts.d)} 0:00:00`;
}
