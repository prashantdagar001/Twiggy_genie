import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { ThemeToggle } from './App.tsx';
import { HeroBowl, Mascot } from './Art.tsx';
import { api, type User } from './api.ts';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = [['veg', 'Vegetarian'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian'], ['nonveg', 'Non-veg']] as const;
export const ALLERGENS = [['dairy', 'Dairy'], ['egg', 'Egg'], ['gluten', 'Gluten'], ['peanut', 'Peanut'], ['shellfish', 'Shellfish'], ['soy', 'Soy'], ['tree_nut', 'Tree nuts']] as const;

const readProfile = (form: FormData) => ({
  name: String(form.get('name')), city: String(form.get('city')), address: String(form.get('address')), diet: String(form.get('diet')),
  allergens: form.getAll('allergens').map(String), budget: form.get('budget') ? Number(form.get('budget')) : null, phone: String(form.get('phone')),
});

export const FieldErrors = createContext<Record<string, string>>({});

export function Field({ label, hint, ...input }: { label: string; hint?: string; name: string } & InputHTMLAttributes<HTMLInputElement>) {
  const error = useContext(FieldErrors)[input.name];
  const note = error ?? hint;
  return (
    <label>
      {label}
      <input {...input} aria-invalid={!!error} aria-describedby={note ? `${input.name}-note` : undefined} />
      {note && <span id={`${input.name}-note`} className={error ? 'error' : 'quiet'}>{note}</span>}
    </label>
  );
}

function problemWith({ name, validity }: HTMLInputElement): string {
  if (name === 'email') return validity.valueMissing ? 'Enter your email.' : 'Enter a full email, like asha@example.com.';
  if (name === 'password') return validity.valueMissing ? 'Enter a password.' : 'Use at least 8 characters.';
  if (name === 'budget') return 'Enter a whole number from 1 to 1,00,000, or leave it empty.';
  if (name === 'phone') return 'Enter a 10-digit mobile number, or leave it empty.';
  if (name === 'address') return 'Enter the address to deliver to.';
  return 'Enter your name.';
}

export const Brand = () => <strong className="brand"><Mascot size={44} />Twiggy Genie</strong>;

export function useSubmit(action: (form: FormData) => Promise<void>) {
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // The forms are noValidate: the browser's own pop-ups are easy to miss, so problems are written under each field.
    const invalid = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input:invalid')];
    setFields(Object.fromEntries(invalid.map((input) => [input.name, problemWith(input)])));
    setError('');
    if (invalid.length) return invalid[0]!.focus();
    setBusy(true);
    await action(form).catch((e: Error) => setError(e.message));
    setBusy(false);
  };
  const clear = () => { setError(''); setFields({}); };
  return { error, fields, busy, submit, clear };
}

function ProfileFields({ user }: { user?: Partial<User> }) {
  return (
    <>
      <Field label="Name" name="name" required maxLength={80} autoComplete="name" defaultValue={user?.name} />
      <div className="pair">
        <label>City<select name="city" defaultValue={user?.city}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <Field label="Usual budget, ₹ (optional)" name="budget" type="number" min={1} max={100000} step={1} placeholder="500" defaultValue={user?.budget ?? ''} />
      </div>
      <Field label="Delivery address" name="address" required maxLength={300} autoComplete="street-address" defaultValue={user?.address} />
      <Field label="Mobile number (optional)" name="phone" type="tel" maxLength={20} pattern={String.raw`\s*(\+91|0)?[\s\-]*[6-9]([\s\-]*\d){9}\s*`} autoComplete="tel" hint="Only for the delivery rider. Genie and other assistants never see it." defaultValue={user?.phone ?? ''} />
      <DietFields user={user} legend="Allergies. Genie will never add these." />
    </>
  );
}

export function DietFields({ user, legend }: { user?: Partial<User>; legend: string }) {
  return (
    <>
      <fieldset>
        <legend>Diet</legend>
        <div className="picks">
          {DIETS.map(([value, label]) => (
            <label key={value}><input type="radio" name="diet" value={value} defaultChecked={(user?.diet ?? 'veg') === value} /><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{legend}</legend>
        <div className="picks">
          {ALLERGENS.map(([value, label]) => (
            <label key={value}><input type="checkbox" name="allergens" value={value} defaultChecked={user?.allergens?.includes(value)} /><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

interface GoogleButtonApi {
  initialize(options: { client_id: string; callback: (r: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: object): void;
}

/** Google draws its own button and signs the person in on its own page; we only receive a signed note. */
function GoogleButton({ onCredential }: { onCredential: (credential: string) => void }) {
  const place = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const handler = useRef(onCredential);
  handler.current = onCredential;
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const { google_client_id } = await api<{ google_client_id: string | null }>('/config');
      if (!google_client_id) return;
      const page = window as unknown as { google?: { accounts: { id: GoogleButtonApi } } };
      if (!page.google) {
        await new Promise((resolve, reject) => {
          const script = Object.assign(document.createElement('script'), { src: 'https://accounts.google.com/gsi/client', async: true, onload: resolve, onerror: reject });
          document.head.append(script);
        });
      }
      if (!mounted || !place.current) return;
      page.google!.accounts.id.initialize({ client_id: google_client_id, callback: (r) => handler.current(r.credential) });
      page.google!.accounts.id.renderButton(place.current, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: Math.min(400, place.current.clientWidth || 300) });
      setReady(true);
    })().catch(() => { /* blocked or offline: email and password still work */ });
    return () => { mounted = false; };
  }, []);
  return <div className="google"><div ref={place} />{ready && <p className="or">or use your email</p>}</div>;
}

interface SignedIn { user: User; review_profile?: boolean; needs_profile?: undefined }
interface Newcomer { needs_profile: true; name: string; email: string }

export function SignIn({ onUser }: { onUser: (user: User, reviewProfile?: boolean) => void }) {
  const [joining, setJoining] = useState(true);
  const [google, setGoogle] = useState<Newcomer & { credential: string }>();
  const [googleError, setGoogleError] = useState('');
  const withGoogle = async (credential: string, profile?: object) => {
    const result = await api<SignedIn | Newcomer>('/auth/google', 'POST', { credential, profile });
    if (result.needs_profile) setGoogle({ ...result, credential });
    else onUser(result.user, result.review_profile);
  };
  const { error, fields, busy, submit, clear } = useSubmit(async (form) => {
    if (google) return withGoogle(google.credential, readProfile(form));
    const credentials = { email: String(form.get('email')), password: String(form.get('password')) };
    const { user } = await api<{ user: User }>(joining ? '/auth/signup' : '/auth/login', 'POST', joining ? { ...credentials, ...readProfile(form) } : credentials);
    onUser(user);
  });
  return (
    <main className="signin">
      <header><Brand /><ThemeToggle /></header>
      <section className="pitch">
        <h1>Say what you are <em>craving.</em></h1>
        <p>Genie finds it, checks it against your diet and allergies, and lays it out. Nothing is ordered until you say yes.</p>
        <HeroBowl />
      </section>
      <FieldErrors value={fields}><form className="card" noValidate onSubmit={submit}>
        {google ? <><h2>Almost there, {google.name.split(' ')[0] || 'friend'}</h2><p className="quiet">Signed in as {google.email}. Genie needs these to order safely.</p></> : <>
        <h2>{joining ? 'Create your account' : 'Log in'}</h2>
        <GoogleButton onCredential={(credential) => { setGoogleError(''); withGoogle(credential).catch((e: Error) => setGoogleError(e.message)); }} />
        <p className="error" aria-live="polite">{googleError}</p>
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required minLength={joining ? 8 : 1} hint={joining ? 'At least 8 characters' : undefined} autoComplete={joining ? 'new-password' : 'current-password'} />
        </>}
        {(google || joining) && <ProfileFields user={google && { name: google.name }} />}
        <p className="error" aria-live="polite">{error}</p>
        <button className="primary" disabled={busy}>{google ? 'Start ordering' : joining ? 'Create account' : 'Log in'}</button>
        <button type="button" className="link" onClick={() => { clear(); if (google) setGoogle(undefined); else setJoining(!joining); }}>{google ? 'Use a different account' : joining ? 'I already have an account' : 'Create an account instead'}</button>
        <a className="quiet" href="/privacy.html">Privacy</a>
      </form></FieldErrors>
    </main>
  );
}

export function ProfileForm({ user, notice, onSaved }: { user: User; notice?: string; onSaved: (user: User) => void }) {
  const { error, fields, busy, submit } = useSubmit(async (form) => onSaved((await api<{ user: User }>('/me', 'PUT', readProfile(form))).user));
  return (
    <FieldErrors value={fields}><form noValidate onSubmit={submit}>
      <h2>Your profile</h2>
      {notice && <p className="recheck">{notice}</p>}
      <ProfileFields user={user} />
      <p className="error" aria-live="polite">{error}</p>
      <button className="primary" disabled={busy}>Save profile</button>
    </form></FieldErrors>
  );
}

/** Claude Desktop starts local programs only, so it reaches a remote server through the mcp-remote bridge. */
const CLIENTS: Record<string, { steps: string; settings: (url: string, token: string) => string }> = {
  'Claude Desktop': {
    steps: 'Open Settings, Developer, Edit Config, paste this in and restart Claude. It needs Node.js on your computer.',
    settings: (url, token) => JSON.stringify({ mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${TWIGGY_AUTH}'], env: { TWIGGY_AUTH: `Bearer ${token}` } } } }, null, 2),
  },
  Cursor: {
    steps: 'Paste this into .cursor/mcp.json. Other clients that accept a web address and headers use the same values.',
    settings: (url, token) => JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
  },
  'MCP Inspector': {
    steps: 'Run this in a terminal to list the tools.',
    settings: (url, token) => `npx @modelcontextprotocol/inspector --cli ${url} --transport http --header "Authorization: Bearer ${token}" --method tools/list`,
  },
};

export function Connect() {
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const [client, setClient] = useState('Claude Desktop');
  const url = `${location.origin}/mcp`;
  const { steps, settings } = CLIENTS[client]!;
  const text = settings(url, token);
  const copy = () => navigator.clipboard.writeText(text).then(() => setMessage('Copied.'), () => setMessage('Copying is blocked here. Select the text instead.'));
  return (
    <div>
      <h2>Order from another assistant</h2>
      <p>Claude Desktop, Cursor and other MCP clients can order for you with the same safety checks. The server address is <code>{url}</code>.</p>
      {token
        ? <><div className="chips">{Object.keys(CLIENTS).map((name) => <button type="button" key={name} aria-pressed={client === name} onClick={() => { setClient(name); setMessage(''); }}>{name}</button>)}</div>
            <p>{steps} The token is shown only once.</p><pre tabIndex={0}>{text}</pre>
            <button type="button" className="primary" onClick={() => void copy()}>Copy</button></>
        : <><p>Creating a token replaces the previous one.</p>
            <button type="button" className="primary" onClick={() => api<{ token: string }>('/me/mcp-token', 'POST').then((r) => setToken(r.token), (e: Error) => setMessage(e.message))}>Create token</button></>}
      <p aria-live="polite">{message}</p>
    </div>
  );
}
