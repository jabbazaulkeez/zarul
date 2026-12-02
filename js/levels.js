// Level ("day") definitions. Each level changes the store layout, the weather/time of day and the rules.
// rate: seconds between customers [start, end] for a 4-player team (scaled up for smaller teams)
// extra: chance a customer wants a 2nd / 3rd item [start, end]
// patience: >1 = customers wait longer, <1 = grumpier
// spills / trash / dust: mess multipliers (0 = none); expire: how often fruit & bread go off
// vip / thief: chance each new customer is a VIP / shoplifter
// rush: [[start fraction, seconds]] — bursts of customers
export const LEVELS = [
  { name: 'Opening Day', emoji: '🎉', layout: 'classic', theme: 'day', dur: 150,
    desc: 'Your first shift at Tanah Merah Mart! Easy customers, no mess. Learn your job.',
    rate: [8, 6], extra: [0.1, 0.35], patience: 1.5, spills: 0, trash: 0.3, regCap: 50, startStorage: 3, delivery: 5, vip: 0, thief: 0, rush: [], dust: 0, expire: 0 },
  { name: 'Busy Morning', emoji: '☀️', layout: 'classic', theme: 'day', dur: 180,
    desc: 'More customers, the first spills and dusty shelves. Cleaner, grab that mop!',
    rate: [7, 4.5], extra: [0.3, 0.6], patience: 1.2, spills: 0.7, trash: 0.8, regCap: 50, startStorage: 3, delivery: 6, vip: 0, thief: 0, rush: [], dust: 0.6, expire: 0 },
  { name: 'Long Aisles', emoji: '🛒', layout: 'aisles', theme: 'day', dur: 180,
    desc: 'Promo stands in the way and the first expired food. Pass items to save time!',
    rate: [6.5, 4], extra: [0.35, 0.7], patience: 1.1, spills: 1, trash: 1, regCap: 50, startStorage: 3, delivery: 6, vip: 0, thief: 0, rush: [[0.55, 18]], dust: 0.8, expire: 0.6 },
  { name: 'VIP Visit', emoji: '👑', layout: 'classic', theme: 'sunset', dur: 200,
    desc: 'Golden VIP customers pay double, but they hate waiting!',
    rate: [6.5, 4], extra: [0.35, 0.7], patience: 1.0, spills: 1, trash: 1, regCap: 50, startStorage: 3, delivery: 6, vip: 0.22, thief: 0, rush: [[0.6, 18]], dust: 1, expire: 0.7 },
  { name: 'Rainy Day', emoji: '🌧️', layout: 'island', theme: 'rain', dur: 200,
    desc: 'Wet shoes = lots of spills near the door. Everybody watch your step!',
    rate: [6, 4], extra: [0.35, 0.7], patience: 1.0, spills: 2.2, trash: 1, regCap: 50, startStorage: 3, delivery: 6, vip: 0.1, thief: 0, rush: [[0.5, 18]], dust: 1, expire: 0.8 },
  { name: 'Tiny Till', emoji: '💵', layout: 'aisles', theme: 'day', dur: 200,
    desc: 'Each till only holds $30. Manager and Cashier must work together!',
    rate: [6, 3.8], extra: [0.4, 0.75], patience: 1.0, spills: 1, trash: 1, regCap: 30, startStorage: 3, delivery: 6, vip: 0.1, thief: 0, rush: [[0.4, 15], [0.8, 15]], dust: 1, expire: 0.8 },
  { name: 'Shoplifters!', emoji: '🦹', layout: 'classic', theme: 'sunset', dur: 210,
    desc: 'Sneaky thieves grab items and run. Bump into them to catch them!',
    rate: [6, 3.8], extra: [0.4, 0.75], patience: 1.0, spills: 1, trash: 1, regCap: 50, startStorage: 3, delivery: 6, vip: 0.08, thief: 0.18, rush: [[0.6, 18]], dust: 1, expire: 0.8 },
  { name: 'Night Shift', emoji: '🌙', layout: 'maze', theme: 'night', dur: 210,
    desc: 'Late-night crowd in a crowded store. Stay close and help each other.',
    rate: [5.5, 3.6], extra: [0.45, 0.8], patience: 0.95, spills: 1.2, trash: 1.3, regCap: 50, startStorage: 3, delivery: 6, vip: 0.1, thief: 0.1, rush: [[0.35, 15], [0.75, 18]], dust: 1.2, expire: 1 },
  { name: 'Supply Crisis', emoji: '🚚', layout: 'island', theme: 'day', dur: 210,
    desc: 'Storage starts almost empty and trucks are slow. Manager, plan ahead!',
    rate: [6, 3.8], extra: [0.45, 0.8], patience: 1.0, spills: 1, trash: 1, regCap: 50, startStorage: 1, delivery: 11, vip: 0.1, thief: 0.08, rush: [[0.6, 18]], dust: 1, expire: 1.2 },
  { name: 'Weekend Madness', emoji: '🤪', layout: 'aisles', theme: 'sunset', dur: 220,
    desc: 'Big families with big shopping lists. Three rush hours!',
    rate: [5, 3.3], extra: [0.6, 0.9], patience: 0.95, spills: 1.3, trash: 1.4, regCap: 50, startStorage: 3, delivery: 6, vip: 0.12, thief: 0.1, rush: [[0.25, 15], [0.55, 15], [0.85, 15]], dust: 1.2, expire: 1 },
  { name: 'Storm Sale', emoji: '⛈️', layout: 'maze', theme: 'rain', dur: 230,
    desc: 'Huge sale during a storm. Slippery, busy and full of thieves!',
    rate: [5, 3.2], extra: [0.55, 0.9], patience: 0.9, spills: 2, trash: 1.4, regCap: 40, startStorage: 2, delivery: 8, vip: 0.15, thief: 0.15, rush: [[0.4, 18], [0.8, 18]], dust: 1.3, expire: 1.2 },
  { name: 'Grand Finale', emoji: '🔥', layout: 'island', theme: 'night', dur: 240,
    desc: 'Everything at once. Only a perfect team survives the final shift!',
    rate: [4.6, 3.0], extra: [0.6, 0.95], patience: 0.85, spills: 1.8, trash: 1.6, regCap: 35, startStorage: 2, delivery: 8, vip: 0.18, thief: 0.15, rush: [[0.3, 18], [0.6, 18], [0.88, 15]], dust: 1.4, expire: 1.3 },
];

export const THEMES = {
  day:    { sky: 0x9fd8f5, grass: 0x86cf6a, hemi: 1.1, sun: 1.6, sunColor: 0xffffff, rain: false },
  sunset: { sky: 0xffb38a, grass: 0x8fbf5a, hemi: 0.95, sun: 1.4, sunColor: 0xffd0a0, rain: false },
  rain:   { sky: 0x7d8ea3, grass: 0x6a9e5a, hemi: 0.9, sun: 0.9, sunColor: 0xd8e4ff, rain: true },
  night:  { sky: 0x1c2140, grass: 0x2f5a3a, hemi: 0.75, sun: 0.7, sunColor: 0x9fb0ff, rain: false, lamps: true },
};
