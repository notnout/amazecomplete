import {
  App,
  Editor,
  EditorPosition,
  EditorSuggest,
  EditorSuggestContext,
  EditorSuggestTriggerInfo,
  setIcon,
  TFile,
} from "obsidian";
import type AmazeCompletePlugin from "../main";
import { DateSuggestionProvider } from "./providers/date-provider";
import { FileSuggestionProvider } from "./providers/file-provider";
import { TemplateSuggestionProvider } from "./providers/template-provider";
import { AmazeSuggestion, SuggestionCategory } from "./types";

const MAX_TRIGGER_QUERY_LENGTH = 50;

interface SuggestWithInternal {
  suggestions?: {
    useSelectedItem?(evt: KeyboardEvent): void;
  };
}

const CATEGORY_ICON: Record<SuggestionCategory, string> = {
  date: "calendar",
  template: "layout-template",
  file: "file-text",
};

const CATEGORY_BADGE: Record<SuggestionCategory, string> = {
  date: "Date",
  template: "Template",
  file: "File",
};

const CATEGORY_PRIORITY: Record<SuggestionCategory, number> = {
  date: 3,
  template: 2,
  file: 1,
};

export default class AmazeSuggest extends EditorSuggest<AmazeSuggestion> {
  app: App;
  private plugin: AmazeCompletePlugin;
  private dateProvider: DateSuggestionProvider;
  private templateProvider: TemplateSuggestionProvider;
  private fileProvider: FileSuggestionProvider;

  constructor(app: App, plugin: AmazeCompletePlugin) {
    super(app);
    this.app = app;
    this.plugin = plugin;

    this.dateProvider = new DateSuggestionProvider(plugin);
    this.templateProvider = new TemplateSuggestionProvider(plugin);
    this.fileProvider = new FileSuggestionProvider(
      plugin,
      this.templateProvider
    );

    this.scope.register(["Shift"], "Enter", (evt: KeyboardEvent) => {
      (this as unknown as SuggestWithInternal).suggestions?.useSelectedItem?.(
        evt
      );
      return false;
    });

    this.setInstructions([
      { command: "Enter", purpose: "Insert" },
      { command: "Shift + Enter", purpose: "Keep text as alias / link" },
    ]);
  }

  getSuggestions(context: EditorSuggestContext): AmazeSuggestion[] {
    const query = context.query;

    const combined: AmazeSuggestion[] = [
      ...this.dateProvider.getSuggestions(query),
      ...this.templateProvider.getSuggestions(query),
      ...this.fileProvider.getSuggestions(query),
    ];

    return combined.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      if (CATEGORY_PRIORITY[b.category] !== CATEGORY_PRIORITY[a.category]) {
        return CATEGORY_PRIORITY[b.category] - CATEGORY_PRIORITY[a.category];
      }
      return a.label.localeCompare(b.label);
    });
  }

  renderSuggestion(suggestion: AmazeSuggestion, el: HTMLElement): void {
    el.empty();
    const container = el.createDiv({ cls: "amaze-suggest-item" });
    const mainEl = container.createDiv({ cls: "amaze-suggest-main" });

    const iconEl = mainEl.createSpan({ cls: "amaze-suggest-icon" });
    setIcon(iconEl, CATEGORY_ICON[suggestion.category]);

    mainEl.createSpan({
      cls: `amaze-suggest-badge amaze-badge-${suggestion.category}`,
      text: CATEGORY_BADGE[suggestion.category],
    });

    mainEl.createSpan({
      cls: "amaze-suggest-label",
      text: suggestion.label,
    });

    if (suggestion.subLabel) {
      container.createDiv({
        cls: "amaze-suggest-aux",
        text: suggestion.subLabel,
      });
    }
  }

  selectSuggestion(
    suggestion: AmazeSuggestion,
    event: KeyboardEvent | MouseEvent
  ): void {
    if (!this.context) {
      return;
    }

    const { editor, start, end, file, query } = this.context;
    const isShiftHeld = Boolean(event.shiftKey);
    const sourcePath = file?.path ?? "";

    switch (suggestion.category) {
      case "date":
        this.dateProvider.selectSuggestion(
          suggestion,
          editor,
          start,
          end,
          isShiftHeld
        );
        break;

      case "template":
        void this.templateProvider.selectSuggestion(
          suggestion,
          editor,
          start,
          end,
          sourcePath,
          isShiftHeld
        );
        break;

      case "file":
        this.fileProvider.selectSuggestion(
          suggestion,
          editor,
          start,
          end,
          sourcePath,
          isShiftHeld,
          query
        );
        break;
    }
  }

  onTrigger(
    cursor: EditorPosition,
    editor: Editor,
    _file: TFile | null
  ): EditorSuggestTriggerInfo | null {
    if (!this.plugin.settings.isAutosuggestEnabled) {
      return null;
    }

    const triggerPhrase = this.plugin.settings.autocompleteTriggerPhrase.trim();
    if (!triggerPhrase) {
      return null;
    }

    if (
      this.context?.start &&
      this.context.start.line === cursor.line &&
      cursor.ch >= this.context.start.ch + triggerPhrase.length
    ) {
      const textFromStart = editor.getRange(this.context.start, cursor);
      if (textFromStart.startsWith(triggerPhrase)) {
        const query = textFromStart.substring(triggerPhrase.length);
        if (
          query.length <= MAX_TRIGGER_QUERY_LENGTH &&
          !/[[\]]/.test(query)
        ) {
          return {
            start: this.context.start,
            end: cursor,
            query,
          };
        }
      }
    }

    const linePrefix = editor.getLine(cursor.line).slice(0, cursor.ch);
    const triggerIndex = linePrefix.lastIndexOf(triggerPhrase);
    if (triggerIndex === -1) {
      return null;
    }

    const precedingChar = triggerIndex > 0 ? linePrefix[triggerIndex - 1] : "";
    if (precedingChar && /[`a-zA-Z0-9]/.test(precedingChar)) {
      return null;
    }

    const query = linePrefix.substring(triggerIndex + triggerPhrase.length);
    if (query.length > MAX_TRIGGER_QUERY_LENGTH || /[[\]]/.test(query)) {
      return null;
    }

    return {
      start: { line: cursor.line, ch: triggerIndex },
      end: cursor,
      query,
    };
  }
}
