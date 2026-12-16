import { App, PluginSettingTab, Setting, SettingDefinitionItem, SliderComponent, requireApiVersion } from "obsidian";
import type PageStrider from "./main";
import { t } from "./i18n";

export interface StriderSettings {
  /** Open notes in continuous view automatically (on by default) */
  autoOpen: boolean;
  /** Reading range: stay in the folder or continue into the next */
  crossFolders: boolean;
  /** Preload distance, in screen heights */
  prefetchScreens: number;
  /** Notes kept rendered on each side of the current one */
  keepRendered: number;
  /** Show note titles */
  showHeader: boolean;
  /** Show frontmatter */
  showFrontmatter: boolean;
  /** Leave out notes matched by Settings → Files and links → Excluded files */
  skipExcluded: boolean;
  /** Large note threshold, in characters */
  largeNoteChars: number;
}

export const DEFAULT_SETTINGS: StriderSettings = {
  autoOpen: true,
  crossFolders: true,
  prefetchScreens: 1,
  keepRendered: 3,
  showHeader: true,
  showFrontmatter: false,
  skipExcluded: true,
  largeNoteChars: 5e4,
};

/** The smallest large note threshold accepted, in characters. */
export const MIN_LARGE_NOTE_CHARS = 1000;

/**
 * Version of the saved settings. 2: reading on into the next folder became the default (1.6.0). Settings
 * saved before then hold the old default `crossFolders: false`, which cannot be told apart from a choice,
 * so they are moved to the new default once; a choice made after that is kept.
 */
export const SETTINGS_VERSION = 2;

/** Merges saved data over the defaults, keeping only known keys whose type matches. */
export function mergeSettings(data: unknown): StriderSettings {
  const out: StriderSettings = { ...DEFAULT_SETTINGS };
  if (!data || typeof data !== "object") return out;
  const src = data as Record<string, unknown>;
  const target = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof StriderSettings)[]) {
    if (typeof src[key] === typeof DEFAULT_SETTINGS[key]) target[key] = src[key];
  }
  const version = typeof src.settingsVersion === "number" ? src.settingsVersion : 1;
  if (version < 2) out.crossFolders = DEFAULT_SETTINGS.crossFolders;
  if (!Number.isFinite(out.largeNoteChars) || out.largeNoteChars < MIN_LARGE_NOTE_CHARS) out.largeNoteChars = DEFAULT_SETTINGS.largeNoteChars;
  return out;
}

/**
 * From Obsidian 1.13.0 a slider always shows its value next to it, and setDynamicTooltip() is deprecated.
 * Earlier versions show the value only through that tooltip, so it is still turned on there.
 */
function showSliderValue(sl: SliderComponent): SliderComponent {
  if (!requireApiVersion("1.13.0")) {
    const legacy = sl as unknown as { setDynamicTooltip?: () => unknown };
    legacy.setDynamicTooltip?.();
  }
  return sl;
}

interface SettingRow {
  name: string;
  desc?: string;
  build: (setting: Setting) => void;
}

export class StriderSettingTab extends PluginSettingTab {
  plugin: PageStrider;

