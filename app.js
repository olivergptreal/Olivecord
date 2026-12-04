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
  return h;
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
  globalLoaded: false,
};
const prefs = {
  joined: load('joined', []),          // [{id, at}]
  lastRead: load('lastRead', {}),      // channelId|dm:pk -> ts
  lastChannel: load('lastChannel', {}),// serverId -> channelId
  friends: load('friends', []),        // [pk]
  hiddenDMs: load('hiddenDMs', []),
};
let view = load('view', { type: 'home', tab: 'friends' });
const savePrefs = () => { for (const k of Object.keys(prefs)) store(k, prefs[k]); store('view', view); };

const joinedIds = () => prefs.joined.map(j => j.id);
const isJoined = id => joinedIds().includes(id);
const isDeleted = (id, author) => S.deletions.has(id) && S.deletions.get(id) === author;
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
  return { name: pr?.name || 'user-' + p.slice(0, 6), color: pr?.color || hashColor(p), about: pr?.about || '' };
}
const tagOf = p => '#' + p.slice(0, 4);
const isOnline = p => p === pk || (S.presence.get(p)?.ts || 0) > now() - ONLINE_WINDOW;
function avatar(p, cls = '', dot = false) {
  const pr = profile(p);
  return `<div class="avatar ${cls}" style="background:${esc(pr.color)}" data-user="${p}">${esc([...pr.name][0] || '?')}${dot ? `<span class="dot ${isOnline(p) ? 'on' : ''}"></span>` : ''}</div>`;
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
      const sub = pool.subscribeMany(RELAYS, [{ kinds: [0], authors: authors.slice(i, i + 100) }], {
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
      S.profiles.set(ev.pubkey, { name: clip(c.display_name || c.name, 32), about: clip(c.about, 190), color, ts: ev.created_at });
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
      if (!ch || !ev.content) break;
      const list = S.msgs.get(ch) || [];
      list.push(ev);
      if (list.length > 1 && list[list.length - 2].created_at > ev.created_at) list.sort((a, b) => a.created_at - b.created_at);
      S.msgs.set(ch, list);
      break;
    }
    case 4: {
      const other = ev.pubkey === pk ? tagVal(ev, 'p') : ev.pubkey;
      if (!other || !isHex64(other)) break;
      if (ev.pubkey !== pk && tagVal(ev, 'p') !== pk) break;
      const add = text => {
        const list = S.dms.get(other) || [];
        if (list.some(m => m.id === ev.id)) return;
        list.push({ id: ev.id, from: ev.pubkey, text, created_at: ev.created_at });
        list.sort((a, b) => a.created_at - b.created_at);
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
  if (current) filters.push({ kinds: [42], '#e': [current], limit: 400 });
  if (ids.size) filters.push({ kinds: [42], '#e': [...ids], since: now() - 14 * 86400, limit: 2000 });
  if (!filters.length) return;
  msgSub = pool.subscribeMany(RELAYS, filters, { onevent: ingest });
}

function startNetwork() {
  pool.subscribeMany(RELAYS, [
    { kinds: [40], '#t': [TAG], limit: 2000 },
    { kinds: [5, 7], '#t': [TAG], limit: 5000 },
    { kinds: [PRESENCE_KIND], '#t': [TAG], since: now() - ONLINE_WINDOW },
  ], { onevent: ingest, oneose: () => { S.globalLoaded = true; render(); } });
  pool.subscribeMany(RELAYS, [
    { kinds: [4], '#p': [pk], limit: 1000 },
    { kinds: [4], authors: [pk], limit: 1000 },
  ], { onevent: ingest });
  setTimeout(() => { if (!S.globalLoaded) { S.globalLoaded = true; render(); } }, 6000);
  ping();
  setInterval(ping, 60000);
  setInterval(render, 30000); // refresh online dots / timestamps
}
function ping() {
  if (document.hidden) return;
  publish({ kind: PRESENCE_KIND, tags: [['t', TAG], ...joinedIds().map(id => ['s', id])] }, { quiet: true });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && pk) ping(); });

/* ------------------------------------------------------------------ actions */
async function createServer(name, icon, about) {
  const ev = await publish({ kind: 40, tags: [['t', TAG], ['oc', 'server']], content: JSON.stringify({ name, icon, about }) });
  const gen = await publish({ kind: 40, tags: [['t', TAG], ['oc', 'channel'], ['s', ev.id]], content: JSON.stringify({ name: 'general', about: 'Say hi!' }) });
  joinServer(ev.id, false);
  go({ type: 'server', serverId: ev.id, channelId: gen.id });
}
async function createChannel(serverId, name, topic) {
  const ev = await publish({ kind: 40, tags: [['t', TAG], ['oc', 'channel'], ['s', serverId]], content: JSON.stringify({ name: slug(name), about: topic }) });
  go({ type: 'server', serverId, channelId: ev.id });
}
function joinServer(id, announce = true) {
  if (!isJoined(id)) { prefs.joined.push({ id, at: now() }); savePrefs(); }
  if (announce) toast('Joined ' + (S.servers.get(id)?.name || 'server') + '!');
  ping(); resubMessages(); render();
}
function leaveServer(id) {
  prefs.joined = prefs.joined.filter(j => j.id !== id); savePrefs();
  go({ type: 'home', tab: 'friends' });
}
async function deleteEvent(id, kindHint) {
  await publish({ kind: 5, tags: [['e', id], ['t', TAG], ...(kindHint ? [['k', String(kindHint)]] : [])] });
}
async function sendMessage(channelId, text) {
  await publish({ kind: 42, tags: [['e', channelId, RELAYS[0], 'root'], ['t', TAG]], content: text });
}
async function sendDM(other, text) {
  const content = await nip04.encrypt(toHex(sk), other, text);
  const ev = finalizeEvent({ kind: 4, created_at: now(), tags: [['p', other]], content }, sk);
  S.dmPlain.set(ev.id, text);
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
    await publish({ kind: 7, tags: [['e', msg.id], ['p', msg.pubkey], ['t', TAG]], content: emoji });
  }
}
async function saveProfile(name, color, about) {
  await publish({ kind: 0, tags: [], content: JSON.stringify({ name, display_name: name, about, olivecord_color: color }) });
}
function addFriend(input) {
  let p = input.trim();
  try { if (p.startsWith('npub')) p = nip19.decode(p).data; } catch { p = ''; }
  if (!isHex64(p)) { toast("That doesn't look like a user ID.", 'error'); return false; }
  p = p.toLowerCase();
  if (p === pk) { toast("That's you!", 'error'); return false; }
  if (!prefs.friends.includes(p)) prefs.friends.push(p);
  savePrefs(); wantProfile(p); toast('Friend added!'); render();
  return true;
}
const npub = p => nip19.npubEncode(p);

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
let renderQueued = false, stickToBottom = true;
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
  renderRail(); renderSidebar(); renderMain(); renderMembers();
  resubMessages();
  updateTitle();
}
function updateTitle() {
  let n = 0;
  for (const o of S.dms.keys()) n += dmUnreadCount(o);
  document.title = (n ? `(${n}) ` : '') + 'OliveCord';
}

