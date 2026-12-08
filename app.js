// OliveCord: a Discord-style chat app that runs entirely in the browser.
// Messages travel over the open Nostr relay network, so no server of our own is needed.
import {
  SimplePool, generateSecretKey, getPublicKey, finalizeEvent, nip04, nip19,
} from 'https://cdn.jsdelivr.net/npm/nostr-tools@2.7.2/+esm';

/* ------------------------------------------------------------------ config */
const RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://relay.nostr.net',
];
const TAG = 'olivecord';          // every OliveCord event carries ["t","olivecord"]
const PRESENCE_KIND = 20078;      // ephemeral "I'm online" ping
const ONLINE_WINDOW = 150;        // seconds a ping counts as online
const APP_KIND = 30078;           // replaceable app data: logins, friends, joined servers
const MSG_TTL = 10 * 86400;       // server messages disappear after 10 days
const DM_TTL = 20 * 86400;        // DMs disappear after 20 days
const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
const IMG_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMG_CHARS = 60000;   // keeps each image small enough for the relays
const PFP_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
// Avatar decorations unlock with a code. Only a SHA-256 hash of each code is stored here.
const DECORATIONS = [
  { id: 'robot', name: 'Beep Boop Bot', hash: 'cd9b04224342fbfbd45e89697162c5d601fcf1c84b4fe71cd4a02c408709a964' },
  { id: 'banana', name: 'Chill Banana', hash: '6c42e43406fedc95c691c4fe404298f4e3b5c005b56c422889d2b144b665d30e' },
  { id: 'cat', name: 'Cool Cat', hash: 'b4de4f20a7f8c7a81859b5ab86832db0127ed69b998d29e28386ce0abbf276ec' },
  { id: 'disco', name: 'Disco Ball', hash: 'b5283eb08f94e3cc312e3a68612feeff6b95f1b4f170208602b53eafd3b1b067' },
  { id: 'crane', name: 'Paper Crane', hash: '4e0a37bcc82d1c8889d7f623698481c07589f074f4fcddb9b5d6f7aa67b18ef6' },
  { id: 'snail', name: 'Snail Mail', hash: '8702c9e91df9836fe4d0004acadc4dfb24ff7cc5561454011d03234f27685919' },
  { id: 'cassette', name: 'Mixtape', hash: '157bd13ced2150660b592118dc5e2618d645d0408bc7dc6999b0f07e34a965ee' },
  { id: 'donut', name: 'Sprinkle Donut', hash: 'f910fad4077bf04d5ecb350ab96cb9192d79b68eec8f5eb19f207c8e583e9373' },
  { id: 'bubble', name: 'Chat Buddy', hash: '91a1a5fbae1f198233621b92e7a1a2562be7df594fc1f76f3ea54c54807a1bb9' },
  { id: 'plant', name: 'Happy Plant', hash: 'c893fca05ce8a3ccb5c10234b72aa59b2ae2b3b16823ff23f49ca9f82b4b591f' },
  { id: 'drum', name: 'Drum Buddy', hash: 'f830bd6246be82db4bf769a8593acd746f474737245181000868745b129b9524' },
];
// Shop decorations: bought with points (original artwork made for OliveCord).
const SHOP_PRICE = 1000;
const SHOP_DECOS = [
  { id: 'catears', name: 'Kitty Ears' }, { id: 'skullring', name: 'Skull Ring' }, { id: 'spacehelmet', name: 'Space Helmet' },
  { id: 'flamering', name: 'Ring of Fire' }, { id: 'crown', name: 'Royal Crown' }, { id: 'hearts', name: 'Neon Hearts' },
  { id: 'headphones', name: 'Big Headphones' }, { id: 'halowings', name: 'Halo & Wings' },
  { id: 'galaxy', name: 'Galaxy Orbit', file: 'galaxy.svg', animated: true }, { id: 'snowflakes', name: 'Snowflakes' },
  { id: 'lightning', name: 'Lightning Storm' }, { id: 'sakura', name: 'Cherry Blossoms' },
  { id: 'devilhorns', name: 'Devil Horns' }, { id: 'partyhat', name: 'Party Hat' },
];
// Only @olivergptmain can wear this one.
const EXCLUSIVE_DECOS = [{ id: 'olivergpt', name: 'OliverGPT', file: 'olivergpt.svg', animated: true, adminOnly: true }];
const ownsDeco = id => isAdmin(pk) || (!EXCLUSIVE_DECOS.some(d => d.id === id) && prefs.decos.includes(id));
const decoById = id => DECORATIONS.find(d => d.id === id) || SHOP_DECOS.find(d => d.id === id) || EXCLUSIVE_DECOS.find(d => d.id === id);
// Points: earn EARN_AMOUNT points for every EARN_EVERY messages you send in servers, plus a one-time welcome bonus.
const EARN_EVERY = 1, EARN_AMOUNT = 5, SIGNUP_BONUS = 250;
const fmtPts = n => isFinite(n) ? Math.floor(n).toLocaleString() : '∞';
// The single-file version embeds decoration images; the hosted site loads them from decorations/.
const decoSrc = id => (window.OLIVECORD_DECOS && window.OLIVECORD_DECOS[id]) || `decorations/${decoById(id)?.file || id + '.png'}`;
// Invite links always point at the hosted site, so links made from a downloaded copy still work for anyone.
const SITE_URL = 'https://olivergptreal.github.io/Olivecord/';
const siteBase = () => location.protocol === 'file:' ? SITE_URL : location.origin + location.pathname;
// Anti-spam: SPAM_COUNT messages within SPAM_WINDOW seconds starts a cooldown.
// The first cooldown is 2 minutes; spamming again within an hour of it ending doubles it, up to 1 hour.
const SPAM_COUNT = 5, SPAM_WINDOW = 5, COOLDOWN_BASE = 120, COOLDOWN_MAX = 3600, COOLDOWN_RESET = 3600;
// Site admin: can set slowmode in any server. Put a public key here to lock admin to one exact account;
// otherwise the one account registered with ADMIN_USERNAME is the admin.
const ADMIN_USERNAME = 'olivergptmain';
const ADMIN_PUBKEYS = ['3ac11b33aea83f48916dec5daac2c12f88e6b74982d52897f66e608950481002']; // @olivergptmain
const SLOWMODE_OPTIONS = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];
const fmtDur = secs => { if (!secs) return 'Off'; if (secs < 60) return secs + 's'; if (secs < 3600) return (secs / 60) + 'm'; return (secs / 3600) + 'h'; };
const fmtClock = secs => { secs = Math.max(0, Math.ceil(secs)); const h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60), x = secs % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const COLORS = ['#8b5cf6', '#6d3fe0', '#c026d3', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#0ea5e9', '#3b82f6', '#64748b'];
const QUICK_EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👀', '💜', '✅', '🙏', '💀'];
const SERVER_EMOJI = ['', '🎮', '🎵', '🎨', '📚', '💻', '⚽', '🍕', '🌙', '🚀', '🐱', '🎬', '✨', '🏀', '🎧', '📷'];

/* ------------------------------------------------------------------ helpers */
const $ = (s, r = document) => r.querySelector(s);
const now = () => Math.floor(Date.now() / 1000);
const toHex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const fromHex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');
const slug = s => clip(String(s || ''), 40).toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '') || 'channel';
const tagVal = (ev, k) => ev.tags.find(t => t[0] === k)?.[1];
const hashColor = pk => COLORS[parseInt(pk.slice(0, 6), 16) % COLORS.length];
const LSK = k => 'olivecord:' + k;
const load = (k, d) => { try { const v = localStorage.getItem(LSK(k)); return v == null ? d : JSON.parse(v); } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(LSK(k), JSON.stringify(v)); } catch { /* storage full or blocked */ } };
const isHex64 = s => /^[0-9a-f]{64}$/i.test(s);