  constructor(app: App, plugin: PageStrider) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /** The settings, shared by the declarative API (1.13.0 and later) and display() (earlier versions). */
  private rows(): SettingRow[] {
    const s = this.plugin.settings;
    // Views are rebuilt once the setting stops changing, not on every step of a slider or every key typed.
    const save = async () => {
      await this.plugin.saveSettings();
      this.plugin.requestRefreshViews();
    };
    return [
      {
        name: t("setAutoOpenName"),
        desc: t("setAutoOpenDesc"),
        build: (setting) => {
          setting.addToggle((tg) => tg.setValue(s.autoOpen).onChange(async (v) => {
            s.autoOpen = v;
            await save();
            if (v) this.plugin.convertAllMarkdownLeaves();
            this.plugin.updateModeIcon();
          }));
        },
      },
      {
        name: t("setScopeName"),
        desc: t("setScopeDesc"),
        build: (setting) => {
          setting.addDropdown((d) => d
            .addOption("same", t("setScopeSame"))
            .addOption("cross", t("setScopeCross"))
            .setValue(s.crossFolders ? "cross" : "same")
            .onChange(async (v) => {
              s.crossFolders = v === "cross";
              await save();
            }));
        },
      },
      {
        name: t("setPrefetchName"),
        desc: t("setPrefetchDesc"),
        build: (setting) => {
          setting.addSlider((sl) => showSliderValue(sl.setLimits(0.5, 4, 0.5).setValue(s.prefetchScreens)).onChange(async (v) => {
            s.prefetchScreens = v;
            await save();
          }));
        },
      },
      {
        name: t("setKeepName"),
        desc: t("setKeepDesc"),
        build: (setting) => {
          setting.addSlider((sl) => showSliderValue(sl.setLimits(1, 10, 1).setValue(s.keepRendered)).onChange(async (v) => {
            s.keepRendered = v;
            await save();
          }));
        },
      },
      {
        name: t("setHeaderName"),
        build: (setting) => {
          setting.addToggle((tg) => tg.setValue(s.showHeader).onChange(async (v) => {
            s.showHeader = v;
            await save();
          }));
        },
      },
      {
        name: t("setFrontmatterName"),
        desc: t("setFrontmatterDesc"),
        build: (setting) => {
          setting.addToggle((tg) => tg.setValue(s.showFrontmatter).onChange(async (v) => {
            s.showFrontmatter = v;
            await save();
          }));
        },
      },
      {
        name: t("setExcludedName"),
        desc: t("setExcludedDesc"),
        build: (setting) => {
          setting.addToggle((tg) => tg.setValue(s.skipExcluded).onChange(async (v) => {
            s.skipExcluded = v;
            await save();
          }));
        },
      },
      {
        name: t("setLargeName"),
        desc: t("setLargeDesc"),
        build: (setting) => {
          setting.addText((tx) => {
            tx.inputEl.type = "number";
            tx.inputEl.min = String(MIN_LARGE_NOTE_CHARS);
            tx.inputEl.step = "1000";
            tx.setValue(String(s.largeNoteChars)).onChange(async (v) => {
              const n = Number(v.trim());
              const ok = Number.isInteger(n) && n >= MIN_LARGE_NOTE_CHARS;
              // A value that cannot be used is marked, and explained, instead of being dropped silently.
              tx.inputEl.toggleClass("ps-invalid", !ok);
              tx.inputEl.setAttr("aria-invalid", ok ? "false" : "true");
              tx.inputEl.title = ok ? "" : t("setLargeInvalid", MIN_LARGE_NOTE_CHARS.toLocaleString());
              if (!ok) return;
              s.largeNoteChars = n;
              await save();
            });
            // On leaving the field, an unusable value is replaced by the one in use.
            tx.inputEl.addEventListener("blur", () => {
              if (!tx.inputEl.hasClass("ps-invalid")) return;
              tx.setValue(String(s.largeNoteChars));
              tx.inputEl.removeClass("ps-invalid");
              tx.inputEl.setAttr("aria-invalid", "false");
              tx.inputEl.title = "";
            });
          });
        },
      },
    ];
  }

  private static applyRow(setting: Setting, row: SettingRow): void {
    setting.setName(row.name);
    if (row.desc) setting.setDesc(row.desc);
    row.build(setting);
  }

  /** Obsidian 1.13.0 and later: settings rendered declaratively and indexed for settings search. */
  override getSettingDefinitions(): SettingDefinitionItem[] {
    return this.rows().map((row) => ({
      name: row.name,
      desc: row.desc,
      render: (setting: Setting) => StriderSettingTab.applyRow(setting, row),
    }));
  }

  /** Obsidian before 1.13.0, where getSettingDefinitions() is not called. */
  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const row of this.rows()) StriderSettingTab.applyRow(new Setting(containerEl), row);
  }
}
