// Outils internes de préparation des données (classification des strats T).
// Chargé seulement en mode Vite "devtools" (npm run tauri:tools), voir main.tsx.
import { mapOverlays, mapPanels } from "../viewer/extensions";
import { zoneOverlay } from "./zoneOverlay";
import { ZonePanel } from "./ZonePanel";
import { ProposalPanel } from "./ProposalPanel";
import "./dev-tools.css";

mapOverlays.push(zoneOverlay);
mapPanels.push(ZonePanel, ProposalPanel);
