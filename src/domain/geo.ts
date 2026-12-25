export interface Point { lat: number; lng: number }

/** City centres used when an address has no coordinates. */
export const CITIES: Record<string, Point> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const ALIASES: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai', poona: 'Pune' };

export function resolveCity(name: string): string | undefined {
  const key = name.trim().toLowerCase();
  return ALIASES[key] ?? Object.keys(CITIES).find((c) => c.toLowerCase() === key);
}

const ROAD_FACTOR = 1.3; // roads are longer than straight lines
const RIDER_KMH = 30;

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export const travelMinutes = (from: Point, to: Point) => Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / RIDER_KMH) * 60);
