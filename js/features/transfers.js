(() => {
    'use strict';

    const minute = 60_000;
    const hour = 60 * minute;
    const lifetime = 24 * hour;
    const reminderGap = 10 * minute;
    const specialAmounts = [888, 666, 521, 520, 1314, 13140, 5200, 5210, 9999, 999].map(amount => amount * 100);
    const specialNotes = [
        '没有你的世界就是寸步难行啊', 'Only of 1 u。', '宝见，受你一靠子，幺幺哒~', '我爱你',
        '你收到了一个萌萌的我', '小小的世界灰蒙蒙 你的出现亮晶晶', '好想你'
    ];
    const iconPaths = {
        pending: 'M12 6.5V12l3.4 3.4',
        transfer: 'M7 9.5h10m-3-3 3 3-3 3M17 14.5H7m3-3-3 3 3 3',
        accepted: 'm7 12.2 3.2 3.3 6.8-6.7',
        returned: 'm9.6 7.8-3.2 3.1 3.2 3.1m-3.2-3.1h7.7a3.1 3.1 0 0 1 0 6.2h-1.5',
        expired: 'M12 7v6m0 3.5v.1'
    };
    const dateFormat = new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
        second: '2-digit', hourCycle: 'h23'
    });
    const $ = id => document.getElementById(id);
    const conversations = () => window.XavierConversations;
    const threads = () => conversations()?.transferThreads() || [];
    const threadFor = id => threads().find(thread => thread.id === id);
    const activeThread = () => threadFor(conversations()?.openConversationId() ?? conversations()?.primaryId());
    const timeOf = entry => new Date(entry.timestamp).getTime();
    const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
    const transferId = now => 'transfer-' + (globalThis.crypto?.randomUUID?.() || now + '-' + Math.random());
    let wakeTimer;
    let draft;
    let detail;
    let saveNote;
    let initialized = false;

    function node(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    function button(text, className, action) {
        const element = node('button', className, text);
        element.type = 'button';
        element.addEventListener('click', action);
        return element;
    }

    function glyph(className, text) {
        const icon = node('span', className, text);
        icon.setAttribute('aria-hidden', 'true');
        return icon;
    }

    function statusIcon(className, kind) {
        const ns = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(ns, 'svg');
        const ring = document.createElementNS(ns, 'circle');
        const stroke = document.createElementNS(ns, 'path');
        icon.setAttribute('class', className);
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('fill', 'none');
        icon.setAttribute('stroke', 'currentColor');
        icon.setAttribute('stroke-width', '1.45');
        icon.setAttribute('stroke-linecap', 'round');
        icon.setAttribute('stroke-linejoin', 'round');
        ring.setAttribute('cx', '12');
        ring.setAttribute('cy', '12');
        ring.setAttribute('r', '10.5');
        stroke.setAttribute('d', iconPaths[kind]);
        icon.append(ring, stroke);
        return icon;
    }

    function amountInCents(value) {
        const normalized = value.trim().replace(',', '.');
        if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(normalized)) return null;
        const [yuan, cents = ''] = normalized.split('.');
        const result = Number(yuan) * 100 + Number(cents.padEnd(2, '0'));
        return Number.isSafeInteger(result) && result > 0 ? result : null;
    }

    function amountText(cents) {
        const fraction = cents % 100;
        return '¥' + Math.floor(cents / 100) + (fraction ? '.' + String(fraction).padStart(2, '0') : '');
    }

    function planOutgoing(now) {
        if (Math.random() < 0.3) return {kind: 'accepted', at: now + randomInt(30_000, lifetime - 1)};
        if (Math.random() < 0.1) return null;
        const quick = Math.random() < 0.12;
        return {kind: 'returned', at: now + (quick ? randomInt(15_000, 2 * minute) : randomInt(2 * minute + 1, lifetime - 1))};
    }

    function planIncomingReminders(now) {
        const count = randomInt(2, 5);
        const windowSize = Math.floor((lifetime - reminderGap) / count);
        const result = Array.from({length: count}, (_, index) => ({
            kind: 'role',
            at: now + reminderGap + index * windowSize + randomInt(0, windowSize - reminderGap)
        }));
        result.push({kind: 'system', at: now + 12 * hour}, {kind: 'ending', at: now + 22 * hour});
        return result.sort((a, b) => a.at - b.at);
    }

    function createTransfer(thread, fromUser, cents, note, now = Date.now()) {
        const id = transferId(now);
        return {
            id, sender: fromUser ? 'user' : thread.name, type: 'transfer', timestamp: new Date(now).toISOString(),
            status: fromUser ? 'sent' : 'received',
            text: '[转账] ' + amountText(cents),
            transfer: {
                cents, note, state: 'pending', fromUser, createdAt: now, expiresAt: now + lifetime,
                plan: fromUser ? planOutgoing(now) : null,
                reminders: fromUser ? [] : planIncomingReminders(now)
            }
        };
    }

    function insert(thread, entry) {
        const at = timeOf(entry);
        const lastEarlier = thread.entries.findLastIndex(message => timeOf(message) <= at);
        thread.entries.splice(lastEarlier + 1, 0, entry);
        return entry;
    }

    function eventEntry(original, type, at, sender, text, suffix) {
        return {
            id: original.id + ':' + suffix, type, sender, text,
            timestamp: new Date(at).toISOString(), transferId: original.id,
            ...(sender === 'user' ? {status: 'sent'} : {}),
            ...(type === 'transfer-receipt' ? {transferSnapshot: {...original.transfer, reminders: []}} : {})
        };
    }

    function complete(thread, original, state, at) {
        const transfer = original.transfer;
        transfer.state = state;
        transfer.completedAt = at;
        transfer.plan = null;
        transfer.reminders = [];
        if (state === 'expired') {
            const text = transfer.fromUser
                ? thread.name + '24小时内未接收你的‘转账’，已退回'
                : '你有一笔转账24小时内未接收，已过期';
            return insert(thread, eventEntry(original, 'transfer-notice', at, 'system', text, 'expired'));
        }
        const sender = transfer.fromUser ? thread.name : 'user';
        const text = (state === 'accepted' ? '[已收款] ' : '[已退还] ') + amountText(transfer.cents);
        return insert(thread, eventEntry(original, 'transfer-receipt', at, sender, text, state));
    }

    function processTransfer(thread, original, now, added) {
        const transfer = original.transfer;
        const ending = transfer.plan?.at < transfer.expiresAt ? transfer.plan :
            {kind: 'expired', at: transfer.expiresAt};
        while (transfer.reminders.length && transfer.reminders[0].at <= now && transfer.reminders[0].at < ending.at) {
            const {kind, at} = transfer.reminders.shift();
            const text = '你有一笔待接收的转账' + (kind === 'ending' ? '，将于 2 小时后过期' : '');
            added.push(insert(thread, eventEntry(original, kind === 'role' ? 'transfer-reminder' : 'transfer-notice',
                at, kind === 'role' ? thread.name : 'system', text, kind + ':' + at)));
        }
        if (ending.at <= now) {
            added.push(complete(thread, original, ending.kind, ending.at));
            return Infinity;
        }
        return Math.min(ending.at, transfer.reminders[0]?.at ?? Infinity);
    }

    function commit(thread, added = [], reveal = false) {
        conversations().commitTransferChanges(thread.id, added, reveal);
    }

    function tick(now = Date.now()) {
        clearTimeout(wakeTimer);
        let next = Infinity;
        for (const thread of threads()) {
            if (window.GameQuiet?.isPartner(thread.id)) {
                next = Math.min(next, Date.now() + 15_000);
                continue;
            }
            const pending = thread.entries.filter(entry => entry.type === 'transfer' && entry.transfer?.state === 'pending');
            const added = [];
            for (const original of pending) next = Math.min(next, processTransfer(thread, original, now, added));
            if (added.length) {
                added.sort((a, b) => timeOf(a) - timeOf(b));
                commit(thread, added);
                if (detail?.threadId === thread.id && $('transfer-detail').open) drawDetail();
            }
        }
        if (Number.isFinite(next)) wakeTimer = setTimeout(tick, Math.max(1, next - Date.now()));
    }

    function roleNote(isSpecial) {
        if (Math.random() >= 0.65) return '';
        if (isSpecial && Math.random() < 0.25) return specialNotes[randomInt(0, specialNotes.length - 1)];
        let disabled = [];
        try { disabled = JSON.parse(localStorage.getItem('disabledReplyItems') || '[]'); } catch {}
        const excluded = new Set(Array.isArray(disabled) ? disabled : []);
        for (const group of window.customReplyGroups || []) {
            if (group.disabled && Array.isArray(group.items)) group.items.forEach(card => excluded.add(card));
        }
        const pool = [...new Set(customReplies.filter(card => typeof card === 'string' && card.trim() && !excluded.has(card)))];
        const picks = [];
        const count = Math.min(pool.length, randomInt(1, 2));
        for (let index = 0; index < count; index++) picks.push(pool.splice(randomInt(0, pool.length - 1), 1)[0].trim());
        return picks.join(' ');
    }

    function sendFromRole(id = activeThread()?.id) {
        const thread = threadFor(id);
        if (!thread) return false;
        const isSpecial = Math.random() < 0.35;
        let cents = specialAmounts[randomInt(0, specialAmounts.length - 1)];
        if (!isSpecial) {
            do { cents = randomInt(100, 2_000_000); } while (specialAmounts.includes(cents));
        }
        const original = insert(thread, createTransfer(thread, false, cents, roleNote(isSpecial)));
        commit(thread, [original]);
        tick();
        return true;
    }


    function findOriginal(thread, id) {
        return thread?.entries.find(entry => entry.id === id && entry.type === 'transfer');
    }

    function jumpToOriginal(threadId, id) {
        const thread = threadFor(threadId);
        if (!findOriginal(thread, id) || !conversations().revealTransfer(threadId, id)) {
            showNotification('原转账已删除', 'info');
        }
    }

    function renderReminder(entry, threadId, text = entry.text) {
        const box = node('span', 'transfer-reminder-line');
        const index = text.indexOf('转账');
        box.append(document.createTextNode(text.slice(0, index)));
        const link = button('转账', 'transfer-link', event => {
            event.stopPropagation();
            jumpToOriginal(threadId, entry.transferId);
        });
        box.append(link, document.createTextNode(text.slice(index + 2)));
        return box;
    }

    function cardStatus(transfer, receipt) {
        if (transfer.state === 'expired') return '已过期';
        if (transfer.state === 'accepted') return receipt ? '已收款' : '已被接收';
        if (transfer.state === 'returned') return receipt ? '已退还' : '已被退还';
        return transfer.note || (transfer.fromUser ? '你发起了一笔转账' : '向你发起了一笔转账');
    }

    function renderMessage(entry, threadId, noticeText) {
        if (entry.type === 'transfer-notice' || entry.type === 'transfer-reminder') return renderReminder(entry, threadId, noticeText);
        if (entry.type !== 'transfer' && entry.type !== 'transfer-receipt') return null;
        const thread = threadFor(threadId);
        const receipt = entry.type === 'transfer-receipt';
        const original = receipt ? findOriginal(thread, entry.transferId) : entry;
        const transfer = original?.transfer || entry.transferSnapshot;
        if (!transfer || !Object.hasOwn(iconPaths, transfer.state)) return null;
        const card = node('button', 'transfer-card');
        card.type = 'button';
        bindGiftCard(card, () => {
            openDetail(threadId, original, transfer, entry);
        });
        card.dataset.state = transfer.state;
        card.append(statusIcon('transfer-card-icon', transfer.state === 'pending' ? 'transfer' : transfer.state));
        const copy = node('span', 'transfer-card-copy');
        copy.append(node('strong', '', amountText(transfer.cents)), node('span', '', cardStatus(transfer, receipt)));
        const tag = transfer.state === 'expired'
            ? '向' + (transfer.fromUser ? thread?.name || '对方' : settings.myName || '你') + '转账'
            : '转账';
        card.append(copy, node('small', 'transfer-card-tag', tag));
        return card;
    }

    function detailTitle(transfer, roleName) {
        if (transfer.state === 'expired') return '过期未收款，已退还';
        if (transfer.state === 'accepted') return (transfer.fromUser ? roleName : '你') + '已收款';
        if (transfer.state === 'returned') return (transfer.fromUser ? roleName : '你') + '已退还';
        return '待' + (transfer.fromUser ? roleName : '你') + '收款';
    }

    function editNote(value, apply) {
        const dialog = $('transfer-note-dialog');
        dialog.returnValue = '';
        $('transfer-note-input').value = value;
        saveNote = apply;
        dialog.showModal();
    }

    function drawDetail() {
        const {threadId, original, transfer, entry} = detail;
        const thread = threadFor(threadId);
        if (!thread) return;
        const live = original && findOriginal(thread, original.id) === original;
        const body = $('transfer-detail-body');
        const summary = node('div', 'transfer-summary');
        summary.dataset.state = transfer.state;
        summary.append(statusIcon('transfer-status-icon', transfer.state),
            node('h3', '', detailTitle(transfer, thread.name)), node('strong', '', amountText(transfer.cents)));
        const fields = node('dl', 'transfer-detail-fields');
        const field = (label, content) => {
            const value = node('dd');
            value.append(content);
            fields.append(node('dt', '', label), value);
        };
        if (transfer.note || live) {
            const note = node('span', 'transfer-detail-note', transfer.note || '未填写');
            if (live) note.append(button('修改', 'transfer-link', () => editNote(transfer.note, text => {
                if (findOriginal(thread, original.id) !== original) return;
                transfer.note = text;
                commit(thread);
                if ($('transfer-detail').open) drawDetail();
            })));
            field('转账说明', note);
        }
        field('转账时间', dateFormat.format(transfer.createdAt ?? timeOf(original || entry)));
        if (transfer.completedAt) field(transfer.state === 'accepted' ? '收款时间' : '退款时间', dateFormat.format(transfer.completedAt));
        const actions = node('div', 'transfer-detail-actions');
        if (transfer.state === 'pending' && live) {
            if (transfer.fromUser) {
                actions.append(node('p', '', '24 小时内未收款将自动退还。'),
                    button('提醒对方收款', 'transfer-link', () => remind(thread, original)));
            } else {
                actions.classList.add('transfer-receive-actions');
                const help = node('p', '', '1天内未确认，将退还给对方。');
                help.append(button('退还', 'transfer-link transfer-return-link', () => confirmReturn(thread, original)));
                actions.append(button('收款', 'modal-btn modal-btn-primary transfer-collect-btn', () => settle(thread, original, 'accepted')),
                    help);
            }
        }
        body.replaceChildren(summary, fields, actions);
    }

    function openDetail(threadId, original, transfer, entry) {
        tick();
        detail = {threadId, original, transfer, entry};
        drawDetail();
        const dialog = $('transfer-detail');
        if (!dialog.open) dialog.showModal();
    }

    function confirmReturn(thread, original) {
        const dialog = $('transfer-return-dialog');
        dialog.returnValue = '';
        dialog.addEventListener('close', () => {
            if (dialog.returnValue === 'return' && $('transfer-detail').open && detail?.original === original) {
                settle(thread, original, 'returned');
            }
        }, {once: true});
        dialog.showModal();
    }

    function settle(thread, original, state) {
        const now = Date.now();
        tick(now);
        if (findOriginal(thread, original.id) !== original || original.transfer.state !== 'pending') return;
        commit(thread, [complete(thread, original, state, now)], true);
        drawDetail();
        tick();
    }

    function remind(thread, original) {
        const now = Date.now();
        tick(now);
        const transfer = original.transfer;
        if (findOriginal(thread, original.id) !== original || transfer.state !== 'pending') return;
        if (now - (transfer.lastReminderAt ?? timeOf(original)) < reminderGap) {
            $('transfer-reminder-dialog').showModal();
            return;
        }
        transfer.lastReminderAt = now;
        if (Math.random() < 0.7) {
            const remaining = transfer.expiresAt - now - 1;
            const at = now + Math.min(remaining, randomInt(1_000, 5 * minute));
            if (transfer.plan?.kind !== 'accepted' || transfer.plan.at > at) transfer.plan = {kind: 'accepted', at};
        }
        $('transfer-detail').close();
        const event = insert(thread, eventEntry(original, 'transfer-reminder', now, 'user',
            '你有一笔待接收的转账', 'manual:' + now));
        commit(thread, [event], true);
        tick();
    }

    function setDraftNote(text) {
        draft.note = text;
        const note = $('transfer-compose-note');
        note.textContent = text;
        note.hidden = !text;
        $('transfer-compose-edit').textContent = text ? '修改' : '添加转账说明';
    }

    function openCompose() {
        const thread = activeThread();
        if (!thread) return;
        draft = {threadId: thread.id};
        $('transfer-recipient-name').textContent = '转账给 ' + thread.name;
        const avatar = $('transfer-recipient-avatar');
        if (thread.avatar) {
            const image = node('img');
            image.alt = '';
            image.src = thread.avatar;
            avatar.replaceChildren(image);
        } else avatar.replaceChildren(glyph('fas fa-user'));
        $('transfer-amount').value = '';
        $('transfer-send').disabled = true;
        setDraftNote('');
        $('transfer-compose').showModal();
    }

    function sendDraft(event) {
        event.preventDefault();
        const thread = activeThread();
        const cents = amountInCents($('transfer-amount').value);
        if (!thread || thread.id !== draft?.threadId || cents === null) return;
        $('transfer-compose').close();
        if (window.ChatBlock?.blocked(thread.id)) {
            const now = Date.now();
            const rejection = insert(thread, {
                id: 'chat-block-' + transferId(now), type: 'chat-block-tip', sender: 'system',
                text: window.ChatBlock.formatTip(thread.name), timestamp: new Date(now).toISOString()
            });
            commit(thread, [rejection], true);
            return;
        }
        const original = insert(thread, createTransfer(thread, true, cents, draft.note));
        commit(thread, [original], true);
        playSound('send');
        tick();
    }

    function init() {
        if (!initialized) {
            initialized = true;
            $('chat-transfer-btn').addEventListener('click', openCompose);
            for (const close of document.querySelectorAll('[data-transfer-close]')) {
                close.addEventListener('click', () => close.closest('dialog').close());
            }
            const amount = $('transfer-amount');
            const syncAmount = () => { $('transfer-send').disabled = amountInCents(amount.value) === null; };
            amount.addEventListener('input', () => {
                if (/^\d*[.,]\d{3,}$/.test(amount.value)) {
                    amount.value = amount.value.replace(/([.,]\d{2})\d+$/, '$1');
                }
                syncAmount();
            });
            document.querySelector('.transfer-keypad').addEventListener('click', event => {
                const key = event.target.closest('[data-transfer-key]')?.dataset.transferKey;
                if (!key) return;
                const value = key === 'delete' ? amount.value.slice(0, -1) : amount.value + key;
                if (/^\d*(?:\.\d{0,2})?$/.test(value)) amount.value = value;
                syncAmount();
            });
            $('transfer-compose-form').addEventListener('submit', sendDraft);
            $('transfer-compose-edit').addEventListener('click', () => editNote(draft.note, setDraftNote));
            $('transfer-note-dialog').addEventListener('close', event => {
                if (event.target.returnValue === 'save') saveNote?.($('transfer-note-input').value.trim());
                saveNote = null;
            });
            $('transfer-detail').addEventListener('close', () => { detail = null; });
            document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
            window.addEventListener('pageshow', () => tick());
        }
        tick();
    }

    window.ChatTransfers = {init, renderMessage, sendFromRole, amountInCents, amountText};
})();