function fmtText(text) {
  let h = esc(text);
  h = h.replace(/```(?:\w*\n)?([\s\S]+?)```/g, '<pre>$1</pre>');
  h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  h = h.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>');
  h = h.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  h = h.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>');
  h = h.replace(/(^|[^\w/@])@([a-z0-9_.]{3,20})/gi, (all, pre, name) => {
    if (/^(everyone|here)$/i.test(name)) return `${pre}<span class="mention everyone">@${name.toLowerCase()}</span>`;
    let u = name.toLowerCase(), tail = '';
    while (u.endsWith('.') && !pkByUsername(u)) { u = u.slice(0, -1); tail += '.'; }
    const p = pkByUsername(u);
    return p ? `${pre}<span class="mention ${p === pk ? 'me' : ''}" data-user="${p}">@${esc(u)}</span>${tail}` : all;
  });
  return h;
}
// Exact send time in ms (from the 'ms' tag), so messages sent in the same second stay in order.
function msOf(ev) {
  const v = parseInt(ev.tags?.find(t => t[0] === 'ms')?.[1], 10);
  return v >= ev.created_at * 1000 && v < ev.created_at * 1000 + 1000 ? v : ev.created_at * 1000;
}
const byTime = (a, b) => (a.ms ?? msOf(a)) - (b.ms ?? msOf(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
function pkByUsername(u) {
  for (const [p, v] of S.usernames) if (v.name === u) return p;
  return null;
}
function fmtTime(ts) {
  const d = new Date(ts * 1000), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today at ' + t;
  if (d.toDateString() === y.toDateString()) return 'Yesterday at ' + t;
  return d.toLocaleDateString() + ' ' + t;
}
const fmtDay = ts => new Date(ts * 1000).toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const shortTime = ts => new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied!'); }
  catch { prompt('Copy this:', text); }
}

/* ------------------------------------------------------------------ state */
const pool = new SimplePool();
let sk = null, pk = null;
const S = {
  profiles: new Map(),     // pk -> {name, color, about, ts}
  servers: new Map(),      // id -> {id, owner, name, icon, about, created_at}
  channels: new Map(),     // id -> {id, server, owner, name, topic, created_at}
  msgs: new Map(),         // channelId -> [event] sorted
  dms: new Map(),          // otherPk -> [{id, from, text, created_at}]
  deletions: new Map(),    // targetId -> deleter pk
  reactions: new Map(),    // targetId -> Map(emoji -> Map(pk -> reactionId))
  reactionIdx: new Map(),  // reactionId -> {target, emoji, pk}
  presence: new Map(),     // pk -> {ts, servers:Set}
  pending: new Set(),      // ids of my events not yet acked by a relay
  dmPlain: new Map(),      // my sent DM id -> plaintext
  seen: new Set(),
  usernames: new Map(),    // pk -> {name, ts}
  friendActs: new Map(),   // 'from>to' -> {action, ts}
  globalLoaded: false,
  myDataLoaded: false,
  slowmodes: new Map(),     // channelId -> Map(author -> {secs, ts})
  mods: new Map(),          // targetId -> Map(author -> {action, ts})   admin deletions
  bans: new Map(),          // pk -> Map(author -> {action, ts})         site-wide bans
  sunbans: new Map(),       // 'server:pk' -> Map(author -> ts)          admin lifts a server ban
  wallets: new Map(),       // pk -> {bal, msgs, ts, cfBest}
  ptsResets: new Map(),     // pk -> Map(admin -> {action, ts})
  polls: new Map(),         // pollId -> {id, server, channel, target, by, reason, created_at, ms}
  votes: new Map(),         // pollId -> Map(voter -> {v, ts})
  adminPk: null,
};
const bootTime = now();
const prefs = {
  joined: load('joined', []),          // [{id, at}]
  lastRead: load('lastRead', {}),      // channelId|dm:pk -> ts
  lastChannel: load('lastChannel', {}),// serverId -> channelId
  joinedAt: load('joinedAt', 0),
  decos: load('decos', []),
  wallet: load('wallet', { bal: 0, msgs: 0, ts: 0, cfBest: 0, cfStreak: 0, bjWins: 0, bjHands: 0 }),
  cooldown: load('cooldown', { until: 0, level: 0, lastEnd: 0 }),
  sendTimes: load('sendTimes', []),
  decosAt: load('decosAt', 0),
  hiddenDMs: load('hiddenDMs', []),
};
let view = load('view', { type: 'home', tab: 'friends' });
const savePrefs = () => { for (const k of Object.keys(prefs)) store(k, prefs[k]); store('view', view); };

const joinedIds = () => prefs.joined.map(j => j.id);
const isJoined = id => joinedIds().includes(id);
const isDeleted = (id, author) => (S.deletions.has(id) && S.deletions.get(id) === author) || isModDeleted(id);
function latestBy(map, okAuthor) {
  let best = null;
  for (const [a, v] of map || []) if (okAuthor(a) && (!best || v.ts > best.ts)) best = v;
  return best;
}
const isModDeleted = id => latestBy(S.mods.get(id), a => isAdmin(a))?.action === 'delete';
const isBanned = p => !isAdmin(p) && latestBy(S.bans.get(p), a => isAdmin(a))?.action === 'ban';
const liveServer = id => { const s = S.servers.get(id); return s && !isDeleted(s.id, s.owner) ? s : null; };
function channelsOf(serverId) {
  const s = liveServer(serverId); if (!s) return [];
  return [...S.channels.values()]
    .filter(c => c.server === serverId && c.owner === s.owner && !isDeleted(c.id, c.owner))
    .sort((a, b) => a.created_at - b.created_at);
}
function profile(p) {
  const pr = S.profiles.get(p);
  if (!pr) wantProfile(p);
  const username = S.usernames.get(p)?.name || '';
  return { name: pr?.name || username || 'user-' + p.slice(0, 6), username, color: pr?.color || hashColor(p), about: pr?.about || '', pfp: pr?.pfp || '', deco: pr?.deco || '' };
}
const tagOf = p => { const u = S.usernames.get(p)?.name; return u ? '@' + u : '#' + p.slice(0, 4); };
const isOnline = p => p === pk || (S.presence.get(p)?.ts || 0) > now() - ONLINE_WINDOW;
function avatarHTML(pr, cls = '', extra = '') {
  const face = pr.pfp ? `<img class="pfp" src="${pr.pfp}" alt="">` : esc([...pr.name][0] || '?');
  const deco = pr.deco ? `<img class="deco" src="${decoSrc(pr.deco)}" alt="">` : '';
  return `<div class="avatar ${cls}" style="background:${esc(pr.color)}" ${extra}>${face}${deco}`;
}
function avatar(p, cls = '', dot = false) {
  return `${avatarHTML(profile(p), cls, `data-user="${p}"`)}${dot ? `<span class="dot ${isOnline(p) ? 'on' : ''}"></span>` : ''}</div>`;
}
function serverIcon(s, cls = 'server-icon') {
  const bg = hashColor(s.id);
  const inner = s.icon ? `<span class="emoji">${esc(s.icon)}</span>` : esc(s.name.split(/\s+/).map(w => [...w][0] || '').join('').slice(0, 3));
  return cls === 'rail' ? inner : `<div class="${cls}" style="background:${bg}">${inner}</div>`;
}

/* ------------------------------------------------------------------ nostr I/O */
async function publish(tpl, { quiet = false } = {}) {
  const ev = finalizeEvent({ created_at: now(), content: '', ...tpl }, sk);
  S.pending.add(ev.id);
  ingest(ev);
  try {
    await Promise.any(pool.publish(RELAYS, ev));
    S.pending.delete(ev.id);
  } catch {
    S.pending.delete(ev.id);
    if (!quiet) toast("Couldn't reach the chat network. Check your connection.", 'error');
  }
  render();
  return ev;
}

let profileQueue = new Set(), profileTimer = null;
const requested = new Set();
function wantProfile(p) {
  if (requested.has(p) || !isHex64(p)) return;
  requested.add(p); profileQueue.add(p);
  clearTimeout(profileTimer);
  profileTimer = setTimeout(() => {
    const authors = [...profileQueue]; profileQueue = new Set();
    for (let i = 0; i < authors.length; i += 100) {
      const sub = pool.subscribeMany(RELAYS, [{ kinds: [0], authors: authors.slice(i, i + 100) }, { kinds: [APP_KIND], authors: authors.slice(i, i + 100), '#d': ['olivecord-login'] }], {
        onevent: ingest, oneose: () => sub.close(),
      });
      setTimeout(() => sub.close(), 8000);
    }
  }, 250);
}

function ingest(ev) {
  if (S.seen.has(ev.id)) return;
  S.seen.add(ev.id);
  switch (ev.kind) {
    case 0: {
      const cur = S.profiles.get(ev.pubkey);
      if (cur && cur.ts >= ev.created_at) break;
      let c; try { c = JSON.parse(ev.content); } catch { break; }
      const color = /^#[0-9a-f]{6}$/i.test(c.olivecord_color || '') ? c.olivecord_color : null;
      const pfp = typeof c.olivecord_pfp === 'string' && c.olivecord_pfp.length < 80000 && PFP_RE.test(c.olivecord_pfp) ? c.olivecord_pfp : '';
      const dd = decoById(c.olivecord_deco), deco = dd && (!dd.adminOnly || isAdmin(ev.pubkey)) ? dd.id : '';
      S.profiles.set(ev.pubkey, { name: clip(c.display_name || c.name, 32), about: clip(c.about, 190), color, pfp, deco, ts: ev.created_at });
      break;
    }
    case 40: {
      let c; try { c = JSON.parse(ev.content); } catch { break; }
      const type = tagVal(ev, 'oc');
      if (type === 'server') {
        S.servers.set(ev.id, { id: ev.id, owner: ev.pubkey, name: clip(c.name, 50) || 'Unnamed server', icon: clip(c.icon, 8), about: clip(c.about, 200), created_at: ev.created_at });
        wantProfile(ev.pubkey);
      } else if (type === 'channel') {
        const server = tagVal(ev, 's');
        if (server) S.channels.set(ev.id, { id: ev.id, server, owner: ev.pubkey, name: slug(c.name), topic: clip(c.about, 200), created_at: ev.created_at });
      }
      break;
    }
    case 42: {
      const ch = (ev.tags.find(t => t[0] === 'e' && t[3] === 'root') || ev.tags.find(t => t[0] === 'e'))?.[1];
      if (!ch || (!ev.content && !msgImage(ev)) || ev.created_at < now() - MSG_TTL) break;
      for (const t of ev.tags) if (t[0] === 'p' && isHex64(t[1] || '')) wantProfile(t[1]);
      const list = S.msgs.get(ch) || [];
      list.push(ev);
      if (list.length > 1 && byTime(list[list.length - 2], ev) > 0) list.sort(byTime);
      S.msgs.set(ch, list);
      break;
    }
    case 4: {
      const other = ev.pubkey === pk ? tagVal(ev, 'p') : ev.pubkey;
      if (!other || !isHex64(other) || ev.created_at < now() - DM_TTL) break;
      if (ev.pubkey !== pk && tagVal(ev, 'p') !== pk) break;
      const add = (text) => {
        const list = S.dms.get(other) || [];
        if (list.some(m => m.id === ev.id)) return;
        let img = '';
        if (text.startsWith('OC1:')) { try { const o = JSON.parse(text.slice(4)); text = String(o.t || ''); if (IMG_RE.test(o.img || '') && o.img.length <= MAX_IMG_CHARS * 1.1) img = o.img; } catch { /* plain text */ } }
        list.push({ id: ev.id, from: ev.pubkey, text, img, created_at: ev.created_at, ms: msOf(ev) });
        list.sort(byTime);
        S.dms.set(other, list);
        if (ev.pubkey !== pk && prefs.hiddenDMs.includes(other)) { prefs.hiddenDMs = prefs.hiddenDMs.filter(x => x !== other); savePrefs(); }
        wantProfile(other); render();
      };
      if (S.dmPlain.has(ev.id)) add(S.dmPlain.get(ev.id));
      else Promise.resolve(nip04.decrypt(toHex(sk), other, ev.content)).then(add).catch(() => {});
      break;
    }
    case 5: {
      for (const t of ev.tags) if (t[0] === 'e') {
        S.deletions.set(t[1], ev.pubkey);
        const r = S.reactionIdx.get(t[1]);
        if (r && r.pk === ev.pubkey) S.reactions.get(r.target)?.get(r.emoji)?.delete(r.pk);
      }
      break;
    }
    case 7: {
      const target = ev.tags.filter(t => t[0] === 'e').pop()?.[1];
      const emoji = clip(ev.content, 8);
      if (!target || !emoji || isDeleted(ev.id, ev.pubkey)) break;
      if (!S.reactions.has(target)) S.reactions.set(target, new Map());
      const m = S.reactions.get(target);
      if (!m.has(emoji)) m.set(emoji, new Map());
      m.get(emoji).set(ev.pubkey, ev.id);
      S.reactionIdx.set(ev.id, { target, emoji, pk: ev.pubkey });
      break;
    }
    case APP_KIND: {
      const d = tagVal(ev, 'd') || '';
      if (d === 'olivecord-login') {
        const u = ev.tags.find(t => t[0] === 'l' && t[2] === 'olivecord')?.[1];
        const cur = S.usernames.get(ev.pubkey);
        if (u && USERNAME_RE.test(u) && (!cur || cur.ts < ev.created_at)) S.usernames.set(ev.pubkey, { name: u, ts: ev.created_at });
      } else if (d.startsWith('olivecord-friend:')) {
        const to = d.slice(17);
        if (!isHex64(to) || (ev.pubkey !== pk && to !== pk)) break;
        const key = ev.pubkey + '>' + to, cur = S.friendActs.get(key);
        if (cur && cur.ts > ev.created_at) break;
        const action = ev.content === 'add' ? 'add' : 'remove';
        S.friendActs.set(key, { action, ts: ev.created_at });
        const other = ev.pubkey === pk ? to : ev.pubkey;
        wantProfile(other);
        if (ev.pubkey !== pk && action === 'add' && ev.created_at > bootTime && friendState(other) === 'incoming') toast(profile(other).name + ' sent you a friend request!');
      } else if (d === 'olivecord-wallet') {
        let c; try { c = JSON.parse(ev.content); } catch { break; }
        const num = v => Math.max(0, Math.min(1e12, Math.floor(+v) || 0));
        const w = { bal: num(c.bal), msgs: num(c.msgs), bonus: num(c.bonus), ts: ev.created_at, cfBest: num(c.cfBest), cfStreak: num(c.cfStreak), bjWins: num(c.bjWins), bjHands: num(c.bjHands) };
        const cur = S.wallets.get(ev.pubkey);
        if (!cur || cur.ts <= ev.created_at) S.wallets.set(ev.pubkey, w);
        if (ev.pubkey === pk && ev.created_at > prefs.wallet.ts) { prefs.wallet = w; savePrefs(); }
        refreshPoints(ev.pubkey);
      } else if (d.startsWith('olivecord-mod:') || d.startsWith('olivecord-ban:') || d.startsWith('olivecord-pts:')) {
        const kind = d.slice(10, 13), target = d.slice(14);
        if (!isHex64(target)) break;
        const store = kind === 'ban' ? S.bans : kind === 'pts' ? S.ptsResets : S.mods;
        if (!store.has(target)) store.set(target, new Map());
        const cur = store.get(target).get(ev.pubkey);
        if (!cur || cur.ts < ev.created_at) store.get(target).set(ev.pubkey, { action: ev.content, ts: ev.created_at });
        if (kind === 'pts') { refreshPoints(target); if (target === pk && S.myDataLoaded) applyAdminReset(); }
      } else if (d.startsWith('olivecord-sunban:')) {
        const key = d.slice(17);
        if (!/^[0-9a-f]{64}:[0-9a-f]{64}$/.test(key)) break;
        if (!S.sunbans.has(key)) S.sunbans.set(key, new Map());
        const cur = S.sunbans.get(key).get(ev.pubkey);
        if (!cur || cur.ts < ev.created_at) S.sunbans.get(key).set(ev.pubkey, { ts: ev.created_at });
      } else if (d.startsWith('olivecord-poll:')) {
        let c; try { c = JSON.parse(ev.content); } catch { break; }
        if (!isHex64(c.server || '') || !isHex64(c.channel || '') || !isHex64(c.target || '')) break;
        S.polls.set(ev.id, { id: ev.id, server: c.server, channel: c.channel, target: c.target, by: ev.pubkey, reason: clip(c.reason, 200), created_at: ev.created_at, ms: msOf(ev) });
        wantProfile(c.target); wantProfile(ev.pubkey);
      } else if (d.startsWith('olivecord-vote:')) {
        const poll = d.slice(15);
        if (!isHex64(poll) || !['yes', 'no'].includes(ev.content)) break;
        if (!S.votes.has(poll)) S.votes.set(poll, new Map());
        const cur = S.votes.get(poll).get(ev.pubkey);
        if (!cur || cur.ts < ev.created_at) S.votes.get(poll).set(ev.pubkey, { v: ev.content, ts: ev.created_at });
      } else if (d.startsWith('olivecord-slowmode:')) {
        const ch = d.slice(19), secs = Math.max(0, Math.min(21600, parseInt(ev.content, 10) || 0));
        if (!isHex64(ch)) break;
        if (!S.slowmodes.has(ch)) S.slowmodes.set(ch, new Map());
        const m = S.slowmodes.get(ch), cur = m.get(ev.pubkey);
        if (!cur || cur.ts < ev.created_at) m.set(ev.pubkey, { secs, ts: ev.created_at });
      } else if (d === 'olivecord-cooldown' && ev.pubkey === pk) {
        Promise.resolve(nip04.decrypt(toHex(sk), pk, ev.content)).then(txt => {
          const c = JSON.parse(txt);
          if (c && +c.until > prefs.cooldown.until) { prefs.cooldown = { until: +c.until, level: +c.level || 0, lastEnd: +c.lastEnd || +c.until }; savePrefs(); updateGate(); }
        }).catch(() => {});
      } else if (d === 'olivecord-decos' && ev.pubkey === pk && ev.created_at > prefs.decosAt) {
        const ts = ev.created_at;
        Promise.resolve(nip04.decrypt(toHex(sk), pk, ev.content)).then(txt => {
          if (ts <= prefs.decosAt) return;
          const list = JSON.parse(txt);
          if (!Array.isArray(list)) return;
          prefs.decos = [...new Set([...prefs.decos, ...list.filter(decoById)])];
          prefs.decosAt = ts; savePrefs();
        }).catch(() => {});
      } else if (d === 'olivecord-joined' && ev.pubkey === pk && ev.created_at > prefs.joinedAt) {
        const ts = ev.created_at;
        Promise.resolve(nip04.decrypt(toHex(sk), pk, ev.content)).then(txt => {
          if (ts <= prefs.joinedAt) return;
          const list = JSON.parse(txt);
          if (!Array.isArray(list)) return;
          prefs.joined = list.filter(j => j && isHex64(j.id)).map(j => ({ id: j.id, at: +j.at || ts }));
          prefs.joinedAt = ts; savePrefs();
          prefs.joined.forEach(j => fetchServer(j.id));
          render();
        }).catch(() => {});
      }
      break;
    }
    case PRESENCE_KIND: {
      const cur = S.presence.get(ev.pubkey);
      if (cur && cur.ts > ev.created_at) break;
      S.presence.set(ev.pubkey, { ts: ev.created_at, servers: new Set(ev.tags.filter(t => t[0] === 's').map(t => t[1])) });
      break;
    }
  }
  scheduleRender();
}

const fetchState = new Map(); // serverId -> 'loading' | 'done'
function fetchServer(id) {
  if (!isHex64(id) || fetchState.has(id)) return;
  fetchState.set(id, 'loading');
  const done = () => { fetchState.set(id, 'done'); scheduleRender(); };
  const sub = pool.subscribeMany(RELAYS, [{ ids: [id] }, { kinds: [40], '#s': [id] }, { kinds: [5], '#e': [id] }], {
    onevent: ingest, oneose: () => { sub.close(); done(); },
  });
  setTimeout(() => { sub.close(); if (fetchState.get(id) === 'loading') done(); }, 7000);
}

let msgSub = null, msgKey = '';
function resubMessages() {
  const ids = new Set();
  for (const sid of joinedIds()) for (const c of channelsOf(sid)) ids.add(c.id);
  const current = view.type === 'server' ? view.channelId : null;
  const key = [...ids].sort().join(',') + '|' + current;
  if (key === msgKey) return;
  msgKey = key;
  msgSub?.close();
  const filters = [];
  if (current) filters.push({ kinds: [42], '#e': [current], since: now() - MSG_TTL, limit: 500 });
  if (ids.size) filters.push({ kinds: [42], '#e': [...ids], since: now() - MSG_TTL, limit: 2000 });
  if (!filters.length) return;
  msgSub = pool.subscribeMany(RELAYS, filters, { onevent: ingest });
}

function startNetwork() {
  resolveAdmin();
  setInterval(updateGate, 1000);
  pool.subscribeMany(RELAYS, [
    { kinds: [40], '#t': [TAG], limit: 2000 },
    { kinds: [5, 7], '#t': [TAG], limit: 5000 },
    { kinds: [APP_KIND], '#k': ['olivecord-slowmode', 'olivecord-mod', 'olivecord-poll', 'olivecord-vote'], limit: 10000 },
    { kinds: [APP_KIND], '#k': ['olivecord-wallet'], limit: 5000 },
    { kinds: [0], '#t': [TAG], since: now() - 60 },   // live profile changes (pictures, decorations, names)
    { kinds: [PRESENCE_KIND], '#t': [TAG], since: now() - ONLINE_WINDOW },
  ], { onevent: ingest, oneose: () => { S.globalLoaded = true; render(); } });
  pool.subscribeMany(RELAYS, [
    { kinds: [4], '#p': [pk], since: now() - DM_TTL, limit: 1000 },
    { kinds: [4], authors: [pk], since: now() - DM_TTL, limit: 1000 },
    { kinds: [APP_KIND], '#p': [pk], '#t': [TAG] },
  ], { onevent: ingest });
  pool.subscribeMany(RELAYS, [{ kinds: [APP_KIND], authors: [pk] }], {
    onevent: ingest,
    oneose: () => { if (!S.myDataLoaded) { S.myDataLoaded = true; afterMyData(); } },
  });
  setTimeout(() => { if (!S.myDataLoaded) { S.myDataLoaded = true; afterMyData(); } }, 8000);
  setTimeout(() => { if (!S.globalLoaded) { S.globalLoaded = true; render(); } }, 6000);
  ping();
  setInterval(ping, 60000);
  setInterval(render, 30000); // refresh online dots / timestamps
}
function ping() {
  if (document.hidden) return;
  publish({ kind: PRESENCE_KIND, tags: [['t', TAG], ...joinedIds().map(id => ['s', id])] }, { quiet: true });
}
document.addEventListener('visibilitychange', () => { if (!pk) return; if (!document.hidden) ping(); render(); });

/* ------------------------------------------------------------------ actions */
async function createServer(name, icon, about) {
  if (isBanned(pk)) { toast("You've been banned from OliveCord.", 'error'); return; }
  const ev = await publish({ kind: 40, tags: [['t', TAG], ['oc', 'server']], content: JSON.stringify({ name, icon, about }) });
  const gen = await publish({ kind: 40, tags: [['t', TAG], ['oc', 'channel'], ['s', ev.id]], content: JSON.stringify({ name: 'general', about: 'Say hi!' }) });
  joinServer(ev.id, false);
  go({ type: 'server', serverId: ev.id, channelId: gen.id });
}
async function createChannel(serverId, name, topic) {
  const ev = await publish({ kind: 40, tags: [['t', TAG], ['oc', 'channel'], ['s', serverId]], content: JSON.stringify({ name: slug(name), about: topic }) });
  go({ type: 'server', serverId, channelId: ev.id });
}
async function syncJoined() {
  prefs.joinedAt = now(); savePrefs();
  try {
    const content = await nip04.encrypt(toHex(sk), pk, JSON.stringify(prefs.joined));
    await publish({ kind: APP_KIND, tags: [['d', 'olivecord-joined']], content }, { quiet: true });
  } catch { /* retried on next change */ }
}
function joinServer(id, announce = true) {
  if (!isJoined(id)) { prefs.joined.push({ id, at: now() }); savePrefs(); syncJoined(); }
  if (announce) toast('Joined ' + (S.servers.get(id)?.name || 'server') + '!');
  ping(); resubMessages(); render();
}
function leaveServer(id) {
  prefs.joined = prefs.joined.filter(j => j.id !== id); savePrefs(); syncJoined();
  go({ type: 'home', tab: 'friends' });
}
async function deleteEvent(id, kindHint) {
  await publish({ kind: 5, tags: [['e', id], ['t', TAG], ...(kindHint ? [['k', String(kindHint)]] : [])] });
}
function msgImage(ev) {
  const v = ev.tags.find(t => t[0] === 'oc-img')?.[1];
  return v && v.length <= MAX_IMG_CHARS * 1.1 && IMG_RE.test(v) ? v : '';
}
function mentionedPks(text) {
  const out = new Set();
  for (const m of text.matchAll(/(?:^|[^\w/@])@([a-z0-9_.]{3,20})/gi)) {
    let u = m[1].toLowerCase();
    while (u.endsWith('.') && !pkByUsername(u)) u = u.slice(0, -1);
    const p = pkByUsername(u); if (p) out.add(p);
  }
  return [...out];
}
async function sendMessage(channelId, text, img = '', reply = null) {
  const pings = new Set(mentionedPks(text));
  const tags = [['e', channelId, RELAYS[0], 'root'], ['t', TAG], ['expiration', String(now() + MSG_TTL)]];
  if (reply) { tags.push(['e', reply.id, RELAYS[0], 'reply']); if (reply.from !== pk) pings.add(reply.from); }
  for (const p of pings) tags.push(['p', p]);
  if (img) tags.push(['oc-img', img]);
  const t = Date.now(); tags.push(['ms', String(t)]);
  await publish({ kind: 42, created_at: Math.floor(t / 1000), tags, content: text });
}
async function sendDM(other, text, img = '') {
  const plain = img ? 'OC1:' + JSON.stringify({ t: text, img }) : text;
  const content = await nip04.encrypt(toHex(sk), other, plain);
  const t = Date.now();
  const ev = finalizeEvent({ kind: 4, created_at: Math.floor(t / 1000), tags: [['p', other], ['expiration', String(now() + DM_TTL)], ['ms', String(t)]], content }, sk);
  S.dmPlain.set(ev.id, plain);
  S.pending.add(ev.id);
  ingest(ev);
  try { await Promise.any(pool.publish(RELAYS, ev)); } catch { toast("Couldn't send. Check your connection.", 'error'); }
  S.pending.delete(ev.id); render();
}
async function toggleReaction(msg, emoji) {
  const mine = S.reactions.get(msg.id)?.get(emoji)?.get(pk);
  if (mine) {
    S.reactions.get(msg.id).get(emoji).delete(pk);
    render();
    await deleteEvent(mine, 7);
  } else {
    await publish({ kind: 7, tags: [['e', msg.id], ['p', msg.pubkey], ['t', TAG], ['expiration', String(Math.max(now(), msg.created_at) + MSG_TTL)]], content: emoji });
  }
}
async function saveProfile(changes) {
  const cur = profile(pk);
  const next = { name: cur.name, color: cur.color, about: cur.about, pfp: cur.pfp, deco: cur.deco, ...changes };
  await publish({ kind: 0, tags: [['t', TAG]], content: JSON.stringify({ name: next.name, display_name: next.name, about: next.about, olivecord_color: next.color, olivecord_pfp: next.pfp || undefined, olivecord_deco: next.deco || undefined }) });
}

/* ------------------------------------------------------------------ pfp + decorations */
function resizeImage(file, size = 160) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('not an image'));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d'), side = Math.min(img.width, img.height);
      g.fillStyle = '#251f30'; g.fillRect(0, 0, size, size);
      g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      let out = c.toDataURL('image/webp', 0.82);
      if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.82);
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
async function sha256Hex(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}
async function syncDecos() {
  prefs.decosAt = now(); savePrefs();
  try {
    const content = await nip04.encrypt(toHex(sk), pk, JSON.stringify(prefs.decos));
    await publish({ kind: APP_KIND, tags: [['d', 'olivecord-decos']], content }, { quiet: true });
  } catch { /* retried on next change */ }
}
async function redeemCode(code) {
  const h = await sha256Hex(code.trim().toUpperCase());
  const d = DECORATIONS.find(x => x.hash === h);
  if (!d) return null;
  if (!prefs.decos.includes(d.id)) { prefs.decos.push(d.id); syncDecos(); }
  return d;
}
/* ------------------------------------------------------------------ admin, slowmode, anti-spam */
async function resolveAdmin() {
  if (ADMIN_PUBKEYS.length) return;
  const evs = await query([{ kinds: [APP_KIND], '#l': [ADMIN_USERNAME], '#d': ['olivecord-login'] }], 8000);
  const pks = new Set(evs.filter(e => e.tags.some(t => t[0] === 'l' && t[1] === ADMIN_USERNAME && t[2] === 'olivecord')).map(e => e.pubkey));
  S.adminPk = pks.size === 1 ? [...pks][0] : null;  // if the name is ever claimed twice, nobody gets admin
  evs.forEach(ingest);
  render();
}
const isAdmin = p => ADMIN_PUBKEYS.includes(p) || (!!S.adminPk && p === S.adminPk);
const canModerate = (p, serverId) => isAdmin(p) || liveServer(serverId)?.owner === p;
async function modEvent(kind, target, action, extraTags = []) {
  await publish({ kind: APP_KIND, tags: [['d', `olivecord-${kind}:${target}`], ['k', 'olivecord-mod'], ['t', TAG], ...extraTags], content: action });
}
const adminDelete = id => modEvent('mod', id, 'delete', [['e', id]]);

/* ------------------------------------------------------------------ points */
function pointsOf(p) {
  if (isAdmin(p)) return Infinity; // @olivergptmain has unlimited points
  const w = p === pk ? prefs.wallet : S.wallets.get(p);
  const reset = latestBy(S.ptsResets.get(p), a => isAdmin(a));
  if (reset && reset.action === 'reset' && (!w || reset.ts >= w.ts)) return 0;
  return w ? w.bal : 0;
}
let walletTimer = null;
function walletChanged() {
  savePrefs(); refreshPoints(pk);
  clearTimeout(walletTimer);
  walletTimer = setTimeout(publishWallet, 1200);
}
async function publishWallet() {
  if (!S.myDataLoaded) { walletTimer = setTimeout(publishWallet, 1500); return; }
  const t = now(); prefs.wallet.ts = t; savePrefs();
  const w = prefs.wallet;
  await publish({ kind: APP_KIND, created_at: t, tags: [['d', 'olivecord-wallet'], ['k', 'olivecord-wallet'], ['t', TAG]],
    content: JSON.stringify({ bal: w.bal, msgs: w.msgs, bonus: w.bonus || 0, cfBest: w.cfBest, cfStreak: w.cfStreak, bjWins: w.bjWins, bjHands: w.bjHands }) }, { quiet: true });
}
function applyAdminReset() {
  const reset = latestBy(S.ptsResets.get(pk), a => isAdmin(a));
  if (reset && reset.action === 'reset' && reset.ts >= prefs.wallet.ts && prefs.wallet.bal > 0) {
    prefs.wallet.bal = 0; walletChanged(); toast('An admin reset your points to 0.', 'error');
  }
}
function earnFromMessage() {
  if (isAdmin(pk)) return;
  const w = prefs.wallet;
  w.msgs++;
  if (w.msgs % EARN_EVERY === 0) { w.bal = myPoints() + EARN_AMOUNT; if (w.msgs % 20 === 0) toast(`🪙 You have ${fmtPts(w.bal)} points!`); }
  walletChanged();
}
const myPoints = () => pointsOf(pk);
function spendPoints(n) {
  n = Math.floor(n);
  if (isAdmin(pk)) return n > 0;
  if (!S.myDataLoaded) { toast('Still loading your points, try again in a second.', 'error'); return false; }
  if (n <= 0 || myPoints() < n) { toast("You don't have enough points.", 'error'); return false; }
  prefs.wallet.bal = myPoints() - n; walletChanged(); return true;
}
function addPoints(n) { if (isAdmin(pk)) return; prefs.wallet.bal = myPoints() + Math.floor(n); walletChanged(); }
function pointsMeter(p) {
  const bal = pointsOf(p), inf = !isFinite(bal), pct = inf ? 100 : Math.round(100 * (bal % SHOP_PRICE) / SHOP_PRICE);
  return `<div class="pts-meter" data-points="${p}"><div class="pts-top"><span>🪙 <b>${fmtPts(bal)}</b> points</span><small>${inf ? 'unlimited' : `${fmtPts(bal % SHOP_PRICE)} / ${fmtPts(SHOP_PRICE)}`}</small></div><div class="pts-bar"><span style="width:${pct}%"></span></div></div>`;
}
function refreshPoints(p) {
  document.querySelectorAll(`[data-points="${p}"]`).forEach(el => { el.outerHTML = pointsMeter(p); });
  if (p === pk) { const el = $('#up-pts'); if (el) el.textContent = '🪙 ' + fmtPts(myPoints()); }
}
const randInt = n => { const a = new Uint32Array(1); let x; do { crypto.getRandomValues(a); x = a[0]; } while (x >= Math.floor(4294967296 / n) * n); return x % n; };
function betPicker(id, max) {
  const chips = [10, 25, 50, 100, 250, 500, 1000].filter(c => c <= Math.max(max, 10));
  return `<div class="bet-row"><input id="${id}" type="number" min="1" step="1" value="${isFinite(max) ? Math.min(10, Math.max(1, max)) : 10}" aria-label="Bet amount">
    ${chips.map(c => `<button type="button" class="chip" data-chip="${c}">${c}</button>`).join('')}<button type="button" class="chip all" data-chip="all">All in</button></div>`;
}
function wireBetPicker(w, id) {
  w.querySelectorAll('[data-chip]').forEach(b => b.onclick = () => { w.querySelector('#' + id).value = b.dataset.chip === 'all' ? (isFinite(myPoints()) ? myPoints() : 1000000) : b.dataset.chip; });
}
async function adminBan(p, ban) {
  if (isAdmin(p)) { toast("That account can't be banned.", 'error'); return; }
  await modEvent('ban', p, ban ? 'ban' : 'unban', [['p', p]]);
  toast(ban ? `${profile(p).name} is banned from OliveCord.` : `${profile(p).name} is unbanned.`);
}
async function adminServerUnban(serverId, p) {
  await modEvent('sunban', `${serverId}:${p}`, 'unban', [['p', p], ['s', serverId]]);
  toast(`${profile(p).name} can use this server again.`);
}

