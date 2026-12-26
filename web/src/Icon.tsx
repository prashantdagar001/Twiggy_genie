const PATHS = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5', shop: 'M4 10v11h16V10M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0M10 21v-5h4v5',
  bag: 'M5 8h14l1 13H4zM9 10V7a3 3 0 0 1 6 0v3', heart: 'M12 20.5S3.5 15.5 3.5 9.2A4.7 4.7 0 0 1 12 6.6a4.7 4.7 0 0 1 8.5 2.6c0 6.3-8.5 11.3-8.5 11.3z',
  scooter: 'M6 20a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM18 20a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM8.500 17.500h7c0-3.500-1-6-2.500-11h3M3.500 14c.5-2 2-3 4-3h5M4 7.500h5V11H4z',
  receipt: 'M5 3h14v18l-2.3-1.7L14.3 21 12 19.3 9.700 21l-2.400-1.700L5 21zM9 8h6M9 12h6', pin: 'M12 21s7-6.500 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12zM12 11.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 21c0-4.500 3.500-7 7.500-7s7.500 2.500 7.500 7', sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600 19 19M19 5l-1.400 1.400M6.400 17.600 5 19',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z', bin: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  shield: 'M12 3l8 3v6c0 5-3.500 8-8 9.500C7.500 20 4 17 4 12V6zM8.500 12l2.500 2.500 4.500-5', send: 'M21 3 10 14M21 3l-7 18-4-7-7-4z', mic: 'M12 15a3.500 3.500 0 0 0 3.500-3.500v-5a3.500 3.500 0 0 0-7 0v5A3.500 3.500 0 0 0 12 15zM5 11.500a7 7 0 0 0 14 0M12 18.500V22',
  leaf: 'M5 19C4 9 10 4 20 4c0 10-5 16-13 14M5 21c1-5 4-9 9-11', chilli: 'M15 6c2 8-3 14-12 14 6-2 7-6 7-11 0-4 4-5 5-3zM14 5c0-2 2-3 4-3', arrow: 'M5 12h14M13 6l6 6-6 6', restart: 'M4 12a8 8 0 1 1 2.500 5.800M4 20v-5h5',
} as const;
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, filled }: { name: IconName; filled?: boolean }) => (
  <svg className="icon" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
