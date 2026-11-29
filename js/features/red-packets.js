(() => {
    'use strict';

    const lifetime = 24 * 60 * 60 * 1000;
    const greeting = '恭喜发财，大吉大利！';
    const $ = id => document.getElementById(id);
    const conversations = () => window.XavierConversations;
    const threads = () => conversations().transferThreads();
    const activeId = () => conversations().openConversationId() ?? conversations().primaryId();
    const lookup = id => threads().find(thread => thread.id === id);
    const makeId = () => globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
    let timer;
    let activePacket;
    let composeId;

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function insert(thread, entry) {
        thread.entries.push(entry);
        conversations().commitTransferChanges(thread.id, [entry], entry.sender === 'user');
    }

    function send(thread, fromUser, cents, note) {
        const now = Date.now();
        if (fromUser && window.ChatBlock.blocked(thread.id)) {
            insert(thread, {
                id: 'chat-block-rp-' + makeId(), type: 'chat-block-tip', sender: 'system',
                timestamp: new Date(now).toISOString(), text: window.ChatBlock.formatTip(thread.name)
            });
            return false;
        }
        insert(thread, {
            id: 'rp-' + makeId(), type: 'red-packet', sender: fromUser ? 'user' : thread.name,
            text: '[红包]', timestamp: new Date(now).toISOString(), status: fromUser ? 'sent' : 'received',
            redPacket: {
                fromUser, cents, note: note || greeting, state: 'pending',
                expiresAt: now + lifetime,
                claimAt: fromUser ? now + 10_000 + Math.floor(Math.random() * 35_001) : null
            }
        });
        if (fromUser) playSound('send');
        reconcile();
        return true;
    }

    function reconcile() {
        clearTimeout(timer);
        const now = Date.now();
        let next = Infinity;
        for (const thread of threads()) {
            let changed = false;
            for (const entry of thread.entries) {
                if (entry.type !== 'red-packet' || entry.redPacket?.state !== 'pending') continue;
                const packet = entry.redPacket;
                const autoClaim = packet.fromUser && packet.claimAt != null && packet.claimAt < packet.expiresAt;
                const due = autoClaim ? packet.claimAt : packet.expiresAt;
                if (due > now) {
                    next = Math.min(next, due);
                    continue;
                }
                packet.state = autoClaim ? 'claimed' : 'expired';
                packet.completedAt = due;
                changed = true;
            }
            if (!changed) continue;
            conversations().commitTransferChanges(thread.id, [], false);
            if (activePacket?.threadId === thread.id) renderDetail();
        }
        if (Number.isFinite(next)) timer = setTimeout(reconcile, Math.max(1, next - Date.now()));
    }

    function sendFromRole(id = activeId()) {
        const thread = lookup(id);
        return thread ? send(thread, false, 100 + Math.floor(Math.random() * 19_901), '') : false;
    }

    function maybeFromRole(id) {
        if (Math.random() >= .01) return;
        const thread = lookup(id);
        const since = Date.now() - lifetime;
        if (thread && !thread.entries.some(entry => entry.type === 'red-packet' && !entry.redPacket?.fromUser &&
            new Date(entry.timestamp).getTime() > since)) sendFromRole(id);
    }

    function envelope() {
        const icon = element('span', 'rp-envelope', '¥');
        icon.setAttribute('aria-hidden', 'true');
        return icon;
    }

    function stateText(packet, name) {
        if (packet.state === 'expired') return '已过期';
        if (packet.state === 'claimed') return packet.fromUser ? name + '已领取' : '你已领取';
        return packet.fromUser ? '待' + name + '领取' : '待领取';
    }

    function renderMessage(entry, threadId) {
        const packet = entry.redPacket;
        if (!packet) return null;
        const name = lookup(threadId)?.name || '对方';
        const card = element('button', 'rp-card');
        card.type = 'button';
        card.dataset.state = packet.state;
        const copy = element('span', 'rp-card-copy');
        copy.append(element('strong', '', packet.note), element('small', '', stateText(packet, name)));
        card.append(envelope(), copy);
        card.onclick = event => {
            event.stopPropagation();
            reconcile();
            activePacket = {threadId, id: entry.id};
            renderDetail();
            $('rp-detail').showModal();
        };
        return card;
    }

    function renderDetail() {
        const thread = lookup(activePacket?.threadId);
        const entry = thread?.entries.find(item => item.id === activePacket.id && item.type === 'red-packet');
        if (!entry) return;
        const packet = entry.redPacket;
        const body = $('rp-detail-body');
        const sender = packet.fromUser ? settings.myName || '我' : thread.name;
        const status = stateText(packet, thread.name);
        body.replaceChildren(envelope(), element('p', 'rp-sender', sender + '的红包'), element('p', 'rp-note', packet.note));
        if (packet.fromUser || packet.state === 'claimed') {
            body.append(element('strong', 'rp-result', window.ChatTransfers.amountText(packet.cents)));
        }
        if (packet.state === 'pending' && !packet.fromUser) {
            const open = element('button', 'rp-primary rp-open', '开');
            open.type = 'button';
            open.setAttribute('aria-label', '领取红包');
            open.onclick = () => {
                reconcile();
                const now = Date.now();
                if (packet.state !== 'pending' || now >= packet.expiresAt || !thread.entries.includes(entry)) return;
                packet.state = 'claimed';
                packet.completedAt = now;
                conversations().commitTransferChanges(thread.id, [], false);
                renderDetail();
                $('rp-detail-title').focus();
                reconcile();
            };
            body.append(open);
        } else {
            body.append(element('p', 'rp-status', status));
            if (packet.completedAt) body.append(element('time', 'rp-time', new Date(packet.completedAt).toLocaleString('zh-CN')));
        }
    }

    function init() {
        const form = $('rp-compose-form');
        const amount = $('rp-amount');
        const note = $('rp-note');
        const submit = $('rp-send');
        const parse = () => window.ChatTransfers.amountInCents(amount.value);
        $('chat-red-packet-btn').onclick = () => {
            const thread = lookup(activeId());
            if (!thread) return;
            composeId = thread.id;
            form.reset();
            submit.disabled = true;
            $('rp-recipient').textContent = '发给 ' + thread.name;
            $('rp-compose').showModal();
        };
        amount.oninput = () => {
            if (/^\d*[.,]\d{3,}$/.test(amount.value)) amount.value = amount.value.replace(/([.,]\d{2})\d+$/, '$1');
            submit.disabled = parse() === null;
        };
        form.onsubmit = event => {
            event.preventDefault();
            const cents = parse();
            const thread = lookup(composeId);
            if (!thread || activeId() !== composeId || cents === null || !$('rp-compose').open) return;
            $('rp-compose').close();
            send(thread, true, cents, note.value.trim());
        };
        document.querySelectorAll('[data-rp-close]').forEach(close => {
            close.onclick = () => close.closest('dialog').close();
        });
        $('rp-detail').addEventListener('close', () => { activePacket = null; });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reconcile(); });
        window.addEventListener('pageshow', reconcile);
        reconcile();
    }

    window.ChatRedPackets = {init, renderMessage, maybeFromRole, sendFromRole};
})();