function renderRail() {
  const dmUnread = [...S.dms.keys()].some(o => dmUnreadCount(o) > 0);
  let h = `<div class="rail-item ${view.type === 'home' || view.type === 'dm' ? 'active' : ''} ${dmUnread ? 'unread' : ''}"><button class="rail-btn" data-go="home" data-tip="Direct Messages" aria-label="Direct Messages"><div class="logo-mark" style="width:30px;height:30px"></div></button></div><div class="rail-sep"></div>`;
  for (const id of joinedIds()) {
    const s = liveServer(id);
    if (!s) continue;
    h += `<div class="rail-item ${view.type === 'server' && view.serverId === id ? 'active' : ''} ${serverUnread(id) ? 'unread' : ''}"><button class="rail-btn" data-server="${id}" data-tip="${esc(s.name)}" aria-label="${esc(s.name)}">${serverIcon(s, 'rail')}</button></div>`;
  }
  h += `<div class="rail-item"><button class="rail-btn green" data-act="new-server" data-tip="Add a Server" aria-label="Add a Server"><svg width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" d="M13 5h-2v6H5v2h6v6h2v-6h6v-2h-6z"/></svg></button></div>`;
  h += `<div class="rail-item ${view.type === 'explore' ? 'active' : ''}"><button class="rail-btn green" data-go="explore" data-tip="Explore Servers" aria-label="Explore Servers"><svg width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.5 3.5-2.6 6.4-6.4 2.6 2.6-6.4zM12 10.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z"/></svg></button></div>`;
  $('#rail').innerHTML = h;
}

