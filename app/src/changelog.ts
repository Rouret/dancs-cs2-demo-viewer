/** Changelog affiché sur l'accueil. Ajouter les nouveautés en tête, en mots d'utilisateur. */
export interface ChangelogEntry {
  version: string;
  date: string; // AAAA-MM-JJ
  items: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "Prochaine version",
    date: "2026-11-08",
    items: [
      "Vue Match : nouvelle section Erreurs (morts sous flash alliée, flashs alliées longues, coéquipiers tués)",
      "Vue Match : l'analyse ne disparaît plus quand on revient du viewer",
      "Démos récemment ouvertes sur l'accueil",
      "Confirmation avant de quitter une démo",
      "Calques de la carte en icônes, Trajectoires montre la traînée de chaque joueur",
      "Détail utilitaires : case à cocher, masqué quand le round n'en a pas",
      "Chargement des démos plus rapide",
      "Petites animations dans l'interface (coupées si le système réduit les animations)",
    ],
  },
  {
    version: "1.0.0",
    date: "2026-11-06",
    items: [
      "Build Windows portable en un seul .exe",
      "Vue 3D des maps",
      "Logo et nom DanCS",
    ],
  },
  {
    version: "0.x",
    date: "2026-11-05",
    items: [
      "Import de démo CS2 et replay 2D",
      "Icônes, sons et stats des joueurs",
      "Cône de vision coupé par les murs et les smokes",
      "Smokes cassées par une HE",
    ],
  },
];