/* ---- ban polls: any member can start one; it passes with at least POLL_MIN_YES yes votes and more yes than no */
const POLL_HOURS = 24, POLL_MIN_YES = 3;
function pollResult(poll) {
  const end = poll.created_at + POLL_HOURS * 3600;
  let yes = 0, no = 0;
  for (const [voter, v] of S.votes.get(poll.id) || []) {
    if (voter === poll.target || isBanned(voter) || v.ts > end) continue;
    if (v.v === 'yes') yes++; else no++;
  }
  const open = now() < end, passed = yes >= POLL_MIN_YES && yes > no;
  return { yes, no, open, passed, end, mine: S.votes.get(poll.id)?.get(pk)?.v };
}
function serverBanStart(p, serverId) {
  if (isAdmin(p) || liveServer(serverId)?.owner === p) return null;
  let start = null;
  for (const poll of S.polls.values()) {
    if (poll.server !== serverId || poll.target !== p || !pollResult(poll).passed) continue;
    const lifted = latestBy(S.sunbans.get(`${serverId}:${p}`), a => isAdmin(a));
    if (lifted && lifted.ts > poll.created_at) continue;
    if (start === null || poll.created_at < start) start = poll.created_at;
  }
  return start;
}
const isServerBanned = (p, serverId) => serverBanStart(p, serverId) !== null;
const openPollFor = (p, serverId) => [...S.polls.values()].find(x => x.server === serverId && x.target === p && pollResult(x).open && !isDeleted(x.id, x.by));
async function startBanPoll(target, reason) {
  if (view.type !== 'server' || !view.channelId) return;
  if (isAdmin(target)) { toast("That account can't be banned.", 'error'); return; }
  const t = Date.now();
  const ev = await publish({ kind: APP_KIND, created_at: Math.floor(t / 1000),
    tags: [['d', 'olivecord-poll:' + toHex(crypto.getRandomValues(new Uint8Array(8)))], ['k', 'olivecord-poll'], ['t', TAG], ['s', view.serverId], ['e', view.channelId], ['p', target], ['ms', String(t)]],
    content: JSON.stringify({ server: view.serverId, channel: view.channelId, target, reason }) });
  await vote(ev.id, 'yes');
}
async function vote(pollId, v) {
  await publish({ kind: APP_KIND, tags: [['d', 'olivecord-vote:' + pollId], ['k', 'olivecord-vote'], ['e', pollId], ['t', TAG]], content: v });
}
function banPollModal(target) {
  modal(`<form><div class="modal-body"><h2>Start a ban poll</h2><p class="sub">Should <b>${esc(profile(target).name)}</b> be banned from this server? Members vote for ${POLL_HOURS} hours. It passes with at least ${POLL_MIN_YES} yes votes and more yes than no.</p>
    <label for="bp-reason">Reason</label><input id="bp-reason" maxlength="200" placeholder="What did they do?" required></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn danger" type="submit">Start Poll</button></div></form>`, (w, close) => {
    w.querySelector('form').onsubmit = e => { e.preventDefault(); close(); startBanPoll(target, clip(w.querySelector('#bp-reason').value, 200)); };
  });
}
function renderPoll(poll) {
  const r = pollResult(poll), t = profile(poll.target), by = profile(poll.by);
  const canVote = r.open && !r.passed && isJoined(poll.server) && poll.target !== pk && !isBanned(pk) && !isServerBanned(pk, poll.server);
  const left = Math.max(0, r.end - now()), hrs = Math.floor(left / 3600), mins = Math.floor(left % 3600 / 60);
  const status = r.passed ? `Poll passed: ${esc(t.name)} was banned from this server.` : r.open ? `Ends in ${hrs ? hrs + 'h ' : ''}${mins}m · needs ${POLL_MIN_YES}+ yes and more yes than no` : (r.passed ? `Poll passed: ${esc(t.name)} was banned from this server.` : 'Poll ended: not enough votes to ban.');
  const lifted = r.passed && !isServerBanned(poll.target, poll.server);
  return `<div class="poll-card ${r.passed ? 'passed' : ''}" data-mid="${poll.id}">
    <div class="poll-title">🔨 Ban poll: should <span class="mention" data-user="${poll.target}">@${esc(t.username || t.name)}</span> be banned from this server?</div>
    <div class="poll-sub">Started by ${esc(by.name)}${poll.reason ? ` · Reason: ${esc(poll.reason)}` : ''}</div>
    <div class="poll-bar"><span style="width:${r.yes + r.no ? Math.round(100 * r.yes / (r.yes + r.no)) : 0}%"></span></div>
    <div class="poll-row"><b class="yes">Yes ${r.yes}</b><b class="no">No ${r.no}</b>
      ${canVote ? `<button class="btn small ${r.mine === 'yes' ? 'primary' : ''}" data-act="vote" data-id="${poll.id}" data-v="yes">Vote Yes</button><button class="btn small ${r.mine === 'no' ? 'primary' : ''}" data-act="vote" data-id="${poll.id}" data-v="no">Vote No</button>` : ''}</div>
    <div class="poll-sub">${status}${lifted ? ' (An admin has since lifted this ban.)' : ''}</div></div>`;
}
function slowmodeOf(channelId) {
  const c = S.channels.get(channelId); if (!c) return { secs: 0, since: 0 };
  let best = null;
  for (const [author, v] of S.slowmodes.get(channelId) || []) if (canModerate(author, c.server) && (!best || v.ts > best.ts)) best = v;
  return best && best.secs ? { secs: best.secs, since: best.ts } : { secs: 0, since: 0 };
}
async function setSlowmode(channelId, secs) {
  await publish({ kind: APP_KIND, tags: [['d', 'olivecord-slowmode:' + channelId], ['e', channelId], ['k', 'olivecord-slowmode'], ['t', TAG]], content: String(secs) });
  toast(secs ? `Slowmode set to ${fmtDur(secs)}.` : 'Slowmode turned off.');
}
// What everyone sees: hides flood messages (more than SPAM_COUNT in SPAM_WINDOW seconds)
// and messages that break the channel's slowmode.
function visibleMessages(c, list) {
  const sm = slowmodeOf(c.id), lastBy = new Map(), recent = new Map(), banStart = new Map();
  return list.filter(m => {
    if (isAdmin(m.pubkey)) return true; // the admin is never rate-limited
    if (isBanned(m.pubkey)) return false;
    if (!banStart.has(m.pubkey)) banStart.set(m.pubkey, serverBanStart(m.pubkey, c.server));
    const bs = banStart.get(m.pubkey);
    if (bs !== null && m.created_at >= bs) return false;
    const times = (recent.get(m.pubkey) || []).filter(t => m.created_at - t < SPAM_WINDOW);
    if (times.length >= SPAM_COUNT) return false;
    if (sm.secs && m.created_at >= sm.since && !canModerate(m.pubkey, c.server)) {
      const last = lastBy.get(m.pubkey);
      if (last != null && m.created_at - last < sm.secs - 2) return false;
    }
    times.push(m.created_at); recent.set(m.pubkey, times); lastBy.set(m.pubkey, m.created_at);
    return true;
  });
}
async function syncCooldown() {
  try {
    const content = await nip04.encrypt(toHex(sk), pk, JSON.stringify(prefs.cooldown));
    await publish({ kind: APP_KIND, tags: [['d', 'olivecord-cooldown']], content }, { quiet: true });
  } catch { /* best effort */ }
}
function recordSend() {
  if (isAdmin(pk)) return;
  const t = Date.now();
  prefs.sendTimes = prefs.sendTimes.filter(x => t - x < SPAM_WINDOW * 1000);
  prefs.sendTimes.push(t);
  if (prefs.sendTimes.length >= SPAM_COUNT) {
    const n = now(), cd = prefs.cooldown;
    const level = cd.lastEnd && n - cd.lastEnd < COOLDOWN_RESET ? cd.level + 1 : 0;
    const dur = Math.min(COOLDOWN_BASE * 2 ** level, COOLDOWN_MAX);
    prefs.cooldown = { until: n + dur, level, lastEnd: n + dur };
    prefs.sendTimes = [];
    syncCooldown();
    toast(`Whoa, slow down! You can send messages again in ${fmtClock(dur)}.`, 'error');
  }
  savePrefs(); updateGate();
}
// Returns how many seconds until you can send in the current view (0 = now), and why.
function sendGate() {
  const n = Date.now() / 1000;
  if (isBanned(pk)) return { wait: Infinity, why: 'banned', text: "🚫 You've been banned from OliveCord." };
  if (view.type === 'server' && isServerBanned(pk, view.serverId)) return { wait: Infinity, why: 'banned', text: "🚫 You've been banned from this server." };
  if (prefs.cooldown.until > n && !isAdmin(pk)) return { wait: prefs.cooldown.until - n, why: 'spam' };
  if (view.type === 'server' && view.channelId) {
    const sm = slowmodeOf(view.channelId);
    if (sm.secs && !canModerate(pk, view.serverId)) {
      const mine = (S.msgs.get(view.channelId) || []).filter(m => m.pubkey === pk && !isDeleted(m.id, m.pubkey) && m.created_at >= sm.since);
      const last = mine.length ? mine[mine.length - 1].created_at : 0;
      if (last && last + sm.secs > n) return { wait: last + sm.secs - n, why: 'slowmode', secs: sm.secs };
    }
  }
  return { wait: 0 };
}
function updateGate() {
  const gate = $('#gate'); if (!gate || !pk) return;
  const g = sendGate();
  const box = $('#composer .composer-box');
  if (g.wait > 0) {
    gate.className = 'gate ' + g.why;
    gate.textContent = g.why === 'banned' ? g.text : g.why === 'spam'
      ? `⏳ You're sending messages too fast. You can send again in ${fmtClock(g.wait)}.`
      : `🐢 Slowmode is on (${fmtDur(g.secs)}). You can send again in ${fmtClock(g.wait)}.`;
    if (g.why === 'banned') gate.className = 'gate spam';
    box.classList.add('blocked');
  } else {
    const sm = view.type === 'server' && view.channelId ? slowmodeOf(view.channelId) : { secs: 0 };
    if (sm.secs) { gate.className = 'gate info'; gate.textContent = `🐢 Slowmode is on: one message every ${fmtDur(sm.secs)}.${canModerate(pk, view.serverId) ? " You're exempt." : ''}`; }
    else gate.className = 'gate hidden';
    box.classList.remove('blocked');
  }
}
function slowmodeModal() {
  const c = S.channels.get(view.channelId); if (!c || !canModerate(pk, c.server)) return;
  const cur = slowmodeOf(c.id).secs;
  modal(`<form><div class="modal-body"><h2>Slowmode for #${esc(c.name)}</h2><p class="sub">Members can only send one message per interval. Server owners${isAdmin(pk) ? ' and admins' : ''} are exempt.</p>
    <label for="sm-sel">Slowmode</label><select id="sm-sel">${SLOWMODE_OPTIONS.map(v => `<option value="${v}" ${v === cur ? 'selected' : ''}>${v ? fmtDur(v) : 'Off'}</option>`).join('')}</select></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (w, close) => {
    w.querySelector('form').onsubmit = e => { e.preventDefault(); close(); setSlowmode(c.id, +w.querySelector('#sm-sel').value); };
  });
}

function friendState(p) {
  const mine = S.friendActs.get(pk + '>' + p), theirs = S.friendActs.get(p + '>' + pk);
  const mineOk = mine?.action === 'add' && !(theirs?.action === 'remove' && theirs.ts > mine.ts);
  const theirsOk = theirs?.action === 'add' && !(mine?.action === 'remove' && mine.ts > theirs.ts);
  if (mineOk && theirsOk) return 'friends';
  if (mineOk) return 'outgoing';
  if (theirsOk) return 'incoming';
  return 'none';
}
function peopleWithState(state) {
  const set = new Set();
  for (const k of S.friendActs.keys()) { const [a, b] = k.split('>'); set.add(a === pk ? b : a); }
  set.delete(pk);
  return [...set].filter(p => friendState(p) === state).sort((a, b) => profile(a).name.localeCompare(profile(b).name));
}
const friendsList = () => peopleWithState('friends');
async function setFriend(p, action) {
  await publish({ kind: APP_KIND, tags: [['d', 'olivecord-friend:' + p], ['p', p], ['t', TAG]], content: action });
}
async function addFriendByPk(p) {
  const st = friendState(p);
  if (st === 'friends') { toast("You're already friends!"); return; }
  if (st === 'outgoing') { toast('Friend request already sent.'); return; }
  await setFriend(p, 'add');
  toast(st === 'incoming' ? `You and ${profile(p).name} are now friends!` : `Friend request sent to ${profile(p).name}!`);
}
async function lookupUsername(u) {
  const evs = await query([{ kinds: [APP_KIND], '#l': [u], '#d': ['olivecord-login'] }], 5000);
  const ok = evs.filter(e => e.tags.some(t => t[0] === 'l' && t[1] === u && t[2] === 'olivecord')).sort((a, b) => a.created_at - b.created_at);
  ok.forEach(ingest);
  return ok[0]?.pubkey || null;
}
async function addFriend(input) {
  let v = input.trim().replace(/^@/, ''), p = null;
  if (!v) return false;
  try { if (v.startsWith('npub')) p = nip19.decode(v).data; } catch { p = null; }
  if (!p && isHex64(v)) p = v.toLowerCase();
  if (!p) {
    v = v.toLowerCase();
    if (!USERNAME_RE.test(v)) { toast("That's not a valid username.", 'error'); return false; }
    p = await lookupUsername(v);
    if (!p) { toast(`Couldn't find anyone called @${v}.`, 'error'); return false; }
  }
  if (p === pk) { toast("That's you!", 'error'); return false; }
  wantProfile(p);
  await addFriendByPk(p);
  return true;
}
const npub = p => nip19.npubEncode(p);

function query(filters, wait = 5000) {
  return new Promise(resolve => {
    const out = new Map(); let done = false, sub = null;
    const fin = () => { if (done) return; done = true; sub?.close(); resolve([...out.values()]); };
    sub = pool.subscribeMany(RELAYS, filters, { onevent: e => out.set(e.id, e), oneose: () => setTimeout(fin, 0) });
    setTimeout(fin, wait);
  });
}

/* ------------------------------------------------------------------ accounts */
// Your account key is encrypted with your password (PBKDF2 + AES-GCM) and stored on the relays,
// so you can log in from any device with just your username and password.
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
async function passwordKey(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function lockKey(keyBytes, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passwordKey(password, salt), keyBytes));
  return JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
}
async function unlockKey(content, password) {
  const c = JSON.parse(content);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(c.iv) }, await passwordKey(password, unb64(c.salt)), unb64(c.ct)));
}
async function loginRecord(keyBytes, username, password) {
  return finalizeEvent({
    kind: APP_KIND, created_at: now(),
    tags: [['d', 'olivecord-login'], ['L', 'olivecord'], ['l', username, 'olivecord'], ['t', TAG]],
    content: await lockKey(keyBytes, password),
  }, keyBytes);
}
async function sendSigned(ev) {
  try { await Promise.any(pool.publish(RELAYS, ev)); return true; } catch { return false; }
}
async function usernameTaken(username, exceptPk) {
  const evs = await query([{ kinds: [APP_KIND], '#l': [username], '#d': ['olivecord-login'] }], 6000);
  return evs.some(e => e.pubkey !== exceptPk && e.tags.some(t => t[0] === 'l' && t[1] === username && t[2] === 'olivecord'));
}
function checkNewCredentials(username, pass, pass2) {
  if (!USERNAME_RE.test(username)) return 'Usernames are 3–20 characters: letters, numbers, _ and . only.';
  if (pass.length < 8) return 'Your password needs at least 8 characters.';
  if (pass !== pass2) return "Those passwords don't match.";
  return null;
}
async function signUp(username, pass) {
  if (await usernameTaken(username, null)) return 'That username is taken. Try another one.';
  const key = generateSecretKey();
  const rec = await loginRecord(key, username, pass);
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  const prof = finalizeEvent({ kind: 0, created_at: now(), tags: [['t', TAG]], content: JSON.stringify({ name: username, display_name: username, olivecord_color: color }) }, key);
  if (!await sendSigned(rec)) return "Couldn't reach the chat network. Check your connection and try again.";
  sendSigned(prof);
  ingest(rec); ingest(prof);
  store('sk', toHex(key));
  return null;
}
async function logIn(username, pass) {
  const evs = await query([{ kinds: [APP_KIND], '#l': [username], '#d': ['olivecord-login'] }], 6000);
  const recs = evs.filter(e => e.tags.some(t => t[0] === 'l' && t[1] === username && t[2] === 'olivecord'));
  if (!recs.length) return "We couldn't find an account with that username.";
  for (const e of recs.sort((a, b) => b.created_at - a.created_at)) {
    try {
      const key = await unlockKey(e.content, pass);
      if (key.length === 32 && getPublicKey(key) === e.pubkey) { store('sk', toHex(key)); return null; }
    } catch { /* wrong password for this record */ }
  }
  return 'Wrong password. Try again.';
}
function afterMyData() {
  applyAdminReset();
  if (!prefs.wallet.bonus) {
    prefs.wallet.bonus = 1; prefs.wallet.bal = myPoints() + SIGNUP_BONUS; walletChanged();
    toast(`🎁 Welcome bonus: +${SIGNUP_BONUS} points!`);
  }
  refreshPoints(pk);
  if (prefs.joined.length && !prefs.joinedAt) syncJoined();
  if (!S.usernames.has(pk)) saveAccountModal();
}
function saveAccountModal() {
  const suggestion = profile(pk).name.toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 20);
  modal(`<form><div class="modal-body"><h2>Save your account</h2><p class="sub">Pick a username and password so you can log back in from any device.</p>
    <label for="sa-user">Username</label><input id="sa-user" maxlength="20" autocapitalize="none" spellcheck="false" autocomplete="username" value="${esc(suggestion)}" required>
    <label for="sa-pass">Password</label><input id="sa-pass" type="password" minlength="8" autocomplete="new-password" placeholder="at least 8 characters" required>
    <label for="sa-pass2">Confirm password</label><input id="sa-pass2" type="password" minlength="8" autocomplete="new-password" required>
    <p class="form-error hidden" id="sa-err"></p></div>
    <div class="modal-foot"><button class="btn primary" type="submit">Save Account</button></div></form>`, (w, close) => {
    const err = w.querySelector('#sa-err');
    w.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const btn = w.querySelector('button[type=submit]');
      const u = w.querySelector('#sa-user').value.trim().toLowerCase(), p1 = w.querySelector('#sa-pass').value, p2 = w.querySelector('#sa-pass2').value;
      const bad = checkNewCredentials(u, p1, p2);
      if (bad) { err.textContent = bad; err.classList.remove('hidden'); return; }
      btn.classList.add('busy'); btn.textContent = 'Saving…';
      let msg = null;
      if (await usernameTaken(u, pk)) msg = 'That username is taken. Try another one.';
      else { const rec = await loginRecord(sk, u, p1); if (await sendSigned(rec)) ingest(rec); else msg = "Couldn't reach the chat network. Try again."; }
      btn.classList.remove('busy'); btn.textContent = 'Save Account';
      if (msg) { err.textContent = msg; err.classList.remove('hidden'); return; }
      close(); toast('Account saved! Log in anywhere with @' + u); render();
    };
  }, { locked: true });
}
async function changePassword(newPass) {
  const u = S.usernames.get(pk)?.name;
  if (!u) { saveAccountModal(); return; }
  const rec = await loginRecord(sk, u, newPass);
  if (await sendSigned(rec)) { ingest(rec); toast('Password changed!'); } else toast("Couldn't reach the chat network. Try again.", 'error');
}

