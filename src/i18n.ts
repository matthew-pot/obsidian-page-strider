import { getLanguage } from "obsidian";
import { en, type Strings } from "./locales/en";
import { de } from "./locales/de";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { id } from "./locales/id";
import { it } from "./locales/it";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { ptBR } from "./locales/pt-BR";
import { ru } from "./locales/ru";
import { tr } from "./locales/tr";
import { uk } from "./locales/uk";
import { vi } from "./locales/vi";
import { zh } from "./locales/zh";
import { zhTW } from "./locales/zh-TW";

/**
 * UI strings, keyed by Obsidian's language codes. English is the default and
 * the fallback for any other language.
 */
export const LOCALES = {
  en,
  de,
  es,
  fr,
  id,
  it,
  ja,
  ko,
  "pt-BR": ptBR,
  ru,
  tr,
  uk,
  vi,
  zh,
  "zh-TW": zhTW,
} satisfies Record<string, Strings>;

export type Locale = keyof typeof LOCALES;

const CODES = Object.keys(LOCALES) as Locale[];

type Key = keyof Strings;
type Args<K extends Key> = Strings[K] extends (...args: infer A) => string ? A : [];

let current: Strings | null = null;

/** Map a language code to a supported locale. Exported for tests. */
export function resolveLocale(code: string): Locale {
  const lang = code.trim().replace(/_/g, "-").toLowerCase();
  const exact = CODES.find((c) => c.toLowerCase() === lang);
  if (exact) return exact;
  const [base, ...rest] = lang.split("-");
  // Obsidian offers both "pt" and "pt-BR"; Brazilian Portuguese is closer for a Portuguese reader than English.
  if (base === "pt") return "pt-BR";
  // Traditional script for Taiwan, Hong Kong and Macau, or an explicit Hant tag; Simplified otherwise.
  if (base === "zh") return rest.some((p) => p === "tw" || p === "hk" || p === "mo" || p === "hant") ? "zh-TW" : "zh";
  return CODES.find((c) => c === base) ?? "en";
}

function detectLanguage(): Locale {
  try {
    // getLanguage() exists from Obsidian 1.8.7, the minimum version.
    return resolveLocale(getLanguage());
  } catch {
    return "en";
  }
}

/** Look up a UI string. Function entries take arguments. */
export function t<K extends Key>(key: K, ...args: Args<K>): string {
  if (!current) current = LOCALES[detectLanguage()];
  const v: unknown = current[key] ?? LOCALES.en[key];
  if (typeof v === "function") return (v as (...a: Args<K>) => string)(...args);
  return typeof v === "string" ? v : key;
}
