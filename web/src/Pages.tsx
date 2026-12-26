import { useEffect, useState, type FormEvent } from 'react';
import { api, type Dish, type Order, type Restaurant } from './api.ts';
import { DishCard, rupees } from './Dish.tsx';
import { statusLabel } from './Ticket.tsx';

const CUISINES = ['Biryani', 'Chinese', 'Desserts', 'Healthy', 'North Indian', 'Seafood', 'South Indian', 'Street Food'];

export function Restaurants({ city, forGroup, onGroup }: { city: string; forGroup: boolean; onGroup: (restaurantId: string) => void }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [found, setFound] = useState<{ restaurants: Restaurant[]; note: string }>();
  const [menu, setMenu] = useState<{ restaurant: Restaurant; dishes: Dish[] }>();
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true; // a slow answer to an old search must not replace a newer one
    const filters = new URLSearchParams({ limit: '20', include_closed: 'true', ...(query && { query }), ...(cuisine && { cuisine }) });
    api<{ restaurants: Restaurant[]; note: string }>(`/restaurants?${filters}`).then((r) => {
      if (!current) return;
      setFound(r);
      setError('');
    }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [query, cuisine]);

  const open = (id: string) => api<{ restaurant: Restaurant; dishes: Dish[] }>(`/restaurants/${id}/menu`).then(setMenu, (e: Error) => setError(e.message));
  if (menu) {
    const r = menu.restaurant;
    return (
      <div className="page">
        <button type="button" className="link" onClick={() => setMenu(undefined)}>Back to restaurants</button>
        <h1>{r.name}</h1>
        <p>{r.cuisine}. Rated {r.rating}, {r.travel_minutes} min away. {r.is_open ? `Open ${r.open_hours}.` : 'Closed, so it cannot take orders.'}</p>
        {r.is_open && <p><button type="button" onClick={() => onGroup(r.restaurant_id)}>Order with friends from here</button></p>}
        <div className="dishes">{menu.dishes.map((d) => <DishCard key={d.dish_id} dish={d} />)}</div>
      </div>
    );
  }
  return (
    <div className="page">
      <h1>{forGroup ? 'Pick a kitchen for your group' : `Kitchens in ${city}`}</h1>
      {forGroup && <p>A group order comes from one kitchen. Choose it here and you get a link to send your friends.</p>}
      <form className="find" onSubmit={(e: FormEvent) => { e.preventDefault(); setQuery(text.trim()); }}>
        <input type="search" aria-label="Search dishes or restaurants" placeholder="Paneer, noodles, Chaat Hub" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="primary">Search</button>
      </form>
      <div className="chips">{CUISINES.map((c) => <button type="button" key={c} aria-pressed={cuisine === c} onClick={() => setCuisine(cuisine === c ? '' : c)}>{c}</button>)}</div>
      <p className="error" aria-live="polite">{error}</p>
      {found?.note && <p>{found.restaurants.length ? 'No exact match. These are the closest.' : 'Nothing here suits your search, diet and allergies. Try another cuisine.'}</p>}
      <ul className="kitchens">{found?.restaurants.map((r) => (
        <li key={r.restaurant_id}>
          <div><h2>{r.name}</h2><p className="quiet">{r.cuisine}. Rated {r.rating}, {r.travel_minutes} min away{r.is_open ? '' : '. Closed now'}</p>
            <p>{r.matching_dishes?.map((d) => d.name).join(', ')}</p></div>
          <div className="choices"><button type="button" onClick={() => void open(r.restaurant_id)}>See menu</button>
            {forGroup && r.is_open && <button type="button" className="primary" onClick={() => onGroup(r.restaurant_id)}>Choose</button>}</div>
        </li>
      ))}</ul>
    </div>
  );
}

export function Orders({ version, groupOpen, onFriends }: { version: string; groupOpen: boolean; onFriends: () => void }) {
  const [orders, setOrders] = useState<Order[]>();
  useEffect(() => { void api<{ orders: Order[] }>('/orders').then((r) => setOrders(r.orders), () => setOrders([])); }, [version]);
  return (
    <div className="page">
      <h1>Your orders</h1>
      <div className="card invite"><div><h2>Order with friends</h2><p className="quiet">{groupOpen ? 'Your group order is open.' : 'Share a link and everyone adds their own dishes.'}</p></div>
        <button type="button" className="primary" onClick={onFriends}>{groupOpen ? 'See group order' : 'Start'}</button></div>
      {orders?.length === 0 && <p>No orders yet. Tell Genie what you are craving to place the first one.</p>}
      <ul className="kitchens">{orders?.map((o) => (
        <li key={o.order_id}>
          <div><h2>{o.restaurant.name}</h2><p>{o.items.map((i) => `${i.quantity} x ${i.name}`).join(', ')}</p>
            <p className="quiet">{new Date(o.placed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}, {o.order_id}</p></div>
          <div className="right"><strong>{rupees(o.total)}</strong><span>{statusLabel(o.status)}</span></div>
        </li>
      ))}</ul>
    </div>
  );
}

export function Favourites({ ids }: { ids: Set<string> }) {
  const [dishes, setDishes] = useState<Dish[]>();
  useEffect(() => { void api<{ dishes: Dish[] }>('/favourites').then((r) => setDishes(r.dishes), () => setDishes([])); }, [ids]);
  return (
    <div className="page">
      <h1>Your favourites</h1>
      {dishes?.length === 0 && <p>Nothing saved yet. Tap the heart on a dish to keep it here.</p>}
      <div className="dishes">{dishes?.map((d) => <DishCard key={d.dish_id} dish={d} />)}</div>
    </div>
  );
}
