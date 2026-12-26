import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { ThemeToggle } from './App.tsx';
import { HeroBowl, Mascot, SideScene } from './Art.tsx';
import { api, ApiError, chat, type Cart, type Dish, type Group, type Order, type Restaurant, type User } from './api.ts';
import { DishCard, DishContext, rupees } from './Dish.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Favourites, Orders, Restaurants } from './Pages.tsx';
import { Brand, Connect, ProfileForm } from './Profile.tsx';
import { Feast, statusLabel } from './Ticket.tsx';
import { canListen, hush, speak, useMicrophone } from './voice.ts';

interface Step { id: string; name: string; args: Record<string, unknown>; summary?: string; ok?: boolean }
type Entry =
  | { kind: 'user' | 'note' | 'error'; text: string }
  | { kind: 'genie'; text: string; steps: Step[]; dishes: Dish[]; warning?: string };

const STEP_LABEL: Record<string, string> = {
  search_restaurants: 'Searched nearby kitchens', get_menu: 'Read the menu', add_to_cart: 'Added to your order', update_cart_item: 'Changed your order',
  view_cart: 'Looked at your order', preview_order: 'Checked price, time and allergens', place_order: 'Sent your yes to the kitchen', track_order: 'Checked the order',
  cancel_order: 'Cancelled the order', get_usual: 'Looked up your usual',
};

const PAGES: [Page, IconName, string][] = [['home', 'home', 'Home'], ['restaurants', 'shop', 'Restaurants'], ['orders', 'receipt', 'Orders'], ['favourites', 'heart', 'Favourites']];
type Page = 'home' | 'restaurants' | 'orders' | 'favourites' | 'feast';

/** Words and ideas that fit the time of day. */
function moment(hour: number): { greeting: string; when: string; ideas: string[] } {
  if (hour >= 5 && hour < 11) return { greeting: 'Good morning', when: 'this morning?', ideas: ['Idli or dosa, quick', 'Breakfast under ₹250', 'Something mild, no dairy'] };
  if (hour >= 11 && hour < 16) return { greeting: 'Good afternoon', when: 'for lunch?', ideas: ['Lunch under ₹300 in 35 minutes', 'A healthy bowl', 'Something spicy for two'] };
  if (hour >= 16 && hour < 19) return { greeting: 'Good evening', when: 'this evening?', ideas: ['A snack under ₹250', 'Something sweet', 'Kuch teekha snack chahiye'] };
  if (hour >= 19 && hour < 23) return { greeting: 'Good evening', when: 'tonight?', ideas: ['Dinner for two under ₹700', 'Something spicy, no peanuts', 'Kuch halka khana hai'] };
  return { greeting: 'Up late', when: 'tonight?', ideas: ['Late snack under ₹250', 'Something sweet', 'The fastest thing you have'] };
}

/** An idea that suits the weather, shown before the others. */
const WEATHER_IDEA: Record<string, string> = { rainy: 'Something hot and spicy for a rainy day', hot: 'Something light for this heat', cold: 'Something warm for this cold', pleasant: 'Something top rated for this lovely weather' };

/** Shows **bold** as bold; everything else stays plain text. */
const Rich = ({ text }: { text: string }) =>
  <>{text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>))}</>;