function userPanel() {
  const pr = profile(pk);
  $('#userpanel').innerHTML = `${avatar(pk, 'sm', true)}<div class="who"><b>${esc(pr.name)}</b><small>${tagOf(pk)}</small></div>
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
      h += `<button class="chan ${c.id === view.channelId ? 'active' : ''} ${c.id !== view.channelId && isJoined(s.id) && channelUnread(c) ? 'unread' : ''}" data-channel="${c.id}"><span class="hash">#</span><span class="name">${esc(c.name)}</span></button>`;
    }
    $('#sb-body').innerHTML = h;
  } else {
    $('#sb-head').innerHTML = `<span class="title">Direct Messages</span>`;
    let h = `<button class="chan ${view.type === 'home' && view.tab !== 'explore' ? 'active' : ''}" data-go="home"><span class="hash">👥</span><span class="name">Friends</span></button>
      <button class="chan ${view.type === 'explore' ? 'active' : ''}" data-go="explore"><span class="hash">🧭</span><span class="name">Explore Servers</span></button>
      <div class="sb-section"><span>Direct Messages</span><button data-act="new-dm" title="New message" aria-label="New message">+</button></div>`;
    const convos = [...S.dms.entries()].filter(([o]) => !prefs.hiddenDMs.includes(o))
      .sort((a, b) => (b[1].at(-1)?.created_at || 0) - (a[1].at(-1)?.created_at || 0));
    if (view.type === 'dm' && !S.dms.has(view.pk)) convos.unshift([view.pk, []]);
    for (const [o] of convos) {
      const n = dmUnreadCount(o);
      h += `<button class="chan ${view.type === 'dm' && view.pk === o ? 'active' : ''} ${n ? 'unread' : ''}" data-dm="${o}">${avatar(o, 'sm', true)}<span class="name">${esc(profile(o).name)}</span>${n ? `<span class="badge">${n}</span>` : ''}</button>`;
    }
    if (!convos.length) h += `<p class="muted" style="padding:6px 8px;font-size:13px">No conversations yet. Add a friend to start chatting.</p>`;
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
    setHead(`${menuBtn}<span class="hash">#</span><h2>${esc(c.name)}</h2>${c.topic ? `<span class="topic">${esc(c.topic)}</span>` : ''}<span class="spacer"></span>
      <button class="icon-btn" data-act="invite" title="Invite people" aria-label="Invite people"><svg width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M15 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2zm9 4c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg></button>`);
    if (!isJoined(s.id)) {
      joinBar.innerHTML = `<span>You're previewing <b>${esc(s.name)}</b></span><button class="btn small" data-act="join" data-id="${s.id}">Join Server</button>`;
      joinBar.classList.remove('hidden');
    }
    composer.classList.remove('hidden');
    composer.classList.toggle('disabled', !isJoined(s.id));
    $('#input').placeholder = isJoined(s.id) ? `Message #${c.name}` : 'Join this server to chat';
    const list = (S.msgs.get(c.id) || []).filter(m => !isDeleted(m.id, m.pubkey));
    setContent(`<div class="messages"><div class="chan-intro"><div class="big-hash">#</div><h1>Welcome to #${esc(c.name)}!</h1><p class="muted">This is the start of the #${esc(c.name)} channel.${c.topic ? ' ' + esc(c.topic) : ''}</p></div>${renderMessages(list.map(m => ({ id: m.id, from: m.pubkey, text: m.content, created_at: m.created_at, ev: m })), true)}</div>`);
  } else if (view.type === 'dm') {
    const o = view.pk, pr = profile(o);
    setHead(`${menuBtn}${avatar(o, 'sm', true)}<h2>${esc(pr.name)}</h2><span class="topic">${tagOf(o)}</span><span class="spacer"></span>
      <button class="icon-btn" data-user="${o}" title="Profile" aria-label="Profile"><svg width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg></button>`);
    composer.classList.remove('hidden', 'disabled');
    $('#input').placeholder = `Message @${pr.name}`;
    const list = S.dms.get(o) || [];
    setContent(`<div class="messages"><div class="chan-intro">${avatar(o, 'lg')}<h1 style="margin-top:10px">${esc(pr.name)}</h1><p class="muted">This is the beginning of your direct message history with <b>${esc(pr.name)}</b>. Messages here are encrypted.</p></div>${renderMessages(list, false)}</div>`);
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
  if (wasAtBottom || stickToBottom) { content.scrollTop = content.scrollHeight; stickToBottom = false; }
}

