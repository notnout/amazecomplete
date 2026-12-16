import assert from "node:assert";
import moment from "moment";

(globalThis as any).window = {
  moment,
};

import NLDParser from "../src/parser";
import { DEFAULT_SETTINGS } from "../src/settings";
import AmazeSuggest from "../src/suggest/amaze-suggest";
import { DateSuggestionProvider } from "../src/suggest/providers/date-provider";
import { TemplateSuggestionProvider } from "../src/suggest/providers/template-provider";
import { FileSuggestionProvider } from "../src/suggest/providers/file-provider";
import { generateMarkdownLink, getFormattedDate } from "../src/utils";

function createMockPlugin(
  files: { path: string; basename: string; parentPath: string; mtime?: number; aliases?: string[] }[],
  templaterFolder = "Templates"
) {
  const settings = { ...DEFAULT_SETTINGS };
  const parser = new NLDParser();
  const templaterCalls: string[] = [];

  const tFiles = files.map((f) => ({
    path: f.path,
    basename: f.basename,
    name: `${f.basename}.md`,
    extension: "md",
    parent: { path: f.parentPath },
    stat: { mtime: f.mtime ?? Date.now(), ctime: Date.now(), size: 100 },
  }));

  const aliasMap = new Map(files.map((f) => [f.path, f.aliases]));

  const app: any = {
    vault: {
      getMarkdownFiles: () => tFiles,
      cachedRead: async (file: any) => `# Template Content\nfor ${file.basename}`,
      getConfig: (key: string) => (key === "useMarkdownLinks" ? false : undefined),
    },
    metadataCache: {
      getFileCache: (file: any) => {
        const aliases = aliasMap.get(file.path);
        return aliases ? { frontmatter: { aliases } } : {};
      },
    },
    fileManager: {
      generateMarkdownLink: (file: any, _sourcePath: string, _subpath?: string, alias?: string) => {
        const target = file.parent?.path && file.parent.path !== "/" ? `${file.parent.path}/${file.basename}` : file.basename;
        return alias ? `[[${target}|${alias}]]` : `[[${file.basename}]]`;
      },
    },
    plugins: {
      plugins: {
        "templater-obsidian": {
          settings: {
            templates_folder: templaterFolder,
          },
          templater: {
            plugin: { id: "templater-obsidian" },
            async append_template_to_active_file(file: any) {
              if (!this || !this.plugin) {
                throw new TypeError(
                  "Cannot read properties of undefined (reading 'plugin')"
                );
              }
              templaterCalls.push(file.path);
            },
          },
        },
      },
    },
  };

  const plugin: any = {
    app,
    settings,
    parser,
    templaterCalls,
    parse(dateString: string, format: string) {
      const date = parser.getParsedDate(dateString, settings.weekStart);
      const momentObj = date ? moment(date) : moment.invalid();
      const formattedString = momentObj.isValid()
        ? getFormattedDate(date, format)
        : "Invalid date";
      return {
        formattedString,
        date,
        moment: momentObj,
      };
    },
    parseDate(dateString: string) {
      return this.parse(dateString, settings.format);
    },
    parseTime(dateString: string) {
      return this.parse(dateString, settings.timeFormat);
    },
  };

  return plugin;
}

function createMockEditor(initialText: string) {
  let lines = initialText.split("\n");
  let cursor = { line: 0, ch: 0 };
  return {
    getText: () => lines.join("\n"),
    getCursor: () => cursor,
    getLine: (line: number) => lines[line] ?? "",
    getRange(
      start: { line: number; ch: number },
      end: { line: number; ch: number }
    ) {
      if (start.line === end.line) {
        return (lines[start.line] ?? "").slice(start.ch, end.ch);
      }
      const out = [(lines[start.line] ?? "").slice(start.ch)];
      for (let i = start.line + 1; i < end.line; i++) {
        out.push(lines[i] ?? "");
      }
      out.push((lines[end.line] ?? "").slice(0, end.ch));
      return out.join("\n");
    },
    replaceRange(
      replacement: string,
      start: { line: number; ch: number },
      end?: { line: number; ch: number }
    ) {
      const endPos = end ?? start;
      const before = (lines[start.line] ?? "").slice(0, start.ch);
      const after = (lines[endPos.line] ?? "").slice(endPos.ch);
      const insertedLines = (before + replacement + after).split("\n");
      lines.splice(start.line, endPos.line - start.line + 1, ...insertedLines);
    },
    setCursor(pos: { line: number; ch: number }) {
      cursor = pos;
    },
  };
}

