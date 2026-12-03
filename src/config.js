// Default permitted zone (editable live at /boundary in the database). Off the Mangaluru coast.
export const DEFAULT_BOUNDARY = [
  { lat: 12.8, lng: 74.55 },
  { lat: 12.8, lng: 74.72 },
  { lat: 12.95, lng: 74.72 },
  { lat: 12.95, lng: 74.55 },
];

export const NEIGHBOR_RADIUS_NM = 5; // boats this close get "crossed boundary" alerts
export const LOOKAHEAD_MIN = 10; // warn when the boundary is this many minutes ahead
export const SIM_TIME_SCALE = 30; // simulated boats move 30x faster than real time

export const DEMO_BOATS = [
  { id: "demo-sea-lark", name: "Sea Lark", lat: 12.86, lng: 74.69, speed: 8, course: 80 },
  { id: "demo-kestrel", name: "Kestrel", lat: 12.88, lng: 74.68, speed: 6, course: 70 },
  { id: "demo-marigold", name: "Marigold", lat: 12.93, lng: 74.6, speed: 7, course: 350 },
  { id: "demo-tern", name: "Tern", lat: 12.82, lng: 74.58, speed: 9, course: 250 },
];