/* ------------------------------------------------------------------ navigation */
function go(v) {
  view = v;
  if (v.type === 'server' && v.serverId) {
    if (!v.channelId || !channelsOf(v.serverId).some(c => c.id === v.channelId)) {
      const chs = channelsOf(v.serverId);
      view.channelId = (chs.find(c => c.id === prefs.lastChannel[v.serverId]) || chs[0])?.id || v.channelId || null;
    }
    if (view.channelId) prefs.lastChannel[v.serverId] = view.channelId;
  }
  savePrefs();
  $('#app').classList.remove('nav-open');
  stickToBottom = true;
  if (pendingImage) { pendingImage = ''; showAttach(); }
  if (replyTo) { replyTo = null; showReplyBar(); }
  render();
  if (window.matchMedia('(min-width: 761px)').matches) $('#input').focus();
}

/* ------------------------------------------------------------------ unread */
function lastReadFor(key, serverId) {
  if (prefs.lastRead[key] != null) return prefs.lastRead[key];
  return prefs.joined.find(j => j.id === serverId)?.at ?? now();
}
function channelUnread(c) {
  const list = S.msgs.get(c.id); if (!list?.length) return false;
  const lr = lastReadFor(c.id, c.server);
  for (let i = list.length - 1; i >= 0 && list[i].created_at > lr; i--) if (list[i].pubkey !== pk && !isDeleted(list[i].id, list[i].pubkey)) return true;
  return false;
}
const serverUnread = sid => channelsOf(sid).some(channelUnread);
function mentionsMe(ev) {
  if (ev.pubkey === pk) return false;
  if (ev.tags.some(t => t[0] === 'p' && t[1] === pk)) return true;
  if (/(^|[^\w/@])@everyone(?![a-z0-9_])/i.test(ev.content)) {
    const ch = S.channels.get(ev.tags.find(t => t[0] === 'e' && t[3] === 'root')?.[1]);
    if (ch && canModerate(ev.pubkey, ch.server)) return true;
  }
  const u = S.usernames.get(pk)?.name;
  return !!u && new RegExp(`(^|[^\\w/@])@${u.replace(/\./g, '\\.')}(?![a-z0-9_])`, 'i').test(ev.content);
}
function channelMentions(c) {
  const list = S.msgs.get(c.id); if (!list?.length) return 0;
  const lr = lastReadFor(c.id, c.server); let n = 0;
  for (let i = list.length - 1; i >= 0 && list[i].created_at > lr; i--) if (!isDeleted(list[i].id, list[i].pubkey) && mentionsMe(list[i])) n++;
  return n;
}
const serverMentions = sid => isJoined(sid) ? channelsOf(sid).reduce((n, c) => n + (c.id === view.channelId && view.type === 'server' && !document.hidden ? 0 : channelMentions(c)), 0) : 0;
function dmUnreadCount(other) {
  const lr = prefs.lastRead['dm:' + other] ?? 0;
  return (S.dms.get(other) || []).filter(m => m.from !== pk && m.created_at > lr).length;
}
function markRead() {
  let key = null;
  if (view.type === 'server' && view.channelId) key = view.channelId;
  if (view.type === 'dm') key = 'dm:' + view.pk;
  if (!key || document.hidden) return;
  const t = now();
  if ((prefs.lastRead[key] || 0) < t) { prefs.lastRead[key] = t; store('lastRead', prefs.lastRead); }
}

/* ------------------------------------------------------------------ rendering */
let renderQueued = false, stickToBottom = true, pinnedToBottom = true;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}
function render() {
  if (!pk) return;
  if (view.type === 'server' && !liveServer(view.serverId)) {
    fetchServer(view.serverId);
    if (fetchState.get(view.serverId) === 'done' && S.globalLoaded) view = { type: 'home', tab: 'friends' };
  }
  if (view.type === 'server' && !view.channelId) { const c = channelsOf(view.serverId)[0]; if (c) view.channelId = c.id; }
  markRead();
  renderRail(); renderSidebar(); renderMain(); renderMembers(); updateGate();
  resubMessages();
  updateTitle();
}
let faviconBase = null, faviconDot = null;
function setFaviconDot(on) {
  if (on === faviconDot) return;
  faviconDot = on;
  const link = document.querySelector('link[rel=icon]'); if (!link) return;
  if (!faviconBase) faviconBase = link.getAttribute('href');
  if (!on) { link.setAttribute('href', faviconBase); link.type = 'image/svg+xml'; return; }
  const img = new Image();
  img.onload = () => {
    if (!faviconDot) return;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 64, 64);
    g.beginPath(); g.arc(48, 48, 15, 0, Math.PI * 2); g.fillStyle = '#ed4245'; g.fill();
    g.lineWidth = 5; g.strokeStyle = '#ffffff'; g.stroke();
    link.type = 'image/png'; link.setAttribute('href', c.toDataURL('image/png'));
  };
  img.src = new URL(faviconBase, location.href).href;
}
function updateTitle() {
  let n = 0;
  for (const o of S.dms.keys()) n += dmUnreadCount(o);
  for (const id of joinedIds()) n += serverMentions(id);
  setFaviconDot(n > 0);
  document.title = (n ? `(${n}) ` : '') + 'OliveCord';
}

function renderRail() {
  const dmUnread = [...S.dms.keys()].some(o => dmUnreadCount(o) > 0) || peopleWithState('incoming').length > 0;
  let h = `<div class="rail-item ${view.type === 'home' || view.type === 'dm' || view.type === 'players' || view.type === 'shop' ? 'active' : ''} ${dmUnread ? 'unread' : ''}"><button class="rail-btn" data-go="home" data-tip="Direct Messages" aria-label="Direct Messages"><div class="logo-mark" style="width:30px;height:30px"></div></button></div><div class="rail-sep"></div>`;
  for (const id of joinedIds()) {
    const s = liveServer(id);
    if (!s) continue;
    h += `<div class="rail-item ${view.type === 'server' && view.serverId === id ? 'active' : ''} ${serverUnread(id) ? 'unread' : ''}"><button class="rail-btn" data-server="${id}" data-tip="${esc(s.name)}" aria-label="${esc(s.name)}">${serverIcon(s, 'rail')}</button>${serverMentions(id) ? `<span class="rail-badge">${serverMentions(id)}</span>` : ''}</div>`;
  }
  h += `<div class="rail-item"><button class="rail-btn green" data-act="new-server" data-tip="Add a Server" aria-label="Add a Server"><svg width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" d="M13 5h-2v6H5v2h6v6h2v-6h6v-2h-6z"/></svg></button></div>`;
  h += `<div class="rail-item ${view.type === 'explore' ? 'active' : ''}"><button class="rail-btn green" data-go="explore" data-tip="Explore Servers" aria-label="Explore Servers"><svg width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.5 3.5-2.6 6.4-6.4 2.6 2.6-6.4zM12 10.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z"/></svg></button></div>`;
  $('#rail').innerHTML = h;
}

function userPanel() {
  const pr = profile(pk);
  $('#userpanel').innerHTML = `${avatar(pk, 'sm', true)}<div class="who"><b>${esc(pr.name)}</b><small><span id="up-pts" data-act="shop" title="Your points: open the shop">🪙 ${fmtPts(myPoints())}</span> · ${tagOf(pk)}</small></div>
    <button class="icon-btn" data-act="settings" title="Settings" aria-label="Settings"><svg width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.7 7.7 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.7 7.7 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.7 7.7 0 0 0 1.7 1L11 21h4l.4-2.9a7.7 7.7 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg></button>`;
}

function renderSidebar() {
  userPanel();
  if (view.type === 'server') {
    const s = liveServer(view.serverId);
    if (!s) { $('#sb-head').innerHTML = '<span class="title">Loading…</span>'; $('#sb-body').innerHTML = ''; return; }
    $('#sb-head').innerHTML = `<button class="server-menu" data-act="server-menu"><span>${esc(s.name)}</span><svg width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M7 10l5 5 5-5z"/></svg></button>`;
    const owner = s.owner === pk;
    let h = `<div class="sb-section"><span>Text Channels</span>${owner ? '<button data-act="new-channel" title="Create Channel" aria-label="Create Channel">+</button>' : ''}</div>`;
    for (const c of channelsOf(s.id)) {
      h += `<button class="chan ${c.id === view.channelId ? 'active' : ''} ${c.id !== view.channelId && isJoined(s.id) && channelUnread(c) ? 'unread' : ''}" data-channel="${c.id}"><span class="hash">#</span><span class="name">${esc(c.name)}</span>${c.id !== view.channelId && isJoined(s.id) && channelMentions(c) ? `<span class="badge">${channelMentions(c)}</span>` : ''}</button>`;
    }
    $('#sb-body').innerHTML = h;
  } else {
    $('#sb-head').innerHTML = `<span class="title">Direct Messages</span>`;
    let h = `<button class="chan ${view.type === 'home' && view.tab !== 'explore' ? 'active' : ''}" data-go="home"><span class="hash">👥</span><span class="name">Friends</span>${peopleWithState('incoming').length ? `<span class="badge">${peopleWithState('incoming').length}</span>` : ''}</button>
      <button class="chan ${view.type === 'explore' ? 'active' : ''}" data-go="explore"><span class="hash">🧭</span><span class="name">Explore Servers</span></button>
      <button class="chan ${view.type === 'players' ? 'active' : ''}" data-go="players"><span class="hash">🌐</span><span class="name">Players</span></button>
      <button class="chan ${view.type === 'shop' ? 'active' : ''}" data-go="shop"><span class="hash">🛒</span><span class="name">Shop</span></button>
      <div class="sb-section"><span>Direct Messages</span><button data-act="new-dm" title="New message" aria-label="New message">+</button></div>`;
    const convos = [...S.dms.entries()].filter(([o, l]) => !prefs.hiddenDMs.includes(o) && l.some(m => m.created_at > now() - DM_TTL))
      .sort((a, b) => (b[1].at(-1)?.created_at || 0) - (a[1].at(-1)?.created_at || 0));
    if (view.type === 'dm' && !S.dms.has(view.pk)) convos.unshift([view.pk, []]);
    for (const [o] of convos) {
      const n = dmUnreadCount(o);
      h += `<button class="chan ${view.type === 'dm' && view.pk === o ? 'active' : ''} ${n ? 'unread' : ''}" data-dm="${o}">${avatar(o, 'sm', true)}<span class="name">${esc(profile(o).name)}</span>${n ? `<span class="badge">${n}</span>` : ''}</button>`;
    }
    if (!convos.length) h += `<p class="muted" style="padding:6px 8px;font-size:13px">No conversations yet. Message a friend to start chatting.</p>`;
    $('#sb-body').innerHTML = h;
  }
}

let lastContent = '';
function setContent(html) {
  if (html === lastContent) return false;
  const content = $('#content');
  const act = document.activeElement;
  const keepId = act && content.contains(act) && act.id ? act.id : null;
  const values = {};
  content.querySelectorAll('input[id]').forEach(i => { values[i.id] = i.value; });
  content.innerHTML = html; lastContent = html;
  for (const [id, v] of Object.entries(values)) { const i = content.querySelector('#' + id); if (i && !i.readOnly) i.value = v; }
  if (keepId) { const i = content.querySelector('#' + keepId); if (i) { i.focus(); if (i.setSelectionRange) i.setSelectionRange(i.value.length, i.value.length); } }
  return true;
}
let lastHead = '';
function setHead(html) { if (html !== lastHead) { $('#main-head').innerHTML = html; lastHead = html; } }

const menuBtn = `<button class="icon-btn menu-toggle" data-act="toggle-nav" aria-label="Open menu"><svg width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z"/></svg></button>`;

function renderMain() {
  const app = $('#app'), composer = $('#composer'), joinBar = $('#join-bar'), content = $('#content');
  const wasAtBottom = content.scrollHeight - content.scrollTop - content.clientHeight < 80;
  joinBar.classList.add('hidden');
  app.classList.toggle('no-members', view.type !== 'server');

  if (view.type === 'server') {
    const s = liveServer(view.serverId);
    const c = view.channelId && S.channels.get(view.channelId);
    if (!s || !c) {
      setHead(menuBtn);
      setContent(`<div class="empty"><div class="logo-mark"></div>${fetchState.get(view.serverId) === 'done' ? 'This server has no channels yet.' : 'Loading server…'}</div>`);
      composer.classList.add('hidden');
      return;
    }
    const sm = slowmodeOf(c.id).secs;
    setHead(`${menuBtn}<span class="hash">#</span><h2>${esc(c.name)}</h2>${c.topic ? `<span class="topic">${esc(c.topic)}</span>` : ''}<span class="spacer"></span>
      ${canModerate(pk, s.id) ? `<button class="slow-btn ${sm ? 'on' : ''}" data-act="slowmode" title="Set slowmode">🐢 ${sm ? fmtDur(sm) : 'Slowmode'}</button>` : (sm ? `<span class="slow-btn on" title="Slowmode">🐢 ${fmtDur(sm)}</span>` : '')}
      <button class="icon-btn" data-act="invite" title="Invite people" aria-label="Invite people"><svg width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M15 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2zm9 4c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg></button>`);
    if (!isJoined(s.id)) {
      joinBar.innerHTML = `<span>You're previewing <b>${esc(s.name)}</b></span><button class="btn small" data-act="join" data-id="${s.id}">Join Server</button>`;
      joinBar.classList.remove('hidden');
    }
    composer.classList.remove('hidden');
    composer.classList.toggle('disabled', !isJoined(s.id));
    $('#input').placeholder = isJoined(s.id) ? `Message #${c.name}` : 'Join this server to chat';
    const list = visibleMessages(c, (S.msgs.get(c.id) || []).filter(m => !isDeleted(m.id, m.pubkey) && m.created_at > now() - MSG_TTL));
    const polls = [...S.polls.values()].filter(x => x.channel === c.id && x.server === s.id && !isDeleted(x.id, x.by) && !isBanned(x.by) && x.created_at > now() - MSG_TTL);
    setContent(`<div class="messages"><div class="chan-intro"><div class="big-hash">#</div><h1>Welcome to #${esc(c.name)}!</h1><p class="muted">This is the start of the #${esc(c.name)} channel.${c.topic ? ' ' + esc(c.topic) : ''}</p><p class="expire-note">Messages here disappear after 10 days.</p></div>${renderMessages([...list.map(m => ({ id: m.id, from: m.pubkey, text: m.content, img: msgImage(m), created_at: m.created_at, ms: msOf(m), ev: m, mention: mentionsMe(m), reply: m.tags.find(t => t[0] === 'e' && t[3] === 'reply')?.[1] })), ...polls.map(x => ({ id: x.id, poll: x, from: x.by, created_at: x.created_at, ms: x.ms }))].sort(byTime), true)}</div>`);
  } else if (view.type === 'dm') {
    const o = view.pk, pr = profile(o);
    setHead(`${menuBtn}${avatar(o, 'sm', true)}<h2>${esc(pr.name)}</h2><span class="topic">${tagOf(o)}</span><span class="spacer"></span>
      <button class="icon-btn" data-user="${o}" title="Profile" aria-label="Profile"><svg width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg></button>`);
    composer.classList.remove('hidden', 'disabled');
    $('#input').placeholder = `Message @${pr.name}`;
    const list = (S.dms.get(o) || []).filter(m => m.created_at > now() - DM_TTL && (m.from === pk || !isBanned(m.from)));
    setContent(`<div class="messages"><div class="chan-intro">${avatar(o, 'lg')}<h1 style="margin-top:10px">${esc(pr.name)}</h1><p class="muted">This is the beginning of your direct message history with <b>${esc(pr.name)}</b>. Messages here are encrypted and disappear after 20 days.</p></div>${renderMessages(list, false)}</div>`);
  } else if (view.type === 'shop') {
    renderShop();
    composer.classList.add('hidden');
    return;
  } else if (view.type === 'players') {
    renderPlayers();
    composer.classList.add('hidden');
    return;
  } else if (view.type === 'explore') {
    setHead(`${menuBtn}<span class="hash">🧭</span><h2>Explore</h2>`);
    composer.classList.add('hidden');
    setContent(`<div class="page"><div class="hero"><h1>Find your community on OliveCord</h1><p>From gaming to music to study groups, there's a place for you.</p><input id="explore-q" placeholder="Search servers" autocomplete="off"></div><div id="explore-grid"></div></div>`);
    renderExploreGrid();
    return;
  } else {
    renderFriends();
    composer.classList.add('hidden');
    return;
  }
  if (wasAtBottom || stickToBottom) { content.scrollTop = content.scrollHeight; stickToBottom = false; pinnedToBottom = true; }
}

function renderMessages(list, isChannel) {
  let h = '', prev = null;
  for (const m of list) {
    const pr = profile(m.from);
    const newDay = !prev || new Date(prev.created_at * 1000).toDateString() !== new Date(m.created_at * 1000).toDateString();
    if (newDay) h += `<div class="day-sep">${fmtDay(m.created_at)}</div>`;
    if (m.poll) { h += renderPoll(m.poll); prev = m; continue; }
    const first = true; // every message shows its own name, picture and time
    const pending = S.pending.has(m.id);
    let actions = '';
    if (isChannel && isJoined(view.serverId)) {
      const canSend = !isBanned(pk) && !isServerBanned(pk, view.serverId);
      actions = `<div class="actions">${canSend ? `<button data-act="reply" data-id="${m.id}" title="Reply" aria-label="Reply">↩️</button>` : ''}<button data-act="react" data-id="${m.id}" title="Add reaction" aria-label="Add reaction">😊</button>${m.from === pk ? `<button data-act="del-msg" data-id="${m.id}" title="Delete" aria-label="Delete message">🗑️</button>` : (isAdmin(pk) ? `<button data-act="admin-del" data-id="${m.id}" title="Delete (admin)" aria-label="Delete message as admin">🗑️</button>` : '')}</div>`;
    }
    let reacts = '';
    const rmap = isChannel && S.reactions.get(m.id);
    if (rmap) {
      const chips = [...rmap.entries()].filter(([, u]) => u.size).map(([e, u]) => `<button class="react ${u.has(pk) ? 'mine' : ''}" data-act="toggle-react" data-id="${m.id}" data-emoji="${esc(e)}" title="${esc([...u.keys()].map(x => profile(x).name).join(', '))}">${esc(e)}<b>${u.size}</b></button>`).join('');
      if (chips) reacts = `<div class="reactions">${chips}</div>`;
    }
    let replyRef = '';
    if (m.reply) {
      const orig = (S.msgs.get(view.channelId) || []).find(x => x.id === m.reply);
      replyRef = orig && !isDeleted(orig.id, orig.pubkey) && !isBanned(orig.pubkey)
        ? `<div class="reply-ref" data-act="jump" data-id="${orig.id}">${avatar(orig.pubkey, 'xs')}<b style="color:${esc(profile(orig.pubkey).color)}">${esc(profile(orig.pubkey).name)}</b><span>${esc((orig.content || '🖼️ Image').replace(/\s+/g, ' ').slice(0, 90))}</span></div>`
        : `<div class="reply-ref gone">↩️ <span>Original message was deleted or has expired</span></div>`;
    }
    const body = `<div>${m.text ? `<div class="body">${fmtText(m.text)}</div>` : ''}${m.img ? `<img class="msg-img" src="${m.img}" alt="Image" data-act="view-img">` : ''}</div>`;
    if (first) {
      h += `<div class="msg first ${pending ? 'pending' : ''} ${m.mention ? 'mentioned' : ''} ${m.reply ? 'has-reply' : ''}" data-mid="${m.id}">${replyRef}${avatar(m.from)}<div><div class="meta"><span class="author" data-user="${m.from}" style="color:${esc(pr.color)}">${esc(pr.name)}</span><span class="time">${fmtTime(m.created_at)}</span></div>${body}</div>${reacts}${actions}</div>`;
    } else {
      h += `<div class="msg ${pending ? 'pending' : ''} ${m.mention ? 'mentioned' : ''}" data-mid="${m.id}"><div class="side-time">${shortTime(m.created_at)}</div>${body}${reacts}${actions}</div>`;
    }
    prev = m;
  }
  return h;
}