async function runTests() {
  const plugin = createMockPlugin([
    { path: "Templates/Book.md", basename: "Book", parentPath: "Templates" },
    { path: "Templates/Meeting.md", basename: "Meeting", parentPath: "Templates" },
    { path: "Notes/TODO.md", basename: "TODO", parentPath: "Notes", aliases: ["Tasks"] },
    { path: "Projects/Roadmap.md", basename: "Roadmap", parentPath: "Projects" },
    { path: "Notes/Friday Standup.md", basename: "Friday Standup", parentPath: "Notes" },
  ]);

  const dateProvider = new DateSuggestionProvider(plugin);
  const templateProvider = new TemplateSuggestionProvider(plugin);
  const fileProvider = new FileSuggestionProvider(plugin, templateProvider);
  const suggest = new AmazeSuggest(plugin.app, plugin);

  // 1. Test Natural Language Date suggestions ("Today")
  const dateSuggestions = dateProvider.getSuggestions("Tod");
  assert.ok(dateSuggestions.length >= 1, "Expected at least 1 date suggestion for 'Tod'");
  assert.strictEqual(dateSuggestions[0].label, "Today");
  assert.strictEqual(dateSuggestions[0].category, "date");
  assert.strictEqual(
    dateSuggestions[0].formattedValue,
    moment().format("YYYY-MM-DD")
  );

  // Test selecting "Today" inserts [[YYYY-MM-DD]]
  const dateEditor = createMockEditor("@Tod");
  dateProvider.selectSuggestion(
    dateSuggestions[0],
    dateEditor as any,
    { line: 0, ch: 0 },
    { line: 0, ch: 4 },
    false
  );
  assert.strictEqual(dateEditor.getText(), `[[${moment().format("YYYY-MM-DD")}]]`);

  // Test Shift+Enter on "Today" inserts [[YYYY-MM-DD|Today]]
  const dateAliasEditor = createMockEditor("@Tod");
  dateProvider.selectSuggestion(
    dateSuggestions[0],
    dateAliasEditor as any,
    { line: 0, ch: 0 },
    { line: 0, ch: 4 },
    true
  );
  assert.strictEqual(
    dateAliasEditor.getText(),
    `[[${moment().format("YYYY-MM-DD")}|Today]]`
  );

  // Test Shift+Enter on exact formatted date does not emit redundant alias [[2026-10-26|2026-10-26]]
  const exactDateSuggestions = dateProvider.getSuggestions("2026-10-26");
  assert.strictEqual(exactDateSuggestions.length, 1);
  const exactDateEditor = createMockEditor("@2026-10-26");
  dateProvider.selectSuggestion(
    exactDateSuggestions[0],
    exactDateEditor as any,
    { line: 0, ch: 0 },
    { line: 0, ch: 11 },
    true
  );
  assert.strictEqual(exactDateEditor.getText(), "[[2026-10-26]]");

  // Test "Next Friday", "This Friday", "Last Friday", "Next week" when reference date is a Friday (2026-10-30)
  const fridayRef = new Date("2026-10-30T12:00:00");
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("Today", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-30"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("Tomorrow", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-31"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("Yesterday", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-29"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("Next Friday", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-11-06"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("This Friday", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-30"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("Last Friday", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-23"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("this week", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-25"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("next week", "sunday", fridayRef)).format("YYYY-MM-DD"),
    "2026-11-01"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("this week", "monday", fridayRef)).format("YYYY-MM-DD"),
    "2026-10-26"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("next week", "monday", fridayRef)).format("YYYY-MM-DD"),
    "2026-11-02"
  );

  // Test end of / last day of / mid / ordinals / false-positive rejection
  const decRef = new Date("2026-12-16T12:00:00");
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("end of year", "sunday", decRef)).format("YYYY-MM-DD"),
    "2026-12-31"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("last day of 2024", "sunday", decRef)).format("YYYY-MM-DD"),
    "2024-12-31"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("end of February", "sunday", decRef)).format("YYYY-MM-DD"),
    "2027-02-28"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("mid month", "sunday", decRef)).format("YYYY-MM-DD"),
    "2026-12-15"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("mid next month", "sunday", decRef)).format("YYYY-MM-DD"),
    "2027-01-15"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("15th", "sunday", decRef)).format("YYYY-MM-DD"),
    "2026-12-15"
  );
  assert.strictEqual(
    moment(plugin.parser.getParsedDate("second", "sunday", decRef)).format("YYYY-MM-DD"),
    "2026-12-02"
  );
  assert.strictEqual(plugin.parser.getParsedDate("secondary", "sunday", decRef), null);
  assert.strictEqual(plugin.parser.getParsedDate("Friday Standup", "sunday", decRef), null);
  assert.strictEqual(plugin.parser.getParsedDate("alice tomorrow", "sunday", decRef), null);
  assert.strictEqual(plugin.parser.getParsedDate("Chapter 1", "sunday", decRef), null);
  assert.strictEqual(plugin.parser.getParsedDate("99th", "sunday", decRef), null);

  // Test relative numeric presets ("@3", "@+3", "@-3", "@1", "@time:")
  const rel3 = dateProvider.getSuggestions("3");
  assert.ok(rel3.some((s) => s.label === "in 3 days"), "Expected 'in 3 days' when typing '@3'");
  assert.ok(rel3.some((s) => s.label === "3 days ago"), "Expected '3 days ago' when typing '@3'");

  const relPlus3 = dateProvider.getSuggestions("+3");
  assert.ok(relPlus3.every((s) => s.label.startsWith("in 3")), "Expected only future presets for '@+3'");

  const relMinus3 = dateProvider.getSuggestions("-3");
  assert.ok(relMinus3.every((s) => s.label.endsWith("ago")), "Expected only past presets for '@-3'");

  const rel1 = dateProvider.getSuggestions("1");
  assert.ok(rel1.some((s) => s.label === "in 1 day"), "Expected singular 'in 1 day' for '@1'");

  const timePresets = dateProvider.getSuggestions("time:");
  assert.strictEqual(timePresets.length, 5, "Expected exactly 5 time presets without duplicate 'time:'");

  // 2. Test Templater Template suggestions ("Book")
  const templateSuggestions = templateProvider.getSuggestions("Book");
  assert.strictEqual(templateSuggestions.length, 1);
  assert.strictEqual(templateSuggestions[0].label, "Book");
  assert.strictEqual(templateSuggestions[0].category, "template");
  assert.strictEqual(templateSuggestions[0].file.path, "Templates/Book.md");

  // Test selecting "Book" strips "@Book" and invokes Templater append_template_to_active_file
  const templateEditor = createMockEditor("Prefix @Book Suffix");
  await templateProvider.selectSuggestion(
    templateSuggestions[0],
    templateEditor as any,
    { line: 0, ch: 7 },
    { line: 0, ch: 12 },
    "Notes/Active.md",
    false
  );
  assert.strictEqual(templateEditor.getText(), "Prefix  Suffix");
  assert.deepStrictEqual(plugin.templaterCalls, ["Templates/Book.md"]);

  // Test Shift+Enter on Template inserts a link without executing Templater
  const templateLinkEditor = createMockEditor("See @Book");
  await templateProvider.selectSuggestion(
    templateSuggestions[0],
    templateLinkEditor as any,
    { line: 0, ch: 4 },
    { line: 0, ch: 9 },
    "Notes/Active.md",
    true
  );
  assert.strictEqual(templateLinkEditor.getText(), "See [[Book]]");
  assert.strictEqual(plugin.templaterCalls.length, 1);

  // Test Core Templates fallback also preserves 'this' context and ignores disabled plugin
  let coreTemplateInserted = "";
  plugin.app.internalPlugins = {
    plugins: {
      templates: {
        enabled: false,
        instance: {
          options: { folder: "DisabledTemplates" },
          async insertTemplate(file: any) {
            if (!this || !this.options) {
              throw new TypeError("Unbound 'this' on core templates instance");
            }
            coreTemplateInserted = file.path;
          },
        },
      },
    },
  };
  plugin.settings.templateEngine = "core-templates";
  assert.strictEqual(
    templateProvider.getTemplateFolderPath(),
    null,
    "Disabled Core Templates folder should not be returned"
  );

  plugin.app.internalPlugins.plugins.templates.enabled = true;
  plugin.app.internalPlugins.plugins.templates.instance.options.folder = "Templates";
  const coreEditor = createMockEditor("@Book");
  await templateProvider.selectSuggestion(
    templateSuggestions[0],
    coreEditor as any,
    { line: 0, ch: 0 },
    { line: 0, ch: 5 },
    "Notes/Active.md",
    false
  );
  assert.strictEqual(coreTemplateInserted, "Templates/Book.md");

  // Test raw fallback advances cursor to end of multi-line template content
  plugin.app.internalPlugins.plugins.templates.enabled = false;
  const rawEditor = createMockEditor("@Book");
  await templateProvider.selectSuggestion(
    templateSuggestions[0],
    rawEditor as any,
    { line: 0, ch: 0 },
    { line: 0, ch: 5 },
    "Notes/Active.md",
    false
  );
  assert.strictEqual(rawEditor.getText(), "# Template Content\nfor Book");
  assert.deepStrictEqual(rawEditor.getCursor(), { line: 1, ch: 8 });

  // Test whitespace-only templates folder does not resolve to "/"
  plugin.settings.templateEngine = "auto";
  plugin.app.plugins.plugins["templater-obsidian"].settings.templates_folder = "   ";
  assert.strictEqual(templateProvider.getTemplateFolderPath(), null);
  plugin.app.plugins.plugins["templater-obsidian"].settings.templates_folder = "Templates";

  // 3. Test File suggestions ("TODO") and verify Templates folder is excluded from File suggestions
  const fileSuggestionsForBook = fileProvider.getSuggestions("Book");
  assert.strictEqual(
    fileSuggestionsForBook.length,
    0,
    "Templates/Book.md should be excluded from file link suggestions when excludeTemplatesFromFiles is true"
  );

  const fileSuggestionsForTodo = fileProvider.getSuggestions("TODO");
  assert.strictEqual(fileSuggestionsForTodo.length, 1);
  assert.strictEqual(fileSuggestionsForTodo[0].label, "TODO");
  assert.strictEqual(fileSuggestionsForTodo[0].category, "file");

  const fileEditor = createMockEditor("Check @TODO now");
  fileProvider.selectSuggestion(
    fileSuggestionsForTodo[0],
    fileEditor as any,
    { line: 0, ch: 6 },
    { line: 0, ch: 11 },
    "Daily/2026-10-26.md",
    false
  );
  assert.strictEqual(fileEditor.getText(), "Check [[TODO]] now");

  // Test Shift+Enter on File keeps typed query as alias when different from basename
  const fileAliasEditor = createMockEditor("Check @todo now");
  fileProvider.selectSuggestion(
    fileSuggestionsForTodo[0],
    fileAliasEditor as any,
    { line: 0, ch: 6 },
    { line: 0, ch: 11 },
    "Daily/2026-10-26.md",
    true,
    "todo"
  );
  assert.strictEqual(fileAliasEditor.getText(), "Check [[Notes/TODO|todo]] now");

  // 4. Test File Alias matching ("Tasks" -> [[Notes/TODO|Tasks]])
  const aliasSuggestions = fileProvider.getSuggestions("Tasks");
  assert.strictEqual(aliasSuggestions.length, 1);
  assert.strictEqual(aliasSuggestions[0].alias, "Tasks");

  const aliasEditor = createMockEditor("@Tasks");
  fileProvider.selectSuggestion(
    aliasSuggestions[0],
    aliasEditor as any,
    { line: 0, ch: 0 },
    { line: 0, ch: 6 },
    "Daily/2026-10-26.md",
    false
  );
  assert.strictEqual(aliasEditor.getText(), "[[Notes/TODO|Tasks]]");

  // 5. Test AmazeSuggest: no bogus "Invalid date" fallback on unmatched queries
  const unmatched = suggest.getSuggestions({ query: "xyznotarealitem" } as any);
  assert.strictEqual(unmatched.length, 0, "Unmatched query must not emit a bogus 'Invalid date' suggestion");

  // Test AmazeSuggest: "@Friday Standup" returns File only, not bogus Date
  const fridayStandup = suggest.getSuggestions({ query: "Friday Standup" } as any);
  assert.strictEqual(fridayStandup.length, 1);
  assert.strictEqual(fridayStandup[0].category, "file");

  // 6. Test AmazeSuggest.onTrigger behavior
  const triggerEditor = createMockEditor("Hello @2026-10-26\nNext line\nemail@test.com\n`@Today`");
  // Re-triggering mid-query without active context works
  const trig1 = suggest.onTrigger({ line: 0, ch: 17 }, triggerEditor as any, null);
  assert.deepStrictEqual(trig1, {
    start: { line: 0, ch: 6 },
    end: { line: 0, ch: 17 },
    query: "2026-10-26",
  });
  // Moving to another line closes active context
  suggest.context = { start: { line: 0, ch: 6 }, end: { line: 0, ch: 17 }, query: "2026-10-26" } as any;
  assert.strictEqual(suggest.onTrigger({ line: 1, ch: 4 }, triggerEditor as any, null), null);
  suggest.context = null;
  // Email address and inline code do not trigger
  assert.strictEqual(suggest.onTrigger({ line: 2, ch: 10 }, triggerEditor as any, null), null);
  assert.strictEqual(suggest.onTrigger({ line: 3, ch: 7 }, triggerEditor as any, null), null);

  // 7. Test generateMarkdownLink encodes spaces in markdown links with and without alias
  plugin.app.vault.getConfig = (key: string) => (key === "useMarkdownLinks" ? true : undefined);
  assert.strictEqual(
    generateMarkdownLink(plugin.app, "December 16, 2026"),
    "[December 16, 2026](December%2016,%202026)"
  );
  assert.strictEqual(
    generateMarkdownLink(plugin.app, "December 16, 2026", "Today"),
    "[Today](December%2016,%202026)"
  );

  console.log("All AmazeComplete tests passed!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
