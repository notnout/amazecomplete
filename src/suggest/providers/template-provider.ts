import {
  App,
  Editor,
  EditorPosition,
  Notice,
  normalizePath,
  prepareFuzzySearch,
  TFile,
} from "obsidian";
import type AmazeCompletePlugin from "../../main";
import {
  generateMarkdownLink,
  isFileInFolder,
  scoreFuzzyMatch,
} from "../../utils";
import { TemplateSuggestion } from "../types";

const MAX_TEMPLATE_SUGGESTIONS = 10;
const MAX_EMPTY_QUERY_TEMPLATES = 5;

interface TemplaterPluginInstance {
  settings?: {
    templates_folder?: string;
  };
  templater?: {
    append_template_to_active_file?(file: TFile): Promise<void>;
  };
}

interface CoreTemplatesPluginInstance {
  enabled?: boolean;
  instance?: {
    options?: {
      folder?: string;
    };
    insertTemplate?(file: TFile): Promise<void>;
  };
}

interface AppWithPlugins extends App {
  plugins?: {
    plugins?: Record<string, TemplaterPluginInstance | undefined>;
  };
  internalPlugins?: {
    plugins?: Record<string, CoreTemplatesPluginInstance | undefined>;
  };
}

export class TemplateSuggestionProvider {
  private plugin: AmazeCompletePlugin;

  constructor(plugin: AmazeCompletePlugin) {
    this.plugin = plugin;
  }

  private getAppWithPlugins(): AppWithPlugins {
    return this.plugin.app;
  }

  getTemplateFolderPath(): string | null {
    const { settings } = this.plugin;
    const appWithPlugins = this.getAppWithPlugins();

    if (settings.customTemplateFolder?.trim()) {
      return normalizePath(settings.customTemplateFolder.trim());
    }

    const mode = settings.templateEngine;

    if (mode === "auto" || mode === "templater") {
      const templaterFolder =
        appWithPlugins.plugins?.plugins?.["templater-obsidian"]?.settings
          ?.templates_folder;
      if (typeof templaterFolder === "string" && templaterFolder.trim()) {
        return normalizePath(templaterFolder.trim());
      }
      if (mode === "templater") {
        return null;
      }
    }

    if (mode === "auto" || mode === "core-templates") {
      const coreTemplates =
        appWithPlugins.internalPlugins?.plugins?.["templates"];
      const coreFolder = coreTemplates?.enabled
        ? coreTemplates.instance?.options?.folder
        : undefined;
      if (typeof coreFolder === "string" && coreFolder.trim()) {
        return normalizePath(coreFolder.trim());
      }
    }

    return null;
  }

  getTemplateFiles(): TFile[] {
    const folderPath = this.getTemplateFolderPath();
    if (!folderPath) {
      return [];
    }

    return this.plugin.app.vault
      .getMarkdownFiles()
      .filter((file) => isFileInFolder(file, folderPath));
  }

  getSuggestions(query: string): TemplateSuggestion[] {
    if (!this.plugin.settings.enableTemplates) {
      return [];
    }

    const templateFiles = this.getTemplateFiles();
    if (templateFiles.length === 0) {
      return [];
    }

    const trimmedQuery = query.trim();

    if (!trimmedQuery) {
      return templateFiles
        .slice()
        .sort((a, b) => a.basename.localeCompare(b.basename))
        .slice(0, MAX_EMPTY_QUERY_TEMPLATES)
        .map((file, idx) => ({
          category: "template",
          label: file.basename,
          subLabel:
            file.parent?.path && file.parent.path !== "/"
              ? file.parent.path
              : "Template",
          file,
          score: 80 - idx,
        }));
    }

    const lowerQuery = trimmedQuery.toLowerCase();
    const fuzzy = prepareFuzzySearch(lowerQuery);
    const matched: TemplateSuggestion[] = [];

    for (const file of templateFiles) {
      const match = fuzzy(file.basename);
      if (!match) {
        continue;
      }

      matched.push({
        category: "template",
        label: file.basename,
        subLabel:
          file.parent?.path && file.parent.path !== "/"
            ? file.parent.path
            : "Template",
        file,
        score: scoreFuzzyMatch(file.basename, lowerQuery, match.score, 90),
      });
    }

    return matched
      .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
      .slice(0, MAX_TEMPLATE_SUGGESTIONS);
  }

  async selectSuggestion(
    suggestion: TemplateSuggestion,
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    sourcePath: string,
    insertAsLinkOnly: boolean
  ): Promise<void> {
    const { app, settings } = this.plugin;

    if (insertAsLinkOnly) {
      const linkText = app.fileManager?.generateMarkdownLink
        ? app.fileManager.generateMarkdownLink(suggestion.file, sourcePath)
        : generateMarkdownLink(app, suggestion.file.basename);
      editor.replaceRange(linkText, start, end);
      return;
    }

    editor.replaceRange("", start, end);
    editor.setCursor(start);

    const appWithPlugins = this.getAppWithPlugins();
    const mode = settings.templateEngine;

    try {
      if (mode === "auto" || mode === "templater") {
        const templater =
          appWithPlugins.plugins?.plugins?.["templater-obsidian"]?.templater;
        if (templater?.append_template_to_active_file) {
          await templater.append_template_to_active_file(suggestion.file);
          return;
        }
        if (mode === "templater") {
          new Notice("Templater plugin is not enabled or available.");
          return;
        }
      }

      if (mode === "auto" || mode === "core-templates") {
        const coreTemplates =
          appWithPlugins.internalPlugins?.plugins?.["templates"];
        if (coreTemplates?.enabled && coreTemplates.instance?.insertTemplate) {
          await coreTemplates.instance.insertTemplate(suggestion.file);
          return;
        }
      }

      const rawContent = await app.vault.cachedRead(suggestion.file);
      editor.replaceRange(rawContent, start, start);
      const lines = rawContent.split("\n");
      const endPos: EditorPosition =
        lines.length === 1
          ? { line: start.line, ch: start.ch + lines[0].length }
          : {
              line: start.line + lines.length - 1,
              ch: lines[lines.length - 1].length,
            };
      editor.setCursor(endPos);
    } catch (err) {
      console.error("AmazeComplete failed to insert template:", err);
      new Notice(`Failed to insert template "${suggestion.label}".`);
    }
  }
}
