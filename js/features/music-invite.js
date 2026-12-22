/* ============================================================
 * music-invite.js v16
 * 新增：
 *  - TA 随机切歌（默认 5% 概率，可在 settings.musicSwitchProb 调整）
 *  - 尊重 settings.musicInviteEnabled 开关（关闭后永不邀请）
 *  - 用户输入"听歌"关键词 → 8% 概率 TA 邀请听歌
 * 修复：
 *  - 按钮虚线在主题切换时闪烁（transition 排除 border-color）
 * 保留 v14 修复：
 *  - safePlay 吞掉 AbortError
 *  - 预订仅一起听时触发
 *  - 手动或自动下一首优先播放预订
 * ============================================================ */
(function () {
'use strict';
if (window.__musicInviteLoaded) return;
window.__musicInviteLoaded = true;

/* ───────────── 工具 ───────────── */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const rand = a => a[Math.floor(Math.random() * a.length)];
const randRange = (min, max) => min + Math.random() * (max - min);

function S() {
  const s = (window.settings || (typeof settings !== 'undefined' ? settings : {}));
  if (!window.settings) window.settings = s;
  return s;
}
const roleProfile = id => id ? window.XavierConversations?.profile(id) : null;
const partnerName = () => (listeningWith && (roleProfile(listeningWith.partner.id)?.name || listeningWith.partner.name))
  || roleProfile(window.XavierConversations?.activeId())?.name || S().partnerName || 'TA';
const myName = () => S().myName || '我';

function getMessages() {
  const native = typeof messages !== 'undefined' && Array.isArray(messages) ? messages : window.messages || [];
  const threads = window.XavierConversations?.transferThreads() || [];
  return [...new Set([native, ...threads.map(thread => thread.entries)])].flat();
}
function saveNow() {
  try { if (typeof throttledSaveData === 'function') throttledSaveData(); } catch(e) {}
  window.XavierConversations?.saveMusicInviteChanges();
}
function addMsg(m, roleId) {
  const conversations = window.XavierConversations;
  const id = roleId || conversations?.activeId();
  if (roleId && conversations && !conversations.profile(roleId)) return null;
  if (id && id !== conversations?.primaryId() && conversations?.profile(id)) {
    return conversations.addToSingle(id, m);
  }
  if (typeof window.addMessage === 'function') return window.addMessage(m);
  try { return addMessage(m); } catch(e) { return null; }
}
function sysMsg(text, roleId, musicInvite, manualPhone = false) {
  return addMsg({ id: Date.now() + Math.random(), sender: 'system', type: 'system',
    text, timestamp: new Date(), ...(musicInvite ? { musicInvite } : {}),
    ...(manualPhone ? {roleId,phoneAuthorId:roleId} : {}) }, roleId);
}
function inMsg(text, isMe, author) {
  return addMsg({ id: Date.now() + Math.random(),
    sender: isMe ? 'user' : author?.name || partnerName(),
    type: 'normal', text, timestamp: new Date(),
    automaticSource: 'music-invite', status: isMe ? 'sent' : 'received' }, author?.id);
}

/* ───────────── 安全播放 ───────────── */
function safePlay(a) {
  if (!a) return;
  if (a.__miLastPlay && typeof a.__miLastPlay.catch === 'function') {
    a.__miLastPlay.catch(() => {});
  }
  let p;
  try { p = a.play(); } catch (error) { p = Promise.reject(error); }
  if (p && typeof p.catch === 'function') {
    a.__miLastPlay = p;
    p.catch(() => {});
  }
  return p;
}

/* ───────────── 全局状态 ───────────── */
let listeningWith = null;
let _reservedTrack = null;
let joinResumeTimer;
let deferredJoin;
let _taSwitchTimer = null;   // 🆕 TA 随机切歌定时器

const cooldown = {};
const cdOk = (k, ms) => !cooldown[k] || Date.now() - cooldown[k] >= ms;
const setCD = k => { cooldown[k] = Date.now(); };

/* ───────────── 歌池 ───────────── */
let _songs = [];
let _loading = false;
async function loadSongs() {
  if (_loading) return _songs;
  _loading = true;
  try {
    if (typeof localforage === 'undefined') return _songs;
    const keys = await localforage.keys();
    const key = keys.find(k => /customSongs$/.test(k));
    if (!key) return _songs;
    const arr = await localforage.getItem(key);
    if (Array.isArray(arr)) {
      _songs = arr.filter(s => s && s.url && /^https?:/i.test(s.url))
        .map(s => ({ name: s.title || '未知歌曲', url: s.url }));
    }
  } catch(e) {}
  finally { _loading = false; }
  return _songs;
}
loadSongs();

/* ───────────── 播放器控制 ───────────── */
function playUrl(url, name) {
  const audio = $('audio');
  if (!audio) return false;
  try {
    if (window.selectMusicInviteTrack) window.selectMusicInviteTrack(url, name);
    else {
      if (audio.src !== url) audio.src = url;
      const title = $('music-title');
      if (title && name) title.textContent = name;
    }
    safePlay(audio);
    return true;
  } catch { return false; }
}

function playUrlDirect(url, name) {
  const success = playUrl(url, name);
  if (success && listeningWith) listeningWith.name = name;
  return success;
}

/* ───────────── TA 随机切歌 ───────────── */
function playPartnerTrack(track, partner) {
  const audio = $('audio');
  const previousUrl = audio?.src;
  if (!playUrlDirect(track.url, track.name)) return false;

  const nextUrl = audio.src;
  const playback = audio.__miLastPlay;
  if (nextUrl !== previousUrl) {
    Promise.resolve(playback).then(() => {
      if (audio.src !== nextUrl || audio.__miLastPlay !== playback) return;
      const name = roleProfile(partner.id)?.name || partner.name || 'TA';
      sysMsg('♪ ' + esc(name) + '换了一首歌《' + esc(track.name) + '》', partner.id);
    }, () => {});
  }
  return true;
}

function scheduleTaSwitch() {
  if (_taSwitchTimer) { clearTimeout(_taSwitchTimer); _taSwitchTimer = null; }
  if (!listeningWith) return;
  // 随机延迟：30 秒 ~ 3 分钟后检查一次
  const delay = randRange(30 * 1000, 3 * 60 * 1000);
  _taSwitchTimer = setTimeout(() => {
    _taSwitchTimer = null;
    maybeTaSwitchSong();
  }, delay);
}

async function maybeTaSwitchSong() {
  if (!listeningWith) return;

  // 冷却：3 分钟内最多切一次
  if (!cdOk('taSwitch', 3 * 60 * 1000)) {
    scheduleTaSwitch();
    return;
  }

  const session = listeningWith;
  await loadSongs();
  if (!_songs.length || listeningWith !== session || $('audio')?.paused) return;
  if (window.GameQuiet?.holds(session.partner.id)) {
    scheduleTaSwitch();
    return;
  }

  // 概率（默认 5%，可在 settings.musicSwitchProb 调整）
  const prob = S().musicSwitchProb ?? 5;
  if (Math.random() * 100 >= prob) {
    scheduleTaSwitch();
    return;
  }

  setCD('taSwitch');

  const currentUrl = $('audio')?.src;
  const pool = _songs.filter(song => song.url !== currentUrl && song.url !== _reservedTrack?.url);
  if (pool.length) {
    const track = rand(pool);
    playPartnerTrack(track, session.partner);
  }
  scheduleTaSwitch();
}

/* ───────────── 一起听状态 ───────────── */
const voluntaryExitMinimum = 25 * 60_000;
let voluntaryExitTimer;

function scheduleVoluntaryExit(session, delay) {
  voluntaryExitTimer = setTimeout(() => {
    if (listeningWith !== session) return;
    const audio = $('audio');
    if (audio?.paused === false && !audio.ended && Math.random() < 0.05) {
      setListening(false);
      return;
    }
    scheduleVoluntaryExit(session, randRange(3 * 60_000, 7 * 60_000));
  }, delay);
}

const pauseLimit = 3 * 60_000;
const checkpointInterval = 15_000;
let pauseTimer;
const durationKey = () => APP_PREFIX + 'musicTogetherMilliseconds';
let durationSave = Promise.resolve();
let durableDurations = {};
const activePartner = () => {
  const conversations = window.XavierConversations;
  const fallbackId = typeof SESSION_ID !== 'undefined' && SESSION_ID ? SESSION_ID : 'default';
  return conversations?.profile(conversations.activeId()) || { id: fallbackId, name: S().partnerName, avatar: S().partnerAvatar };
};
const displayKey = () => typeof SESSION_ID !== 'undefined' && SESSION_ID
  ? getStorageKey('musicDisplayRole') : APP_PREFIX + 'musicDisplayRole';
const selectedPartner = () => roleProfile(safeGetItem(displayKey())) ||
  roleProfile(window.XavierConversations?.homeId()) || activePartner();

function setDisplayPartner(id) {
  if (listeningWith || !roleProfile(id)) return false;
  safeSetItem(displayKey(), id);
  window.dispatchEvent(new Event('music-together-change'));
  return true;
}

function readDurations() {
  const merged = Object.assign(Object.create(null), durableDurations);
  try {
    const totals = JSON.parse(safeGetItem(durationKey()) || '{}');
    if (totals && typeof totals === 'object' && !Array.isArray(totals)) {
      for (const id of Object.keys(totals)) {
        merged[id] = Math.max(durationFor(merged, id), durationFor(totals, id));
      }
    }
  } catch {}
  return merged;
}

function durationFor(totals, id) {
  const value = Object.hasOwn(totals, id) ? Number(totals[id]) : 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function addListeningDuration(id, milliseconds) {
  const totals = readDurations();
  const total = durationFor(totals, id) + milliseconds;
  totals[id] = total;
  durableDurations = totals;
  try {
    localStorage.setItem(durationKey(), JSON.stringify(totals));
  } catch (error) {
    console.warn('一起听时长保存失败', error);
  }
  queueDurationSave();
  return true;
}

function queueDurationSave() {
  durationSave = durationSave.then(async () => {
    if (window.ChatBackup?.isRestoring()) return;
    const restored = await window.ChatBackup?.persistMusicDurations(readDurations());
    if (!restored) return;
    const current = readDurations();
    for (const id of Object.keys(restored)) {
      current[id] = Math.max(durationFor(current, id), durationFor(restored, id));
    }
    durableDurations = current;
    window.dispatchEvent(new Event('music-together-change'));
  }).catch(error => console.warn('一起听时长的 IndexedDB 副本保存失败', error));
  return durationSave;
}

function addListeningMinutes(id, minutes) {
  if (!id || !Number.isSafeInteger(minutes) || minutes <= 0 || !Number.isSafeInteger(minutes * 60_000)) return false;
  if (!addListeningDuration(id, minutes * 60_000)) return false;
  window.dispatchEvent(new Event('music-together-change'));
  return true;
}

function checkpointListening(until = Date.now()) {
  if (!listeningWith) return;
  const session = listeningWith;
  const end = Math.min(until, session.pausedAt === null ? Infinity : session.pausedAt + pauseLimit);
  if (end <= session.savedThrough) return;
  session.lastCheckpointAttempt = until;
  if (addListeningDuration(session.partner.id, end - session.savedThrough)) session.savedThrough = end;
}

function recordTogetherTrack() {
   const session = listeningWith;
   const audio = $('audio');
   const url = audio?.currentSrc || audio?.src;
   if (!session || !url || audio.paused || audio.ended || session.loggedTrack === url) return;
   if (!window.MusicHistory?.recordTogether) return;
   const song = window.getMusicPlayerCatalog?.().find(track => track.url === url);
   const title = song?.title || $('music-title')?.textContent?.trim() || session.name;
   if (!title) return;
   session.loggedTrack = url;
   window.MusicHistory.recordTogether(session.partner.id, {url, title, sub:song?.sub}).then(() => {
     window.dispatchEvent(new Event('music-together-change'));
   }).catch(error => {
     if (listeningWith === session && session.loggedTrack === url) session.loggedTrack = null;
     console.warn('共同听歌记录保存失败', error);
   });
}

function checkpointPlayback() {
   recordTogetherTrack();
  const now = Date.now();
  if (listeningWith && now - listeningWith.lastCheckpointAttempt >= checkpointInterval) checkpointListening(now);
}

function syncPauseTimeout() {
  clearTimeout(pauseTimer);
  if (!listeningWith) return;
  const now = Date.now();
  const session = listeningWith;
  if (session.pausedAt !== null && now >= session.pausedAt + pauseLimit) {
    setListening(false);
    return;
  }
  if (!$('audio')?.paused) {
    session.pausedAt = null;
    return;
  }
  session.pausedAt ??= now;
  pauseTimer = setTimeout(syncPauseTimeout, pauseLimit - (now - session.pausedAt));
}

function setListening(on, trackName, author) {
  if (on) {
    if (listeningWith) return;
    deferredJoin = null;
    const partner = author || activePartner();
    safeSetItem(displayKey(), partner.id);
    const now = Date.now();
    listeningWith = { name: trackName, partner, partnerName: partner.name || 'TA', startedAt: now, savedThrough: now, lastCheckpointAttempt: now, pausedAt: null };
    scheduleTaSwitch();
    scheduleVoluntaryExit(listeningWith, voluntaryExitMinimum + randRange(1, 5 * 60_000));
  } else {
    checkpointListening();
    clearTimeout(voluntaryExitTimer);
    clearTimeout(joinResumeTimer);
    listeningWith = null;
    _reservedTrack = null;
    clearTimeout(_taSwitchTimer);
    _taSwitchTimer = null;
  }
  syncPauseTimeout();
  updateBadge();
  window.dispatchEvent(new Event('music-together-change'));
}

function listeningStats(id) {
  const session = listeningWith;
  const currentPartner = session ? roleProfile(session.partner.id) || session.partner : null;
  const partner = (id ? roleProfile(id) || (session?.partner.id === id ? currentPartner : null) : currentPartner) || selectedPartner();
  const now = Date.now();
  const end = session?.pausedAt == null ? now : Math.min(now, session.pausedAt + pauseLimit);
  const key = id || partner.id;
  const active = Boolean(session && session.partner.id === key);
  return {
    active,
    partner,
    current: active ? end - session.startedAt : 0,
    total: durationFor(readDurations(), key) + (active ? Math.max(0, end - session.savedThrough) : 0)
  };
}

window.addEventListener('pagehide', () => checkpointListening());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) checkpointListening();
});
window.addEventListener('pageshow', syncPauseTimeout);
window.addEventListener('pageshow', queueDurationSave);
window.addEventListener('storage', event => {
  if (event.key === durationKey()) window.dispatchEvent(new Event('music-together-change'));
});

