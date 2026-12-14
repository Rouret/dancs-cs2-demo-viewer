// Langues de l'interface : anglais par défaut, français, russe.
// Chaque zone de l'app a son fichier de textes dans src/i18n/ (messages({ en, fr, ru })) ; les clés
// sont celles de `en`, et fr / ru doivent avoir exactement les mêmes (vérifié par TypeScript).
import { create } from "zustand";

export const LANGS = [
  { key: "en", label: "English" },
  { key: "fr", label: "Français" },
  { key: "ru", label: "Русский" },
] as const;
export type Lang = (typeof LANGS)[number]["key"];

const LANG_KEY = "dancs.lang";

function loadLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (LANGS.some((l) => l.key === v)) return v as Lang;
  } catch {
    /* stockage indisponible : langue par défaut */
  }
  return "en";
}

export const useLang = create<{ lang: Lang; setLang: (l: Lang) => void }>((set) => ({
  lang: loadLang(),
  setLang: (lang) => {
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      /* la langue ne sera pas retenue au prochain lancement */
    }
    document.documentElement.lang = lang;
    set({ lang });
  },
}));
// absent hors navigateur (tests)
if (typeof document !== "undefined") document.documentElement.lang = useLang.getState().lang;

/** Langue courante, hors React (les composants sont remontés au changement de langue, voir App). */
export const lang = () => useLang.getState().lang;

/** Locale des nombres et des dates. */
export const locale = () => ({ en: "en-US", fr: "fr-FR", ru: "ru-RU" })[lang()];

type Vars = Record<string, string | number>;

/** Textes d'une zone. `{nom}` dans un texte est remplacé par vars.nom. */
export function messages<T extends Record<string, string>>(d: { en: T; fr: Record<keyof T, string>; ru: Record<keyof T, string> }) {
  return (key: keyof T, vars?: Vars): string => {
    const s = d[lang()][key] ?? d.en[key];
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
  };
}

/** Pluriel selon la langue : forms = { one, few?, many?, other }. Le russe a trois formes. */
export function plural(n: number, forms: { one: string; few?: string; many?: string; other: string }): string {
  const r = new Intl.PluralRules(locale()).select(n) as "one" | "few" | "many" | "other";
  return (forms[r] ?? forms.other).replace("{n}", String(n));
}
