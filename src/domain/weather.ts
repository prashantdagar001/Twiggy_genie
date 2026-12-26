import { CITIES } from './geo.ts';

export interface Weather { celsius: number; feel: 'rainy' | 'hot' | 'cold' | 'pleasant' }
const cache = new Map<string, { at: number; weather?: Weather }>();
const FRESH_MS = 30 * 60_000;
const RETRY_MS = 60_000;

type Reading = { celsius: number; wet: boolean };
const getJson = async (url: string): Promise<any> => {
  const res = await fetch(url, { headers: { 'User-Agent': 'twiggy-genie/1.0' }, signal: AbortSignal.timeout(1500) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
};

/** Both are free and need no key. The second is for hosts whose shared address has used up the first one's limit. */
const SOURCES: ((lat: number, lng: number) => Promise<Reading>)[] = [
  async (lat, lng) => {
    const { current } = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`);
    // WMO codes from 51 up are drizzle, rain, snow and storms.
    return { celsius: current.temperature_2m, wet: current.precipitation > 0 || current.weather_code >= 51 };
  },
  async (lat, lng) => {
    const { properties } = await getJson(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lng}`);
    const { instant, next_1_hours: soon } = properties.timeseries[0].data;
    return { celsius: instant.details.air_temperature, wet: /rain|sleet|snow/.test(soon?.summary.symbol_code ?? '') };
  },
];

/** Current weather in a city. Only the city centre is sent, never the user's address. Undefined when unavailable. */
export async function weatherIn(city: string): Promise<Weather | undefined> {
  const known = cache.get(city);
  if (known && Date.now() - known.at < (known.weather ? FRESH_MS : RETRY_MS)) return known.weather;
  const { lat, lng } = CITIES[city]!;
  let weather: Weather | undefined;
  for (const source of SOURCES) {
    try {
      const { celsius, wet } = await source(lat, lng);
      weather = { celsius: Math.round(celsius), feel: wet ? 'rainy' : celsius >= 33 ? 'hot' : celsius <= 18 ? 'cold' : 'pleasant' };
      break;
    } catch (error) {
      // Suggestions simply go without weather if every source fails.
      console.warn('Weather lookup failed:', error instanceof Error ? error.message : error);
    }
  }
  cache.set(city, { at: Date.now(), weather });
  return weather;
}