function updateBadge() {
  const fv = document.querySelector('.full-view');
  if (!fv) return;
  const existing = $('mi-listening-badge');
  if (!listeningWith) {
    if (existing) try { existing.remove(); } catch(e) {}
    return;
  }
  if (existing) {
    const label = '正在和 ' + partnerName() + ' 一起听';
    if (existing.lastChild?.nodeValue !== label) existing.lastChild.nodeValue = label;
    return;
  }
  const b = document.createElement('div');
  b.id = 'mi-listening-badge';
  b.className = 'mi-listening-badge';
  b.innerHTML = '<span class="mi-listening-dot"></span>正在和 ' + esc(partnerName()) + ' 一起听';
  const progress = fv.querySelector('.progress-wrapper');
  if (progress && progress.parentNode) {
    progress.parentNode.insertBefore(b, progress);
  } else {
    const ti = fv.querySelector('.track-info');
    if (ti) ti.parentNode.insertBefore(b, ti.nextSibling); else fv.appendChild(b);
  }
}

/* ───────────── 卡片 HTML ───────────── */
let cardSeq = 0;

function cardHTML(track, fromMe, state, tagText, fixedCid) {
  const cid = fixedCid || ('mi_' + Date.now().toString(36) + (++cardSeq));
  const recipientName = roleProfile(track.author?.id)?.name || track.author?.name || partnerName();
  const who = fromMe ? myName() : recipientName;
  const action = fromMe ? '邀请你一起听' : '想和你一起听';
  const tagHTML = tagText ? '<div class="mi-corner-tag">' + esc(tagText) + '</div>' : '';
  let footer = '';
  if (state === 'reply') {
    footer = '<div class="mi-btns">'
      + '<button type="button" class="mi-btn mi-reject">拒绝</button>'
      + '<button type="button" class="mi-btn mi-later">稍后</button>'
      + '<button type="button" class="mi-btn mi-join mi-primary">接受</button>'
      + '</div>';
  } else if (state === 'deferred-me') {
    footer = '<div class="mi-btns"><button type="button" class="mi-btn mi-join mi-primary">开始一起听</button></div>';
  } else if (state === 'pending') {
    footer = '<div class="mi-pending"><span class="mi-pending-dot"></span>等待 ' + esc(recipientName) + ' 回应…</div>';
  } else if (state === 'taken-ta') {
    footer = '<div class="mi-state-tag">已有梦角和你一起听</div>';
  } else if (state === 'expired-ta') {
    footer = '<div class="mi-state-tag">邀请已过时</div>';
  } else if (state === 'done-ta') {
    footer = '<div class="mi-state-tag mi-state-done">🎧 ' + esc(recipientName) + ' 接受了</div>';
  } else if (state === 'later-ta') {
    footer = '<div class="mi-state-tag">' + esc(recipientName) + ' 稍后听</div>';
  } else if (state === 'reject-ta') {
    footer = '<div class="mi-state-tag">' + esc(recipientName) + ' 拒绝了</div>';
  } else if (state === 'done-me') {
    footer = '<div class="mi-state-tag mi-state-done">🎧 已一起听</div>';
  } else if (state === 'later-me') {
    footer = '<div class="mi-state-tag">已稍后</div>';
  } else if (state === 'reject-me') {
    footer = '<div class="mi-state-tag">已拒绝</div>';
  }
  const extraCls = (state === 'done-ta' || state === 'done-me') ? ' mi-done'
                 : (state === 'later-ta' || state === 'later-me') ? ' mi-skip'
                 : (state === 'reject-ta' || state === 'reject-me') ? ' mi-rejected'
                 : '';
  const doneAttr = ['reply','pending','deferred-me'].includes(state) ? '' : ' data-mi-done="1"';

  return '<div class="mi-card' + extraCls + '"'
    + ' data-mi-id="' + esc(cid) + '"'
    + ' data-mi-url="' + esc(track.url) + '"'
    + ' data-mi-name="' + esc(track.name) + '"'
    + (track.author?.id ? ' data-mi-role="' + esc(track.author.id) + '"' : '')
    + (state === 'taken-ta' ? ' data-mi-taken="1"' : '')
    + (state === 'deferred-me' ? ' data-mi-deferred="' + Number(track.deferredUntil) + '"' : '')
    + ' data-mi-from="' + (fromMe ? 'me' : 'ta') + '"'
    + doneAttr
    + '>'
    + tagHTML
    + '<div class="mi-head"><span class="mi-ico" aria-hidden="true">♪</span>'
    +   '<span class="mi-title">' + esc(who) + ' ' + action + '</span></div>'
    + '<div class="mi-track"><span class="mi-q">《</span>'
    +   '<span class="mi-track-name">' + esc(track.name) + '</span><span class="mi-q">》</span></div>'
    + footer
    + '</div>';
}

