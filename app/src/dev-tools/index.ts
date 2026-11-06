// Outils internes de préparation des données (classification des strats T).
// Chargé seulement en mode Vite "devtools" (npm run tauri:tools), voir main.tsx.
import { mapOverlays, mapPanels, timelinePanels } from "../viewer/extensions";
import { zoneOverlay } from "./zoneOverlay";
import { ZonePanel } from "./ZonePanel";
import { ProposalPanel } from "./ProposalPanel";
import { LabelPanel } from "./LabelPanel";
import { TimelineMarks } from "./TimelineMarks";
import { startSmartPlayback, summaryOverlay } from "./playback";
import "./dev-tools.css";

mapOverlays.push(zoneOverlay, summaryOverlay);
mapPanels.push(ZonePanel, ProposalPanel, LabelPanel);
timelinePanels.push(TimelineMarks);
startSmartPlayback();
