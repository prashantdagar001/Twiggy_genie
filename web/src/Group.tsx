import { useEffect, useState } from 'react';
import { DishArt } from './Art.tsx';
import { ThemeToggle } from './App.tsx';
import { api, ApiError, type Dish, type Group } from './api.ts';
import { DishTags, rupees } from './Dish.tsx';
import { Icon } from './Icon.tsx';
import { Brand, DietFields, Field, FieldErrors, useSubmit } from './Profile.tsx';
import { statusLabel } from './Ticket.tsx';

interface GroupView {
  host: string; status: 'open' | 'ordered' | 'closed'; restaurant: { name: string; cuisine: string }; order: { status: string; eta_minutes: number } | null;
  people: Group['members']; me: { id: string; name: string } | null; dishes: Dish[];
}

export const StartGroup = ({ busy, onStart }: { busy: boolean; onStart: () => void }) =>
  <button type="button" className="wide outline start-group" disabled={busy} onClick={onStart}><Icon name="user" />Order with friends</button>;

/** The host's side: the link to share and who has joined. */
export function GroupPanel({ group, busy, onStart, onRemove, onClose }: { group: Group | null; busy: boolean; onStart: () => void; onRemove: (id: string) => void; onClose: () => void }) {
  const [copied, setCopied] = useState('');
  if (!group) return <StartGroup busy={busy} onStart={onStart} />;
  const link = `${location.origin}/group/${group.code}`;
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied('Link copied. Send it to your friends.'), () => setCopied('Copying is blocked here. Select the link instead.'));
  return (
    <section className="group" aria-label="Group order">
      <h3>Order with friends</h3>
      <p className="quiet">Friends open this link and add their own dishes. You review and pay for the whole order.</p>
      <div className="share"><input readOnly aria-label="Group link" value={link} onFocus={(e) => e.target.select()} /><button type="button" className="primary" onClick={() => void copy()}>Copy</button></div>
      <p className="quiet" aria-live="polite">{copied}</p>
      {group.members.length ? <ul>{group.members.map((m) => (
        <li key={m.id}><span><strong>{m.name}</strong> {m.items.length ? rupees(m.total) : 'is choosing'}</span>
          <button type="button" className="bare" disabled={busy} aria-label={`Remove ${m.name} and their dishes`} onClick={() => onRemove(m.id)}><Icon name="bin" /></button></li>
      ))}</ul> : <p className="quiet">Nobody has joined yet.</p>}
      <button type="button" className="link" disabled={busy} onClick={onClose}>Close group order</button>
    </section>
  );
}

/** The page behind the shared link. It needs no account. */
export function GroupPage({ code }: { code: string }) {
  const [view, setView] = useState<GroupView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const show = (v: GroupView) => { setView(v); setError(''); };
  const load = () => api<GroupView>(`/groups/${code}`).then(show, (e: Error) => setError(e.message));

  useEffect(() => {
    void load();
    const events = new EventSource(`/api/groups/${code}/events`);
    events.onmessage = () => void load();
    return () => events.close();
  }, [code]);

  const join = useSubmit(async (form) => show(await api<GroupView>(`/groups/${code}/join`, 'POST', { name: form.get('name'), diet: form.get('diet'), allergens: form.getAll('allergens') })));
  const mine = view?.people.find((p) => p.id === view.me?.id);
  const set = async (dish: string, quantity: number) => {
    setBusy(true);
    await api<GroupView>(`/groups/${code}/items/${dish}`, 'PUT', { quantity }).then(show, (e: Error) => {
      setError(e.message);
      if (e instanceof ApiError && ['GROUP_CLOSED', 'NOT_A_MEMBER'].includes(e.code)) void load();
    });
    setBusy(false);
  };

  return (
    <div className="guest">
      <header><Brand /><ThemeToggle /></header>
      {!view ? <main><h1>{error || 'Opening the group order'}</h1></main> : (
        <main>
          <h1>{view.host}'s <em>group order</em></h1>
          <p>From {view.restaurant.name}, {view.restaurant.cuisine}.</p>
          {view.status === 'ordered' && <p className="recheck" role="status"><strong>{view.host} has placed the order. {view.order && `${statusLabel(view.order.status)}.`}</strong></p>}
          {view.status === 'closed' && <p className="recheck" role="status"><strong>This group order is closed. Ask {view.host} for a new link.</strong></p>}
          {!view.me && view.status === 'open' && (
            <FieldErrors value={join.fields}><form className="card" noValidate onSubmit={join.submit}>
              <h2>Join in</h2>
              <Field label="Your name" name="name" required maxLength={24} autoComplete="given-name" />
              <DietFields legend="Allergies. These dishes stay blocked for you, and nobody else sees this list." />
              <p className="error" aria-live="polite">{join.error}</p>
              <button className="primary" disabled={join.busy}>See the menu</button>
            </form></FieldErrors>
          )}
          {view.me && <>
            <section className="card basket" aria-label="Friends' dishes">
              <h2>What friends are having</h2>
              <ul>{view.people.map((p) => <li key={p.id}><span><strong>{p.id === view.me!.id ? 'You' : p.name}</strong> {p.items.map((i) => `${i.quantity} x ${i.name}`).join(', ') || 'still choosing'}</span><strong>{rupees(p.total)}</strong></li>)}</ul>
              {view.status === 'open' && <p className="quiet">{mine?.items.length ? `Your dishes are in. ${view.host} will place the order.` : `Pick what you like. ${view.host} will place the order.`}</p>}
            </section>
            <p className="error" role="alert">{error}</p>
            {view.status === 'open' && <div className="dishes">{view.dishes.map((d) => {
              const quantity = mine?.items.find((i) => i.dish_id === d.dish_id)?.quantity ?? 0;
              return (
                <article key={d.dish_id} className={`dish${d.can_order ? '' : ' blocked'}`}>
                  <div className="picture"><DishArt name={d.name} /></div>
                  <h3>{d.name}</h3>
                  <p className="price">{rupees(d.price)}</p>
                  <DishTags dish={d} />
                  {!d.can_order ? <p className="why">Not for you: {d.blocked_reasons!.map((why) => why.replace(/^is /, '')).join(', ')}</p>
                    : quantity ? <span className="stepper">
                      <button type="button" disabled={busy} aria-label={`One less ${d.name}`} onClick={() => void set(d.dish_id, quantity - 1)}>−</button><output>{quantity}</output>
                      <button type="button" disabled={busy || quantity >= 5} aria-label={`One more ${d.name}`} onClick={() => void set(d.dish_id, quantity + 1)}>+</button></span>
                    : <button type="button" className="add" disabled={busy} onClick={() => void set(d.dish_id, 1)}>Add</button>}
                </article>
              );
            })}</div>}
          </>}
        </main>
      )}
    </div>
  );
}
