// Zones de la map : F2 les affiche ou les masque, F3 ouvre l'éditeur, F4 montre les chemins de strats.
import { mapOverlays, mapPanels } from "../viewer/extensions";
import { RoutePanel, routeOverlay } from "./routes";
import { zoneOverlay } from "./zoneOverlay";
import { ZonePanel } from "./ZonePanel";
import "./dev-tools.css";

mapOverlays.push(zoneOverlay, routeOverlay);
mapPanels.push(ZonePanel, RoutePanel);
