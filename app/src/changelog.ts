/** Changelog affiché sur l'accueil. Ajouter les nouveautés en tête, en mots d'utilisateur, dans les trois langues. */
import type { Lang } from "./lib/i18n";

export interface ChangelogEntry {
  version: string;
  date: string; // AAAA-MM-JJ
  items: Record<Lang, string[]>;
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "1.2.0",
    date: "2026-11-09",
    items: {
      en: [
        "New look: darker, calmer interface, a new font and panels as cards",
        "Health turns green, yellow then red; money goes from green to grey",
        "Timeline: freeze time and round end are hatched, the bomb plant stands out",
        "Match view: new Highlights section (multi-kills, grenades that hurt several enemies)",
        "Open a demo straight from a .zip",
        "Interface in English, French and Russian",
        "Fix: deaths at the very start of a round (server restart) are ignored",
      ],
      fr: [
        "Nouveau look : interface plus sombre et plus calme, nouvelle police, panneaux en cartes",
        "La vie passe du vert au jaune puis au rouge, l'argent du vert au gris",
        "Timeline : freeze time et fin de round hachurés, le plant de la bombe ressort",
        "Vue Match : nouvelle section Highlights (multi-kills, grenades qui touchent plusieurs ennemis)",
        "Ouvrir une démo directement depuis un .zip",
        "Interface en anglais, français et russe",
        "Correctif : les morts tout au début d'un round (redémarrage serveur) sont ignorées",
      ],
      ru: [
        "Новый вид: более тёмный и спокойный интерфейс, новый шрифт, панели в виде карточек",
        "Здоровье меняется от зелёного к жёлтому и красному, деньги от зелёного к серому",
        "Таймлайн: фризтайм и конец раунда заштрихованы, установка бомбы хорошо видна",
        "Вид матча: новый раздел «Хайлайты» (мультикиллы, гранаты по нескольким врагам)",
        "Открытие демки прямо из .zip",
        "Интерфейс на английском, французском и русском",
        "Исправление: смерти в самом начале раунда (перезапуск сервера) игнорируются",
      ],
    },
  },
  {
    version: "1.1.0",
    date: "2026-11-08",
    items: {
      en: [
        "Match view: new Mistakes section (deaths under team flash, long team flashes, teammates killed)",
        "Match view: the analysis no longer disappears when you come back from the viewer",
        "Recently opened demos on the home screen",
        "Confirmation before leaving a demo",
        "Map layers as icons, Trails shows each player's trail",
        "Utility details: checkbox, hidden when the round has none",
        "Faster demo loading",
        "Small animations in the interface (turned off if the system reduces motion)",
      ],
      fr: [
        "Vue Match : nouvelle section Erreurs (morts sous flash alliée, flashs alliées longues, coéquipiers tués)",
        "Vue Match : l'analyse ne disparaît plus quand on revient du viewer",
        "Démos récemment ouvertes sur l'accueil",
        "Confirmation avant de quitter une démo",
        "Calques de la carte en icônes, Trajectoires montre la traînée de chaque joueur",
        "Détail utilitaires : case à cocher, masqué quand le round n'en a pas",
        "Chargement des démos plus rapide",
        "Petites animations dans l'interface (coupées si le système réduit les animations)",
      ],
      ru: [
        "Вид матча: новый раздел «Ошибки» (смерти под своей флешкой, долгие свои флешки, убитые союзники)",
        "Вид матча: анализ больше не пропадает при возврате из вьюера",
        "Недавно открытые демки на главном экране",
        "Подтверждение перед выходом из демки",
        "Слои карты в виде иконок, «Траектории» показывают след каждого игрока",
        "Детали гранат: чекбокс, скрыт, если в раунде их нет",
        "Демки загружаются быстрее",
        "Небольшие анимации в интерфейсе (отключаются, если система сокращает анимации)",
      ],
    },
  },
  {
    version: "1.0.0",
    date: "2026-11-06",
    items: {
      en: ["Portable Windows build as a single .exe", "3D view of the maps", "DanCS logo and name"],
      fr: ["Build Windows portable en un seul .exe", "Vue 3D des maps", "Logo et nom DanCS"],
      ru: ["Портативная сборка для Windows в одном .exe", "3D-вид карт", "Логотип и название DanCS"],
    },
  },
  {
    version: "0.x",
    date: "2026-11-05",
    items: {
      en: [
        "CS2 demo import and 2D replay",
        "Icons, sounds and player stats",
        "Vision cone blocked by walls and smokes",
        "Smokes cleared by an HE",
      ],
      fr: [
        "Import de démo CS2 et replay 2D",
        "Icônes, sons et stats des joueurs",
        "Cône de vision coupé par les murs et les smokes",
        "Smokes cassées par une HE",
      ],
      ru: [
        "Импорт демок CS2 и 2D-реплей",
        "Иконки, звуки и статистика игроков",
        "Конус обзора перекрывается стенами и смоками",
        "Смоки, пробитые HE",
      ],
    },
  },
];
