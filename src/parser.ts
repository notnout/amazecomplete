import * as chrono from "chrono-node";
import type { Chrono, ParsingOption } from "chrono-node";
import type { Moment } from "moment";

import { DayOfWeek } from "./settings";
import {
  DAYS_OF_WEEK,
  ORDINAL_NUMBER_PATTERN,
  getLastDayOfMonth,
  getLocaleWeekStart,
  parseOrdinalNumberPattern,
} from "./utils";

export interface NLDResult {
  formattedString: string;
  date: Date | null;
  moment: Moment;
}

function getLocalizedChrono(): Chrono {
  const locale = window.moment?.locale?.() ?? "en";
  const littleEndian = locale === "en-gb";
  return new chrono.Chrono(
    chrono.en.configuration.createCasualConfiguration(littleEndian)
  );
}

function getConfiguredChrono(): Chrono {
  const localizedChrono = getLocalizedChrono();
  localizedChrono.parsers.push({
    pattern: () => /\bChristmas\b/i,
    extract: () => ({ day: 25, month: 12 }),
  });

  localizedChrono.parsers.push({
    pattern: () => new RegExp(ORDINAL_NUMBER_PATTERN, "i"),
    extract: (context, match) => {
      const day = parseOrdinalNumberPattern(match[0]);
      if (day < 1 || day > 31) {
        return null;
      }
      return {
        day,
        month: context.refDate.getMonth() + 1,
      };
    },
  });

  return localizedChrono;
}

function parseFullMatch(
  parser: Chrono,
  text: string,
  referenceDate: Date,
  option?: ParsingOption
): Date | null {
  const results = parser.parse(text, referenceDate, option);
  if (
    results.length === 1 &&
    results[0].index === 0 &&
    results[0].text.length === text.length
  ) {
    return results[0].start.date();
  }
  return null;
}

export default class NLDParser {
  chrono: Chrono;

  constructor() {
    this.chrono = getConfiguredChrono();
  }

  getParsedDate(
    selectedText: string,
    weekStartPreference: DayOfWeek,
    referenceDate: Date = new Date()
  ): Date | null {
    const trimmed = selectedText.trim();
    if (!trimmed) {
      return null;
    }

    const parser = this.chrono;
    const weekStart =
      weekStartPreference === "locale-default"
        ? getLocaleWeekStart()
        : weekStartPreference;

    const weekMatch = trimmed.match(/^(this|next|last)\s+week$/i);
    if (weekMatch) {
      const refKind = weekMatch[1].toLowerCase();
      const weekStartIdx = DAYS_OF_WEEK.indexOf(weekStart);
      const refMoment = window.moment(referenceDate);
      const daysSinceWeekStart = (refMoment.day() - weekStartIdx + 7) % 7;
      const startOfThisWeek = refMoment
        .clone()
        .subtract(daysSinceWeekStart, "days");

      if (refKind === "this") {
        return startOfThisWeek.toDate();
      }
      if (refKind === "next") {
        return startOfThisWeek.add(1, "weeks").toDate();
      }
      return startOfThisWeek.subtract(1, "weeks").toDate();
    }

    const nextDateMatch = trimmed.match(/^next\s+([\w]+)$/i);
    if (nextDateMatch && nextDateMatch[1].toLowerCase() === "month") {
      const thisMonth = parser.parseDate("this month", referenceDate, {
        forwardDate: true,
      });
      return parser.parseDate(trimmed, thisMonth, {
        forwardDate: true,
      });
    }

    if (nextDateMatch && nextDateMatch[1].toLowerCase() === "year") {
      const thisYear = parser.parseDate("this year", referenceDate, {
        forwardDate: true,
      });
      return parser.parseDate(trimmed, thisYear, {
        forwardDate: true,
      });
    }

    const lastDayOfMatch = trimmed.match(/^(?:last day of|end of)\s+(.+)$/i);
    if (lastDayOfMatch) {
      const target = lastDayOfMatch[1].trim().toLowerCase();
      const refYear = referenceDate.getFullYear();
      const refMonth = referenceDate.getMonth(); // 0-based

      if (target === "year" || target === "this year") {
        return new Date(refYear, 11, 31, 12, 0, 0);
      }
      if (target === "next year") {
        return new Date(refYear + 1, 11, 31, 12, 0, 0);
      }
      if (target === "last year") {
        return new Date(refYear - 1, 11, 31, 12, 0, 0);
      }
      if (/^\d{4}$/.test(target)) {
        return new Date(parseInt(target, 10), 11, 31, 12, 0, 0);
      }
      if (target === "month" || target === "this month") {
        return new Date(refYear, refMonth + 1, 0, 12, 0, 0);
      }
      if (target === "next month") {
        return new Date(refYear, refMonth + 2, 0, 12, 0, 0);
      }
      if (target === "last month") {
        return new Date(refYear, refMonth, 0, 12, 0, 0);
      }

      const targetResults = parser.parse(lastDayOfMatch[1].trim(), referenceDate, {
        forwardDate: true,
      });
      if (
        targetResults.length === 1 &&
        targetResults[0].index === 0 &&
        targetResults[0].text.length === lastDayOfMatch[1].trim().length
      ) {
        const year = targetResults[0].start.get("year");
        const month = targetResults[0].start.get("month");
        if (year != null && month != null) {
          const lastDay = getLastDayOfMonth(year, month);
          return new Date(year, month - 1, lastDay, 12, 0, 0);
        }
      }
      return null;
    }

    const midOfMatch = trimmed.match(/^mid\s+(.+)$/i);
    if (midOfMatch) {
      const target = midOfMatch[1].trim().toLowerCase();
      const refYear = referenceDate.getFullYear();
      const refMonth = referenceDate.getMonth();

      if (target === "month" || target === "this month") {
        return new Date(refYear, refMonth, 15, 12, 0, 0);
      }
      if (target === "next month") {
        return new Date(refYear, refMonth + 1, 15, 12, 0, 0);
      }
      if (target === "last month") {
        return new Date(refYear, refMonth - 1, 15, 12, 0, 0);
      }

      return parseFullMatch(parser, `${midOfMatch[1].trim()} 15th`, referenceDate, {
        forwardDate: true,
      });
    }

    return parseFullMatch(parser, trimmed, referenceDate);
  }
}
