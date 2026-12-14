/** Changelog affiché sur l'accueil. Ajouter les nouveautés en tête, en mots d'utilisateur, dans les trois langues. */
import type { Lang } from "./lib/i18n";

export interface ChangelogEntry {
  version: string;
  date: string; // AAAA-MM-JJ
  items: Record<Lang, string[]>;
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "1.3.0",
    date: "2026-12-14",
    items: {
      en: [
        "Demo library on the home screen: every analysed demo, by team and map, and whole folders added at once",
        "Scouting: a report on a team across all its demos (veto, smokes, molotovs, bomb plants, opening duels)",
        "Analyse the map: utility, plants and opening duels of several demos on one map, with the rounds behind each spot",
        "Buy type filter (pistol, eco, force, full buy) in the Match view, Scouting and the map analysis",
        "Settings: choose the panels to show, clear the cache",
        "Demos already analysed reopen much faster",
        "Radars and icons now come from your own CS2: import them on first launch",
        "3D and vision: the geometry of the maps is downloaded the first time you need it",
        "Much lighter app: about 9 MB instead of 107",
      ],
      fr: [
        "Bibliothèque de démos sur l'accueil : toutes les démos analysées, par équipe et par map, avec ajout d'un dossier entier",
        "Scouting : un rapport sur une équipe à partir de toutes ses démos (veto, smokes, molotovs, plants, premiers duels)",
        "Analyser la map : utilitaires, plants et premiers duels de plusieurs démos sur une seule carte, avec les rounds de chaque spot",
        "Filtre par type d'achat (pistol, éco, force, full buy) dans la vue Match, le Scouting et l'analyse de map",
        "Paramètres : choisir les panneaux affichés, vider le cache",
        "Les démos déjà analysées se rouvrent beaucoup plus vite",
        "Les radars et les icônes viennent maintenant de ton CS2 : importe-les au premier lancement",
        "3D et vision : la géométrie des maps se télécharge la première fois que tu en as besoin",
        "App beaucoup plus légère : environ 9 Mo au lieu de 107",
      ],
      ru: [
        "Библиотека демок на главном экране: все разобранные демки по командам и картам, можно добавить целую папку",
        "Скаутинг: отчёт о команде по всем её демкам (вето, смоки, молотовы, установки бомбы, первые дуэли)",
        "Анализ карты: гранаты, установки бомбы и первые дуэли из нескольких демок на одной карте, с раундами для каждой точки",
        "Фильтр по типу закупки (пистолетный, эко, форс, полная закупка) в виде матча, скаутинге и анализе карты",
        "Настройки: выбор отображаемых панелей и очистка кэша",
        "Уже разобранные демки открываются намного быстрее",
        "Радары и иконки теперь берутся из твоей CS2: импортируй их при первом запуске",
        "3D и обзор: геометрия карт скачивается, когда она понадобится впервые",
        "Приложение стало намного легче: около 9 МБ вместо 107",
      ],
    },
  },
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