function renderChatCard(text, roleId) {
  if (typeof text !== 'string' || !text.includes('data-mi-id=')) return null;
  const template = document.createElement('template');
  template.innerHTML = text;
  const saved = template.content.querySelector('.mi-card[data-mi-id][data-mi-from]');
  if (!saved) return null;
  const {miId, miUrl, miName, miFrom, miDone, miRole, miTaken, miReady, miDeferred} = saved.dataset;
  if (!/^[\w:-]+$/.test(miId) || !/^https?:\/\//i.test(miUrl || '') || !['me', 'ta'].includes(miFrom)) return null;
  const fromMe = miFrom === 'me';
  const suffix = fromMe ? 'ta' : 'me';
  const state = miDeferred ? (Number(miDeferred) > Date.now() ? 'deferred-me' : 'expired-ta')
    : miDone !== '1' ? (fromMe ? 'pending' : 'reply')
    : miReady === '1' ? 'done-ta' : miTaken === '1' ? 'taken-ta' : saved.classList.contains('mi-done') ? 'done-' + suffix
    : saved.classList.contains('mi-skip') ? 'later-' + suffix
    : saved.classList.contains('mi-rejected') ? 'reject-' + suffix : 'expired-ta';
  const tag = saved.querySelector('.mi-corner-tag')?.textContent || '';
  const id = roleId || miRole;
  template.innerHTML = cardHTML({url:miUrl, name:miName || '这首歌', deferredUntil:Number(miDeferred),
    author: roleProfile(id) || (id ? {id} : null)}, fromMe, state, tag, miId);
  return template.content.firstElementChild;
}

/* ───────────── 卡片状态持久化 ───────────── */
function persistCardState(cid, fromMe, track, state, tagText) {
  const arr = getMessages();
  if (!arr) return;
  for (let i = arr.length - 1; i >= 0; i--) {
    const m = arr[i];
    if (m && m.type === 'system' && typeof m.text === 'string'
        && m.text.indexOf('data-mi-id="' + cid + '"') !== -1) {
      const author = track.author || roleProfile(m.musicInvite?.roleId);
      m.text = cardHTML({ ...track, author }, fromMe, state, tagText || '', cid);
      for (const visible of document.querySelectorAll('.mi-card[data-mi-id="' + CSS.escape(cid) + '"]')) {
        visible.outerHTML = m.text;
      }
      saveNow();
      return;
    }
  }
}

const inviteResponseMs = 5 * 60 * 1000;
let expiryTimer;
function pendingDirection(message) {
  if (message.type !== 'system' || typeof message.text !== 'string') return '';
  const text = message.text;
  if (text.includes('data-mi-ready="1"')) return 'ready';
  if (text.includes('data-mi-deferred=')) return 'deferred';
  if (text.includes('data-mi-from="me"') && text.includes('class="mi-pending"')) return 'me';
  if (text.includes('data-mi-from="ta"') && text.includes('class="mi-btns"')) return 'ta';
  return '';
}

function hasOutgoingInvitation() {
  return getMessages().some(message => pendingDirection(message) === 'me');
}

function readInvite(message, direction) {
  const template = document.createElement('template');
  template.innerHTML = message.text;
  const card = template.content.querySelector('.mi-card[data-mi-id][data-mi-from="' + direction + '"]');
  if (!card) return null;
  const {miId, miUrl, miName, miRole, miDeferred} = card.dataset;
  const roleId = message.musicInvite?.roleId || miRole;
  return { cid: miId, track: { url: miUrl, name: miName, deferredUntil:Number(miDeferred),
    author: roleProfile(roleId) || (roleId ? {id: roleId} : null) } };
}

function syncExpiry() {
  clearTimeout(expiryTimer);
  const now = Date.now();
  let next = Infinity, changed = false;
  const toAnswer = [];
  for (const message of getMessages() || []) {
    const direction = pendingDirection(message);
    if (!direction) continue;
    const timing = message.musicInvite;
    if (direction === 'ta' && timing?.phoneWaiting) {
      if (window.GameQuiet?.phoneTime(timing.roleId) !== undefined) continue;
      delete timing.phoneWaiting;
      timing.phoneOfferedAt = now;
      changed = true;
    }
    const sentAt = timing?.phoneOfferedAt ?? new Date(message.timestamp).getTime();
    if (!Number.isFinite(sentAt)) continue;
    const deferred = direction === 'deferred' ? readInvite(message,'ta') : null;
    const deadline = deferred ? deferred.track.deferredUntil : sentAt + inviteResponseMs;
    if (direction === 'ready') {
      const accepted = readInvite(message, 'me');
      if (accepted) {
        persistCardState(accepted.cid, true, accepted.track, 'done-ta');
        if (now < deadline && accepted.track.author?.name) playAcceptedInvite(accepted.track);
      }
      continue;
    }
    if (deadline > now) {
      next = Math.min(next, deadline);
      const answerAt = message.musicInvite?.answerAt;
      if (direction === 'me' && Number.isFinite(answerAt)) {
        if (answerAt <= now) toAnswer.push(message);
        else next = Math.min(next, answerAt);
      }
      continue;
    }
    const invite = deferred || readInvite(message, direction);
    if (!invite) continue;
    const fromMe = direction === 'me';
    message.text = cardHTML(invite.track, fromMe,
      'expired-ta', '', invite.cid);
    const visibleCard = document.querySelector('.mi-card[data-mi-id="' + CSS.escape(invite.cid) + '"]');
    if (visibleCard) visibleCard.outerHTML = message.text;
    changed = true;
  }
  if (changed) saveNow();
  if (Number.isFinite(next)) expiryTimer = setTimeout(syncExpiry, next - Date.now());
  for (const message of toAnswer.sort((a, b) => a.musicInvite.answerAt - b.musicInvite.answerAt)) {
    const invite = readInvite(message, 'me');
    if (invite) taRespondToInvite(invite.track, invite.cid);
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncExpiry(); });
window.addEventListener('partner-phone-close', syncExpiry);

/* ───────────── TA 邀请我 ───────────── */
async function taInviteMe(isReInvite, force, recipient, manualPhone = false) {
  const quiet = window.GameQuiet;
  if (!recipient && quiet?.active()) {
    const alternatives = (window.XavierConversations?.profiles() || []).filter(role => !quiet.isPartner(role.id));
    if (!alternatives.length) return null;
    recipient = rand(alternatives);
  }
  if (manualPhone ? quiet?.isGamePartner(recipient?.id) : quiet?.isPartner(recipient?.id)) return null;
  // ✅ 关键：开关关闭时，非 force 永不邀请
  if (!force && S().musicInviteEnabled === false) return null;

  // 🆕 【需求1】已经在一起听 → 不能邀请
  //    预定下一首的事由 attachPlayListener 里的 taReserveNext 独立按概率处理
  if (listeningWith || hasOutgoingInvitation()) {
    console.log('[music-invite] 已在一起听，跳过邀请（如需预定下一首，等待自动触发）');
    return null;
  }

  // 🆕 【需求2】我在听歌但还没一起听 → 改为 TA 加入一起听
  const audioEl = $('audio');
  if (!quiet?.active() && audioEl && audioEl.src && !audioEl.paused) {
    const author = recipient || activePartner();
    console.log('[music-invite] 用户正在听歌，改为加入一起听');
    // 轻微延迟，模拟 TA「听到你在放歌」的自然反应
    setTimeout(() => {
      if (!hasOutgoingInvitation()) taJoinNow(author);
    }, 800 + Math.random() * 1200);
    return null;
  }

  await loadSongs();
  if (!_songs.length || listeningWith || hasOutgoingInvitation()) return null;
  if (!force && !cdOk('taInvite', 8 * 60 * 1000)) return null;
  if (!force) setCD('taInvite');
  const author = recipient || activePartner();
  if (manualPhone ? quiet?.isGamePartner(author.id) : quiet?.isPartner(author.id)) return null;
  const track = { ...rand(_songs), author };
  const cid = 'mi_' + Date.now().toString(36) + (++cardSeq);
  const html = cardHTML(track, false, 'reply', isReInvite ? '再次邀请' : '', cid);
  const session = SESSION_ID;
  const phoneWaiting = manualPhone && quiet?.phoneTime(author.id) !== undefined;
  sysMsg(html, author.id, {roleId:author.id, ...(phoneWaiting ? {phoneWaiting:true} : {})}, manualPhone);
  const findPending = () => getMessages().some(message => pendingDirection(message) === 'ta' &&
    message.text.includes('data-mi-id="' + cid + '"'));
  const respond = handler => () => {
    const rendered = document.querySelector('.mi-card[data-mi-id="' + cid + '"]') || renderChatCard(html);
    if (rendered) handler(rendered, author);
  };
  if (!phoneWaiting) window.AnytimeInvites?.enqueue({
    roleId: author.id,
    title: author.name + ' 想和你一起听',
    text: track.name,
    song: true,
    expiresAt: Date.now() + inviteResponseMs,
    valid: () => SESSION_ID === session && S().musicInviteEnabled !== false && findPending(),
    actions: [
      {label:'拒绝', run:respond(handleReject)},
      {label:'稍后', run:respond(handleLater)},
      {label:'接受', primary:true, run:respond(handleJoin)}
    ]
  });
  syncExpiry();
  return track;
}

setInterval(() => {
  if (document.hidden || !document.body.classList.contains('hs-enabled')
      || S().musicInviteEnabled === false || listeningWith || $('audio')?.paused === false || !cdOk('taInvite', 8 * 60_000)) return;
  syncExpiry();
  if (getMessages().some(message => pendingDirection(message))) return;
  if (Math.random() * 100 < (S().musicInviteProb ?? 8)) {
    taInviteMe(false).catch(error => console.warn('一起听邀请未发出', error));
  }
}, 60_000);

/* ───────────── 我邀请 TA ───────────── */
const userInviteCooldown = 5 * 60 * 1000;
let lastUserInviteAt = 0;

function meInviteTa({ roleId } = {}) {
  const now = Date.now();
  const storageKey = APP_PREFIX + 'musicUserInviteAt';
  const savedInviteAt = Number(safeGetItem(storageKey)) || 0;
  const latestInviteAt = Math.max(lastUserInviteAt, savedInviteAt);
  if (latestInviteAt && now - latestInviteAt < userInviteCooldown) {
    if (typeof showNotification === 'function')
      showNotification('点击太快了，稍后再邀请吧', 'info', 2000);
    return;
  }

  // ✅ 已经在一起听 → 提示并中止
  if (listeningWith) {
    if (typeof showNotification === 'function')
      showNotification(partnerName() + '已经在一起听歌了', 'info', 2000);
    return;
  }

  const a = $('audio');
  if (!a || !/^https?:\/\//i.test(a.src || '')) {
    if (typeof showNotification === 'function')
      showNotification('请先播放一首歌再邀请', 'info', 2000);
    return;
  }
  const roles = window.XavierConversations?.profiles() || [];
  const recipients = roleId ? [roleProfile(roleId)].filter(Boolean) : roles;
  if (!recipients.length) return;
  const name = ($('music-title')?.textContent || '').trim() || '这首歌';
  const batchId = recipients.length > 1 ? 'mi_batch_' + now.toString(36) + (++cardSeq) : null;
  deferredJoin = null;
  lastUserInviteAt = now;
  safeSetItem(storageKey, String(now));
  for (const author of recipients) {
    const track = { url: a.src, name, author };
    const cid = 'mi_' + now.toString(36) + (++cardSeq);
    const answerAt = now + randRange(5_000, 60_000);
    sysMsg(cardHTML(track, true, 'pending', '', cid), author.id, { roleId: author.id, batchId, answerAt });
  }
  const player = $('music-player-modal');
  if (player?.style.display === 'flex') hideModal(player);
  const target = roleId || window.XavierConversations?.openConversationId() || recipients[0].id;
  window.XavierConversations?.openById(target);
  syncExpiry();
}

function taRespondToInvite(track, cid, forceState) {
  const message = (getMessages() || []).find(item => pendingDirection(item) === 'me'
    && item.text.includes('data-mi-id="' + cid + '"'));
  if (!message) return;
  if (Date.now() >= new Date(message.timestamp).getTime() + inviteResponseMs) {
    return;
  }
  const author = roleProfile(message.musicInvite?.roleId || track.author?.id) ||
    (message.musicInvite?.roleId ? null : track.author || activePartner());
  if (!author) {
    persistCardState(cid, true, track, 'expired-ta');
    return;
  }
  track = { ...track, author };
  if (listeningWith) {
    persistCardState(cid, true, track, 'taken-ta');
    return;
  }
  const s = S();
  const pA = (s.musicAcceptProb ?? 70) / 100;
  const pL = (s.musicLaterProb  ?? 20) / 100;
  let state;
  if (forceState) state = forceState;
  else {
    const r = Math.random();
    state = r < pA ? 'accept' : r < pA + pL ? 'later' : 'reject';
  }
  const finalState = state === 'accept' ? 'done-ta'
                    : state === 'later' ? 'later-ta' : 'reject-ta';

  persistCardState(cid, true, track, finalState);
  const batchId = message.musicInvite?.batchId;
  if (state === 'accept') {
    playAcceptedInvite(track);
    if (batchId) {
      for (const sibling of getMessages()) {
        if (sibling !== message && sibling.musicInvite?.batchId === batchId && pendingDirection(sibling) === 'me') {
          const invite = readInvite(sibling, 'me');
          if (invite) persistCardState(invite.cid, true, invite.track, 'taken-ta');
        }
      }
    }
  }

  const pools = {
    accept: ['好呀，一起听。', '嗯，我陪你听。', '好啊，正想听这首。'],
    later:  ['等一下，待会儿听。', '稍后再听吧。', '先忙会儿，稍后。'],
    reject: ['这次先不听了。', '改天吧。', '换个时间吧。']
  };
  const pool = (typeof window.getInteractPool === 'function')
    ? window.getInteractPool('一起听·' + state, pools[state]) : pools[state];

  setTimeout(() => {
    inMsg(rand(pool), false, roleProfile(author.id) || author);
    if (listeningWith || batchId || state === 'accept') return;
    if (state === 'later' && Math.random() < 0.6) {
      queueDeferredJoin(track.author, randRange(2 * 60_000, 5 * 60_000), true);
    } else if (state === 'reject') {
      const willJoin = Math.random() < 0.3;
      const minimumDelay = 10 * 60_000;
      const delay = willJoin ? randRange(minimumDelay, 30 * 60_000) : minimumDelay;
      queueDeferredJoin(track.author, delay, willJoin);
    }
  }, 400 + Math.random() * 600);
}

function queueDeferredJoin(author, delay, willJoin) {
  const wait = Math.ceil(delay);
  const pending = { author, readyAt: Date.now() + wait, willJoin };
  deferredJoin = pending;
  setTimeout(() => {
    if (deferredJoin === pending) tryDeferredJoin();
  }, wait);
}

function playAcceptedInvite(track) {
  const audio = $('audio');
  if (!audio || listeningWith) return;
  setListening(true, track.name, track.author);
  const session = listeningWith;
  const unavailable = error => {
    if (listeningWith !== session || error?.name === 'AbortError') return;
    setListening(false);
    if (typeof showNotification === 'function') {
      showNotification(error?.name === 'NotAllowedError'
        ? '浏览器阻止了自动播放，点播放就能继续。'
        : '这首歌暂时无法播放。', 'info', 3500);
    }
  };
  if (audio.src !== track.url || audio.ended) {
    if (!playUrl(track.url, track.name)) unavailable();
    else audio.__miLastPlay?.catch(unavailable);
  } else if (audio.paused) {
    safePlay(audio)?.catch(unavailable);
  }
}

function joinCurrentSong(author) {
  const audio = $('audio');
  if (!audio?.getAttribute('src') || audio.ended || listeningWith) return false;
  const wasPlaying = !audio.paused;
  const url = audio.src;
  const name = ($('music-title')?.textContent || '').trim() || '这首歌';
  setListening(true, name, author);
  if (wasPlaying) {
    const session = listeningWith;
    audio.pause();
    joinResumeTimer = setTimeout(() => {
      if (listeningWith === session && audio.src === url && audio.paused && !audio.ended) safePlay(audio);
    }, randRange(2_000, 5_000));
  }
  return true;
}

function taJoinNow(author) {
  if (window.GameQuiet?.active()) return false;
  const audio = $('audio');
  if (!audio || audio.paused || (author?.id && !roleProfile(author.id)) || !joinCurrentSong(author)) return;
  const name = listeningWith.name;
  if (author && window.XavierConversations?.profile(author.id)) {
    window.XavierConversations.addToSingle(author.id, {sender:author.name, text:'我也来陪你听。', status:'received', automaticSource:'music-invite'});
    window.XavierConversations.addToSingle(author.id, {sender:'system', type:'system', text:'🎧 ' + author.name + ' 加入了你一起听《' + name + '》'});
  } else {
    inMsg('我也来陪你听。', false);
    sysMsg('🎧 ' + partnerName() + ' 加入了你一起听《' + name + '》');
  }
}

function tryDeferredJoin() {
  const pending = deferredJoin;
  if (!pending || Date.now() < pending.readyAt) return;
  const audio = $('audio');
  if (pending.willJoin && (!audio?.src || audio.paused || audio.ended || listeningWith)) return;
  deferredJoin = null;
  if (pending.willJoin) taJoinNow(pending.author);
}

function maybeTaAutoJoin(track) {
  if (listeningWith || deferredJoin || hasOutgoingInvitation()) return;
  // 冷却从 15 分钟缩到 5 分钟，配合短延迟更合理
  if (!cdOk('autoJoin', 5 * 60 * 1000)) return;
  const prob = (S().musicAutoJoinProb ?? 5);   // 默认改成 5%
  if (Math.random() * 100 >= prob) return;
  setCD('autoJoin');

  const roles = window.XavierConversations?.profiles() || [];
  for (const author of (roles.length ? roles : [null])) {
    const delay = randRange(10 * 1000, 3 * 60 * 1000);
    setTimeout(() => {
      const a = $('audio');
      if (!a || a.paused || listeningWith || deferredJoin || hasOutgoingInvitation()) return;
      const curName = ($('music-title')?.textContent || '').trim();
      if (curName !== track.name) return;
      if (author && !window.XavierConversations.profile(author.id)) return;
      taJoinNow(author);
    }, delay);
  }
}

/* ───────────── TA 预订下一首 ───────────── */
async function taReserveNext(force) {
  if (window.GameQuiet?.holds(listeningWith?.partner.id)) return null;
  await loadSongs();
  if (!_songs.length) return null;
  if (_reservedTrack || (!force && (!listeningWith || $('audio')?.paused))) return null;

  if (!force) {
    if (!cdOk('reserve', 8 * 60 * 1000)) return null;
    const prob = S().musicReserveProb ?? 25;
    if (Math.random() * 100 >= prob) return null;
    setCD('reserve');
  }

  const curName = ($('music-title')?.textContent || '').trim();
  let pool = _songs.filter(s => s.name !== curName);
  if (!pool.length) pool = _songs;
  const track = rand(pool);

  const partner = listeningWith?.partner || activePartner();
  _reservedTrack = { url: track.url, name: track.name, partner };
  const name = roleProfile(partner.id)?.name || partner.name || 'TA';
  sysMsg('♪ ' + esc(name) + '预定了下一首歌《' + esc(track.name) + '》', partner.id);
  return track;
}

function playReservedNext() {
  if (!_reservedTrack) return false;
  const track = _reservedTrack;
  _reservedTrack = null;
  return playPartnerTrack(track, track.partner);
}

/* ───────────── 我响应 TA ───────────── */
function handleJoin(card, author = activePartner()) {
  if (card.dataset.miDeferred && Number(card.dataset.miDeferred) <= Date.now()) {
    syncExpiry();
    return;
  }
  if (author?.id && !window.AnytimeInvites?.viewingChat(author.id)) {
    if (!window.XavierConversations?.openById(author.id)) return;
  }
  if (listeningWith) {
    if (typeof showNotification === 'function') showNotification('请先结束当前的一起听', 'info', 2000);
    return;
  }
  const cid = card.getAttribute('data-mi-id');
  const url = card.getAttribute('data-mi-url');
  const name = card.getAttribute('data-mi-name') || '这首歌';
  const track = { url, name, author };
  if (!/^https?:\/\//i.test(url || '')) return;
  const audio = $('audio');
  const alreadyPlaying = audio?.src === url && !audio.paused;
  const ok = alreadyPlaying ? joinCurrentSong(author) : playUrl(url, name);
  if (ok && !alreadyPlaying) audio.__miLastPlay?.catch(error => {
    if (error.name !== 'AbortError' && typeof showNotification === 'function')
      showNotification('歌曲暂时无法播放，可以在浮窗点播放重试', 'info', 2500);
  });
  persistCardState(cid, false, track, 'done-me');
  if (ok) {
    setListening(true, name, author);
    if ((!window.HomeShell || window.HomeShell.isChat()) && typeof showChatMusicPlayer === 'function') showChatMusicPlayer();
    sysMsg('你接受了 ' + partnerName() + ' 的邀请，一起听《' + name + '》', author.id);
  } else sysMsg('播放失败', author.id);
}

function handleLater(card, author) {
  const cid = card.getAttribute('data-mi-id');
  const url = card.getAttribute('data-mi-url');
  const name = card.getAttribute('data-mi-name') || '这首歌';
  const track = { url, name, author, deferredUntil:Date.now() + inviteResponseMs };
  persistCardState(cid, false, track, 'deferred-me');
  syncExpiry();
}

function handleReject(card, author) {
  const cid = card.getAttribute('data-mi-id');
  const url = card.getAttribute('data-mi-url');
  const name = card.getAttribute('data-mi-name') || '这首歌';
  const track = { url, name, author };
  persistCardState(cid, false, track, 'reject-me');
  inMsg('好的，那这次就算了。', false, author);
  if (Math.random() < 0.3) {
    const delay = randRange(5 * 60 * 1000, 30 * 60 * 1000);
    setTimeout(() => taInviteMe(true, false, author), delay);
  }
}

/* ───────────── 全局点击 ───────────── */
document.addEventListener('click', function (e) {
  const t = e.target;
  if (!t.closest) return;
  const c = t.closest('.mi-card');
  if (!c) return;

  if (c.dataset.miReserve === '1') {
    if (c.dataset.miDone === '1' || !t.closest('.mi-track')) return;
    e.preventDefault(); e.stopPropagation();
    const url = c.getAttribute('data-mi-url');
    const name = c.getAttribute('data-mi-name');
    if (url) playUrlDirect(url, name);
    c.dataset.miDone = '1';
    if (_reservedTrack && _reservedTrack.url === url) _reservedTrack = null;
    const tip = c.querySelector('.mi-reserve-tip');
    if (tip) { tip.textContent = '🎧 已播放'; tip.classList.add('mi-state-done'); }
    return;
  }

  if (c.dataset.miFrom !== 'ta' || c.dataset.miDone === '1') return;
  const action = t.closest('.mi-join, .mi-later, .mi-reject');
  if (!action) return;
  e.preventDefault(); e.stopPropagation();
  syncExpiry();
  if (!c.isConnected) return;
  const author = roleProfile(c.dataset.miRole) || activePartner();
  if (action.classList.contains('mi-join')) handleJoin(c, author);
  else if (action.classList.contains('mi-later')) handleLater(c, author);
  else handleReject(c, author);
}, true);

/* ───────────── audio.play 监听 ───────────── */
function attachPlayListener() {
  const a = $('audio');
  if (!a || a.__miHooked) return;
  a.__miHooked = true;
  a.addEventListener('pause', syncPauseTimeout);
  a.addEventListener('play', () => {
    clearTimeout(joinResumeTimer);
    syncPauseTimeout();
  });
  a.addEventListener('playing', () => {
    tryDeferredJoin();
    recordTogetherTrack();
  });
  a.addEventListener('ended', () => { if (listeningWith) listeningWith.loggedTrack = null; });
  a.addEventListener('timeupdate', checkpointPlayback);
  a.addEventListener('error', syncPauseTimeout);
  a.addEventListener('play', function () {
    try {
      const url = a.src;
      if (!url || !/^https?:/i.test(url)) return;
      const name = ($('music-title')?.textContent || '').trim() || '这首歌';
      if (!listeningWith) maybeTaAutoJoin({ url, name });
      if (listeningWith) {
        setTimeout(() => { taReserveNext(); }, 1500 + Math.random() * 3000);
        scheduleTaSwitch();                // ✅ 每次开始播放都重新安排切歌
      }
    } catch(e) {}
  });
}

/* ───────────── 关键词监听：用户输入"听歌" ───────────── */
function attachKeywordListeners() {
  const inp = $('message-input');
  const sendBtn = $('send-btn');
  if (!inp || !sendBtn || inp.__miKwHooked) return;
  inp.__miKwHooked = true;

  function checkKeyword() {
    try {
      const s = S();
      // 开关关闭时不触发
      if (s.musicInviteEnabled === false) return;
      const text = inp.value || '';
      if (!text || text.indexOf('听歌') === -1) return;

      // 关键词冷却 3 分钟，防止连续刷
      if (!cdOk('keywordInvite', 3 * 60 * 1000)) return;
      // 8% 概率
      if (Math.random() >= 0.08) return;
      setCD('keywordInvite');

      // 延迟 1.5-3.5 秒后 TA 发起邀请（force 绕过 taInvite 内部冷却）
      setTimeout(() => {
        taInviteMe(false, true);
      }, 1500 + Math.random() * 2000);
    } catch(e) {}
  }

  // 捕获阶段读取输入（在 sendMessage 清空输入框之前）
  sendBtn.addEventListener('click', checkKeyword, true);
}

/* ───────────── 包装 simulateReply ───────────── */
function wrapReply() {
  if (typeof window.simulateReply !== 'function') return false;
  if (window.simulateReply.__miWrapped) return true;
  const orig = window.simulateReply;
 window.simulateReply = function () {
     const r = orig.apply(this, arguments);
     setTimeout(() => {
       try {
         const s = S();
         if (s.musicInviteEnabled === false) return;

         // 🆕 提前判断：如果已在一起听 / 正在放歌，直接放弃这次邀请，不浪费冷却
         if (listeningWith) return;
         const _a = $('audio');
         if (_a && _a.src && !_a.paused) return;

         const prob = (s.musicInviteProb ?? 8);
         const cdMs = (s.musicInviteCooldown ?? 10 * 60 * 1000);
         if (!cdOk('invite', cdMs)) return;
         if (Math.random() * 100 >= prob) return;
         setCD('invite');
         taInviteMe(false);
       } catch(e) {}
     }, 1800);
     return r;
 };
  window.simulateReply.__miWrapped = true;
  return true;
}

/* ───────────── 样式 ───────────── */
function injectStyles() {
  if ($('mi-styles')) return;
  const st = document.createElement('style');
  st.id = 'mi-styles';
  st.textContent = `
.system-message:has(.mi-card){padding:0;text-align:left;background:transparent;border:none;max-width:100%}
.mi-card{position:relative;display:flex;flex-direction:column;gap:10px;padding:16px 16px 14px;background:var(--secondary-bg,#fff);border:1px solid var(--border-color,rgba(0,0,0,.08));border-radius:16px;text-align:left;color:var(--text-primary,#222);width:280px;max-width:100%;margin:8px auto;box-shadow:0 3px 16px rgba(0,0,0,.06);box-sizing:border-box}
.mi-corner-tag{position:absolute;top:-8px;right:12px;font-size:10px;padding:2px 8px;border-radius:8px;background:var(--accent-color,#7c5cff);color:#fff;font-weight:600}
.mi-head{display:flex;align-items:center;gap:8px}
.mi-ico{width:24px;height:24px;border-radius:50%;background:rgba(128,128,128,0.15);color:var(--text-secondary,#888);display:flex;align-items:center;justify-content:center;font-size:13px;flex-shrink:0;font-weight:700}
.mi-title{font-size:12.5px;font-weight:500;color:var(--text-secondary,#888)}
.mi-track{text-align:center;padding:6px 0 4px;display:flex;align-items:center;justify-content:center;gap:2px;flex-wrap:wrap}
.mi-track-name{font-size:15px;font-weight:700;color:var(--accent-color,#7c5cff);word-break:break-word}
.mi-q{font-size:14px;color:var(--accent-color,#7c5cff);opacity:.5}
.mi-btns{display:flex;gap:6px;margin-top:2px}
.mi-btn{flex:1;min-width:0;padding:8px 0;border-radius:10px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;transition: color .15s, opacity .15s, border-color .15s;border:1px solid var(--border-color,rgba(0,0,0,.1));background:transparent;color:var(--text-secondary,#666);white-space:nowrap}
.mi-btn:active{transform:scale(.97)}
.mi-primary{background:var(--accent-color,#7c5cff);color:#fff;border-color:transparent}
.mi-card.mi-done,.mi-card.mi-skip,.mi-card.mi-rejected{opacity:.7}
.mi-pending{display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 0;font-size:12.5px;color:var(--text-secondary,#888)}
.mi-pending-dot{width:6px;height:6px;border-radius:50%;background:var(--accent-color,#7c5cff);animation:miPulse 1.2s ease-in-out infinite}
@keyframes miPulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.5);opacity:.4}}
.mi-state-tag{text-align:center;padding:6px 0;font-size:12.5px;color:var(--text-secondary,#888);font-weight:500}
.mi-state-done{color:var(--accent-color,#7c5cff);font-weight:600}

.mi-card.mi-reserve{
  background:rgba(var(--secondary-bg-rgb,255,255,255),.83);
  border-style:dashed;cursor:pointer;transition:transform .15s;
}
.mi-card.mi-reserve:active{transform:scale(.98)}
.mi-card.mi-reserve :is(.mi-title,.mi-track-name,.mi-q,.mi-reserve-tip){color:var(--text-primary,#222);opacity:1}
.mi-card.mi-reserve .mi-reserve-tip{font-size:11.5px;letter-spacing:.3px}
.mi-card.mi-reserve[data-mi-done="1"]{cursor:default}

.mi-listening-badge{
  display:flex;align-items:center;justify-content:center;gap:5px;
  margin:0 auto 10px;padding:5px 14px;width:fit-content;border-radius:99px;
  background:rgba(var(--accent-color-rgb,124,92,255),.1);
  color:var(--accent-color,#7c5cff);font-size:12px;font-weight:600;letter-spacing:.3px;
}
.mi-listening-dot{width:6px;height:6px;border-radius:50%;background:currentColor;animation:miDot 1.4s ease-in-out infinite;}
@keyframes miDot{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.4);opacity:.5}}

.mi-player-invite-btn{
  position:absolute!important;
  top:12px!important;
  left:48px!important;
  width:24px!important;
  height:24px!important;
  border-radius:50%!important;
  border:1px dashed var(--border-color)!important;
  background:none!important;
  box-shadow:none!important;
  color:var(--text-secondary,#999)!important;
  cursor:pointer;
  font-size:13px;
  display:flex;
  align-items:center;
  justify-content:center;
  z-index:20;
  padding:0;
  touch-action:manipulation;
  pointer-events:auto;
  font-family:inherit;
  line-height:1;
  /* ✅ 只过渡 color / opacity，避免主题切换时虚线闪烁 */
  transition: color .15s, opacity .15s;
  opacity:.7;
}
.mi-player-invite-btn:hover,
.mi-player-invite-btn:active{
  background:none!important;
  border-color:var(--accent-color,#7c5cff)!important;
  box-shadow:none!important;
  color:var(--accent-color,#7c5cff)!important;
  opacity:1;
}
`;
  document.head.appendChild(st);
}

/* ───────────── 初始化 ───────────── */
let _booted = false;
function boot() {
  if (_booted) return;
  _booted = true;
  queueDurationSave();
  injectStyles();
  wrapReply();
  attachPlayListener();
  attachKeywordListeners();
  updateBadge();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
setTimeout(boot, 800);
setTimeout(boot, 2500);

(function watch() {
  let timer = null;
  try {
    const mo = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        try { updateBadge(); } catch(e) {}
        try { attachKeywordListeners(); } catch(e) {}
      }, 400);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  } catch(e) {}
})();

/* ───────────── 对外 API ───────────── */
window.MusicInvite = {
  flushDuration() {
    checkpointListening();
    return queueDurationSave();
  },
  syncExpiry,
  renderChatCard,
  songs: () => _songs.slice(),
  reloadSongs: loadSongs,
  isListening: () => !!listeningWith,
  stats: listeningStats,
  setDisplayPartner,
  addListeningMinutes,
  invite: meInviteTa,
  phoneInvite(id) {
    const author = roleProfile(id);
    return author && taInviteMe(false,true,author,true);
  },
  stopListening: () => setListening(false),

  changeSong: (url, name) => playUrlDirect(url, name),

  reserveNext: () => taReserveNext(false),
  reserveNextForce: () => taReserveNext(true),

  playReservedNext,
  getReserved: () => _reservedTrack ? { ..._reservedTrack } : null,
  clearReserved: () => { _reservedTrack = null; console.log('✅ 已清空待播放预订'); },

  trigger: {
    invite: (force) => taInviteMe(false, force),
    taJoin: () => {
      const a = $('audio');
      if (!a || !a.src) { alert('请先播放一首歌'); return; }
      taJoinNow();
    },
    forceListening: () => {
      const a = $('audio');
      const name = a && a.src ? ($('music-title')?.textContent || '').trim() || '测试歌' : '测试歌';
      if (a && a.src) playUrlDirect(a.src, name);
      setListening(true, name);
      sysMsg('🎧 ' + partnerName() + ' 加入了你一起听《' + name + '》');
    },
    taAccept: (cid) => {
      const card = cid
        ? document.querySelector('.mi-card[data-mi-id="' + cid + '"]')
        : document.querySelector('.mi-card[data-mi-from="me"]:not([data-mi-done="1"])');
      if (!card) { console.warn('未找到待回应的邀请卡片'); return; }
      const url = card.getAttribute('data-mi-url');
      const name = card.getAttribute('data-mi-name');
      taRespondToInvite({ url, name, author: roleProfile(card.dataset.miRole) }, card.getAttribute('data-mi-id'), 'accept');
    },
    playReservedNow: playReservedNext,
    /* 手动测试关键词触发（无视概率/冷却） */
    forceKeywordInvite: () => {
      taInviteMe(false, true).then(t => console.log('🎧 已强制触发关键词邀请 →', t?.name));
    },
    /* 🆕 手动测试随机切歌（无视概率/冷却） */
    forceSwitch: () => {
      if (!listeningWith) { console.warn('当前不在一起听状态，无法切歌'); return; }
      delete cooldown.taSwitch;
      const old = S().musicSwitchProb;
      S().musicSwitchProb = 100;
      maybeTaSwitchSong().then(() => { S().musicSwitchProb = old; });
    }
  },

  debug: {
    btnExists: () => !!$('mi-player-invite-btn'),
    songCount: async () => { await loadSongs(); return _songs.length; },
    clearCooldowns: () => {
      Object.keys(cooldown).forEach(k => delete cooldown[k]);
      console.log('✅ 已清空所有冷却');
    },
    /* 查看当前开关状态 */
    inviteEnabled: () => S().musicInviteEnabled !== false,
    /* 查看切歌概率 */
    switchProb: () => S().musicSwitchProb ?? 5
  }
};
})();