function renderMessages(list, isChannel) {
  let h = '', prev = null;
  for (const m of list) {
    const pr = profile(m.from);
    const newDay = !prev || new Date(prev.created_at * 1000).toDateString() !== new Date(m.created_at * 1000).toDateString();
    if (newDay) h += `<div class="day-sep">${fmtDay(m.created_at)}</div>`;
    const first = newDay || !prev || prev.from !== m.from || m.created_at - prev.created_at > 420;
    const pending = S.pending.has(m.id);
    let actions = '';
    if (isChannel && isJoined(view.serverId)) {
      actions = `<div class="actions"><button data-act="react" data-id="${m.id}" title="Add reaction" aria-label="Add reaction">😊</button>${m.from === pk ? `<button data-act="del-msg" data-id="${m.id}" title="Delete" aria-label="Delete message">🗑️</button>` : ''}</div>`;
    }
    let reacts = '';
    const rmap = isChannel && S.reactions.get(m.id);
    if (rmap) {
      const chips = [...rmap.entries()].filter(([, u]) => u.size).map(([e, u]) => `<button class="react ${u.has(pk) ? 'mine' : ''}" data-act="toggle-react" data-id="${m.id}" data-emoji="${esc(e)}" title="${esc([...u.keys()].map(x => profile(x).name).join(', '))}">${esc(e)}<b>${u.size}</b></button>`).join('');
      if (chips) reacts = `<div class="reactions">${chips}</div>`;
    }
    if (first) {
      h += `<div class="msg first ${pending ? 'pending' : ''}" data-mid="${m.id}">${avatar(m.from)}<div><div class="meta"><span class="author" data-user="${m.from}" style="color:${esc(pr.color)}">${esc(pr.name)}</span><span class="time">${fmtTime(m.created_at)}</span></div><div class="body">${fmtText(m.text)}</div></div>${reacts}${actions}</div>`;
    } else {
      h += `<div class="msg ${pending ? 'pending' : ''}" data-mid="${m.id}"><div class="side-time">${shortTime(m.created_at)}</div><div class="body">${fmtText(m.text)}</div>${reacts}${actions}</div>`;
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

function renderFriends() {
  setHead(`${menuBtn}<span class="hash">👥</span><h2>Friends</h2>`);
  const friends = prefs.friends;
  const rows = friends.map(f => {
    const pr = profile(f);
    return `<div class="friend-row">${avatar(f, '', true)}<div class="info"><b>${esc(pr.name)}</b><small>${isOnline(f) ? 'Online' : 'Offline'} · ${tagOf(f)}</small></div>
      <button class="btn small primary" data-dm="${f}">Message</button><button class="btn small" data-act="remove-friend" data-id="${f}">Remove</button></div>`;
  }).join('');
  setContent(`<div class="page">
    <h2 style="margin:0 0 4px">Add Friend</h2>
    <p class="muted" style="margin:0">Paste a friend's user ID. They can find it in their settings.</p>
    <form class="add-friend" id="add-friend-form"><input id="friend-id" placeholder="npub1…" autocomplete="off"><button class="btn primary" type="submit">Add Friend</button></form>
    <div class="note" style="margin-bottom:20px">Your user ID: <code style="word-break:break-all">${npub(pk)}</code> <button class="link-btn" style="margin:0 0 0 6px" data-act="copy-id">Copy</button></div>
    <h3 style="margin:0 0 8px;font-size:13px;text-transform:uppercase;color:var(--muted)">All friends (${friends.length})</h3>
    ${rows || '<div class="empty"><div class="logo-mark"></div>No friends yet. Add someone by their user ID, or click anyone in a server to message them.</div>'}
  </div>`);
}

function renderMembers() {
  const el = $('#members');
  if (view.type !== 'server') { el.innerHTML = ''; return; }
  const s = liveServer(view.serverId); if (!s) { el.innerHTML = ''; return; }
  const set = new Set([s.owner]);
  if (isJoined(s.id)) set.add(pk);
  for (const c of channelsOf(s.id)) for (const m of S.msgs.get(c.id) || []) set.add(m.pubkey);
  for (const [p, v] of S.presence) if (v.servers.has(s.id)) set.add(p);
  const all = [...set].sort((a, b) => profile(a).name.localeCompare(profile(b).name));
  const on = all.filter(isOnline), off = all.filter(p => !isOnline(p));
  const row = (p, online) => `<div class="member ${online ? '' : 'offline'}" data-user="${p}">${avatar(p, 'sm', true)}<span class="name" style="color:${esc(profile(p).color)}">${esc(profile(p).name)}</span>${p === s.owner ? '<span class="crown" title="Server Owner">👑</span>' : ''}</div>`;
  el.innerHTML = `<div class="sb-section"><span>Online — ${on.length}</span></div>${on.map(p => row(p, true)).join('')}${off.length ? `<div class="sb-section"><span>Offline — ${off.length}</span></div>${off.map(p => row(p, false)).join('')}` : ''}`;
}

/* ------------------------------------------------------------------ modals & menus */
function modal(html, onMount) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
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
    <label for="inv">Invite link</label><input id="inv" placeholder="${esc(location.origin + location.pathname)}#invite=…" required></div>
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
  const link = `${location.origin}${location.pathname}#invite=${s.id}`;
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
  el.innerHTML = `<button data-m="invite">Invite People</button>${owner ? '<button data-m="channel">Create Channel</button>' : ''}${owner && view.channelId && channelsOf(s.id).length > 1 ? '<button data-m="delchan" class="danger">Delete This Channel</button>' : ''}<button data-m="copy">Copy Server ID</button>${owner ? '<button data-m="delete" class="danger">Delete Server</button>' : (isJoined(s.id) ? '<button data-m="leave" class="danger">Leave Server</button>' : '')}`;
  el.onclick = e => {
    const m = e.target.closest('[data-m]')?.dataset.m; closePopups();
    if (m === 'invite') inviteModal();
    if (m === 'channel') newChannelModal();
    if (m === 'copy') copy(s.id);
    if (m === 'leave') confirmModal(`Leave '${s.name}'`, `Are you sure you want to leave <b>${esc(s.name)}</b>? You can rejoin from Explore.`, 'Leave Server', () => leaveServer(s.id));
    if (m === 'delete') confirmModal(`Delete '${s.name}'`, `This removes <b>${esc(s.name)}</b> for everyone. This can't be undone.`, 'Delete Server', async () => { leaveServer(s.id); await deleteEvent(s.id, 40); });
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
  const isFriend = prefs.friends.includes(p);
  modal(`<div class="modal-body profile-card">${avatar(p, 'lg', true)}<h2 style="margin-top:6px">${esc(pr.name)}</h2><span class="tag">${tagOf(p)} · ${isOnline(p) ? 'Online' : 'Offline'}</span>
    ${pr.about ? `<p style="margin:4px 0;color:var(--text-2)">${esc(pr.about)}</p>` : ''}
    ${p === pk ? '<button class="btn primary wide" data-a="settings">Edit Profile</button>' : `<div style="display:flex;gap:8px;width:100%;margin-top:8px"><button class="btn primary" style="flex:1" data-a="msg">Message</button>${isFriend ? '' : '<button class="btn" style="flex:1" data-a="friend">Add Friend</button>'}</div>`}
    <button class="link-btn" data-a="copy">Copy user ID</button></div>`, (w, close) => {
    w.onclick = e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'msg') { close(); go({ type: 'dm', pk: p }); }
      if (a === 'friend') { addFriend(p); close(); }
      if (a === 'copy') copy(npub(p));
      if (a === 'settings') { close(); settingsModal(); }
    };
  });
}
function newDMModal() {
  const options = [...new Set([...prefs.friends, ...S.dms.keys()])];
  modal(`<form><div class="modal-body"><h2>New Message</h2>
    ${options.length ? `<label>Friends</label><div style="display:grid;gap:4px;max-height:220px;overflow:auto">${options.map(f => `<button type="button" class="chan" data-dm="${f}" data-close>${avatar(f, 'sm')}<span class="name">${esc(profile(f).name)}</span></button>`).join('')}</div>` : ''}
    <label for="dm-id">Or paste a user ID</label><input id="dm-id" placeholder="npub1…" autocomplete="off"></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Start Chat</button></div></form>`, (w, close) => {
    w.querySelector('form').onsubmit = e => {
      e.preventDefault();
      let v = w.querySelector('#dm-id').value.trim();
      try { if (v.startsWith('npub')) v = nip19.decode(v).data; } catch { v = ''; }
      if (!isHex64(v)) { toast("That doesn't look like a user ID.", 'error'); return; }
      close(); go({ type: 'dm', pk: v.toLowerCase() });
    };
  });
}
function settingsModal() {
  const pr = profile(pk);
  let color = pr.color;
  modal(`<form><div class="modal-body"><h2>My Account</h2>
    <div style="display:flex;justify-content:center" id="prev">${avatar(pk, 'lg')}</div>
    <label for="st-name">Display name</label><input id="st-name" maxlength="32" value="${esc(pr.name)}" required>
    <label for="st-about">About me</label><input id="st-about" maxlength="190" value="${esc(pr.about)}">
    <label>Avatar color</label><div class="swatches">${COLORS.map(c => `<button type="button" class="swatch ${c === color ? 'sel' : ''}" data-c="${c}" style="background:${c}" aria-label="Color ${c}"></button>`).join('')}</div>
    <label>Your user ID (share it so friends can add you)</label><div class="copy-row"><input readonly value="${npub(pk)}"><button type="button" class="btn" id="cp-id">Copy</button></div>
    <label>Account key</label>
    <div class="warn">Your account lives in this browser. Save your secret key somewhere safe to log in on another device or if you clear your browser. Never share it with anyone.</div>
    <div class="copy-row"><input readonly id="nsec" type="password" value="${nip19.nsecEncode(sk)}"><button type="button" class="btn" id="show">Show</button><button type="button" class="btn" id="cp-sk">Copy</button></div>
    <button type="button" class="link-btn" id="logout" style="color:var(--red);margin-top:4px">Log out</button>
    </div><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (w, close) => {
    w.querySelector('.swatches').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; color = b.dataset.c; w.querySelectorAll('.swatch').forEach(x => x.classList.toggle('sel', x === b)); w.querySelector('#prev .avatar').style.background = color; };
    w.querySelector('#cp-id').onclick = () => copy(npub(pk));
    w.querySelector('#show').onclick = e => { const i = w.querySelector('#nsec'); i.type = i.type === 'password' ? 'text' : 'password'; e.target.textContent = i.type === 'password' ? 'Show' : 'Hide'; };
    w.querySelector('#cp-sk').onclick = () => copy(nip19.nsecEncode(sk));
    w.querySelector('#logout').onclick = () => confirmModal('Log out?', "Make sure you've saved your secret key first, or you won't be able to get this account back.", 'Log Out', () => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('olivecord:')) localStorage.removeItem(k);
      location.hash = ''; location.reload();
    });
    w.querySelector('form').onsubmit = e => { e.preventDefault(); close(); saveProfile(clip(w.querySelector('#st-name').value, 32), color, clip(w.querySelector('#st-about').value, 190)); toast('Profile saved!'); };
  });
}
function importKeyModal() {
  modal(`<form><div class="modal-body"><h2>Log in with your key</h2><p class="sub">Paste the secret key you saved from OliveCord settings.</p>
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
  if (el.dataset.go) return go({ type: el.dataset.go, tab: 'friends' });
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
    case 'join': return joinServer(id);
    case 'settings': return settingsModal();
    case 'new-dm': return newDMModal();
    case 'copy-id': return copy(npub(pk));
    case 'toggle-nav': return $('#app').classList.toggle('nav-open');
    case 'remove-friend': prefs.friends = prefs.friends.filter(f => f !== id); savePrefs(); return render();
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
document.addEventListener('input', e => { if (e.target.id === 'explore-q') renderExploreGrid(); });
document.addEventListener('submit', e => {
  if (e.target.id === 'add-friend-form') { e.preventDefault(); if (addFriend($('#friend-id').value)) $('#friend-id').value = ''; }
});
document.addEventListener('keydown', e => {
  if (e.target.classList?.contains('card') && e.key === 'Enter') e.target.click();
});

const input = $('#input');
const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; };
input.addEventListener('input', autosize);
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); }
});
$('#composer').addEventListener('submit', e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  if (view.type === 'server' && view.channelId && isJoined(view.serverId)) sendMessage(view.channelId, text);
  else if (view.type === 'dm') sendDM(view.pk, text);
  else return;
  input.value = ''; autosize(); stickToBottom = true;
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
    $('#welcome-name').focus();
    return;
  }
  sk = fromHex(saved); pk = getPublicKey(sk);
  $('#welcome').classList.add('hidden');
  $('#boot').classList.add('hidden');
  $('#app').classList.remove('hidden');
  wantProfile(pk);
  startNetwork();
  joinedIds().forEach(fetchServer);
  const pendingName = load('pendingName', null);
  if (pendingName) { saveProfile(pendingName.name, pendingName.color, ''); store('pendingName', null); localStorage.removeItem(LSK('pendingName')); }
  if (view.type === 'server' && !view.serverId) view = { type: 'home', tab: 'friends' };
  render();
  checkInviteHash();
}
$('#welcome-form').addEventListener('submit', e => {
  e.preventDefault();
  const name = clip($('#welcome-name').value, 32); if (!name) return;
  const key = generateSecretKey();
  store('sk', toHex(key));
  store('pendingName', { name, color: COLORS[Math.floor(Math.random() * COLORS.length)] });
  if (!parseInvite(location.hash)) view = { type: 'explore' };
  boot();
});
$('#welcome-import').addEventListener('click', importKeyModal);
boot();
