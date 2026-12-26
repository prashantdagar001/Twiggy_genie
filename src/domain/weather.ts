import { CITIES } from './geo.ts';

export interface Weather { celsius: number; feel: 'rainy' | 'hot' | 'cold' | 'pleasant' }
const cache = new Map<string, { at: number; weather?: Weather }>();
const FRESH_MS = 30 * 60_000;
const RETRY_MS = 60_000;

/** Current weather in a city from Open-Meteo. Only the city centre is sent, never the user's address. Undefined when unavailable. */
export async function weatherIn(city: string): Promise<Weather | undefined> {
  const known = cache.get(city);
  if (known && Date.now() - known.at < (known.weather ? FRESH_MS : RETRY_MS)) return known.weather;
  let weather: Weather | undefined;
  try {
    const { lat, lng } = CITIES[city]!;
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`, { signal: AbortSignal.timeout(1500) });
    const { current } = (await res.json()) as { current: { temperature_2m: number; precipitation: number; weather_code: number } };
    const celsius = Math.round(current.temperature_2m);
    // WMO codes from 51 up are drizzle, rain, snow and storms.
    const feel = current.precipitation > 0 || current.weather_code >= 51 ? 'rainy' : celsius >= 33 ? 'hot' : celsius <= 18 ? 'cold' : 'pleasant';
    weather = { celsius, feel };
  } catch {
    // Suggestions simply go without weather.
  }
  cache.set(city, { at: Date.now(), weather });
  return weather;
}
