Copie du parseur CS2 de LaihoE/demoparser (licence MIT, voir LICENSE),
commit 314a253ed51488093b5f28f648694e42b561079f.

Modification : le build.rs de csgoproto est retiré. Il re-téléchargeait les .proto
de CS2 à chaque compilation (non reproductible, et il cassait avec les protos récents).
Le code protobuf déjà généré (csgoproto/src/protobuf.rs) est utilisé tel quel.

Pour mettre à jour : recopier src/parser et src/csgoproto depuis le dépôt d'origine.
Ajout : #![allow(warnings)] en tête de parser/src/lib.rs et csgoproto/src/lib.rs (code tiers).
