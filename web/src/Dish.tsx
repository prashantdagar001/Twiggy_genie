import { createContext, useContext } from 'react';
import { DishArt } from './Art.tsx';
import type { Dish } from './api.ts';
import { Icon } from './Icon.tsx';

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** What any dish on any page can do. */
export interface DishActions { favourites: Set<string>; inCart: Set<string>; busy: boolean; add: (dish: Dish) => void; toggleFavourite: (dishId: string) => void }
export const DishContext = createContext<DishActions>(null!);

const TYPE = { veg: 'Veg', egg: 'Egg', nonveg: 'Non-veg' } as const;

export function DishTags({ dish }: { dish: Pick<Dish, 'veg_type' | 'spice_level'> }) {
  return (
    <span className="tags">
      <span className={dish.veg_type}>{dish.veg_type === 'veg' && <Icon name="leaf" />}{TYPE[dish.veg_type]}</span>
      {dish.spice_level > 0 && <span className="spice"><Icon name="chilli" />Spice {dish.spice_level}/5</span>}
    </span>
  );
}

export function DishCard({ dish, best }: { dish: Dish; best?: boolean }) {
  const { favourites, inCart, busy, add, toggleFavourite } = useContext(DishContext);
  const loved = favourites.has(dish.dish_id);
  const blocked = dish.can_order === false;
  return (
    <article className={`dish${best ? ' best' : ''}${blocked ? ' blocked' : ''}`}>
      <div className="picture">
        <DishArt name={dish.name} />
        {best && <span className="flag">Top match</span>}
        <button type="button" className="love" aria-pressed={loved} aria-label={`Favourite ${dish.name}`} onClick={() => toggleFavourite(dish.dish_id)}><Icon name="heart" filled={loved} /></button>
      </div>
      <h3>{dish.name}</h3>
      {dish.restaurant_name && <p className="quiet">{dish.restaurant_name}, {dish.cuisine}</p>}
      <p className="price">{rupees(dish.price)}{dish.eta_minutes && <span className="quiet"> {dish.eta_minutes} min</span>}</p>
      <DishTags dish={dish} />
      {blocked
        ? <p className="why">Not for you: {dish.blocked_reasons!.map((why) => why.replace(/^is /, '')).join(', ')}</p>
        : <button type="button" className="add" disabled={busy} onClick={() => add(dish)}>{inCart.has(dish.dish_id) ? 'Add another' : 'Add'}</button>}
    </article>
  );
}
