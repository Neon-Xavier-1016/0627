// ═══════════════════════════════════════════════════════
// 留言卡 (Message Cards)
// 单层留言板：正文 + 一条回复
// ═══════════════════════════════════════════════════════

(function () {
    'use strict';

    // ─── 常量 ────────────────────────────────────────
    const MAX_NORMAL = 50;          // 非收藏、非排期留言上限
    const MAX_FAVORITE = 10;        // 收藏上限
    const WEEKLY_MIN = 3;
    const WEEKLY_MAX = 5;
    const FALLBACK_CARDS = ['今天也想你了。', '给你留一句问候。', '想起你，就来留张卡。'];

    const SHORT_DELAY_MIN = 2 * 60 * 1000;
    const SHORT_DELAY_MAX = 45 * 60 * 1000;
    const LONG_DELAY_MIN = 1 * 3600 * 1000;
    const LONG_DELAY_MAX = 6 * 3600 * 1000;
    const LONG_DELAY_PROB = 0.15;

    const REPLY_COUNT_MIN = 1, REPLY_COUNT_MAX = 3;   // 他的回复抽几张字卡
    const CARD_COUNT_MIN = 2, CARD_COUNT_MAX = 4;     // 他写的卡抽几张字卡

    let _initialized = false;
    let _lastRenderAt = 0;
    let _lastProfiles = [];

    // ─── 数据访问 ────────────────────────────────────
    function _s() {
        if (typeof settings !== 'undefined') return settings;
        if (window.settings) return window.settings;
        return (window.settings = {});
    }
    function getCards() {
        const s = _s();
        if (!Array.isArray(s.messageCards)) s.messageCards = [];
        return s.messageCards;
    }
    function save() { if (typeof throttledSaveData === 'function') throttledSaveData(); }

    // ─── 字卡池 ──────────────────────────────────────
    function pickCards(n) {
        const emojis = [
            ...(Array.isArray(customEmojis) ? customEmojis : []),
            ...(CONSTANTS.REPLY_EMOJIS || [])
        ].filter(text => typeof text === 'string' && text.trim());
        return drawSceneReplyCards(n, customReplies, emojis);
    }
    function randInt(min, max) {
        return min + Math.floor(Math.random() * (max - min + 1));
    }
    function generatePartnerText(minC, maxC, separator = '  ') {
        const n = randInt(minC, maxC);
        const parts = pickCards(n);
        return parts.join(separator);
    }

    function generateScheduleNote() {
        return Math.random() < 0.5 ? generatePartnerText(CARD_COUNT_MIN, CARD_COUNT_MAX, ' ') : '';
    }

    // ─── 每周计划 ──────────────────────────────────────
    function startOfWeek(timestamp) {
        const date = new Date(timestamp);
        date.setHours(0, 0, 0, 0);
        date.setDate(date.getDate() - (date.getDay() + 6) % 7);
        return date.getTime();
    }

    function dayMinutes(start, end, earliest) {
        const slots = [];
        for (const date = new Date(start); date < end; date.setDate(date.getDate() + 1)) {
            const next = new Date(date);
            next.setDate(next.getDate() + 1);
            const first = Math.ceil(Math.max(date.getTime(), earliest) / 60000);
            const last = Math.ceil(next.getTime() / 60000) - 1;
            if (first <= last) slots.push({day: date.getTime(), first, last});
        }
        return slots;
    }

    function calendarDay(timestamp) {
        const date = new Date(timestamp);
        date.setHours(0, 0, 0, 0);
        return date.getTime();
    }

    function scheduleOnRandomDay(slots, momentDays) {
        const preferred = slots.filter(slot => !momentDays.has(slot.day));
        const pool = preferred.length ? preferred : slots;
        const slot = pool[randInt(0, pool.length - 1)];
        slots.splice(slots.indexOf(slot), 1);
        return randInt(slot.first, slot.last) * 60000;
    }

    function processScheduledCards() {
        if (!_initialized) return false;
        const now = Date.now();
        const currentWeek = startOfWeek(now);
        const historyStart = appHistoryStart();
        const s = _s();
        const cards = getCards();
        const firstUnreadCheck = !Number.isFinite(s.messageCardsLastReadAt);
        if (firstUnreadCheck) markCardsRead(now);
        const existingPlan = s.messageCardsWeeklyPlan;
        const plan = existingPlan || {
            nextWeek: currentWeek,
            pending: (s.messageCardsPlan?.items || [])
                .filter(item => !item.generated && Number.isFinite(item.timestamp))
                .map(item => item.timestamp)
        };
        let changed = !existingPlan || firstUnreadCheck;
        const momentDays = new Set((window.moments?.scheduledPostTimes?.() || []).map(calendarDay));

        if (!plan.spreadByDay) {
            const end = new Date(currentWeek);
            end.setDate(end.getDate() + 7);
            const occupied = new Set(cards.filter(card => card.author === 'partner').map(card => calendarDay(card.createdAt)));
            const retained = plan.pending.filter(time => time <= now || time >= end.getTime());
            for (const time of retained) occupied.add(calendarDay(time));
            let collisions = 0;
            for (const time of plan.pending.filter(time => time > now && time < end.getTime()).sort((a, b) => a - b)) {
                const date = calendarDay(time);
                if (occupied.has(date)) collisions++;
                else {
                    retained.push(time);
                    occupied.add(date);
                }
            }
            const slots = dayMinutes(currentWeek, end, now + 1).filter(slot => !occupied.has(slot.day));
            while (collisions-- > 0 && slots.length) retained.push(scheduleOnRandomDay(slots, momentDays));
            plan.pending = retained;
            plan.spreadByDay = true;
            changed = true;
        }

        // 补齐已经过去的周，并提前排好当前这周。
        while (plan.nextWeek <= currentWeek) {
            const start = new Date(plan.nextWeek);
            const end = new Date(start);
            end.setDate(end.getDate() + 7);
            const endTime = end.getTime();
            const occupied = new Set();
            const previous = plan.pending.concat(cards.filter(card => card.author === 'partner').map(card => card.createdAt));
            previous.filter(time => time >= plan.nextWeek && time < endTime)
                .forEach(time => occupied.add(calendarDay(time)));
            const slots = dayMinutes(start, end, historyStart ?? 0).filter(slot => !occupied.has(slot.day));
            const count = Math.min(slots.length, randInt(WEEKLY_MIN, WEEKLY_MAX) - occupied.size);
            for (let i = 0; i < count; i++) plan.pending.push(scheduleOnRandomDay(slots, momentDays));
            plan.nextWeek = endTime;
            changed = true;
        }

        const due = plan.pending.filter(time => time <= now);
        if (due.length) {
            const roles = window.XavierConversations?.profiles() || [];
            const existingIds = new Set(cards.map(card => card.id));
            for (const timestamp of new Set(due)) {
                const id = 'mc_scheduled_' + timestamp;
                if (existingIds.has(id)) continue;
                const author = roles[Math.floor(Math.random() * roles.length)];
                cards.push(createPartnerCard(id, timestamp, author));
            }
            cards.sort((a, b) => b.createdAt - a.createdAt);
            plan.pending = plan.pending.filter(time => time > now);
            changed = true;
        }

        if (changed) {
            s.messageCardsWeeklyPlan = plan;
            delete s.messageCardsPlan;
            saveData().catch(error => console.error('留言卡排期保存失败:', error));
        }
        return due.length > 0;
    }

    // ─── 卡片生成 ────────────────────────────────────
    function genId() {
        return 'mc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    }

    function createPartnerCard(id, timestamp, person) {
        const text = generatePartnerText(CARD_COUNT_MIN, CARD_COUNT_MAX)
            || FALLBACK_CARDS[randInt(0, FALLBACK_CARDS.length - 1)];
        return {
            id,
            author: 'partner',
            partnerId: person?.id,
            partnerName: person?.name || settings.partnerName,
            text,
            createdAt: timestamp,
            editedAt: null,
            reply: null,
            favorited: false,
            read: false,
            scheduled: true
        };
    }

    function createMyCard(text) {
        if (!text || !text.trim()) return null;
        const roles = window.XavierConversations?.profiles() || [];
        const first = roles[0];
        const replyText = generatePartnerText(REPLY_COUNT_MIN, REPLY_COUNT_MAX);
        const delay = Math.random() < LONG_DELAY_PROB
            ? randInt(LONG_DELAY_MIN, LONG_DELAY_MAX)
            : randInt(SHORT_DELAY_MIN, SHORT_DELAY_MAX);

        const card = {
            id: genId(),
            author: 'me',
            text: text.trim(),
            createdAt: Date.now(),
            editedAt: null,
            reply: {
                text: replyText,
                partnerId: first?.id,
                partnerName: first?.name || settings.partnerName,
                createdAt: Date.now() + delay,
                editedAt: null
            },
            favorited: false,
            read: true
        };
        card.otherReplies = roles.slice(1).filter(() => Math.random() < 0.65).map(person => ({
            text: generatePartnerText(REPLY_COUNT_MIN, REPLY_COUNT_MAX),
            partnerId: person.id, partnerName: person.name,
            createdAt: Date.now() + randInt(SHORT_DELAY_MIN, SHORT_DELAY_MAX)
        }));
        const list = getCards();
        list.unshift(card);
        _enforceLimit();
        save();
        return card;
    }

    function _enforceLimit() {
        const list = getCards();
        const normals = list.filter(c => !c.favorited && !c.scheduled);
        if (normals.length <= MAX_NORMAL) return;
        // 删除最旧的非收藏
        const toRemove = normals
            .slice()
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(0, normals.length - MAX_NORMAL);
        const ids = new Set(toRemove.map(c => c.id));
        _s().messageCards = list.filter(c => !ids.has(c.id));
    }

    // ─── 工具 ────────────────────────────────────────
    function formatTime(ts) {
        const d = new Date(ts);
        const now = new Date();
        const sameYear = d.getFullYear() === now.getFullYear();
        const M = d.getMonth() + 1, D = d.getDate();
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return sameYear ? `${M}月${D}日 ${hh}:${mm}` : `${d.getFullYear()}/${M}/${D} ${hh}:${mm}`;
    }

    function isReplyVisible(card) {
        return card.reply && card.reply.createdAt <= Date.now();
    }

    // ─── 渲染 ────────────────────────────────────────
    let _currentFilter = 'all'; // 'all' | 'fav'

    function render() {
        const body = document.getElementById('mc-body');
        if (!body) return;
        _lastRenderAt = Date.now();
        _lastProfiles = cardProfiles();
        const cards = getCards().slice();
        cards.sort((a, b) => b.createdAt - a.createdAt);

        let filtered = _currentFilter === 'fav'
            ? cards.filter(c => c.favorited)
            : cards;

        if (!filtered.length) {
            body.innerHTML = `
                <div class="mc-empty">
                    <div style="font-size:40px;opacity:0.3;margin-bottom:14px;">
                        <i class="fas fa-sticky-note"></i>
                    </div>
                    <div style="font-weight:600;margin-bottom:6px;">${_currentFilter === 'fav' ? '还没有收藏的卡片' : '还没有留言'}</div>
                    <div style="font-size:12px;opacity:0.7;">${_currentFilter === 'fav' ? '双击留言即可收藏' : '点击右下角，写下第一句吧'}</div>
                </div>
            `;
            return;
        }

        const links = cardRoleIndex(_lastProfiles);
        body.innerHTML = filtered.map(card => _renderCard(card, _lastProfiles, links)).join('');

        body.querySelectorAll('[data-mc-id]').forEach(node => {
            let previousClick = null;
            const findCard = () => getCards().find(card => card.id === node.dataset.mcId);
            node.addEventListener('click', event => {
                const card = findCard();
                if (!card) return;
                if (event.target.closest('[data-act="reply"]')) {
                    previousClick = null;
                    if (card.author === 'partner' && !card.reply) _replyToPartnerCard(card);
                    return;
                }
                if (event.button !== 0 || event.target.closest('button, a')) return;
                const last = previousClick;
                previousClick = {time: event.timeStamp, x: event.clientX, y: event.clientY};
                if (!last || event.timeStamp - last.time > 500 ||
                    Math.hypot(event.clientX - last.x, event.clientY - last.y) > 32) return;
                previousClick = null;
                const selection = window.getSelection();
                if (selection?.anchorNode && node.contains(selection.anchorNode)) selection.removeAllRanges();
                showCardMenu(card);
            });
            node.addEventListener('keydown', event => {
                if (event.target !== node || !['Enter', ' '].includes(event.key)) return;
                event.preventDefault();
                const card = findCard();
                if (card) showCardMenu(card);
            });
        });
    }

    function cardProfiles() {
        const profiles = window.XavierConversations?.profiles() || [];
        if (profiles.length) return profiles;
        const s = _s();
        return [{ name: s.partnerName || '梦角', avatar: s.partnerAvatar }];
    }

    function cardRoleIndex(profiles) {
        const byId = new Map(profiles.filter(item => item.id).map(item => [item.id, item]));
        const byName = new Map();
        const oldIds = new Map();
        const add = (index, key, id) => {
            if (!key || !id) return;
            if (!index.has(key)) index.set(key, new Set());
            index.get(key).add(id);
        };
        const records = getCards().flatMap(card => card.author === 'partner'
            ? [card] : [card.reply, ...(card.otherReplies || [])].filter(Boolean));
        for (const profile of profiles) add(byName, profile.name, profile.id);
        for (const entry of records) {
            if (byId.has(entry.partnerId)) add(byName, entry.partnerName, entry.partnerId);
        }
        for (const entry of records) {
            if (!entry.partnerId || byId.has(entry.partnerId)) continue;
            for (const id of byName.get(entry.partnerName) || []) add(oldIds, entry.partnerId, id);
        }
        return { byId, byName, oldIds };
    }

    function cardIdentity(record, isMine, profiles, links) {
        const s = _s();
        if (isMine) return { name: s.myName || '我', avatar: s.myAvatar || localStorage.getItem('myAvatar') };
        const profile = links.byId.get(record.partnerId);
        if (profile) return profile;
        const candidates = new Set([
            ...(links.oldIds.get(record.partnerId) || []),
            ...(links.byName.get(record.partnerName) || [])
        ]);
        if (candidates.size === 1) return links.byId.get(candidates.values().next().value);
        if (profiles.length === 1) return profiles[0];
        return { name: record.partnerName || '梦角', avatar: '' };
    }

    function cardAvatar(identity) {
        return identity.avatar
            ? `<img class="mc-avatar" src="${escapeHtml(identity.avatar)}" alt="">`
            : `<span class="mc-avatar mc-avatar-fallback" aria-hidden="true">${escapeHtml(Array.from(identity.name || '梦角')[0])}</span>`;
    }

    function renderReply(reply, isMine, profiles, links) {
        const identity = cardIdentity(reply, isMine, profiles, links);
        return `
            <div class="mc-reply">
                ${cardAvatar(identity)}
                <div class="mc-reply-content">
                    <div class="mc-reply-header">
                        <span class="mc-reply-author">${escapeHtml(identity.name)}</span>
                        <span class="mc-time">${formatTime(reply.createdAt)}</span>
                    </div>
                    <div class="mc-reply-text">${escapeHtml(reply.text)}</div>
                </div>
            </div>`;
    }

    function _renderCard(card, profiles, links = cardRoleIndex(profiles)) {
        const isMine = card.author === 'me';
        const identity = cardIdentity(card, isMine, profiles, links);
        const replies = isMine
            ? (card.otherReplies || []).filter(reply => reply.text && reply.createdAt <= Date.now())
                .map(reply => renderReply(reply, false, profiles, links))
            : [];
        if (isMine ? isReplyVisible(card) : card.reply) replies.push(renderReply(card.reply, !isMine, profiles, links));
        const comment = !isMine && !card.reply
            ? '<button type="button" class="mc-comment-btn" data-act="reply"><i class="far fa-comment" aria-hidden="true"></i>评论</button>'
            : '';

        return `
            <article class="mc-card" data-mc-id="${escapeHtml(card.id)}" tabindex="0" aria-keyshortcuts="Enter Space">
                <div class="mc-card-header">
                    ${cardAvatar(identity)}
                    <div class="mc-byline">
                        <span class="mc-author-name">${escapeHtml(identity.name)}</span>
                        <span class="mc-time">${formatTime(card.createdAt)}</span>
                    </div>
                    ${card.favorited ? '<i class="fas fa-star mc-favorite" aria-label="已收藏"></i>' : ''}
                </div>
                <div class="mc-text">${escapeHtml(card.text)}</div>
                ${comment}
                ${replies.length ? `<div class="mc-replies">${replies.join('')}</div>` : ''}
            </article>
        `;
    }

    function escapeHtml(s) {
        if (s == null) return '';
        return String(s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // ─── 操作 ────────────────────────────────────────
    function showCardMenu(card) {
        if (document.querySelector('.mc-card-menu[open]')) return;
        const dialog = document.createElement('dialog');
        dialog.className = 'mc-card-menu';
        dialog.setAttribute('aria-label', '留言操作');
        const items = [
            [card.favorited ? '取消收藏' : '收藏', () => _toggleFav(card)],
            ['编辑正文', () => _editCardText(card)]
        ];
        if (card.author === 'me' ? isReplyVisible(card) : card.reply) {
            items.push(['编辑回复', () => _editReplyText(card)]);
        }
        items.push(['删除', () => _deleteCard(card)], ['取消', null]);
        for (const [label, action] of items) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.addEventListener('click', () => {
                dialog.close();
                if (getCards().includes(card)) action?.();
            });
            dialog.appendChild(button);
        }
        dialog.lastElementChild.autofocus = true;
        dialog.addEventListener('close', () => dialog.remove(), {once: true});
        dialog.addEventListener('click', event => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right ||
                event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
        });
        document.body.appendChild(dialog);
        dialog.showModal();
    }

    function _toggleFav(card) {
        if (!card.favorited) {
            const favCount = getCards().filter(c => c.favorited).length;
            if (favCount >= MAX_FAVORITE) {
                if (typeof showNotification === 'function')
                    showNotification('收藏满了，先取消一张', 'warning');
                return;
            }
            card.favorited = true;
        } else {
            card.favorited = false;
        }
        save();
        render();
    }

    function _deleteCard(card) {
        if (!confirm('确定删除这张留言吗？')) return;
        const list = getCards();
        const idx = list.findIndex(c => c.id === card.id);
        if (idx >= 0) list.splice(idx, 1);
        updateUnreadDot();
        save();
        render();
        if (typeof showNotification === 'function') showNotification('已删除', 'success');
    }

    function _editCardText(card) {
        _showEditModal({
            title: card.author === 'me' ? '编辑我的留言' : '编辑他的留言',
            value: card.text,
            multiline: true,
            onSave: (v) => {
                card.text = v;
                card.editedAt = Date.now();
                save();
                render();
            }
        });
    }

    function _editReplyText(card) {
        if (!card.reply) return;
        _showEditModal({
            title: card.author === 'me' ? '编辑他的回复' : '编辑我的回复',
            value: card.reply.text,
            multiline: true,
            onSave: (v) => {
                card.reply.text = v;
                card.reply.editedAt = Date.now();
                // 若因为延迟还没展示，编辑后立即展示
                if (card.reply.createdAt > Date.now()) {
                    card.reply.createdAt = card.reply.editedAt;
                    card.reply.read = true;
                }
                save();
                render();
            }
        });
    }

    function _replyToPartnerCard(card) {
        _showEditModal({
            title: '回复他的留言',
            value: '',
            multiline: true,
            placeholder: '说点什么…',
            onSave: (v) => {
                if (!v.trim()) return;
                card.reply = {
                    text: v.trim(),
                    createdAt: Date.now(),
                    editedAt: null
                };
                card.read = true; // 回复即已读
                updateUnreadDot();
                save();
                render();
            }
        });
    }

    // ─── 弹窗 ────────────────────────────────────────
    function _showEditModal({ title, value, multiline, placeholder, onSave }) {
        const overlay = document.createElement('div');
        overlay.className = 'mc-editor-overlay';
        overlay.innerHTML = `
            <div class="mc-editor-content">
                <div class="mc-editor-title">${escapeHtml(title)}</div>
                ${multiline
                    ? `<textarea class="mc-editor-input" placeholder="${escapeHtml(placeholder || '')}">${escapeHtml(value || '')}</textarea>`
                    : `<input class="mc-editor-input" type="text" value="${escapeHtml(value || '')}" placeholder="${escapeHtml(placeholder || '')}">`}
                <div class="mc-editor-btns">
                    <button class="modal-btn modal-btn-secondary" data-act="cancel">取消</button>
                    <button class="modal-btn modal-btn-primary" data-act="save">保存</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const input = overlay.querySelector('.mc-editor-input');
        const close = () => overlay.remove();
        const confirm = () => {
            const v = input.value;
            close();
            if (v != null && v.trim()) onSave(v);
        };

        overlay.querySelector('[data-act="cancel"]').onclick = close;
        overlay.querySelector('[data-act="save"]').onclick = confirm;
        overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
        setTimeout(() => input.focus(), 60);
        input.addEventListener('keydown', e => {
            if (e.key === 'Escape') close();
            if (e.key === 'Enter' && !multiline && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
                e.preventDefault(); confirm();
            }
        });
    }

    function markCardsRead(now) {
        _s().messageCardsLastReadAt = now;
        for (const card of getCards()) {
            if (card.author === 'partner') card.read = true;
        }
    }

    function updateUnreadDot() {
        const now = Date.now();
        const lastReadAt = _s().messageCardsLastReadAt ?? now;
        const isUnreadReply = reply => reply?.text && !reply.read
            && reply.createdAt > lastReadAt && reply.createdAt <= now;
        const unread = getCards().some(card => card.author === 'partner'
            ? card.read === false
            : card.author === 'me' && (isUnreadReply(card.reply) || card.otherReplies?.some(isUnreadReply)));
        const entry = document.getElementById('message-cards-function');
        if (entry) {
            entry.toggleAttribute('data-entry-unread', unread);
            if (unread) entry.setAttribute('aria-label', '留言卡，有新消息');
            else entry.removeAttribute('aria-label');
        }
        return unread;
    }

    // ─── 主界面 ──────────────────────────────────────
    function open() {
        processScheduledCards();
        _ensureModal();
        document.getElementById('mc-modal').style.display = 'flex';
        if (updateUnreadDot()) {
            markCardsRead(Date.now());
            updateUnreadDot();
            saveData().catch(error => console.error('留言卡未读状态保存失败:', error));
        }
        render();
    }

    function close() {
        const m = document.getElementById('mc-modal');
        if (m) m.style.display = 'none';
    }

    function refresh() {
        const changed = processScheduledCards();
        updateUnreadDot();
        if (document.getElementById('mc-modal')?.style.display !== 'flex') return;
        const profiles = cardProfiles();
        const profileChanged = profiles.length !== _lastProfiles.length || profiles.some((role, i) =>
            role.id !== _lastProfiles[i].id || role.name !== _lastProfiles[i].name || role.avatar !== _lastProfiles[i].avatar);
        const now = Date.now();
        const isNewlyVisible = reply => reply && reply.createdAt > _lastRenderAt && reply.createdAt <= now;
        if (changed || profileChanged || getCards().some(card => card.author === 'me'
            && (isNewlyVisible(card.reply) || card.otherReplies?.some(isNewlyVisible)))) {
            render();
        }
    }

    function _ensureModal() {
        if (document.getElementById('mc-modal')) return;
        const div = document.createElement('div');
        div.id = 'mc-modal';
        div.className = 'mc-modal';
        div.style.display = 'none';
        div.innerHTML = `
            <div class="mc-nav">
                <button class="mc-nav-btn" id="mc-close-btn" title="关闭">
                    <i class="fas fa-chevron-left"></i>
                </button>
                <div class="mc-nav-title">留言墙</div>
                <div style="width:32px;"></div>
            </div>
            <div class="mc-filter-bar">
                <button class="mc-filter-btn active" data-filter="all">全部</button>
                <button class="mc-filter-btn" data-filter="fav"><i class="fas fa-star" style="font-size:10px;margin-right:4px;"></i>只看收藏</button>
            </div>
            <div class="mc-body" id="mc-body"></div>
            <button class="mc-write-btn" id="mc-write-btn" title="写一张">
                <i class="fas fa-pen"></i>
            </button>
        `;
        document.body.appendChild(div);

        div.querySelector('#mc-close-btn').onclick = close;
        div.querySelectorAll('.mc-filter-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                _currentFilter = btn.dataset.filter;
                div.querySelectorAll('.mc-filter-btn').forEach(b => b.classList.toggle('active', b === btn));
                render();
            });
        });
        div.querySelector('#mc-write-btn').onclick = _openWriteModal;
    }

    function _openWriteModal() {
        const overlay = document.createElement('div');
        overlay.className = 'mc-editor-overlay';
        overlay.innerHTML = `
            <div class="mc-editor-content">
                <div class="mc-editor-title">写一张留言</div>
                <textarea class="mc-editor-input" placeholder="随便写点什么…" style="min-height:120px;"></textarea>
                <div class="mc-editor-btns">
                    <button class="modal-btn modal-btn-secondary" data-act="cancel">取消</button>
                    <button class="modal-btn modal-btn-primary" data-act="save">贴上</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        const ta = overlay.querySelector('.mc-editor-input');
        setTimeout(() => ta.focus(), 60);
        const closeOv = () => overlay.remove();
        overlay.querySelector('[data-act="cancel"]').onclick = closeOv;
        overlay.addEventListener('click', e => { if (e.target === overlay) closeOv(); });
        overlay.querySelector('[data-act="save"]').onclick = () => {
            const v = ta.value.trim();
            if (!v) { closeOv(); return; }
            closeOv();
            createMyCard(v);
            render();
            if (typeof showNotification === 'function') {
                showNotification('已贴上 ✦', 'success');
            }
        };
    }

    // ─── CSS 注入 ────────────────────────────────────
    function _injectStyles() {
        if (document.getElementById('mc-styles')) return;
        const s = document.createElement('style');
        s.id = 'mc-styles';
        s.textContent = `
            .mc-modal {
                position: fixed; inset: 0;
                background: var(--primary-bg);
                z-index: 5000;
                display: flex; flex-direction: column;
            }
            .mc-nav {
                display: flex; align-items: center; justify-content: space-between;
                padding: 12px 14px;
                border-bottom: 1px solid var(--border-color);
                background: var(--secondary-bg);
                flex-shrink: 0;
                padding-top: max(12px, env(safe-area-inset-top, 12px));
            }
            .mc-nav-title { font-size: 16px; font-weight: 600; color: var(--text-primary); }
            .mc-nav-btn {
                width: 36px; height: 36px; border-radius: 10px; border: none;
                background: transparent; color: var(--text-primary);
                cursor: pointer; display: flex; align-items: center; justify-content: center;
                font-size: 16px;
            }
            .mc-nav-btn:active { background: var(--border-color); }

            .mc-filter-bar {
                display: flex; gap: 8px; padding: 10px 16px;
                background: var(--secondary-bg);
                border-bottom: 1px solid var(--border-color);
                flex-shrink: 0;
            }
            .mc-filter-btn {
                padding: 6px 14px; border-radius: 16px; font-size: 12px;
                border: 1.5px solid var(--border-color); background: transparent;
                color: var(--text-secondary); cursor: pointer;
                font-family: var(--font-family);
                transition: all 0.15s;
                display: inline-flex; align-items: center;
            }
            .mc-filter-btn.active {
                background: var(--accent-color);
                color: #fff;
                border-color: var(--accent-color);
            }

            .mc-body {
                flex: 1; overflow-y: auto;
                padding: 14px 16px 90px;
                -webkit-overflow-scrolling: touch;
            }

            .mc-card {
                background: var(--secondary-bg);
                border: 1px solid var(--border-color);
                border-radius: 14px;
                padding: 12px 14px;
                margin-bottom: 10px;
                position: relative;
                transition: border-color 0.2s;
            }

            .mc-card-header { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
            .mc-avatar {
                width: 38px; height: 38px; border-radius: 50%; object-fit: cover;
                background: rgba(var(--accent-color-rgb), 0.12); flex-shrink: 0;
            }
            .mc-avatar-fallback { display: grid; place-items: center; color: var(--accent-color); font-weight: 600; }
            .mc-byline { display: grid; gap: 3px; flex: 1; min-width: 0; }
            .mc-author-name { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
            .mc-time { font-size: 11px; color: var(--text-secondary); }
            .mc-favorite { color: #d59b24; font-size: 12px; }

            .mc-text {
                font-size: 14px; line-height: 1.65; color: var(--text-primary);
                white-space: pre-wrap; word-break: break-word;
            }

            .mc-comment-btn {
                display: inline-flex; align-items: center; gap: 6px;
                min-height: 36px; margin-top: 4px; padding: 0;
                border: none; background: transparent; color: var(--accent-color);
                font: inherit; font-size: 13px; cursor: pointer;
            }
            .mc-replies {
                display: grid; gap: 10px;
                margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border-color);
            }
            .mc-reply { display: flex; align-items: flex-start; gap: 8px; }
            .mc-reply .mc-avatar { width: 26px; height: 26px; font-size: 11px; }
            .mc-reply-content { min-width: 0; flex: 1; }
            .mc-card:focus-visible { outline: 2px solid var(--accent-color); outline-offset: 2px; }
            .mc-reply-header { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 8px; margin-bottom: 2px; }
            .mc-reply-author { font-size: 12px; color: var(--text-primary); font-weight: 600; }
            .mc-reply-text {
                font-size: 13px; line-height: 1.6;
                color: var(--text-primary);
                white-space: pre-wrap; word-break: break-word;
            }

            .mc-empty {
                text-align: center; padding: 60px 20px;
                color: var(--text-secondary);
            }

            .mc-write-btn {
                position: absolute;
                bottom: max(20px, env(safe-area-inset-bottom, 20px));
                right: 20px;
                width: 56px; height: 56px; border-radius: 50%;
                background: var(--accent-color); color: #fff;
                border: none; cursor: pointer;
                display: flex; align-items: center; justify-content: center;
                font-size: 20px;
                box-shadow: 0 6px 20px rgba(var(--accent-color-rgb), 0.4);
                transition: transform 0.15s;
                z-index: 10;
            }
            .mc-write-btn:active { transform: scale(0.94); }

            .mc-editor-overlay {
                position: fixed; inset: 0; z-index: 6000;
                background: rgba(0,0,0,0.55);
                backdrop-filter: blur(8px);
                display: flex; align-items: center; justify-content: center;
                animation: mcFadeIn 0.18s ease;
            }
            @keyframes mcFadeIn { from { opacity: 0; } to { opacity: 1; } }
            .mc-editor-content {
                background: var(--secondary-bg);
                border-radius: 18px;
                padding: 20px;
                width: 88%; max-width: 420px;
                box-shadow: 0 24px 80px rgba(0,0,0,0.4);
                animation: mcPop 0.2s cubic-bezier(.34,1.56,.64,1);
            }
            @keyframes mcPop { from { transform: scale(0.93); opacity: 0; } to { transform: scale(1); opacity: 1; } }
            .mc-editor-title {
                font-size: 15px; font-weight: 700;
                color: var(--text-primary);
                margin-bottom: 14px;
            }
            .mc-editor-input {
                width: 100%; box-sizing: border-box;
                padding: 12px 14px;
                border: 1.5px solid var(--border-color);
                border-radius: 12px;
                background: var(--primary-bg);
                color: var(--text-primary);
                font-size: 14px;
                font-family: var(--font-family);
                outline: none;
                resize: vertical;
                min-height: 70px;
                line-height: 1.6;
                transition: border-color 0.18s;
            }
            .mc-editor-input:focus { border-color: var(--accent-color); }
            .mc-editor-btns {
                display: flex; gap: 10px;
                margin-top: 16px;
            }
            .mc-editor-btns .modal-btn { flex: 1; }
            .mc-card-menu {
                position: fixed; inset: 0; margin: auto; height: fit-content;
                box-sizing: border-box; width: min(300px, calc(100% - 44px));
                padding: 8px 14px; border: 1px solid var(--border-color); border-radius: 14px;
                background: var(--secondary-bg); color: var(--text-primary);
            }
            .mc-card-menu::backdrop { background: rgb(0 0 0 / .4); }
            .mc-card-menu button {
                display: block; width: 100%; min-height: 44px; padding: 8px 5px;
                border: 0; border-bottom: 1px solid var(--border-color); background: transparent;
                color: inherit; text-align: start; font: inherit; font-size: 14px; cursor: pointer;
            }
            .mc-card-menu button:last-child { border-bottom: 0; text-align: center; color: var(--text-secondary); }
        `;
        document.head.appendChild(s);
    }

    // ─── 暴露 API ────────────────────────────────────
    window.MessageCards = {
        init: init,
        open: open,
        close: close,
        render: render,
        createMyCard: createMyCard,
        generateScheduleNote: generateScheduleNote,
        processScheduledCards: processScheduledCards,
        scheduledPostTimes: () => (_s().messageCardsWeeklyPlan?.pending || []).concat(
            getCards().filter(card => card.author === 'partner').map(card => card.createdAt)),
        // 用于备份引擎引用
        _getCards: getCards
    };

    // 等应用读取角色和本地存档后再开始排期。
    function init() {
        if (_initialized) return;
        _initialized = true;
        _injectStyles();
        refresh();
        setInterval(refresh, 20000);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) refresh();
        });
        window.addEventListener('pageshow', event => {
            if (event.persisted) refresh();
        });
    }

})();