function serverActivity(id) {
  let last = S.servers.get(id)?.created_at || 0;
  for (const c of channelsOf(id)) { const l = S.msgs.get(c.id); if (l?.length) last = Math.max(last, l.at(-1).created_at); }
  return last;
}
function onlineCount(id) {
  let n = 0;
  for (const [p, v] of S.presence) if (v.servers.has(id) && isOnline(p)) n++;
  return n;
}
function renderExploreGrid() {
  const q = ($('#explore-q')?.value || '').toLowerCase();
  const list = [...S.servers.values()].filter(s => liveServer(s.id) && channelsOf(s.id).length)
    .filter(s => !q || s.name.toLowerCase().includes(q) || s.about.toLowerCase().includes(q))
    .sort((a, b) => (onlineCount(b.id) - onlineCount(a.id)) || (serverActivity(b.id) - serverActivity(a.id)));
  const g = $('#explore-grid'); if (!g) return;
  if (!list.length) { g.innerHTML = `<div class="empty"><div class="logo-mark"></div>${S.globalLoaded ? (q ? 'No servers match that search.' : 'No servers yet. Be the first to make one!') : 'Looking for servers…'}</div>`; return; }
  const html = `<div class="grid">${list.slice(0, 120).map(s => {
    const on = onlineCount(s.id);
    return `<div class="card" data-server="${s.id}" tabindex="0">
      <div class="row">${serverIcon(s)}<div style="min-width:0"><h3>${esc(s.name)}</h3><small>by ${esc(profile(s.owner).name)}</small></div></div>
      <p>${esc(s.about) || '<span class="muted">No description</span>'}</p>
      <small>${on ? `<span style="color:var(--green)">●</span> ${on} online · ` : ''}${channelsOf(s.id).length} channel${channelsOf(s.id).length === 1 ? '' : 's'}${isJoined(s.id) ? ' · <b style="color:var(--accent-2)">Joined</b>' : ''}</small></div>`;
  }).join('')}</div>`;
  if (g.innerHTML !== html) g.innerHTML = html;
}

/* ------------------------------------------------------------------ players: every account on OliveCord */
let playersSub = null;
function loadPlayers() {
  if (playersSub) return;
  playersSub = pool.subscribeMany(RELAYS, [{ kinds: [APP_KIND], '#L': ['olivecord'], '#d': ['olivecord-login'], limit: 5000 }], {
    onevent: e => { ingest(e); wantProfile(e.pubkey); },
    oneose: () => { S.playersLoaded = true; scheduleRender(); },
  });
  setTimeout(() => { S.playersLoaded = true; scheduleRender(); }, 6000);
}
function renderPlayers() {
  loadPlayers();
  const q = ($('#players-q')?.value || '').trim().toLowerCase().replace(/^@/, '');
  const everyone = [...S.usernames.keys()].filter(p => isAdmin(pk) || !isBanned(p));
  const list = everyone
    .filter(p => !q || S.usernames.get(p).name.includes(q) || profile(p).name.toLowerCase().includes(q))
    .sort((a, b) => (isOnline(b) - isOnline(a)) || (isAdmin(b) - isAdmin(a)) || profile(a).name.localeCompare(profile(b).name));
  const online = everyone.filter(isOnline).length;
  setHead(`${menuBtn}<span class="hash">🌐</span><h2>Players</h2><span class="topic">${everyone.length} account${everyone.length === 1 ? '' : 's'} · ${online} online</span>`);
  const rows = list.slice(0, 500).map(p => {
    const st = p === pk ? 'me' : friendState(p);
    const tags = `${isAdmin(p) ? ' <span class="crown" title="OliveCord Admin">🛡️</span>' : ''}${isBanned(p) ? ' <span class="pill red">Banned</span>' : ''}${st === 'friends' ? ' <span class="pill">Friend</span>' : ''}${p === pk ? ' <span class="pill">You</span>' : ''}`;
    return `<div class="friend-row player-row" data-user="${p}">${avatar(p, '', true)}<div class="info"><b>${esc(profile(p).name)}${tags}</b><small>${esc(tagOf(p))} · ${isOnline(p) ? 'Online' : 'Offline'}</small></div>
      ${p === pk ? '' : `<button class="round-btn" data-dm="${p}" title="Message" aria-label="Message">💬</button>`}</div>`;
  }).join('');
  setContent(`<div class="page"><div class="hero"><h1>Everyone on OliveCord</h1><p>${everyone.length} player${everyone.length === 1 ? '' : 's'} have made an account. Click anyone to see their profile, add them or message them.</p>
    <input id="players-q" placeholder="Search players" autocomplete="off" autocapitalize="none"></div>
    ${rows || `<div class="empty"><div class="logo-mark"></div>${S.playersLoaded ? (q ? 'No players match that search.' : 'No players yet.') : 'Loading players…'}</div>`}</div>`);
}
/* ------------------------------------------------------------------ shop */
function renderShop() {
  const bal = myPoints(), mine = profile(pk);
  setHead(`${menuBtn}<span class="hash">🛒</span><h2>Shop</h2><span class="topic">🪙 ${fmtPts(bal)} points</span>`);
  setContent(`<div class="page"><div class="hero shop-hero"><h1>Avatar Decoration Shop</h1><p>Every decoration costs ${fmtPts(SHOP_PRICE)} points. Earn ${EARN_AMOUNT} points for every message you send in servers, or try your luck with <b>/blackjack</b> and <b>/coinflip</b>.</p>
    <div class="shop-balance">${pointsMeter(pk)}</div></div>
    <div class="grid shop-grid">${SHOP_DECOS.map(d => {
      const owned = ownsDeco(d.id), wearing = mine.deco === d.id;
      return `<div class="card shop-card"><div class="shop-preview">${avatarHTML({ ...mine, deco: d.id }, 'lg')}</div></div><h3>${esc(d.name)}${d.animated ? ' <span class="pill anim">Animated</span>' : ''}</h3>
        ${wearing ? '<button class="btn" data-act="equip" data-id="">Wearing (take off)</button>' : owned ? `<button class="btn primary" data-act="equip" data-id="${d.id}">Equip</button>` : `<button class="btn ${bal >= SHOP_PRICE ? 'primary' : ''}" data-act="buy" data-id="${d.id}" ${bal >= SHOP_PRICE ? '' : 'disabled'}>🪙 ${fmtPts(SHOP_PRICE)}</button>`}</div>`;
    }).join('')}</div>
    <h2 class="shop-section">👑 Exclusive</h2>
    <div class="grid shop-grid">${EXCLUSIVE_DECOS.map(d => {
      const wearing = mine.deco === d.id;
      return `<div class="card shop-card exclusive"><div class="shop-preview">${avatarHTML({ ...mine, deco: d.id }, 'lg')}</div></div><h3>${esc(d.name)} <span class="pill anim">Animated</span></h3>
        ${isAdmin(pk) ? (wearing ? '<button class="btn" data-act="equip" data-id="">Wearing (take off)</button>' : `<button class="btn primary" data-act="equip" data-id="${d.id}">Equip</button>`) : '<button class="btn" disabled>Only @olivergptmain</button>'}</div>`;
    }).join('')}</div>
    <p class="muted" style="text-align:center;margin-top:18px">The older pixel decorations can still only be unlocked with codes.</p></div>`);
}
function buyDeco(id) {
  const d = SHOP_DECOS.find(x => x.id === id); if (!d || ownsDeco(id)) return;
  confirmModal(`Buy ${d.name}?`, `This costs <b>🪙 ${fmtPts(SHOP_PRICE)}</b>. You have ${fmtPts(myPoints())}.`, 'Buy', () => {
    if (!spendPoints(SHOP_PRICE)) return;
    prefs.decos.push(id); syncDecos(); saveProfile({ deco: id });
    toast(`You bought ${d.name}! It's on your avatar now.`); render();
  });
}
function renderFriends() {
  const tab = ['online', 'all', 'pending', 'add'].includes(view.tab) ? view.tab : 'online';
  const incoming = peopleWithState('incoming'), outgoing = peopleWithState('outgoing'), friends = friendsList();
  setHead(`${menuBtn}<span class="hash">👥</span><h2>Friends</h2><span class="spacer" style="flex:0 0 8px"></span><div class="tabs">
    <button class="tab ${tab === 'online' ? 'active' : ''}" data-act="tab" data-tab="online">Online</button>
    <button class="tab ${tab === 'all' ? 'active' : ''}" data-act="tab" data-tab="all">All</button>
    <button class="tab ${tab === 'pending' ? 'active' : ''}" data-act="tab" data-tab="pending">Pending${incoming.length ? `<span class="badge">${incoming.length}</span>` : ''}</button>
    <button class="tab ${tab === 'add' ? 'active' : 'green'}" data-act="tab" data-tab="add">Add Friend</button></div>`);
  const row = (f, sub, buttons) => `<div class="friend-row">${avatar(f, '', true)}<div class="info"><b>${esc(profile(f).name)}</b><small>${sub}</small></div>${buttons}</div>`;
  const heading = t => `<h3 style="margin:0 0 8px;font-size:13px;text-transform:uppercase;color:var(--muted)">${t}</h3>`;
  const empty = t => `<div class="empty"><div class="logo-mark"></div>${t}</div>`;
  const msgBtn = f => `<button class="round-btn" data-dm="${f}" title="Message" aria-label="Message">💬</button>`;
  let body = '';
  if (tab === 'add') {
    body = `<h2 style="margin:0 0 4px">Add Friend</h2><p class="muted" style="margin:0">You can add friends with their OliveCord username.</p>
      <form class="add-friend" id="add-friend-form"><input id="friend-id" placeholder="Enter a username" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="btn primary" type="submit">Send Friend Request</button></form>
      <div class="note">Your username: <b>${esc(tagOf(pk))}</b> <button class="link-btn" style="margin:0 0 0 6px" data-act="copy-username">Copy</button></div>`;
  } else if (tab === 'pending') {
    body = heading(`Pending — ${incoming.length + outgoing.length}`) +
      incoming.map(f => row(f, 'Incoming Friend Request · ' + esc(tagOf(f)), `<button class="round-btn ok" data-act="accept-friend" data-id="${f}" title="Accept" aria-label="Accept">✓</button><button class="round-btn no" data-act="decline-friend" data-id="${f}" title="Ignore" aria-label="Ignore">✕</button>`)).join('') +
      outgoing.map(f => row(f, 'Outgoing Friend Request · ' + esc(tagOf(f)), `<button class="round-btn no" data-act="decline-friend" data-id="${f}" title="Cancel" aria-label="Cancel request">✕</button>`)).join('');
    if (!incoming.length && !outgoing.length) body += empty('There are no pending friend requests.');
  } else {
    const list = tab === 'online' ? friends.filter(isOnline) : friends;
    body = heading(`${tab === 'online' ? 'Online' : 'All friends'} — ${list.length}`) +
      list.map(f => row(f, (isOnline(f) ? 'Online' : 'Offline') + ' · ' + esc(tagOf(f)), `${msgBtn(f)}<button class="round-btn no" data-act="remove-friend" data-id="${f}" title="Remove friend" aria-label="Remove friend">✕</button>`)).join('');
    if (!list.length) body += empty(tab === 'online' && friends.length ? 'None of your friends are online right now.' : 'No friends yet. Click <b>Add Friend</b> to send a request.');
  }
  setContent(`<div class="page">${body}</div>`);
}
function renderMembers() {
  const el = $('#members');
  if (view.type !== 'server') { el.innerHTML = ''; return; }
  const s = liveServer(view.serverId); if (!s) { el.innerHTML = ''; return; }
  const set = new Set([s.owner]);
  if (isJoined(s.id)) set.add(pk);
  for (const c of channelsOf(s.id)) for (const m of S.msgs.get(c.id) || []) set.add(m.pubkey);
  for (const [p, v] of S.presence) if (v.servers.has(s.id)) set.add(p);
  for (const p of [...set]) if (isBanned(p) || isServerBanned(p, s.id)) set.delete(p);
  const all = [...set].sort((a, b) => profile(a).name.localeCompare(profile(b).name));
  const on = all.filter(isOnline), off = all.filter(p => !isOnline(p));
  const row = (p, online) => `<div class="member ${online ? '' : 'offline'}" data-user="${p}">${avatar(p, 'sm', true)}<span class="name" style="color:${esc(profile(p).color)}">${esc(profile(p).name)}</span>${isAdmin(p) ? '<span class="crown" title="OliveCord Admin">🛡️</span>' : ''}${p === s.owner ? '<span class="crown" title="Server Owner">👑</span>' : ''}</div>`;
  el.innerHTML = `<div class="sb-section"><span>Online — ${on.length}</span></div>${on.map(p => row(p, true)).join('')}${off.length ? `<div class="sb-section"><span>Offline — ${off.length}</span></div>${off.map(p => row(p, false)).join('')}` : ''}`;
}

