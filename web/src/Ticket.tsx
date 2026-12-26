import { useState } from 'react';
import { DishArt, Hills } from './Art.tsx';
import type { Cart, Group, Order, User } from './api.ts';
import { rupees } from './Dish.tsx';
import { GroupPanel, StartGroup } from './Group.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { ALLERGENS } from './Profile.tsx';

const STATUS: Record<string, string> = {
  PLACED: 'Order placed', ACCEPTED: 'Kitchen accepted', PREPARING: 'Being cooked', OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', CANCELLED: 'Cancelled',
};
const STOPS: [status: string, icon: IconName][] = [['PLACED', 'receipt'], ['PREPARING', 'shop'], ['OUT_FOR_DELIVERY', 'scooter'], ['DELIVERED', 'home']];
/** What each status says, and how far along the line it sits. */
const PROGRESS: Record<string, { title: string; line: number; story: (kitchen: string) => string }> = {
  PLACED: { title: 'Order received', line: 10, story: (k) => `Waiting for ${k} to accept your order.` },
  ACCEPTED: { title: 'Kitchen said yes', line: 24, story: (k) => `${k} has accepted your order and is about to start.` },
  PREPARING: { title: 'Preparing your order', line: 50, story: (k) => `${k} is cooking your order.` },
  OUT_FOR_DELIVERY: { title: 'On the way to you', line: 84, story: (k) => `Your food has left ${k}.` },
  DELIVERED: { title: 'Enjoy your feast', line: 100, story: (k) => `Your order from ${k} has arrived.` },
  CANCELLED: { title: 'Order cancelled', line: 0, story: (k) => `${k} will not prepare this order.` },
};
const clock = (at: string | number) => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
export const statusLabel = (status: string) => STATUS[status] ?? status;
const allergenLabel = (id: string) => (ALLERGENS.find(([value]) => value === id)?.[1] ?? id).toLowerCase();

interface Props {
  user: User; cart: Cart | null; order: Order | null; reasons: string[]; second: boolean; awaitingYes: boolean; busy: boolean; ready: boolean;
  onQuantity: (dishId: string, quantity: number) => void; onSay: (text: string) => void; onCancel: (orderId: string) => void; onAddMore: () => void;
  group: Group | null; onGroup: () => void; onRemoveFriend: (id: string) => void; onCloseGroup: () => void;
}

export function Feast(props: Props) {
  const { cart, order } = props;
  return <aside className="feast">{cart && (cart.items.length || props.group) ? <>{order && !['DELIVERED', 'CANCELLED'].includes(order.status) && <section className="card running" aria-label="Order on its way"><Tracker order={order} /></section>}<Draft {...props} cart={cart} /></> : order ? <Placed {...props} order={order} /> : <Empty {...props} />}<Hills /></aside>;
}

const Heading = ({ children }: { children: string }) => <h2 className="feast-title"><Icon name="bag" /><span>{children}</span></h2>;

const Empty = ({ busy, onGroup }: Props) => (
  <section className="card" aria-label="Your order"><Heading>Your little feast</Heading><p className="quiet">Nothing here yet. Dishes appear as you or Genie add them, and nothing is ordered until you say yes.</p><StartGroup busy={busy} onStart={onGroup} /></section>
);