function Trace({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  const refused = steps.filter((s) => s.ok === false && s.name !== 'place_order');
  return (
    <div className="trace">
      {refused.map((s) => <p key={s.id} className="refused">{s.summary?.split(/(?<=\.)\s/)[0]}</p>)}
      <details>
        <summary>{steps.at(-1)!.ok === undefined ? `${STEP_LABEL[steps.at(-1)!.name] ?? steps.at(-1)!.name}…` : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}</summary>
        <ol>{steps.map((s) => (
          <li key={s.id}>{s.ok === false ? 'Stopped' : STEP_LABEL[s.name] ?? s.name}{s.summary && <>: {s.summary}</>}<code>{s.name}({JSON.stringify(s.args)})</code></li>
        ))}</ol>
      </details>
    </div>
  );
}

export function Home({ user, reviewProfile, onUser }: { user: User; reviewProfile: boolean; onUser: (user: User | null) => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [second, setSecond] = useState(false);
  const [awaitingYes, setAwaitingYes] = useState(false);
  const [ready, setReady] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [panel, setPanel] = useState<'profile' | 'connect'>('profile');
  const [page, setPage] = useState<Page>('home');
  const [starters, setStarters] = useState<Dish[]>([]);
  const [group, setGroup] = useState<Group | null>(null);
  const [pickingKitchen, setPickingKitchen] = useState(false);
  const [voice, setVoice] = useState(false);
  const [weather, setWeather] = useState<{ celsius: number; feel: string } | null>(null);
  const [favourites, setFavourites] = useState<Set<string>>(new Set());
  const dialog = useRef<HTMLDialogElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const add = (entry: Entry) => setEntries((all) => [...all, entry]);
  const fail = (error: unknown) => add({ kind: 'error', text: error instanceof Error ? error.message : 'Something went wrong.' });
  const loadCart = () => api<Cart>('/cart').then(setCart);
  const loadGroup = () => api<{ group: Group | null }>('/groups/mine').then((r) => setGroup(r.group));
  const loadOrder = () => api<Order>('/orders/latest').then(setOrder, () => setOrder(null)); // 404 means no orders yet

  useEffect(() => {
    api<{ ready: boolean; voice: boolean; awaiting_yes: boolean; messages: { role: 'user' | 'assistant'; text: string }[] }>('/chat').then((c) => {
      setReady(c.ready);
      setVoice(c.voice && canListen);
      setAwaitingYes(c.awaiting_yes);
      setEntries(c.messages.map((m) => (m.role === 'user' ? { kind: 'user', text: m.text } : { kind: 'genie', text: m.text, steps: [], dishes: [] })));
    }).catch(fail);
    void loadCart().catch(fail);
    void loadGroup().catch(fail);
    void loadOrder();
    void api<{ dishes: Dish[] }>('/favourites').then((f) => setFavourites(new Set(f.dishes.map((d) => d.dish_id)))).catch(fail);
    const events = new EventSource('/api/events');
    events.onmessage = (e) => {
      const { status } = JSON.parse(e.data) as { status?: string };
      if (!status) { // a friend changed the group order, so an earlier preview no longer matches
        void Promise.all([loadCart(), loadGroup()]).catch(fail);
        setAwaitingYes(false);
        return setReasons([]);
      }
      void loadOrder();
      if (status !== 'PLACED') add({ kind: 'note', text: statusLabel(status) });
    };
    return () => events.close();
  }, []);

  useEffect(() => { if (reviewProfile) dialog.current?.showModal(); }, [reviewProfile]);

  // Starter cards already respect the profile, so they are fetched again when it changes.
  useEffect(() => {
    void api<{ restaurants: Restaurant[] }>('/restaurants?limit=8').then(({ restaurants }) => {
      const picks: Dish[] = [];
      for (const r of restaurants) {
        const dish = r.matching_dishes?.find((d) => !picks.some((p) => p.name.split(' (')[0] === d.name.split(' (')[0]));
        if (dish && picks.length < 3) picks.push({ ...dish, restaurant_id: r.restaurant_id, restaurant_name: r.name, cuisine: r.cuisine });
      }
      setStarters(picks);
    }).catch(fail);
  }, [user]);

  useEffect(() => { void api<{ weather: typeof weather }>('/weather').then((r) => setWeather(r.weather), () => setWeather(null)); }, [user.city]);

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would take it for a cleanup function.
    void end.current?.scrollIntoView({ block: 'end' });
  }, [entries, page]);

  const say = async (text: string, byVoice = false) => {
    if (busy || !text.trim()) return;
    hush(); // a new message ends whatever is still being read aloud
    setBusy(true);
    setDraft('');
    setEntries((all) => [...all, { kind: 'user', text }, { kind: 'genie', text: '', steps: [], dishes: [] }]);
    setPage('home');
    const update = (change: (entry: Extract<Entry, { kind: 'genie' }>) => Entry) => setEntries((all) => {
      const at = all.findLastIndex((e) => e.kind === 'genie');
      return all.map((e, i) => (i === at && e.kind === 'genie' ? change(e) : e));
    });
    let spoken = '';
    try {
      await chat(text, (event) => {
        switch (event.type) {
          case 'text':
            spoken += event.delta;
            return update((e) => ({ ...e, text: e.text + event.delta }));
          case 'warning':
            spoken += `${event.text}\n`;
            return update((e) => ({ ...e, warning: event.text }));
          case 'tool': return update((e) => ({ ...e, steps: [...e.steps, { id: event.id, name: event.name, args: event.args }] }));
          case 'tool_result': return update((e) => ({ ...e, steps: e.steps.map((s) => (s.id === event.id ? { ...s, ok: event.ok, summary: event.summary } : s)) }));
          case 'dishes': return update((e) => ({ ...e, dishes: event.dishes }));
          case 'cart':
            setCart(event.cart);
            setAwaitingYes(false);
            return setReasons([]);
          case 'preview':
            setCart(event.preview.cart);
            setAwaitingYes(true);
            setSecond(event.second);
            return setReasons(event.preview.second_confirmation_reasons);
          case 'order':
            setAwaitingYes(false);
            setReasons([]);
            return setOrder(event.order);
          case 'error': return add({ kind: 'error', text: event.message });
        }
      });
      // Spoken to, it speaks back; typed to, it only types.
      if (byVoice && spoken) void speak(spoken).catch((e: Error) => add({ kind: 'note', text: e.message }));
    } catch (error) {
      fail(error);
    }
    // The server decides whether a yes is pending; ask it instead of guessing from the event order.
    await Promise.all([loadCart(), loadOrder(), api<{ awaiting_yes: boolean }>('/chat').then((c) => setAwaitingYes(c.awaiting_yes))]).catch(fail);
    setBusy(false);
  };

  const mic = useMicrophone({ onWords: setDraft, onHeard: (heard) => void say(heard, true), onProblem: (text) => add({ kind: 'error', text }) });
  /** Opens the running group, starts one from the order's kitchen, or asks for a kitchen first. */
  const orderWithFriends = () => {
    if (group) return setPage('feast');
    if (cart?.restaurant) return void startGroup();
    setPickingKitchen(true);
    setPage('restaurants');
  };
  const startGroup = (restaurant_id?: string) => api<{ group: Group }>('/groups', 'POST', { restaurant_id }).then((r) => {
    setGroup(r.group);
    setPickingKitchen(false);
    setPage('feast');
    return loadCart();
  }).catch(problem);
  const removeFriend = (id: string) => api(`/groups/mine/members/${id}`, 'DELETE').catch(problem); // the event stream refreshes the order
  const closeGroup = () => { if (confirm('Close the group order? Dishes your friends added will be removed.')) void api('/groups/mine', 'DELETE').catch(problem); };
  const cartChanged = (c: Cart) => {
    setCart(c);
    setAwaitingYes(false); // the old preview no longer matches
    setReasons([]);
  };
  const problem = (error: unknown) => {
    setPage('home'); // where messages are shown
    fail(error);
  };
  const changeQuantity = (dishId: string, quantity: number) => api<Cart>(`/cart/items/${dishId}`, 'PUT', { quantity }).then(cartChanged).catch(problem);
  const addDish = async (dish: Dish) => {
    const put = (replace_cart: boolean) => api<Cart>('/cart/items', 'POST', { dish_id: dish.dish_id, quantity: 1, replace_cart }).then(cartChanged);
    try {
      await put(false);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'DIFFERENT_RESTAURANT')) return problem(error);
      if (confirm(`An order comes from one restaurant. Clear your order from ${cart?.restaurant?.name} and start with ${dish.name}?`)) await put(true).catch(problem);
    }
  };
  const toggleFavourite = (dishId: string) => {
    const on = !favourites.has(dishId);
    void api(`/favourites/${dishId}`, on ? 'PUT' : 'DELETE').then(() => setFavourites((all) => {
      const next = new Set(all);
      if (on) next.add(dishId);
      else next.delete(dishId);
      return next;
    })).catch(problem);
  };
  const cancel = (id: string) => api<Order>(`/orders/${id}/cancel`, 'POST').then(setOrder).catch(problem);
  const startOver = () => (!group || confirm('Start over? This also closes your group order.')) && api('/chat', 'DELETE').then(() => {
    setEntries([]);
    setAwaitingYes(false);
    setReasons([]);
    return loadCart();
  }).catch(fail);
  const logout = () => api('/auth/logout', 'POST').then(() => onUser(null)).catch(fail);
  const open = (which: typeof panel) => {
    setPanel(which);
    dialog.current?.showModal();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void say(draft.trim());
  };

  const { greeting, when, ideas: usual } = moment(new Date().getHours());
  const weatherIdea = weather && WEATHER_IDEA[weather.feel];
  const ideas = weatherIdea ? [weatherIdea, ...usual.slice(0, 2)] : usual;
  const itemCount = cart?.items.reduce((n, item) => n + item.quantity, 0) ?? 0;
  const actions = { favourites, inCart: new Set(cart?.items.map((i) => i.dish_id)), busy, add: (d: Dish) => void addDish(d), toggleFavourite };

  return (
    <DishContext value={actions}>
      <div className={`shell on-${page}`}>
        <header>
          <Brand />
          <p className="greeting">{greeting}, {user.name.split(' ')[0]}</p>
          <button type="button" className="pill place" onClick={() => open('profile')}><Icon name="pin" /><span>Delivering to <strong>{user.address}</strong></span></button>
          <ThemeToggle />
          <button type="button" className="round" aria-label="Account" onClick={() => open('profile')}><Icon name="user" /></button>
        </header>

        <nav aria-label="Main">
          {PAGES.map(([id, icon, label]) => <button type="button" key={id} aria-current={page === id ? 'page' : undefined} onClick={() => { setPickingKitchen(false); setPage(id); }}><Icon name={icon} />{label}</button>)}
          <button type="button" className="feast-tab" aria-current={page === 'feast' ? 'page' : undefined} onClick={() => setPage('feast')}><Icon name="bag" />Feast{itemCount > 0 && <b>{itemCount}</b>}</button>
          <SideScene />
        </nav>

        <main>
          {page === 'restaurants' && <Restaurants city={user.city} forGroup={pickingKitchen} onGroup={(id) => void startGroup(id)} />}
          {page === 'orders' && <Orders version={`${order?.order_id} ${order?.status}`} groupOpen={!!group} onFriends={orderWithFriends} />}
          {page === 'favourites' && <Favourites ids={favourites} />}
          <section className="talk" hidden={page !== 'home' && page !== 'feast'}>
            <div className="entries">
              <div className={entries.length ? 'hero small' : 'hero'}>
                <h1>What sounds good <em>{when}</em></h1>
                {!entries.length && <p>Tell me what you are craving and I will find something lovely.</p>}
                {weather && <p className="weather">{weather.celsius}°C and {weather.feel} in {user.city}</p>}
                <HeroBowl />
              </div>
              {!entries.length && starters.length > 0 && (
                <div className="line genie"><Mascot />
                  <div><p className="bubble">These are well rated near you{user.allergens.length ? ' and safe for your allergies' : ''}.</p>
                    <div className="dishes">{starters.map((d) => <DishCard key={d.dish_id} dish={d} />)}</div></div>
                </div>
              )}
              {entries.map((entry, i) => (entry.kind === 'genie' ? (
                <div key={i} className="line genie"><Mascot />
                  <div>
                    <Trace steps={entry.steps} />
                    {entry.warning && <p className="warning" role="alert"><Icon name="shield" /><span><strong>Allergy warning</strong><br /><Rich text={entry.warning} /></span></p>}
                    {entry.dishes.length > 0 && <div className="dishes">{entry.dishes.map((d, n) => <DishCard key={d.dish_id} dish={d} best={n === 0} />)}</div>}
                    {entry.text ? <p className="bubble"><Rich text={entry.text} /></p> : busy && i === entries.length - 1 && <p className="bubble waiting">Looking around the kitchens</p>}
                  </div>
                </div>
              ) : <p key={i} className={entry.kind === 'user' ? 'bubble user' : entry.kind}>{entry.text}</p>))}
              <div ref={end} />
            </div>
            {awaitingYes && cart && <button type="button" className="primary quick-yes" disabled={busy} onClick={() => void say('Yes')}>{second ? 'Yes, I am sure:' : 'Yes, order for'} {rupees(cart.total)}</button>}
            <div className="chips"><button type="button" className="friends" onClick={orderWithFriends}><Icon name="user" />{group ? 'Your group order' : 'Order with friends'}</button>{ideas.map((idea) => <button type="button" key={idea} disabled={!ready || busy} onClick={() => void say(idea)}>{idea}</button>)}</div>
            {!ready && <p className="error" role="status">You can browse and fill your order, but Genie needs a language model to chat. Add LLM_API_KEY and LLM_MODEL to .env and restart.</p>}
            <form className="composer" onSubmit={submit}>
              <input aria-label="Message Genie" placeholder={mic.listening ? 'Listening' : awaitingYes ? 'Say yes, or change something' : 'Tell me what you are craving'} value={draft} maxLength={1000} disabled={!ready} onChange={(e) => setDraft(e.target.value)} />
              {entries.length > 0 && <button type="button" className="bare" aria-label="Start over" title="Start over" disabled={busy} onClick={startOver}><Icon name="restart" /></button>}
              {voice && <button type="button" className="bare mic" aria-pressed={mic.listening} aria-label={mic.listening ? 'Stop listening' : 'Speak'} title="Speak" disabled={!ready || busy} onClick={mic.toggle}><Icon name="mic" /></button>}
              <button className="primary round" aria-label="Send" disabled={!ready || busy || !draft.trim()}><Icon name="send" /></button>
            </form>
          </section>
        </main>

        <Feast user={user} cart={cart} order={order} reasons={reasons} second={second} awaitingYes={awaitingYes} busy={busy} ready={ready} onQuantity={changeQuantity} onSay={(t) => void say(t)} onCancel={cancel} onAddMore={() => setPage('restaurants')}
          group={group} onGroup={orderWithFriends} onRemoveFriend={(id) => void removeFriend(id)} onCloseGroup={closeGroup} />

        <dialog ref={dialog} aria-label="Account">
          <div className="account">
            <button type="button" aria-pressed={panel === 'profile'} onClick={() => setPanel('profile')}>Profile</button>
            <button type="button" aria-pressed={panel === 'connect'} onClick={() => setPanel('connect')}>Connect an assistant</button>
            <button type="button" onClick={logout}>Log out</button>
            <button type="button" className="link" onClick={() => dialog.current?.close()}>Close</button>
          </div>
          {panel === 'profile'
            ? <ProfileForm user={user} notice={reviewProfile ? 'This email already had an account, so we moved it to your Google login and turned off its old password. Check that these details are yours, especially the address and allergies.' : undefined} onSaved={(u) => { onUser(u); setAwaitingYes(false); dialog.current?.close(); }} />
            : <Connect />}
        </dialog>
      </div>
    </DishContext>
  );
}