/* ------------------------------------------------------------------ modals & menus */
function modal(html, onMount, { locked = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape' && !locked) close(); };
  wrap.addEventListener('mousedown', e => { if (e.target === wrap && !locked) close(); });
  wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  $('#modal-root').appendChild(wrap);
  onMount?.(wrap, close);
  wrap.querySelector('input,textarea')?.focus();
  return close;
}
function closePopups() { document.querySelectorAll('.menu,.emoji-pop,.rail-tip').forEach(e => e.remove()); }
function popupAt(el, anchor, align = 'below') {
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect(), w = el.offsetWidth, hgt = el.offsetHeight;
  let x = align === 'below' ? r.left : r.right - w, y = r.bottom + 6;
  if (y + hgt > innerHeight - 8) y = r.top - hgt - 6;
  x = Math.max(8, Math.min(x, innerWidth - w - 8));
  el.style.left = x + 'px'; el.style.top = Math.max(8, y) + 'px';
}

function newServerModal() {
  modal(`<div class="modal-body"><h2>Create or join a server</h2><p class="sub">Your server is where you and your friends hang out.</p>
    <button class="choice" data-c="create"><span class="ico">✨</span>Create My Own</button>
    <button class="choice" data-c="join"><span class="ico">🔗</span>Join with an invite link</button>
    <button class="choice" data-c="explore"><span class="ico">🧭</span>Explore public servers</button></div>`, (w, close) => {
    w.querySelector('[data-c=create]').onclick = () => { close(); createServerModal(); };
    w.querySelector('[data-c=join]').onclick = () => { close(); joinInviteModal(); };
    w.querySelector('[data-c=explore]').onclick = () => { close(); go({ type: 'explore' }); };
  });
}
function createServerModal() {
  let icon = '';
  modal(`<form><div class="modal-body"><h2>Customize your server</h2><p class="sub">Give it a name and an icon. You can always change channels later.</p>
    <label>Icon</label><div class="swatches" id="icons">${SERVER_EMOJI.map(e => `<button type="button" class="swatch ${e === '' ? 'sel' : ''}" data-e="${e}" style="background:var(--bg-side);font-size:18px;width:40px;height:40px">${e || 'Aa'}</button>`).join('')}</div>
    <label for="sv-name">Server name</label><input id="sv-name" maxlength="50" required value="${esc(profile(pk).name)}'s server">
    <label for="sv-about">Description (shown in Explore)</label><input id="sv-about" maxlength="200" placeholder="What's your server about?">
    <div class="note">Servers are public: anyone can find them in Explore and read the channels.</div></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Back</button><button class="btn primary" type="submit">Create</button></div></form>`, (w, close) => {
    w.querySelector('#icons').onclick = e => { const b = e.target.closest('[data-e]'); if (!b) return; icon = b.dataset.e; w.querySelectorAll('#icons .swatch').forEach(x => x.classList.toggle('sel', x === b)); };
    w.querySelector('form').onsubmit = e => { e.preventDefault(); const n = clip(w.querySelector('#sv-name').value, 50); if (!n) return; close(); createServer(n, icon, clip(w.querySelector('#sv-about').value, 200)); };
  });
}
function parseInvite(text) {
  const m = String(text).match(/invite[=/]([0-9a-f]{64})/i) || String(text).trim().match(/^([0-9a-f]{64})$/i);
  return m ? m[1].toLowerCase() : null;
}
function joinInviteModal() {
  modal(`<form><div class="modal-body"><h2>Join a server</h2><p class="sub">Paste an invite link below.</p>
    <label for="inv">Invite link</label><input id="inv" placeholder="${esc(siteBase())}#invite=…" required></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Back</button><button class="btn primary" type="submit">Join Server</button></div></form>`, (w, close) => {
    w.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const id = parseInvite(w.querySelector('#inv').value);
      if (!id) { toast("That invite link doesn't look right.", 'error'); return; }
      close(); openInvite(id);
    };
  });
}
function openInvite(id) {
  fetchServer(id);
  joinServer(id, false);
  go({ type: 'server', serverId: id });
  const tryName = (n = 0) => {
    const s = S.servers.get(id);
    if (s) toast('Joined ' + s.name + '!');
    else if (n < 30 && fetchState.get(id) !== 'done') setTimeout(() => tryName(n + 1), 400);
    else { toast("Couldn't find that server. The link may be broken.", 'error'); leaveServer(id); }
  };
  tryName();
}
function inviteModal() {
  const s = liveServer(view.serverId); if (!s) return;
  const link = `${siteBase()}#invite=${s.id}`;
  modal(`<div class="modal-body"><h2>Invite friends to ${esc(s.name)}</h2><p class="sub">Send this link to anyone you want to join.</p>
    <div class="copy-row"><input readonly value="${esc(link)}"><button class="btn primary" id="cp">Copy</button></div></div>`, (w) => {
    w.querySelector('#cp').onclick = () => copy(link);
    w.querySelector('input').select();
  });
}
function newChannelModal() {
  modal(`<form><div class="modal-body"><h2>Create Channel</h2>
    <label for="ch-name">Channel name</label><input id="ch-name" maxlength="40" placeholder="new-channel" required>
    <label for="ch-topic">Topic (optional)</label><input id="ch-topic" maxlength="200"></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Create Channel</button></div></form>`, (w, close) => {
    const inp = w.querySelector('#ch-name');
    inp.oninput = () => { inp.value = inp.value.toLowerCase().replace(/\s/g, '-'); };
    w.querySelector('form').onsubmit = e => { e.preventDefault(); close(); createChannel(view.serverId, inp.value, clip(w.querySelector('#ch-topic').value, 200)); };
  });
}
function confirmModal(title, text, btn, onYes) {
  modal(`<div class="modal-body"><h2>${esc(title)}</h2><p class="sub">${text}</p></div><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn danger" id="yes">${esc(btn)}</button></div>`, (w, close) => {
    w.querySelector('#yes').onclick = () => { close(); onYes(); };
  });
}
function serverMenu(anchor) {
  closePopups();
  const s = liveServer(view.serverId); if (!s) return;
  const owner = s.owner === pk;
  const el = document.createElement('div');
  el.className = 'menu';
  el.innerHTML = `<button data-m="invite">Invite People</button>${owner ? '<button data-m="channel">Create Channel</button>' : ''}${canModerate(pk, s.id) && view.channelId ? '<button data-m="slowmode">Channel Slowmode</button>' : ''}${owner && view.channelId && channelsOf(s.id).length > 1 ? '<button data-m="delchan" class="danger">Delete This Channel</button>' : ''}<button data-m="copy">Copy Server ID</button>${isJoined(s.id) && !owner ? '<button data-m="leave" class="danger">Leave Server</button>' : ''}${isAdmin(pk) ? '<button data-m="delete" class="danger">Delete Server (admin)</button>' : ''}`;
  el.onclick = e => {
    const m = e.target.closest('[data-m]')?.dataset.m; closePopups();
    if (m === 'invite') inviteModal();
    if (m === 'channel') newChannelModal();
    if (m === 'slowmode') slowmodeModal();
    if (m === 'copy') copy(s.id);
    if (m === 'leave') confirmModal(`Leave '${s.name}'`, `Are you sure you want to leave <b>${esc(s.name)}</b>? You can rejoin from Explore.`, 'Leave Server', () => leaveServer(s.id));
    if (m === 'delete') confirmModal(`Delete '${s.name}'`, `This removes <b>${esc(s.name)}</b> for everyone. This can't be undone.`, 'Delete Server', async () => { leaveServer(s.id); await adminDelete(s.id); });
    if (m === 'delchan') { const c = S.channels.get(view.channelId); confirmModal(`Delete #${c.name}`, `Delete <b>#${esc(c.name)}</b> for everyone?`, 'Delete Channel', async () => { await deleteEvent(c.id, 40); go({ type: 'server', serverId: s.id }); }); }
  };
  popupAt(el, anchor);
}
function emojiPicker(anchor, onPick) {
  closePopups();
  const el = document.createElement('div');
  el.className = 'emoji-pop';
  el.innerHTML = QUICK_EMOJI.map(e => `<button data-e="${e}">${e}</button>`).join('');
  el.onclick = e => { const b = e.target.closest('[data-e]'); if (b) { closePopups(); onPick(b.dataset.e); } };
  popupAt(el, anchor, 'right');
}
function profileModal(p) {
  const pr = profile(p);
  const st = p === pk ? 'me' : friendState(p);
  const friendBtn = {
    none: '<button class="btn" style="flex:1" data-a="friend">Add Friend</button>',
    outgoing: '<button class="btn" style="flex:1" data-a="unfriend">Cancel Request</button>',
    incoming: '<button class="btn" style="flex:1;background:var(--green)" data-a="friend">Accept Request</button>',
    friends: '<button class="btn" style="flex:1" data-a="unfriend">Remove Friend</button>',
  }[st] || '';
  modal(`<div class="modal-body profile-card">${avatar(p, 'lg', true)}<h2 style="margin-top:6px">${esc(pr.name)}</h2><span class="tag">${esc(tagOf(p))} · ${isOnline(p) ? 'Online' : 'Offline'}${st === 'friends' ? ' · Friend' : ''}</span>
    ${pr.about ? `<p style="margin:4px 0;color:var(--text-2)">${esc(pr.about)}</p>` : ''}
    ${pointsMeter(p)}
    ${p === pk ? '<button class="btn primary wide" data-a="settings">Edit Profile</button>' : `<div style="display:flex;gap:8px;width:100%;margin-top:8px"><button class="btn primary" style="flex:1" data-a="msg">Message</button>${friendBtn}</div>`}
    ${modButtons(p)}</div>`, (w, close) => {
    w.onclick = e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      close();
      if (a === 'msg') go({ type: 'dm', pk: p });
      if (a === 'friend') addFriendByPk(p);
      if (a === 'unfriend') setFriend(p, 'remove');
      if (a === 'settings') settingsModal();
      if (a === 'ban') confirmModal('Ban from OliveCord', `Ban <b>${esc(pr.name)}</b> everywhere? Their messages are hidden and they can't send anything.`, 'Ban', () => adminBan(p, true));
      if (a === 'unban') adminBan(p, false);
      if (a === 'sunban') adminServerUnban(view.serverId, p);
      if (a === 'poll') banPollModal(p);
      if (a === 'reset-pts') confirmModal('Reset points', `Set <b>${esc(pr.name)}</b>'s points to 0?`, 'Reset Points', () => { modEvent('pts', p, 'reset', [['p', p]]); toast('Points reset.'); });
    };
  });
}
function modButtons(p) {
  if (p === pk || isAdmin(p)) return '';
  let h = '';
  const inServer = view.type === 'server' && liveServer(view.serverId);
  if (inServer && isJoined(view.serverId) && !isBanned(pk) && !isServerBanned(pk, view.serverId) && liveServer(view.serverId).owner !== p && !isServerBanned(p, view.serverId)) {
    h += openPollFor(p, view.serverId) ? '<p class="muted" style="margin:4px 0 0;font-size:13px">A ban poll for this person is already running.</p>' : '<button class="btn wide" data-a="poll">🔨 Start Ban Poll</button>';
  }
  if (isAdmin(pk)) {
    if (inServer && isServerBanned(p, view.serverId)) h += '<button class="btn wide" data-a="sunban">Unban from This Server</button>';
    h += '<button class="btn wide" data-a="reset-pts">🪙 Reset Points</button>';
    h += isBanned(p) ? '<button class="btn wide" data-a="unban">Unban from OliveCord</button>' : '<button class="btn danger wide" data-a="ban">🛡️ Ban from OliveCord</button>';
  }
  return h;
}
function newDMModal() {
  const options = [...new Set([...friendsList(), ...S.dms.keys()])];
  modal(`<form><div class="modal-body"><h2>New Message</h2>
    ${options.length ? `<label>Friends</label><div style="display:grid;gap:4px;max-height:220px;overflow:auto">${options.map(f => `<button type="button" class="chan" data-dm="${f}" data-close>${avatar(f, 'sm')}<span class="name">${esc(profile(f).name)}</span></button>`).join('')}</div>` : ''}
    <label for="dm-id">Or enter a username</label><input id="dm-id" placeholder="username" autocomplete="off" autocapitalize="none"></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Start Chat</button></div></form>`, (w, close) => {
    w.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      let v = w.querySelector('#dm-id').value.trim().replace(/^@/, '');
      try { if (v.startsWith('npub')) v = nip19.decode(v).data; } catch { v = ''; }
      if (!isHex64(v)) {
        const u = v.toLowerCase();
        v = USERNAME_RE.test(u) ? await lookupUsername(u) : null;
        if (!v) { toast(`Couldn't find anyone called @${u}.`, 'error'); return; }
      }
      if (v === pk) { toast("That's you!", 'error'); return; }
      close(); go({ type: 'dm', pk: v.toLowerCase() });
    };
  });
}
function settingsModal() {
  const pr = profile(pk);
  let color = pr.color, pfp = pr.pfp, deco = pr.deco;
  const decoGrid = () => `<button type="button" class="deco-opt ${!deco ? 'sel' : ''}" data-deco=""><span class="none">None</span></button>` +
    [...EXCLUSIVE_DECOS, ...DECORATIONS, ...SHOP_DECOS].map(d => { const own = ownsDeco(d.id); return `<button type="button" class="deco-opt ${deco === d.id ? 'sel' : ''} ${own ? '' : 'locked'}" data-deco="${d.id}" title="${esc(d.name)}${own ? '' : ' (locked)'}" ${own ? '' : 'disabled'}><img src="${decoSrc(d.id)}" alt="${esc(d.name)}">${own ? '' : '<span class="lock">🔒</span>'}</button>`; }).join('');
  modal(`<form><div class="modal-body"><h2>My Account</h2>
    <div style="display:flex;justify-content:center;padding:14px 0 6px" id="prev"></div>
    <div style="display:flex;gap:8px;justify-content:center"><button type="button" class="btn small primary" id="up-pfp">Upload Picture</button><button type="button" class="btn small" id="rm-pfp">Remove Picture</button><input type="file" id="pfp-file" accept="image/*" hidden></div>
    <label>Avatar decoration</label><div class="deco-grid" id="deco-grid"></div>
    <div class="copy-row"><input id="deco-code" placeholder="Enter a decoration code" autocomplete="off" autocapitalize="characters"><button type="button" class="btn" id="redeem">Redeem</button></div>
    <label for="st-name">Display name</label><input id="st-name" maxlength="32" value="${esc(pr.name)}" required>
    <label for="st-about">About me</label><input id="st-about" maxlength="190" value="${esc(pr.about)}">
    <label>Avatar color</label><div class="swatches">${COLORS.map(c => `<button type="button" class="swatch ${c === color ? 'sel' : ''}" data-c="${c}" style="background:${c}" aria-label="Color ${c}"></button>`).join('')}</div>
    <label>Username</label><div class="copy-row"><input readonly value="${esc(tagOf(pk))}"><button type="button" class="btn" id="cp-id">Copy</button></div>
    <label for="st-pass">Change password</label><div class="copy-row"><input id="st-pass" type="password" minlength="8" placeholder="New password (8+ characters)" autocomplete="new-password"><button type="button" class="btn" id="chg-pass">Change</button></div>
    <label>Recovery key</label>
    <div class="warn">If you ever forget your password, this key is the only way back into your account. Keep it somewhere safe and never share it.</div>
    <div class="copy-row"><input readonly id="nsec" type="password" value="${nip19.nsecEncode(sk)}"><button type="button" class="btn" id="show">Show</button><button type="button" class="btn" id="cp-sk">Copy</button></div>
    <button type="button" class="link-btn" id="logout" style="color:var(--red);margin-top:4px">Log out</button>
    </div><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (w, close) => {
    const preview = () => { w.querySelector('#prev').innerHTML = avatarHTML({ name: w.querySelector('#st-name').value || pr.name, color, pfp, deco }, 'lg') + '</div>'; w.querySelector('#rm-pfp').disabled = !pfp; };
    const grid = () => { w.querySelector('#deco-grid').innerHTML = decoGrid(); };
    preview(); grid();
    w.querySelector('#st-name').addEventListener('input', preview);
    w.querySelector('.swatches').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; color = b.dataset.c; w.querySelectorAll('.swatch').forEach(x => x.classList.toggle('sel', x === b)); preview(); };
    w.querySelector('#up-pfp').onclick = () => w.querySelector('#pfp-file').click();
    w.querySelector('#pfp-file').onchange = async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      try { pfp = await resizeImage(f); preview(); } catch { toast("That file isn't an image we can use.", 'error'); }
    };
    w.querySelector('#rm-pfp').onclick = () => { pfp = ''; preview(); };
    w.querySelector('#deco-grid').onclick = e => { const b = e.target.closest('[data-deco]'); if (!b || b.disabled) return; deco = b.dataset.deco; grid(); preview(); };
    const redeem = async () => {
      const inp = w.querySelector('#deco-code'), code = inp.value.trim();
      if (!code) return;
      const d = await redeemCode(code);
      if (!d) { toast("That code doesn't work.", 'error'); return; }
      inp.value = ''; deco = d.id; grid(); preview();
      toast(`Unlocked ${d.name}! Click Save to wear it.`);
    };
    w.querySelector('#redeem').onclick = redeem;
    w.querySelector('#deco-code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); redeem(); } });
    w.querySelector('#cp-id').onclick = () => copy(S.usernames.get(pk)?.name || npub(pk));
    w.querySelector('#chg-pass').onclick = () => {
      const v = w.querySelector('#st-pass').value;
      if (v.length < 8) { toast('Your password needs at least 8 characters.', 'error'); return; }
      w.querySelector('#st-pass').value = ''; changePassword(v);
    };
    w.querySelector('#show').onclick = e => { const i = w.querySelector('#nsec'); i.type = i.type === 'password' ? 'text' : 'password'; e.target.textContent = i.type === 'password' ? 'Show' : 'Hide'; };
    w.querySelector('#cp-sk').onclick = () => copy(nip19.nsecEncode(sk));
    w.querySelector('#logout').onclick = () => confirmModal('Log out?', S.usernames.has(pk) ? `You can log back in any time as <b>${esc(tagOf(pk))}</b>.` : "You haven't set a password yet, so save your recovery key first or you won't be able to get this account back.", 'Log Out', () => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('olivecord:')) localStorage.removeItem(k);
      location.hash = ''; location.reload();
    });
    w.querySelector('form').onsubmit = e => { e.preventDefault(); close(); saveProfile({ name: clip(w.querySelector('#st-name').value, 32), color, about: clip(w.querySelector('#st-about').value, 190), pfp, deco }); toast('Profile saved!'); };
  });
}
function importKeyModal() {
  modal(`<form><div class="modal-body"><h2>Log in with your recovery key</h2><p class="sub">Paste the recovery key from your OliveCord settings.</p>
    <label for="imp">Secret key</label><input id="imp" type="password" placeholder="nsec1…" required autocomplete="off"></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Log In</button></div></form>`, (w, close) => {
    w.querySelector('form').onsubmit = e => {
      e.preventDefault();
      let v = w.querySelector('#imp').value.trim(), bytes = null;
      try { if (v.startsWith('nsec')) bytes = nip19.decode(v).data; else if (isHex64(v)) bytes = fromHex(v); } catch { bytes = null; }
      if (!bytes) { toast("That key isn't valid.", 'error'); return; }
      store('sk', toHex(bytes)); close(); boot();
    };
  });
}

/* ------------------------------------------------------------------ events */
document.addEventListener('click', e => {
  const t = e.target;
  if (!t.closest('.menu,.emoji-pop,[data-act=server-menu],[data-act=react]')) closePopups();
  if (t.closest('.modal-wrap')) {
    const dm = t.closest('[data-dm]'); if (dm) go({ type: 'dm', pk: dm.dataset.dm });
    return;
  }
  let el = t.closest('[data-go],[data-server],[data-channel],[data-dm],[data-act],[data-user]');
  if (!el) return;
  if (el.dataset.user && !el.dataset.act) { const outer = el.parentElement?.closest('[data-dm],[data-channel]'); if (outer) el = outer; }
  if (el.dataset.go) return go({ type: el.dataset.go, tab: view.type === 'home' ? view.tab : 'online' });
  if (el.dataset.server) return go({ type: 'server', serverId: el.dataset.server });
  if (el.dataset.channel) return go({ type: 'server', serverId: view.serverId, channelId: el.dataset.channel });
  if (el.dataset.dm) return go({ type: 'dm', pk: el.dataset.dm });
  if (el.dataset.user && !el.dataset.act) return profileModal(el.dataset.user);
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case 'new-server': return newServerModal();
    case 'new-channel': return newChannelModal();
    case 'server-menu': return $('.menu') ? closePopups() : serverMenu(el);
    case 'invite': return inviteModal();
    case 'slowmode': return slowmodeModal();
    case 'shop': return go({ type: 'shop' });
    case 'buy': return buyDeco(id);
    case 'equip': saveProfile({ deco: id }); toast(id ? 'Decoration equipped!' : 'Decoration removed.'); return setTimeout(render, 50);
    case 'admin-del': return confirmModal('Delete Message', 'Delete this message for everyone? (admin)', 'Delete', () => adminDelete(id));
    case 'vote': return vote(id, el.dataset.v);
    case 'reply': {
      const msg = (S.msgs.get(view.channelId) || []).find(m => m.id === id); if (!msg) return;
      replyTo = { id: msg.id, from: msg.pubkey }; showReplyBar(); input.focus(); return;
    }
    case 'cancel-reply': replyTo = null; return showReplyBar();
    case 'jump': {
      const target = document.querySelector(`[data-mid="${id}"]`);
      if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash'); }
      return;
    }
    case 'view-img': return modal(`<div class="img-view"><img src="${el.getAttribute('src')}" alt="Image"></div>`, null);
    case 'attach': return $('#attach-file').click();
    case 'clear-attach': pendingImage = ''; return showAttach();
    case 'join': return joinServer(id);
    case 'settings': return settingsModal();
    case 'new-dm': return newDMModal();
    case 'copy-id': return copy(npub(pk));
    case 'copy-username': return copy(S.usernames.get(pk)?.name || npub(pk));
    case 'tab': view.tab = el.dataset.tab; savePrefs(); return render();
    case 'accept-friend': return addFriendByPk(id);
    case 'decline-friend': return setFriend(id, 'remove');
    case 'toggle-nav': return $('#app').classList.toggle('nav-open');
    case 'remove-friend': return confirmModal('Remove friend', `Remove <b>${esc(profile(id).name)}</b> from your friends?`, 'Remove Friend', () => setFriend(id, 'remove'));
    case 'del-msg': return confirmModal('Delete Message', 'Are you sure you want to delete this message?', 'Delete', () => deleteEvent(id, 42));
    case 'react': {
      const msg = (S.msgs.get(view.channelId) || []).find(m => m.id === id);
      if (msg) emojiPicker(el, emo => toggleReaction(msg, emo));
      return;
    }
    case 'toggle-react': {
      const msg = (S.msgs.get(view.channelId) || []).find(m => m.id === id);
      if (msg && isJoined(view.serverId)) toggleReaction(msg, el.dataset.emoji);
      return;
    }
  }
});
$('#scrim').addEventListener('click', () => $('#app').classList.remove('nav-open'));
$('#rail').addEventListener('mouseover', e => {
  const b = e.target.closest('[data-tip]'); document.querySelector('.rail-tip')?.remove();
  if (!b || !window.matchMedia('(hover: hover)').matches) return;
  const tip = document.createElement('div'); tip.className = 'rail-tip'; tip.textContent = b.dataset.tip;
  document.body.appendChild(tip);
  const r = b.getBoundingClientRect();
  tip.style.left = r.right + 14 + 'px'; tip.style.top = r.top + r.height / 2 - tip.offsetHeight / 2 + 'px';
});
$('#rail').addEventListener('mouseleave', () => document.querySelector('.rail-tip')?.remove());
document.addEventListener('input', e => { if (e.target.id === 'explore-q') renderExploreGrid(); if (e.target.id === 'players-q') renderPlayers(); });
document.addEventListener('submit', e => {
  if (e.target.id === 'add-friend-form') { e.preventDefault(); const i = $('#friend-id'); addFriend(i.value).then(ok => { if (ok) { i.value = ''; } }); }
});
document.addEventListener('keydown', e => {
  if (e.target.classList?.contains('card') && e.key === 'Enter') e.target.click();
});

const input = $('#input');
const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; };
input.addEventListener('input', autosize);
/* ---- images in chat */
let pendingImage = '';
function readAsDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
async function compressForChat(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('not an image');
  if (file.type === 'image/gif' && file.size * 1.37 < MAX_IMG_CHARS) return readAsDataURL(file); // small GIFs stay animated
  const url = URL.createObjectURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  URL.revokeObjectURL(url);
  for (const max of [1024, 800, 640, 512, 400, 320]) {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
    const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.65, 0.5, 0.38]) {
      let d = c.toDataURL('image/webp', q);
      if (!d.startsWith('data:image/webp')) d = c.toDataURL('image/jpeg', q);
      if (d.length <= MAX_IMG_CHARS) return d;
    }
  }
  throw new Error('too big');
}
function showAttach() {
  const el = $('#attach-preview');
  if (!pendingImage) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.innerHTML = `<div class="attach-chip"><img src="${pendingImage}" alt="Image to send"><button type="button" data-act="clear-attach" aria-label="Remove image">✕</button></div>`;
  el.classList.remove('hidden');
}
async function attachFile(file) {
  if (view.type !== 'dm' && !(view.type === 'server' && isJoined(view.serverId))) return;
  try { pendingImage = await compressForChat(file); showAttach(); input.focus(); }
  catch { toast("That image couldn't be attached.", 'error'); }
}
$('#attach-file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) attachFile(f); });
input.addEventListener('paste', e => {
  const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/'));
  if (f) { e.preventDefault(); attachFile(f); }
});
$('#main').addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); $('#main').classList.add('dropping'); } });
$('#main').addEventListener('dragleave', e => { if (e.target === $('#main') || !$('#main').contains(e.relatedTarget)) $('#main').classList.remove('dropping'); });
$('#main').addEventListener('drop', e => {
  $('#main').classList.remove('dropping');
  const f = [...(e.dataTransfer?.files || [])].find(x => x.type.startsWith('image/'));
  if (f) { e.preventDefault(); attachFile(f); }
});
// keep the view pinned to the newest message while images finish loading
$('#content').addEventListener('load', e => {
  if (e.target.tagName === 'IMG' && pinnedToBottom) $('#content').scrollTop = $('#content').scrollHeight;
}, true);
$('#content').addEventListener('scroll', () => {
  const c = $('#content'); pinnedToBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 80;
});

/* ------------------------------------------------------------------ replies in the composer */
let replyTo = null; // {id, from}
function showReplyBar() {
  const el = $('#reply-bar');
  if (!replyTo) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.innerHTML = `<span>Replying to <b style="color:${esc(profile(replyTo.from).color)}">${esc(profile(replyTo.from).name)}</b></span><button type="button" data-act="cancel-reply" aria-label="Cancel reply">✕</button>`;
  el.classList.remove('hidden');
}

/* ------------------------------------------------------------------ slash commands */
const COMMANDS = [
  { cmd: 'wordle', desc: "Play today's Daily Word puzzle", run: () => openDailyWord() },
  { cmd: 'flappy', desc: 'Play Flappy Shades', run: () => openFlappy() },
  { cmd: 'blackjack', desc: 'Bet points on blackjack', run: () => openBlackjack() },
  { cmd: 'coinflip', desc: 'Bet points on a coin flip', run: () => openCoinflip() },
];

/* ------------------------------------------------------------------ Daily Word (/wordle) */
// A new five-letter word every day at midnight (your local time). Everyone gets the same word on the same day.
const WORD_LIST = ('apple beach brave bread brick bring brown brush candy chair chalk charm chase cheek chess chief child chill choir cider ' +
  'clean clear cliff climb clock cloud coach coast cocoa coral couch count cover crane crash cream creek crisp crowd crown ' +
  'dance daisy dizzy dough dream dress drink drive eagle early earth eight elbow ember empty enjoy equal event extra fable ' +
  'faith fancy feast fence ferry field fifty flame flash fleet float flock flood floor flour fluid flute focus forge frame ' +
  'fresh frost fruit funny gamer giant glass globe glove grain grape grass green grill guard guess guest guide happy harsh ' +
  'heart heavy hedge honey horse hotel house humor ideal igloo image inbox index ivory jelly jewel joint jolly judge juice ' +
  'kayak knife koala label laser laugh layer lemon level light lilac linen llama lodge lucky lunar lunch magic mango maple ' +
  'march marsh medal melon mercy metal meter mirth mixer model money month moose motor mouse mouth movie music naval nerve ' +
  'night noble noise north novel nurse ocean olive onion opera orbit otter oasis paint panda panel paper party pasta patch ' +
  'peace peach pearl pedal penny piano pilot pinch pixel pizza place plaid plane plant plate plaza plush poems point polar ' +
  'porch pouch power press pride prism prize proud pulse punch puppy queen quest quick quiet quilt radio rainy ranch raven ' +
  'reach ready relax rhyme rider ridge river roast robin robot rocky roost rough round royal ruler rusty salad sauce scale ' +
  'scarf scene scoop scout shade shake shape share shark sheep shelf shell shine shiny shirt shore skate skill skirt sleep ' +
  'slice slide smile smoke snack snake solar sound space spark spice spoon sport spray squad stack stage stair stamp stand ' +
  'steam steel stick stone storm story stove sugar sunny super swamp sweet swift table taste teach tempo thumb tiger toast ' +
  'token torch tower track trail train treat trend tribe truck trunk tulip tutor twist ultra uncle unity urban usual vapor ' +
  'velvet vivid vocal voice wagon waltz watch water whale wheat wheel whisk witty woman world worry yacht yeast young zebra').split(' ').filter(w => /^[a-z]{5}$/.test(w));
function dailyNumber() {
  const d = new Date(), start = new Date(2026, 11, 1);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - start) / 86400000) + 1;
}
const dailyWord = n => WORD_LIST[((n * 7919 + 101) % WORD_LIST.length + WORD_LIST.length) % WORD_LIST.length];
function scoreGuess(guess, answer) {
  const res = Array(5).fill('absent'), left = {};
  for (let i = 0; i < 5; i++) { if (guess[i] === answer[i]) res[i] = 'correct'; else left[answer[i]] = (left[answer[i]] || 0) + 1; }
  for (let i = 0; i < 5; i++) if (res[i] !== 'correct' && left[guess[i]]) { res[i] = 'present'; left[guess[i]]--; }
  return res;
}
function openDailyWord() {
  const n = dailyNumber(), answer = dailyWord(n), key = 'word:' + n;
  let guesses = load(key, []), cur = '';
  const stats = load('wordStats', { played: 0, wins: 0, streak: 0, best: 0, last: 0, dist: [0, 0, 0, 0, 0, 0] });
  const done = () => guesses.includes(answer) || guesses.length >= 6;
  modal(`<div class="modal-body game"><h2>Daily Word #${n}</h2><p class="sub">Guess the 5-letter word in 6 tries. 🟩 right spot · 🟨 wrong spot · ⬛ not in the word.</p>
    <div class="wd-grid" id="wd-grid"></div><div class="wd-msg" id="wd-msg"></div><div class="wd-keys" id="wd-keys"></div><div id="wd-end"></div></div>`, (w, close) => {
    const grid = w.querySelector('#wd-grid'), keys = w.querySelector('#wd-keys'), msg = w.querySelector('#wd-msg'), end = w.querySelector('#wd-end');
    const say = t => { msg.textContent = t; clearTimeout(say.t); say.t = setTimeout(() => { msg.textContent = ''; }, 1800); };
    const draw = () => {
      let g = '';
      for (let r = 0; r < 6; r++) {
        const word = r < guesses.length ? guesses[r] : r === guesses.length ? cur : '';
        const sc = r < guesses.length ? scoreGuess(guesses[r], answer) : [];
        for (let c = 0; c < 5; c++) g += `<div class="wd-cell ${sc[c] || (word[c] ? 'filled' : '')}">${esc((word[c] || '').toUpperCase())}</div>`;
      }
      grid.innerHTML = g;
      const best = {};
      for (const gs of guesses) scoreGuess(gs, answer).forEach((s2, i) => { const L = gs[i]; if (best[L] !== 'correct' && !(best[L] === 'present' && s2 === 'absent')) best[L] = s2; });
      keys.innerHTML = ['qwertyuiop', 'asdfghjkl', '↵zxcvbnm⌫'].map(row => `<div class="wd-row">${[...row].map(k => `<button type="button" class="wd-key ${best[k] || ''} ${k === '↵' || k === '⌫' ? 'wide' : ''}" data-k="${k}">${k === '↵' ? 'Enter' : k.toUpperCase()}</button>`).join('')}</div>`).join('');
      if (done()) {
        const won = guesses.includes(answer), grid2 = guesses.map(gs => scoreGuess(gs, answer).map(x => x === 'correct' ? '🟩' : x === 'present' ? '🟨' : '⬛').join('')).join('\n');
        const next = new Date(); next.setHours(24, 0, 0, 0); const left = Math.max(0, Math.round((next - Date.now()) / 60000));
        const canShare = (view.type === 'server' && isJoined(view.serverId)) || view.type === 'dm';
        end.innerHTML = `<div class="wd-result"><b>${won ? ['Genius!', 'Magnificent!', 'Impressive!', 'Splendid!', 'Great!', 'Phew!'][guesses.length - 1] : `The word was ${answer.toUpperCase()}`}</b>
          <div class="wd-stats"><span><b>${stats.played}</b>Played</span><span><b>${stats.played ? Math.round(100 * stats.wins / stats.played) : 0}</b>Win %</span><span><b>${stats.streak}</b>Streak</span><span><b>${stats.best}</b>Best</span></div>
          <p class="muted">Next word in ${Math.floor(left / 60)}h ${left % 60}m</p>${canShare ? '<button type="button" class="btn primary" id="wd-share">Share Result in Chat</button>' : ''}</div>`;
        const sh = end.querySelector('#wd-share');
        if (sh) sh.onclick = () => { close(); shareToChat(`Daily Word #${n} ${won ? guesses.length : 'X'}/6\n${grid2}`); };
      }
    };
    const press = k => {
      if (done()) return;
      if (k === '⌫' || k === 'Backspace') cur = cur.slice(0, -1);
      else if (k === '↵' || k === 'Enter') {
        if (cur.length < 5) return say('Not enough letters');
        guesses.push(cur); cur = ''; store(key, guesses);
        if (done()) {
          const won = guesses.includes(answer);
          if (stats.last !== n) {
            stats.played++; stats.last = n;
            if (won) { stats.wins++; stats.dist[guesses.length - 1]++; stats.streak = stats.lastWin === n - 1 ? stats.streak + 1 : 1; stats.lastWin = n; stats.best = Math.max(stats.best, stats.streak); }
            else stats.streak = 0;
            store('wordStats', stats);
          }
        }
      } else if (/^[a-z]$/i.test(k) && cur.length < 5) cur += k.toLowerCase();
      draw();
    };
    keys.onclick = e => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); };
    const onKey = e => {
      if (!w.isConnected) { document.removeEventListener('keydown', onKey); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter' || e.key === 'Backspace' || /^[a-z]$/i.test(e.key)) { e.preventDefault(); press(e.key); }
    };
    setTimeout(() => document.addEventListener('keydown', onKey), 0); // don't catch the Enter that opened the game
    draw();
  });
}
async function shareToChat(text) {
  const g = sendGate();
  if (g.wait > 0) { toast(g.why === 'banned' ? g.text : 'Wait a moment before sending again.', 'error'); return; }
  if (view.type === 'server' && view.channelId && isJoined(view.serverId)) await sendMessage(view.channelId, text);
  else if (view.type === 'dm') await sendDM(view.pk, text);
  else return;
  recordSend(); stickToBottom = true;
}

