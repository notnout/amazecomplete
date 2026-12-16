import { Editor, EditorPosition } from "obsidian";
import type AmazeCompletePlugin from "../../main";
import { generateMarkdownLink } from "../../utils";
import { DateSuggestion } from "../types";

export class DateSuggestionProvider {
  private plugin: AmazeCompletePlugin;

  constructor(plugin: AmazeCompletePlugin) {
    this.plugin = plugin;
  }

  getSuggestions(query: string): DateSuggestion[] {
    if (!this.plugin.settings.enableDates) {
      return [];
    }

    const trimmedQuery = query.trim();
    const lowerQuery = query.toLowerCase();
    const candidateLabels = this.getPresetLabels(query);
    const results: DateSuggestion[] = [];
    const seenLabels = new Set<string>();

    for (let i = 0; i < candidateLabels.length; i++) {
      const label = candidateLabels[i];
      const suggestion = this.buildDateSuggestion(label, lowerQuery, 100 - i);
      if (suggestion) {
        results.push(suggestion);
        seenLabels.add(label.toLowerCase());
      }
    }

    if (
      trimmedQuery.length > 0 &&
      trimmedQuery.toLowerCase() !== "time:" &&
      !seenLabels.has(trimmedQuery.toLowerCase())
    ) {
      const dynamicSuggestion = this.buildDateSuggestion(
        trimmedQuery,
        lowerQuery,
        55
      );
      if (dynamicSuggestion) {
        results.push(dynamicSuggestion);
      }
    }

    return results;
  }

  private getPresetLabels(query: string): string[] {
    const lowerQuery = query.toLowerCase();

    if (/^time/i.test(query)) {
      return ["now", "+15 minutes", "+1 hour", "-15 minutes", "-1 hour"]
        .map((val) => `time:${val}`)
        .filter((label) => label.toLowerCase().startsWith(lowerQuery));
    }

    const refMatch = query.match(/^(next|last|this)\b/i);
    if (refMatch) {
      const reference = refMatch[1];
      return [
        "week",
        "month",
        "year",
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
      ]
        .map((val) => `${reference} ${val}`)
        .filter((label) => label.toLowerCase().startsWith(lowerQuery));
    }

    const inRelativeMatch = query.match(/^in\s+(\d+)/i);
    if (inRelativeMatch) {
      const amount = inRelativeMatch[1];
      const plural = amount === "1" ? "" : "s";
      return [
        `in ${amount} minute${plural}`,
        `in ${amount} hour${plural}`,
        `in ${amount} day${plural}`,
        `in ${amount} week${plural}`,
        `in ${amount} month${plural}`,
      ].filter((label) => label.toLowerCase().startsWith(lowerQuery));
    }

    const signedMatch = query.match(/^([+-])(\d+)$/);
    if (signedMatch) {
      const sign = signedMatch[1];
      const amount = signedMatch[2];
      const plural = amount === "1" ? "" : "s";
      if (sign === "+") {
        return [
          `in ${amount} day${plural}`,
          `in ${amount} week${plural}`,
          `in ${amount} month${plural}`,
          `in ${amount} hour${plural}`,
          `in ${amount} minute${plural}`,
        ];
      }
      return [
        `${amount} day${plural} ago`,
        `${amount} week${plural} ago`,
        `${amount} month${plural} ago`,
        `${amount} hour${plural} ago`,
        `${amount} minute${plural} ago`,
      ];
    }

    const bareNumberMatch = query.match(/^(\d+)$/);
    if (bareNumberMatch) {
      const amount = bareNumberMatch[1];
      const plural = amount === "1" ? "" : "s";
      return [
        `in ${amount} day${plural}`,
        `in ${amount} week${plural}`,
        `in ${amount} month${plural}`,
        `${amount} day${plural} ago`,
        `${amount} week${plural} ago`,
        `${amount} month${plural} ago`,
        `in ${amount} hour${plural}`,
        `in ${amount} minute${plural}`,
      ];
    }

    const numberUnitMatch = query.match(/^(\d+)\s+/);
    if (numberUnitMatch) {
      const amount = numberUnitMatch[1];
      const plural = amount === "1" ? "" : "s";
      return [
        `${amount} day${plural} ago`,
        `${amount} week${plural} ago`,
        `${amount} month${plural} ago`,
        `${amount} hour${plural} ago`,
        `${amount} minute${plural} ago`,
      ].filter((label) => label.toLowerCase().startsWith(lowerQuery));
    }

    return ["Today", "Tomorrow", "Yesterday"].filter((label) =>
      label.toLowerCase().startsWith(lowerQuery)
    );
  }

  private buildDateSuggestion(
    label: string,
    lowerQuery: string,
    baseScore: number
  ): DateSuggestion | null {
    const isTime = label.toLowerCase().startsWith("time:");
    if (isTime) {
      const timeExpr = label.substring(5).trim();
      if (!timeExpr) {
        return null;
      }
      const parsed = this.plugin.parseTime(timeExpr);
      if (!parsed.moment.isValid()) {
        return null;
      }
      return this.createDateSuggestion(
        label,
        parsed.formattedString,
        true,
        lowerQuery,
        baseScore
      );
    }

    const parsed = this.plugin.parseDate(label);
    if (!parsed.moment.isValid()) {
      return null;
    }

    return this.createDateSuggestion(
      label,
      parsed.formattedString,
      false,
      lowerQuery,
      baseScore
    );
  }

  private createDateSuggestion(
    label: string,
    formattedString: string,
    isTime: boolean,
    lowerQuery: string,
    baseScore: number
  ): DateSuggestion {
    const lowerLabel = label.toLowerCase();
    let score = baseScore;
    if (lowerQuery.length > 0) {
      if (lowerLabel === lowerQuery) {
        score += 50;
      } else if (lowerLabel.startsWith(lowerQuery)) {
        score += 30;
      }
    }

    return {
      category: "date",
      label,
      subLabel: formattedString,
      formattedValue: formattedString,
      isTime,
      score,
    };
  }

  selectSuggestion(
    suggestion: DateSuggestion,
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    includeAlias: boolean
  ): void {
    const makeIntoLink =
      !suggestion.isTime && this.plugin.settings.autosuggestToggleLink;
    const alias =
      includeAlias && suggestion.label !== suggestion.formattedValue
        ? suggestion.label
        : undefined;

    const output = makeIntoLink
      ? generateMarkdownLink(this.plugin.app, suggestion.formattedValue, alias)
      : suggestion.formattedValue;

    editor.replaceRange(output, start, end);
  }
}
