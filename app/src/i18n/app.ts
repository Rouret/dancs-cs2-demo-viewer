// Textes de l'accueil et du chargement (App.tsx).
import { messages } from "../lib/i18n";

export const m = messages({
  en: {
    dropToOpen: "Drop the demo to open it",
    dialogFilter: "CS2 demo",
    lead: "2D and 3D replay and analysis of CS2 demos, locally.",
    openDemo: "Open a demo",
    dropHint: "or drag a .dem or .zip file into the window",
    reopenFailed: "Couldn't reopen {file} – the file may have been moved or deleted. It was removed from recents.",
    recentsAria: "Recent demos",
    recentsTitle: "Recently opened",
    whatsNew: "What's new",
    opening: "Opening the demo…",
    mb: "{n} MB",
  },
  fr: {
    dropToOpen: "Lâche la démo pour l'ouvrir",
    dialogFilter: "Démo CS2",
    lead: "Replay 2D et 3D et analyse de démos CS2, en local.",
    openDemo: "Ouvrir une démo",
    dropHint: "ou glisse un fichier .dem ou .zip dans la fenêtre",
    reopenFailed: "Impossible de rouvrir {file} – le fichier a peut-être été déplacé ou supprimé. Il a été retiré des récents.",
    recentsAria: "Démos récentes",
    recentsTitle: "Récemment ouvertes",
    whatsNew: "Nouveautés",
    opening: "Ouverture de la démo…",
    mb: "{n} Mo",
  },
  ru: {
    dropToOpen: "Отпусти демку, чтобы открыть её",
    dialogFilter: "Демка CS2",
    lead: "2D- и 3D-реплей и разбор демок CS2 прямо на компьютере.",
    openDemo: "Открыть демку",
    dropHint: "или перетащи файл .dem или .zip в окно",
    reopenFailed: "Не удалось снова открыть {file} – возможно, файл перемещён или удалён. Он убран из недавних.",
    recentsAria: "Недавние демки",
    recentsTitle: "Недавно открытые",
    whatsNew: "Что нового",
    opening: "Открываем демку…",
    mb: "{n} МБ",
  },
});