/* ------------------------------------------------------------------ Flappy Shades (/flappy) */
function drawShades(g, x, y, angle, flap) {
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(1.5, 1.5);
  // temple arms flap like little wings
  g.strokeStyle = '#2a1f3d'; g.lineWidth = 4; g.lineCap = 'round';
  g.beginPath(); g.moveTo(-21, -6); g.lineTo(-30, -6 - flap * 10); g.stroke();
  g.beginPath(); g.moveTo(21, -6); g.lineTo(30, -6 - flap * 10); g.stroke();
  // frame + lenses
  g.fillStyle = '#2a1f3d';
  g.beginPath(); g.roundRect(-22, -11, 20, 17, 6); g.roundRect(2, -11, 20, 17, 6); g.fill();
  g.fillRect(-4, -8, 8, 4);
  const lens = g.createLinearGradient(0, -9, 0, 5); lens.addColorStop(0, '#b794ff'); lens.addColorStop(1, '#4b1fb0');
  g.fillStyle = lens;
  g.beginPath(); g.roundRect(-19, -8, 14, 11, 4); g.roundRect(5, -8, 14, 11, 4); g.fill();
  g.fillStyle = 'rgba(255,255,255,.75)';
  g.fillRect(-16, -6, 4, 2); g.fillRect(8, -6, 4, 2);
  g.restore();
}
function openFlappy() {
  modal(`<div class="modal-body game"><h2>Flappy Shades</h2><p class="sub">Click, tap or press Space to flap. Don't hit the pipes!</p>
    <canvas id="fl-canvas" width="360" height="520" class="fl-canvas"></canvas>
    <div class="fl-foot"><span>Best: <b id="fl-best">${load('flappyBest', 0)}</b></span><button type="button" class="btn small primary hidden" id="fl-share">Share Score</button></div></div>`, (w, close) => {
    const cv = w.querySelector('#fl-canvas'), g = cv.getContext('2d'), W = cv.width, H = cv.height;
    const GRAV = 0.42, FLAP = -7.2, GAP = 150, SPEED = 2.6, PIPE_W = 58, GROUND = H - 40;
    let st, last = performance.now(), best = load('flappyBest', 0);
    const reset = () => { st = { y: H / 2, vy: 0, pipes: [], t: 0, score: 0, mode: 'ready', flap: 0 }; w.querySelector('#fl-share').classList.add('hidden'); };
    const flapNow = () => {
      if (st.mode === 'over') { if (st.t - st.overAt > 30) reset(); return; }
      if (st.mode === 'ready') st.mode = 'play';
      st.vy = FLAP; st.flap = 1;
    };
    const step = () => {
      st.t++; st.flap *= 0.85;
      if (st.mode === 'ready') { st.y = H / 2 + Math.sin(st.t / 12) * 8; return; }
      if (st.mode === 'play') {
        st.vy += GRAV; st.y += st.vy;
        if (st.t % 92 === 0) st.pipes.push({ x: W + 10, gap: 90 + Math.random() * (GROUND - 180 - GAP), scored: false });
        for (const p of st.pipes) {
          p.x -= SPEED;
          if (!p.scored && p.x + PIPE_W < W / 3 - 30) { p.scored = true; st.score++; }
          const hitX = W / 3 + 30 > p.x && W / 3 - 30 < p.x + PIPE_W;
          if (hitX && (st.y - 14 < p.gap || st.y + 10 > p.gap + GAP)) die();
        }
        st.pipes = st.pipes.filter(p => p.x > -PIPE_W);
        if (st.y < 18) { st.y = 18; st.vy = Math.max(0, st.vy); }
        if (st.y + 10 > GROUND) die();
      } else if (st.mode === 'over' && st.y + 10 < GROUND) { st.vy += GRAV; st.y = Math.min(GROUND - 10, st.y + st.vy); }
    };
    const die = () => {
      if (st.mode !== 'play') return;
      st.mode = 'over'; st.overAt = st.t;
      if (st.score > best) { best = st.score; store('flappyBest', best); w.querySelector('#fl-best').textContent = best; }
      const canShare = (view.type === 'server' && isJoined(view.serverId)) || view.type === 'dm';
      if (canShare && st.score > 0) w.querySelector('#fl-share').classList.remove('hidden');
    };
    const paint = () => {
      const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#2d1c55'); sky.addColorStop(1, '#8b5cf6');
      g.fillStyle = sky; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(255,255,255,.5)';
      for (let i = 0; i < 24; i++) g.fillRect((i * 97 - st.t * 0.3) % W + (i * 97 - st.t * 0.3 < 0 ? W : 0), (i * 53) % (GROUND - 60), 2, 2);
      for (const p of st.pipes) {
        g.fillStyle = '#22c55e'; g.fillRect(p.x, 0, PIPE_W, p.gap); g.fillRect(p.x, p.gap + GAP, PIPE_W, GROUND - p.gap - GAP);
        g.fillStyle = '#15803d'; g.fillRect(p.x - 4, p.gap - 18, PIPE_W + 8, 18); g.fillRect(p.x - 4, p.gap + GAP, PIPE_W + 8, 18);
      }
      g.fillStyle = '#1d1826'; g.fillRect(0, GROUND, W, H - GROUND);
      g.fillStyle = '#3a3149'; for (let x = -(st.t * SPEED) % 24; x < W; x += 24) g.fillRect(x, GROUND, 12, 6);
      drawShades(g, W / 3, st.y, Math.max(-0.5, Math.min(1.2, st.vy / 10)), st.flap);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '800 40px "Plus Jakarta Sans", system-ui, sans-serif';
      g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.35)';
      if (st.mode !== 'ready') { g.strokeText(st.score, W / 2, 70); g.fillText(st.score, W / 2, 70); }
      g.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
      if (st.mode === 'ready') { g.strokeText('Click or press Space', W / 2, H / 2 + 70); g.fillText('Click or press Space', W / 2, H / 2 + 70); }
      if (st.mode === 'over') { g.font = '800 30px "Plus Jakarta Sans", system-ui, sans-serif'; g.strokeText('Game Over', W / 2, H / 2 - 30); g.fillText('Game Over', W / 2, H / 2 - 30);
        g.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif'; g.strokeText('Click to play again', W / 2, H / 2 + 6); g.fillText('Click to play again', W / 2, H / 2 + 6); }
    };
    const loop = now2 => {
      if (!cv.isConnected) { document.removeEventListener('keydown', onKey); return; }
      let steps = Math.min(5, Math.round((now2 - last) / (1000 / 60))); last = now2;
      while (steps-- > 0) step();
      paint(); requestAnimationFrame(loop);
    };
    const onKey = e => {
      if (!cv.isConnected) { document.removeEventListener('keydown', onKey); return; }
      if (e.code === 'Space' || e.key === 'ArrowUp' || e.key === 'w') { e.preventDefault(); flapNow(); }
    };
    cv.addEventListener('pointerdown', e => { e.preventDefault(); flapNow(); });
    setTimeout(() => document.addEventListener('keydown', onKey), 0);
    w.querySelector('#fl-share').onclick = () => { const sc = st.score; close(); shareToChat(`🕶️ I scored ${sc} in Flappy Shades! Type /flappy to beat me.`); };
    reset(); requestAnimationFrame(t => { last = t; loop(t); });
  });
}

