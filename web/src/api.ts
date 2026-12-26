export interface User {
  id: string; name: string; email: string | null; city: string; address: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg'; allergens: string[]; budget: number | null; phone: string | null;
}
export interface Dish {
  dish_id: string; name: string; price: number; veg_type: 'veg' | 'egg' | 'nonveg'; spice_level: number; allergens: string[];
  restaurant_id?: string; restaurant_name?: string; cuisine?: string; eta_minutes?: number; can_order?: boolean; blocked_reasons?: string[];
}
export interface Restaurant {
  restaurant_id: string; name: string; cuisine: string; rating: number; is_open: boolean; open_hours: string; travel_minutes: number; matching_dishes?: Dish[];
}
export interface CartItem { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: string; spice_level: number; allergens: string[]; for_person?: string }
export interface Group { code: string; members: { id: string; name: string; total: number; items: { dish_id: string; name: string; price: number; quantity: number }[] }[] }
export interface Cart {
  restaurant: { restaurant_id: string; name: string } | null; items: CartItem[]; total: number; eta_minutes: number | null;
  order_limits: { diet: string | null; avoid_allergens: string[] };
}
export interface Order {
  order_id: string; status: string; restaurant: { name: string }; items: { dish_id: string; name: string; price: number; quantity: number }[];
  total: number; eta_minutes: number; delivery_address: string; placed_at: string; can_cancel: boolean; history: { status: string; at: string }[];
}
export interface Preview { cart: Cart; delivery_address: string; second_confirmation_reasons: string[] }
export type GenieEvent =
  | { type: 'text'; delta: string }
  | { type: 'warning'; text: string }
  | { type: 'tool'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; ok: boolean; summary: string }
  | { type: 'dishes'; dishes: Dish[] }
  | { type: 'cart'; cart: Cart }
  | { type: 'preview'; preview: Preview; second: boolean }
  | { type: 'order'; order: Order }
  | { type: 'error'; message: string }
  | { type: 'done' };

export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function request(path: string, method = 'GET', body?: unknown): Promise<Response> {
  const res = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const error = (await res.json().catch(() => null))?.error;
    throw new ApiError(error?.code ?? 'NETWORK', error?.message ?? 'Twiggy did not respond. Try again.');
  }
  return res;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await request(path, method, body);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Sends a chat message and reports Genie's events as they stream in. */
export async function chat(message: string, onEvent: (event: GenieEvent) => void): Promise<void> {
  const reader = (await request('/chat', 'POST', { message })).body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let finished = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop()!;
    for (const block of blocks) {
      if (!block.startsWith('data: ')) continue;
      const event = JSON.parse(block.slice(6)) as GenieEvent;
      finished ||= event.type === 'done';
      onEvent(event);
    }
  }
  if (!finished) throw new ApiError('NETWORK', 'The connection dropped. Check your ticket before trying again.');
}