function Draft({ user, cart, reasons, second, awaitingYes, busy, ready, onQuantity, onSay, group, onGroup, onRemoveFriend, onCloseGroup }: Props & { cart: Cart }) {
  const avoided = [...new Set([...user.allergens, ...cart.order_limits.avoid_allergens])].map((a) => `No ${allergenLabel(a)}`);
  return (
    <section className="card" aria-label="Your order">
      <Heading>Your little feast</Heading>
      <p className="quiet">From {cart.restaurant?.name}. Not ordered yet.</p>
      <ul className="items">
        {cart.items.map((item) => (
          <li key={`${item.dish_id} ${item.for_person ?? ''}`}>
            <span className="thumb"><DishArt name={item.name} /></span>
            <div>
              <h3>{item.name}</h3>
              <p className="quiet">{item.for_person ? `${item.quantity} for ${item.for_person}, safe for their diet and allergies` : [...avoided, `Spice ${item.spice_level}/5`].join(', ')}</p>
              {!item.for_person && <span className="stepper">
                <button type="button" disabled={busy} aria-label={`One less ${item.name}`} onClick={() => onQuantity(item.dish_id, item.quantity - 1)}>−</button>
                <output>{item.quantity}</output>
                <button type="button" disabled={busy || item.quantity >= 20} aria-label={`One more ${item.name}`} onClick={() => onQuantity(item.dish_id, item.quantity + 1)}>+</button>
              </span>}
            </div>
            <div className="right">{!item.for_person && <button type="button" className="bare" disabled={busy} aria-label={`Remove ${item.name}`} onClick={() => onQuantity(item.dish_id, 0)}><Icon name="bin" /></button>}<strong>{rupees(item.line_total)}</strong></div>
          </li>
        ))}
      </ul>
      <GroupPanel group={group} busy={busy} onStart={onGroup} onRemove={onRemoveFriend} onClose={onCloseGroup} />
      {cart.eta_minutes !== null && <p className="eta"><Icon name="clock" /><span><strong>About {cart.eta_minutes} min</strong><br />to {user.address}</span></p>}
      <p className="total"><span>Total</span><strong>{rupees(cart.total)}</strong></p>
      {reasons.length > 0 && <div className="recheck"><strong>{second ? 'Please confirm once more' : 'This one needs two yeses'}</strong>{reasons.map((r) => <p key={r}>{r}</p>)}</div>}
      {awaitingYes
        ? <button type="button" className="primary wide" disabled={busy} onClick={() => onSay('Yes')}>{second ? 'Yes, I am sure:' : 'Yes, order for'} {rupees(cart.total)}</button>
        : <button type="button" className="primary wide" disabled={busy || !ready || !cart.items.length} onClick={() => onSay('Preview my order')}>Review order <Icon name="arrow" /></button>}
      <p className="checked"><Icon name="shield" /> Diet and allergens checked</p>
    </section>
  );
}

function Tracker({ order }: { order: Order }) {
  const { title, line, story } = PROGRESS[order.status]!;
  const at = new Map(order.history.map((h) => [h.status, h.at]));
  const due = new Date(order.placed_at).getTime() + order.eta_minutes * 60_000;
  return (
    <div className="tracker">
      <h2>{title}</h2>
      {order.status === 'DELIVERED' ? <p>Delivered at <strong>{clock(at.get('DELIVERED')!)}</strong></p>
        : order.status !== 'CANCELLED' && <p>Arrives between <strong>{clock(due)} and {clock(due + 10 * 60_000)}</strong></p>}
      {order.status !== 'CANCELLED' && (
        <ol className="stops">
          <li className="line" aria-hidden="true"><span style={{ width: `${line}%` }} /></li>
          {STOPS.map(([status, icon]) => {
            const time = at.get(status);
            return <li key={status} className={time ? 'done' : ''}><Icon name={icon} /><span className="hidden-text">{STATUS[status]}{time ? ` at ${clock(time)}` : ', not yet'}</span></li>;
          })}
        </ol>
      )}
      <p className="quiet" aria-live="polite">{story(order.restaurant.name)}</p>
    </div>
  );
}

function Placed({ order, busy, onCancel, onAddMore, onGroup }: Props & { order: Order }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card" aria-label="Your order">
      <Tracker order={order} />
      <div className="more">
        <div><h3>{['DELIVERED', 'CANCELLED'].includes(order.status) ? 'Hungry again?' : 'Forgot something?'}</h3><p className="quiet">Add starts a new, separate order.</p></div>
        <button type="button" className="primary" onClick={onAddMore}>Add</button>
      </div>
      <StartGroup busy={busy} onStart={onGroup} />
      <button type="button" className="wide outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide order details' : 'Show order details'}</button>
      {open && <>
        <ul className="items">{order.items.map((i) => <li key={i.dish_id}><span className="thumb"><DishArt name={i.name} /></span><div><h3>{i.name}</h3><p className="quiet">Quantity {i.quantity}</p></div><div className="right"><strong>{rupees(i.price * i.quantity)}</strong></div></li>)}</ul>
        <p className="total"><span>Total, cash on delivery</span><strong>{rupees(order.total)}</strong></p>
        <p className="quiet">{order.order_id}, to {order.delivery_address}. This is a demo kitchen, so orders move faster than the times shown.</p>
      </>}
      {order.can_cancel && <button type="button" className="link" disabled={busy} onClick={() => onCancel(order.order_id)}>Cancel this order</button>}
    </section>
  );
}