/* ------------------------------------------------------------------ Blackjack (/blackjack) */
// 6-deck shoe, blackjack pays 3:2, dealer stands on soft 17, double on any first two cards,
// split once (split aces get one card each), insurance when the dealer shows an ace.
const SUITS = ['♠', '♥', '♦', '♣'], RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
let bjShoe = [];
function bjDraw() {
  if (bjShoe.length < 60) {
    bjShoe = [];
    for (let d = 0; d < 6; d++) for (const s2 of SUITS) for (const r of RANKS) bjShoe.push({ r, s: s2 });
    for (let i = bjShoe.length - 1; i > 0; i--) { const j = randInt(i + 1); [bjShoe[i], bjShoe[j]] = [bjShoe[j], bjShoe[i]]; }
  }
  return bjShoe.pop();
}
const cardVal = c => c.r === 'A' ? 11 : ['J', 'Q', 'K'].includes(c.r) ? 10 : +c.r;
function handTotal(cards) {
  let t = 0, aces = 0;
  for (const c of cards) { t += cardVal(c); if (c.r === 'A') aces++; }
  while (t > 21 && aces) { t -= 10; aces--; }
  return { t, soft: aces > 0 };
}
const isNatural = h => h.cards.length === 2 && handTotal(h.cards).t === 21 && !h.fromSplit;
function cardHTML(c, hidden = false) {
  if (hidden) return '<div class="card-face back"></div>';
  const red = c.s === '♥' || c.s === '♦';
  return `<div class="card-face ${red ? 'red' : ''}"><span>${c.r}</span><b>${c.s}</b></div>`;
}
function openBlackjack() {
  modal(`<div class="modal-body game casino"><h2>🃏 Blackjack</h2><p class="sub">Beat the dealer without going over 21. Blackjack pays 3:2 · dealer stands on soft 17.</p>
    <div class="bj-table" id="bj-table"></div><div id="bj-controls" class="bj-controls"></div><div class="casino-foot">Balance: <b id="bj-bal"></b></div></div>`, (w) => {
    let g = null; // {bet, hands:[{cards,bet,done,doubled,fromSplit}], active, dealer, phase, insurance, msg, net}
    const bal = () => { w.querySelector('#bj-bal').textContent = '🪙 ' + fmtPts(myPoints()); };
    const draw = () => {
      if (!w.isConnected) return;
      bal();
      const table = w.querySelector('#bj-table'), ctl = w.querySelector('#bj-controls');
      if (!g || g.phase === 'bet') {
        table.innerHTML = `<div class="bj-empty">${g?.msg ? `<div class="bj-result ${g.net > 0 ? 'win' : g.net < 0 ? 'lose' : ''}">${g.msg}</div>` : 'Place your bet to start.'}</div>`;
        if (g?.hands) table.innerHTML = renderTable(true) + table.innerHTML;
        ctl.innerHTML = `${betPicker('bj-bet', myPoints())}<button type="button" class="btn primary wide" id="bj-deal">Deal</button>
          ${g?.msg && g.net > 0 ? '<button type="button" class="btn wide" id="bj-share">Share win in chat</button>' : ''}`;
        wireBetPicker(w, 'bj-bet');
        ctl.querySelector('#bj-deal').onclick = deal;
        const sh = ctl.querySelector('#bj-share'); if (sh) sh.onclick = () => shareToChat(`🃏 I just won ${fmtPts(g.net)} points at blackjack! Type /blackjack to play.`);
        return;
      }
      table.innerHTML = renderTable(g.phase === 'done');
      const h = g.hands[g.active];
      if (g.phase === 'insurance') {
        ctl.innerHTML = `<p class="bj-q">Dealer shows an ace. Buy insurance for 🪙 ${fmtPts(Math.floor(g.bet / 2))}?</p><div class="bj-btns"><button type="button" class="btn" id="bj-ins-yes">Yes, insure</button><button type="button" class="btn primary" id="bj-ins-no">No thanks</button></div>`;
        ctl.querySelector('#bj-ins-yes').onclick = () => { const c2 = Math.floor(g.bet / 2); if (c2 > 0 && spendPoints(c2)) g.insurance = c2; afterInsurance(); };
        ctl.querySelector('#bj-ins-no').onclick = afterInsurance;
        return;
      }
      if (g.phase === 'play') {
        const two = h.cards.length === 2;
        const canDouble = two && myPoints() >= h.bet;
        const canSplit = two && g.hands.length === 1 && cardVal(h.cards[0]) === cardVal(h.cards[1]) && myPoints() >= h.bet;
        ctl.innerHTML = `<div class="bj-btns"><button type="button" class="btn primary" data-bj="hit">Hit</button><button type="button" class="btn" data-bj="stand">Stand</button>
          ${canDouble ? '<button type="button" class="btn" data-bj="double">Double</button>' : ''}${canSplit ? '<button type="button" class="btn" data-bj="split">Split</button>' : ''}</div>`;
        ctl.querySelectorAll('[data-bj]').forEach(b => b.onclick = () => act(b.dataset.bj));
      }
    };
    const renderTable = reveal => {
      const dt = handTotal(g.dealer);
      return `<div class="bj-hand dealer"><div class="bj-label">Dealer ${reveal ? `<b>${dt.t}</b>` : ''}</div><div class="bj-cards">${g.dealer.map((c, i) => cardHTML(c, i === 1 && !reveal)).join('')}</div></div>` +
        g.hands.map((h, i) => { const ht = handTotal(h.cards);
          return `<div class="bj-hand ${i === g.active && g.phase === 'play' ? 'active' : ''}"><div class="bj-label">${g.hands.length > 1 ? `Hand ${i + 1}` : 'You'} <b>${ht.t}${ht.soft && ht.t < 21 ? ' (soft)' : ''}</b> · bet 🪙 ${fmtPts(h.bet)}${h.result ? ` · <span class="tag-${h.result}">${h.result}</span>` : ''}</div><div class="bj-cards">${h.cards.map(c => cardHTML(c)).join('')}</div></div>`; }).join('');
    };
    const deal = () => {
      const bet = Math.floor(+w.querySelector('#bj-bet').value || 0);
      if (bet < 1) { toast('Bet at least 1 point.', 'error'); return; }
      if (!spendPoints(bet)) return;
      g = { bet, hands: [{ cards: [bjDraw(), bjDraw()], bet, done: false }], active: 0, dealer: [bjDraw(), bjDraw()], phase: 'play', insurance: 0, net: -bet };
      // deal order cosmetic only; cards are random either way
      if (g.dealer[0].r === 'A' && myPoints() >= Math.floor(bet / 2) && Math.floor(bet / 2) > 0) { g.phase = 'insurance'; draw(); return; }
      afterInsurance();
    };
    const afterInsurance = () => {
      const dealerBJ = handTotal(g.dealer).t === 21;
      if (g.insurance && dealerBJ) addPoints(g.insurance * 3);
      if (dealerBJ || isNatural(g.hands[0])) return finish();
      g.phase = 'play'; draw();
    };
    const nextHand = () => {
      g.hands[g.active].done = true;
      if (g.active + 1 < g.hands.length) { g.active++; const h = g.hands[g.active]; if (h.cards.length < 2) h.cards.push(bjDraw()); if (h.splitAces) return nextHand(); draw(); }
      else dealerPlay();
    };
    const act = a => {
      const h = g.hands[g.active];
      if (a === 'hit') { h.cards.push(bjDraw()); if (handTotal(h.cards).t >= 21) return nextHand(); return draw(); }
      if (a === 'stand') return nextHand();
      if (a === 'double') { if (!spendPoints(h.bet)) return; g.net -= h.bet; h.bet *= 2; h.cards.push(bjDraw()); return nextHand(); }
      if (a === 'split') {
        if (!spendPoints(h.bet)) return; g.net -= h.bet;
        const aces = h.cards[0].r === 'A';
        g.hands = [{ cards: [h.cards[0], bjDraw()], bet: h.bet, fromSplit: true, splitAces: aces }, { cards: [h.cards[1]], bet: h.bet, fromSplit: true, splitAces: aces }];
        g.active = 0;
        if (aces) return nextHand();
        return draw();
      }
    };
    const dealerPlay = () => {
      const anyLive = g.hands.some(h => handTotal(h.cards).t <= 21);
      if (anyLive) { let dt = handTotal(g.dealer); while (dt.t < 17) { g.dealer.push(bjDraw()); dt = handTotal(g.dealer); } }
      finish();
    };
    const finish = () => {
      const dt = handTotal(g.dealer).t, dealerBJ = g.dealer.length === 2 && dt === 21;
      let back = 0;
      for (const h of g.hands) {
        const ht = handTotal(h.cards).t;
        if (isNatural(h) && !dealerBJ) { h.result = 'blackjack'; back += h.bet + Math.floor(h.bet * 1.5); }
        else if (ht > 21) h.result = 'bust';
        else if (dealerBJ && !isNatural(h)) h.result = 'lose';
        else if (dealerBJ && isNatural(h)) { h.result = 'push'; back += h.bet; }
        else if (dt > 21 || ht > dt) { h.result = 'win'; back += h.bet * 2; }
        else if (ht === dt) { h.result = 'push'; back += h.bet; }
        else h.result = 'lose';
      }
      if (back) addPoints(back);
      g.net += back + (g.insurance && dealerBJ ? g.insurance * 3 : 0) - (g.insurance || 0);
      const wins = g.hands.filter(h => ['win', 'blackjack'].includes(h.result)).length;
      prefs.wallet.bjHands = (prefs.wallet.bjHands || 0) + g.hands.length; prefs.wallet.bjWins = (prefs.wallet.bjWins || 0) + wins; walletChanged();
      const label = g.hands.some(h => h.result === 'blackjack') && g.net > 0 ? 'Blackjack!' : g.net > 0 ? 'You win!' : g.net < 0 ? (g.hands.every(h => h.result === 'bust') ? 'Bust!' : 'Dealer wins') : 'Push';
      g.msg = `${label} ${g.net > 0 ? `+🪙 ${fmtPts(g.net)}` : g.net < 0 ? `−🪙 ${fmtPts(-g.net)}` : '(bet returned)'}`;
      g.phase = 'bet'; draw();
    };
    draw();
  });
}

/* ------------------------------------------------------------------ Coinflip (/coinflip) */
// Win pays double your bet. Every win in a row after the first adds a streak bonus of +10% (max +50%).
function openCoinflip() {
  modal(`<div class="modal-body game casino"><h2>🪙 Coinflip</h2><p class="sub">Pick a side and bet. Win streaks earn a bonus: +10% per win in a row (up to +50%).</p>
    <div class="coin-stage"><div class="coin" id="cf-coin"><div class="coin-face heads">H</div><div class="coin-face tails">T</div></div></div>
    <div class="cf-result" id="cf-result"></div>
    <div class="cf-streak" id="cf-streak"></div>
    <div class="cf-sides"><button type="button" class="btn cf-side sel" data-side="heads">Heads</button><button type="button" class="btn cf-side" data-side="tails">Tails</button></div>
    <div id="cf-bet-wrap"></div>
    <div class="bj-btns"><button type="button" class="btn primary" id="cf-flip">Flip!</button><button type="button" class="btn hidden" id="cf-ride">Let it ride</button><button type="button" class="btn hidden" id="cf-share">Share streak</button></div>
    <div class="cf-history" id="cf-history"></div><div class="casino-foot">Balance: <b id="cf-bal"></b></div></div>`, (w) => {
    let side = 'heads', busy = false, lastWin = 0, rot = 0;
    const hist = [];
    const W2 = prefs.wallet;
    const refresh = () => {
      w.querySelector('#cf-bal').textContent = '🪙 ' + fmtPts(myPoints());
      const st = W2.cfStreak || 0;
      w.querySelector('#cf-streak').innerHTML = `🔥 Streak <b>${st}</b> · Best <b>${W2.cfBest || 0}</b>${st >= 1 ? ` · next win bonus <b>+${Math.min(50, st * 10)}%</b>` : ''}`;
      w.querySelector('#cf-history').innerHTML = hist.map(h => `<span class="cf-dot ${h.win ? 'win' : 'lose'}" title="${h.side}">${h.side[0].toUpperCase()}</span>`).join('');
      w.querySelector('#cf-ride').classList.toggle('hidden', !lastWin || busy);
      w.querySelector('#cf-share').classList.toggle('hidden', (W2.cfStreak || 0) < 2 || busy);
    };
    w.querySelector('#cf-bet-wrap').innerHTML = betPicker('cf-bet', myPoints());
    wireBetPicker(w, 'cf-bet');
    w.querySelectorAll('.cf-side').forEach(b => b.onclick = () => { side = b.dataset.side; w.querySelectorAll('.cf-side').forEach(x => x.classList.toggle('sel', x === b)); });
    const flip = bet => {
      if (busy) return;
      bet = Math.floor(bet);
      if (bet < 1) { toast('Bet at least 1 point.', 'error'); return; }
      if (!spendPoints(bet)) return;
      busy = true; lastWin = 0; refresh();
      const outcome = randInt(2) ? 'heads' : 'tails';
      const res = w.querySelector('#cf-result'); res.textContent = 'Flipping…'; res.className = 'cf-result';
      rot += 1800 + (outcome === 'tails' ? 180 : 0) - (rot % 360);
      const coin = w.querySelector('#cf-coin'); coin.style.transform = `rotateY(${rot}deg)`;
      setTimeout(() => {
        if (!w.isConnected) { if (outcome === side) settle(true, bet); else settle(false, bet); return; }
        const won = outcome === side;
        const payout = settle(won, bet);
        res.textContent = won ? `${outcome.toUpperCase()}! You won 🪙 ${fmtPts(payout - bet)}${payout - bet > bet ? ' (streak bonus!)' : ''}` : `${outcome.toUpperCase()}. You lost 🪙 ${fmtPts(bet)}.`;
        res.className = 'cf-result ' + (won ? 'win' : 'lose');
        hist.unshift({ side: outcome, win: won }); hist.length = Math.min(hist.length, 12);
        lastWin = won ? payout : 0; busy = false; refresh();
      }, 1300);
    };
    const settle = (won, bet) => {
      if (!won) { W2.cfStreak = 0; walletChanged(); return 0; }
      const streakBefore = W2.cfStreak || 0;
      const bonus = Math.floor(bet * Math.min(0.5, streakBefore * 0.1));
      const payout = bet * 2 + bonus;
      W2.cfStreak = streakBefore + 1; W2.cfBest = Math.max(W2.cfBest || 0, W2.cfStreak);
      addPoints(payout);
      if (W2.cfStreak >= 3) toast(`🔥 ${W2.cfStreak} wins in a row!`);
      return payout;
    };
    w.querySelector('#cf-flip').onclick = () => flip(+w.querySelector('#cf-bet').value || 0);
    w.querySelector('#cf-ride').onclick = () => { w.querySelector('#cf-bet').value = lastWin; flip(lastWin); };
    w.querySelector('#cf-share').onclick = () => shareToChat(`🪙 I'm on a ${W2.cfStreak}-win coinflip streak! Type /coinflip to try to beat it.`);
    refresh();
  });
}

/* ---- @mention autocomplete */
let mentionState = null; // {start, items, sel}
function mentionCandidates() {
  const set = new Set();
  if (view.type === 'server') {
    const s = liveServer(view.serverId);
    if (s) { set.add(s.owner); for (const c of channelsOf(s.id)) for (const m of S.msgs.get(c.id) || []) set.add(m.pubkey); for (const [p, v] of S.presence) if (v.servers.has(s.id)) set.add(p); }
  } else if (view.type === 'dm') set.add(view.pk);
  for (const f of friendsList()) set.add(f);
  set.delete(pk);
  return [...set].filter(p => S.usernames.has(p));
}
function updateMentionPopup() {
  const pop = $('#mention-pop');
  const upto = input.value.slice(0, input.selectionStart);
  const cm = input.value.match(/^\/([a-z]*)$/i);
  if (cm && upto === input.value) {
    const items = COMMANDS.filter(c => c.cmd.startsWith(cm[1].toLowerCase()));
    if (!items.length) { mentionState = null; pop.classList.add('hidden'); return; }
    const sel = mentionState?.cmds && mentionState.q === cm[1] ? Math.min(mentionState.sel, items.length - 1) : 0;
    mentionState = { cmds: true, items, sel, q: cm[1] };
    pop.innerHTML = '<div class="mention-head">Commands</div>' + items.map((c, i) => `<button type="button" class="mention-item ${i === sel ? 'sel' : ''}" data-i="${i}"><b>/${c.cmd}</b><span>${esc(c.desc)}</span></button>`).join('');
    pop.classList.remove('hidden'); return;
  }
  const m = upto.match(/(^|[^\w/@])@([a-z0-9_.]{0,20})$/i);
  if (!m) { mentionState = null; pop.classList.add('hidden'); return; }
  const q = m[2].toLowerCase();
  const items = mentionCandidates()
    .map(p => ({ p, u: S.usernames.get(p).name, n: profile(p).name }))
    .filter(x => x.u.startsWith(q) || x.n.toLowerCase().startsWith(q))
    .sort((a, b) => a.u.localeCompare(b.u)).slice(0, 8);
  if (view.type === 'server' && canModerate(pk, view.serverId) && 'everyone'.startsWith(q)) items.unshift({ p: null, u: 'everyone', n: 'Everyone', all: true });
  if (!items.length) { mentionState = null; pop.classList.add('hidden'); return; }
  const sel = mentionState && mentionState.q === q ? Math.min(mentionState.sel, items.length - 1) : 0;
  mentionState = { start: upto.length - m[2].length - 1, items, sel, q };
  pop.innerHTML = `<div class="mention-head">Members matching @${esc(q)}</div>` + items.map((x, i) => `<button type="button" class="mention-item ${i === sel ? 'sel' : ''}" data-i="${i}">${x.all ? '<div class="avatar xs" style="background:var(--accent)">@</div>' : avatar(x.p, 'xs')}<b>${esc(x.n)}</b><span>${x.all ? 'Pings everyone in this server' : '@' + esc(x.u)}</span></button>`).join('');
  pop.classList.remove('hidden');
}
function pickMention(i) {
  const x = mentionState?.items[i]; if (!x) return;
  if (mentionState.cmds) { input.value = '/' + x.cmd; mentionState = null; $('#mention-pop').classList.add('hidden'); $('#composer').requestSubmit(); return; }
  const before = input.value.slice(0, mentionState.start), after = input.value.slice(input.selectionStart);
  input.value = `${before}@${x.u} ${after.replace(/^\s+/, '')}`;
  const pos = before.length + x.u.length + 2;
  input.setSelectionRange(pos, pos); input.focus(); autosize();
  mentionState = null; $('#mention-pop').classList.add('hidden');
}
$('#mention-pop').addEventListener('mousedown', e => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); pickMention(+b.dataset.i); } });
input.addEventListener('input', updateMentionPopup);
input.addEventListener('click', updateMentionPopup);
input.addEventListener('blur', () => setTimeout(() => { $('#mention-pop').classList.add('hidden'); mentionState = null; }, 150));
input.addEventListener('keydown', e => {
  if (mentionState) {
    const n = mentionState.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mentionState.sel = (mentionState.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; updateMentionPopup(); return; }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pickMention(mentionState.sel); return; }
    if (e.key === 'Escape') { e.preventDefault(); mentionState = null; $('#mention-pop').classList.add('hidden'); return; }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); }
});
$('#composer').addEventListener('submit', e => {
  e.preventDefault();
  const text = input.value.trim(), img = pendingImage;
  if (!text && !img) return;
  const command = !img && COMMANDS.find(c => text.toLowerCase() === '/' + c.cmd);
  if (command) { input.value = ''; autosize(); command.run(); return; }
  const g = sendGate();
  if (g.wait > 0) { updateGate(); return; }
  if (view.type === 'server' && view.channelId && isJoined(view.serverId)) { sendMessage(view.channelId, text, img, replyTo); earnFromMessage(); }
  else if (view.type === 'dm') sendDM(view.pk, text, img);
  else return;
  input.value = ''; autosize(); stickToBottom = true; pendingImage = ''; showAttach(); replyTo = null; showReplyBar();
  recordSend();
});
window.addEventListener('hashchange', checkInviteHash);
function checkInviteHash() {
  const id = parseInvite(location.hash);
  if (!id || !pk) return;
  history.replaceState(null, '', location.pathname + location.search);
  openInvite(id);
}

/* ------------------------------------------------------------------ boot */
function boot() {
  const saved = load('sk', null);
  if (!saved || !isHex64(saved)) {
    $('#boot').classList.add('hidden');
    $('#welcome').classList.remove('hidden');
    (location.hash.includes('invite') ? showAuth('signup') : showAuth('login'));
    return;
  }
  sk = fromHex(saved); pk = getPublicKey(sk);
  $('#welcome').classList.add('hidden');
  $('#boot').classList.add('hidden');
  $('#app').classList.remove('hidden');
  wantProfile(pk);
  startNetwork();
  joinedIds().forEach(fetchServer);
  if (view.type === 'server' && !view.serverId) view = { type: 'home', tab: 'online' };
  render();
  checkInviteHash();
}
function showAuth(which) {
  document.querySelectorAll('.auth-tab').forEach(b => b.classList.toggle('active', b.dataset.auth === which));
  $('#login-form').classList.toggle('hidden', which !== 'login');
  $('#signup-form').classList.toggle('hidden', which !== 'signup');
  $(which === 'login' ? '#login-user' : '#signup-user').focus();
}
document.querySelectorAll('.auth-tab').forEach(b => b.addEventListener('click', () => showAuth(b.dataset.auth)));
async function runAuth(form, errEl, label, fn) {
  const btn = form.querySelector('button[type=submit]');
  errEl.classList.add('hidden');
  btn.classList.add('busy'); btn.textContent = 'Please wait…';
  let msg;
  try { msg = await fn(); } catch { msg = 'Something went wrong. Try again.'; }
  btn.classList.remove('busy'); btn.textContent = label;
  if (msg) { errEl.textContent = msg; errEl.classList.remove('hidden'); return; }
  boot();
}
$('#login-form').addEventListener('submit', e => {
  e.preventDefault();
  const u = $('#login-user').value.trim().replace(/^@/, '').toLowerCase(), pw = $('#login-pass').value;
  runAuth(e.target, $('#login-error'), 'Log In', () => logIn(u, pw));
});
$('#signup-form').addEventListener('submit', e => {
  e.preventDefault();
  const u = $('#signup-user').value.trim().replace(/^@/, '').toLowerCase(), p1 = $('#signup-pass').value, p2 = $('#signup-pass2').value;
  runAuth(e.target, $('#signup-error'), 'Create Account', async () => {
    const bad = checkNewCredentials(u, p1, p2);
    if (bad) return bad;
    const err = await signUp(u, p1);
    if (!err && !parseInvite(location.hash)) view = { type: 'explore' };
    return err;
  });
});
$('#welcome-import').addEventListener('click', importKeyModal);
boot();
