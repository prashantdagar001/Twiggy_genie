import { useEffect, useState } from 'react';
import { api, type User } from './api.ts';
import { GroupPage } from './Group.tsx';
import { Home } from './Home.tsx';
import { Icon } from './Icon.tsx';
import { SignIn } from './Profile.tsx';

export function App() {
  const [, code] = /^\/group\/([\w-]+)\/?$/.exec(location.pathname) ?? [];
  return code ? <GroupPage code={code} /> : <Account />;
}

function Account() {
  const [user, setUser] = useState<User | null>();
  const [review, setReview] = useState(false);
  useEffect(() => {
    api<{ user: User }>('/me').then((r) => setUser(r.user), () => setUser(null));
  }, []);
  if (user === undefined) return null;
  return user ? <Home user={user} reviewProfile={review} onUser={(u) => { setReview(false); setUser(u); }} /> : <SignIn onUser={(u, check) => { setReview(!!check); setUser(u); }} />;
}

export function ThemeToggle() {
  const [night, setNight] = useState(document.documentElement.dataset.theme === 'night');
  const toggle = () => {
    const theme = night ? 'day' : 'night';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); } catch { /* the choice just will not be remembered */ }
    setNight(!night);
  };
  return (
    <button type="button" className="theme" role="switch" aria-checked={night} aria-label="Night theme" onClick={toggle}>
      <span className={night ? '' : 'on'}><Icon name="sun" /></span><span className={night ? 'on' : ''}><Icon name="moon" /></span>
    </button>
  );
}
