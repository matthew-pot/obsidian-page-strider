import { PluginSettingTab, Setting } from "obsidian";
import { t } from "./i18n";

export const DEFAULT_SETTINGS = {
  autoOpen: true,
  // Open notes in continuous view automatically (on by default)
  crossFolders: false,
  // Reading range: stay in the folder or continue into the next
  prefetchScreens: 1,
  // Preload distance, in screen heights
  keepRendered: 3,
  // Notes kept rendered on each side of the current one
  showHeader: true,
  // Show note titles
  showFrontmatter: false,
  // Show frontmatter
  autoExitOffscreen: true,
  // Stop editing when the note scrolls far off screen
  largeNoteChars: 5e4
  // Large note threshold, in characters
};
export const StriderSettingTab = class extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    const save = async () => {
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    };
    containerEl.empty();
    new Setting(containerEl).setName(t("setAutoOpenName")).setDesc(t("setAutoOpenDesc")).addToggle((t) => t.setValue(s.autoOpen).onChange(async (v) => {
      s.autoOpen = v;
      await save();
      if (v) this.plugin.convertAllMarkdownLeaves();
    }));
    new Setting(containerEl).setName(t("setScopeName")).setDesc(t("setScopeDesc")).addDropdown((d) => d.addOption("same", t("setScopeSame")).addOption("cross", t("setScopeCross")).setValue(s.crossFolders ? "cross" : "same").onChange(async (v) => {
        s.crossFolders = v === "cross";
        await save();
      })
    );
    new Setting(containerEl).setName(t("setPrefetchName")).setDesc(t("setPrefetchDesc")).addSlider((sl) => sl.setLimits(0.5, 4, 0.5).setValue(s.prefetchScreens).setDynamicTooltip().onChange(async (v) => {
        s.prefetchScreens = v;
        await save();
      })
    );
    new Setting(containerEl).setName(t("setKeepName")).setDesc(t("setKeepDesc")).addSlider((sl) => sl.setLimits(1, 10, 1).setValue(s.keepRendered).setDynamicTooltip().onChange(async (v) => {
        s.keepRendered = v;
        await save();
      })
    );
    new Setting(containerEl).setName(t("setHeaderName")).addToggle((t) => t.setValue(s.showHeader).onChange(async (v) => {
      s.showHeader = v;
      await save();
    }));
    new Setting(containerEl).setName(t("setFrontmatterName")).addToggle((t) => t.setValue(s.showFrontmatter).onChange(async (v) => {
      s.showFrontmatter = v;
      await save();
    }));
    new Setting(containerEl).setName(t("setAutoExitName")).setDesc(t("setAutoExitDesc")).addToggle((t) => t.setValue(s.autoExitOffscreen).onChange(async (v) => {
      s.autoExitOffscreen = v;
      await save();
    }));
    new Setting(containerEl).setName(t("setLargeName")).setDesc(t("setLargeDesc")).addText((t) => t.setValue(String(s.largeNoteChars)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (Number.isFinite(n) && n >= 1e3) {
          s.largeNoteChars = n;
          await save();
        }
      })
    );
  }
};

