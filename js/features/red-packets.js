(() => {
    'use strict';

    const lifetime = 24 * 60 * 60 * 1000;
    const maxCents = 60_000;
    const specialAmounts = [6666, 8888, 5200, 52000, 52100, 13140];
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
    let selectedSticker = '';
    const randomDelay = () => 10_000 + Math.floor(Math.random() * 590_001);
    const money = cents => (cents / 100).toFixed(2);
    const giftFrequency = () => Math.min(100, Math.max(0, Number(settings.giftFrequency ?? 4) || 0));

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

    function place(thread, entry) {
        const timestamp = Date.parse(entry.timestamp);
        const index = thread.entries.findLastIndex(item => new Date(item.timestamp).getTime() <= timestamp);
        thread.entries.splice(index + 1, 0, entry);
        return entry;
    }

    function packetEntry(thread, fromUser, cents, note, sticker, now) {
        return {
            id: 'rp-' + makeId(), type: 'red-packet', sender: fromUser ? 'user' : thread.name,
            text: '[红包]', timestamp: new Date(now).toISOString(), status: fromUser ? 'sent' : 'received',
            redPacket: {
                fromUser, cents, note, sticker, state: 'pending', expiresAt: now + lifetime,
                claimAt: fromUser && Math.random() < .8 ? now + randomDelay() : null,
                returnAt: fromUser && Math.random() < .15 ? now + randomDelay() : null
            }
        };
    }

    function send(thread, fromUser, cents, note, sticker) {
        const now = Date.now();
        if (fromUser && window.ChatBlock.blocked(thread.id)) {
            insert(thread, {
                id: 'chat-block-rp-' + makeId(), type: 'chat-block-tip', sender: 'system',
                timestamp: new Date(now).toISOString(), text: window.ChatBlock.formatTip(thread.name)
            });
            return false;
        }
        insert(thread, packetEntry(thread, fromUser, cents, note, sticker, now));
        if (fromUser) playSound('send');
        reconcile();
        return true;
    }

    function reconcile() {
        clearTimeout(timer);
        const now = Date.now();
        let next = Infinity;
        for (const thread of threads()) {
            if (window.GameQuiet?.isPartner(thread.id)) {
                next = Math.min(next, Date.now() + 15_000);
                continue;
            }
            let changed = false;
            const added = [];
            const packets = thread.entries.filter(entry => entry.type === 'red-packet' && entry.redPacket);
            for (const entry of packets) {
                const packet = entry.redPacket;
                if (packet.returnAt != null) {
                    if (packet.returnAt <= now) {
                        const returned = rolePacket(thread, packet.returnAt);
                        packet.returnAt = null;
                        added.push(place(thread, returned));
                        packets.push(returned);
                        changed = true;
                    } else next = Math.min(next, packet.returnAt);
                }
                if (packet.state !== 'pending') continue;
                const autoClaim = packet.fromUser && packet.claimAt != null && packet.claimAt < packet.expiresAt;
                const due = autoClaim ? packet.claimAt : packet.expiresAt;
                if (due > now) {
                    next = Math.min(next, due);
                    continue;
                }
                if (autoClaim) added.push(claim(thread, entry, due));
                else {
                    packet.state = 'expired';
                    packet.completedAt = due;
                }
                changed = true;
            }
            if (!changed) continue;
            conversations().commitTransferChanges(thread.id, added, false);
            if (activePacket?.threadId === thread.id) renderDetail();
        }
        if (Number.isFinite(next)) timer = setTimeout(reconcile, Math.max(1, next - Date.now()));
    }

    function rolePacket(thread, at) {
        const cents = Math.random() < .35 ? specialAmounts[Math.floor(Math.random() * specialAmounts.length)]
            : 1 + Math.floor(Math.random() * maxCents);
        const stickers = window.StickerAssets?.available(thread.id) || [];
        const sticker = stickers.length && Math.random() < .2 ? stickers[Math.floor(Math.random() * stickers.length)] : '';
        return packetEntry(thread, false, cents, greeting, sticker, at);
    }

    function sendFromRole(id = activeId()) {
        const thread = lookup(id);
        if (!thread) return false;
        insert(thread, rolePacket(thread, Date.now()));
        reconcile();
        return true;
    }

    function maybeFromRole(id) {
        if (!id || settings.giftAutoEnabled === false || Math.random() >= giftFrequency() / 100) return;
        if (Math.random() < .5) window.ChatTransfers.sendFromRole(id);
        else sendFromRole(id);
    }

    function claim(thread, entry, at) {
        const packet = entry.redPacket;
        packet.state = 'claimed';
        packet.completedAt = at;
        const text = packet.fromUser ? '🧧 ' + thread.name + '领取了你的' : '🧧 你领取了' + thread.name + '的';
        return place(thread, {
            id: entry.id + ':claim', type: 'red-packet-claim', sender: 'system', packetId: entry.id,
            timestamp: new Date(at).toISOString(), text: text + '红包', noticeLead: text
        });
    }

    function renderNotice(entry, threadId, text) {
        const lead = text?.endsWith('红包') ? text.slice(0, -2) : entry.noticeLead;
        const notice = element('span', 'rp-notice', lead);
        const jump = element('button', 'transfer-link', '红包');
        jump.type = 'button';
        jump.onclick = event => {
            event.stopPropagation();
            if (!conversations().revealTransfer(threadId, entry.packetId)) showNotification('原红包已删除', 'info');
        };
        notice.append(jump);
        return notice;
    }

    function envelope() {
        const icon = element('span', 'rp-envelope', '¥');
        icon.setAttribute('aria-hidden', 'true');
        return icon;
    }

    function stateText(packet, name) {
        if (packet.state === 'expired') return packet.fromUser ? '已退还' : '已过期';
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
        copy.append(element('strong', '', packet.note || greeting));
        if (packet.state !== 'pending') copy.append(element('small', '', stateText(packet, name)));
        card.append(envelope(), copy);
        bindGiftCard(card, () => {
            reconcile();
            activePacket = {threadId, id: entry.id};
            renderDetail();
            $('rp-detail').showModal();
        });
        return card;
    }

    function renderDetail() {
        const thread = lookup(activePacket?.threadId);
        const entry = thread?.entries.find(item => item.id === activePacket.id && item.type === 'red-packet');
        if (!entry) return;
        const packet = entry.redPacket;
        const body = $('rp-detail-body');
        const mine = {name: settings.myName || '我', avatar: settings.myAvatar};
        const sender = packet.fromUser ? mine : thread;
        const status = stateText(packet, thread.name);
        const senderLine = element('p', 'rp-sender', sender.name + '发出的红包');
        senderLine.prepend(avatar(sender));
        const dialog = $('rp-detail');
        const envelopeView = !packet.fromUser && packet.state !== 'claimed';
        dialog.dataset.layout = envelopeView ? 'envelope' : 'detail';
        dialog.dataset.state = packet.state;
        const content = element('section', 'rp-packet-content');
        content.append(senderLine);
        if (packet.note || envelopeView) content.append(element('p', 'rp-note', packet.note || greeting));
        if (packet.sticker && !envelopeView) content.append(stickerImage(packet.sticker));
        if (!packet.fromUser && packet.state === 'claimed') content.append(element('strong', 'rp-result', money(packet.cents)));
        body.replaceChildren(content);
        if (packet.state === 'pending' && !packet.fromUser) {
            const open = element('button', 'rp-primary rp-open', '開');
            open.type = 'button';
            open.setAttribute('aria-label', '领取红包');
            open.onclick = () => {
                reconcile();
                const now = Date.now();
                if (packet.state !== 'pending' || now >= packet.expiresAt || !thread.entries.includes(entry)) return;
                conversations().commitTransferChanges(thread.id, [claim(thread, entry, now)], false);
                renderDetail();
                $('rp-detail-title').focus();
                reconcile();
            };
            body.append(open);
        } else if (packet.fromUser) {
            const suffix = packet.state === 'pending' ? '，等待对方领取' : packet.state === 'expired' ? '，已退回' : '';
            const records = element('section', 'rp-records');
            records.append(element('p', 'rp-status rp-total', '1个红包共' + money(packet.cents) + '元' + suffix));
            if (packet.state === 'claimed') {
                const receiver = element('div', 'rp-receiver');
                const name = element('div', 'rp-receiver-name', thread.name);
                const time = new Date(packet.completedAt);
                const dateText = time.toLocaleDateString('zh-CN', {month: 'long', day: 'numeric'});
                const clockText = time.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit', hour12: false});
                name.append(element('time', 'rp-time', dateText + ' ' + clockText));
                receiver.append(avatar(thread), name, element('strong', '', money(packet.cents) + '元'));
                records.append(receiver);
            }
            body.append(records);
        } else if (envelopeView) {
            content.append(element('p', 'rp-status', status));
        }
    }

    function avatar(person) {
        if (!person.avatar) return element('span', 'rp-avatar rp-avatar-default', Array.from(person.name)[0]);
        const image = element('img', 'rp-avatar');
        image.src = person.avatar;
        image.alt = '';
        return image;
    }

    function stickerImage(src) {
        const image = element('img', 'rp-sticker');
        image.src = src;
        image.alt = '红包表情包';
        return image;
    }

    function syncSettings() {
        const on = settings.giftAutoEnabled !== false;
        const toggle = $('rp-auto-toggle');
        toggle.classList.toggle('active', on);
        toggle.setAttribute('aria-checked', String(on));
        $('rp-frequency').disabled = !on;
        $('rp-frequency').value = giftFrequency();
        $('rp-frequency-value').textContent = giftFrequency() + '%';
    }

    function init() {
        const form = $('rp-compose-form');
        const amount = $('rp-amount');
        const note = $('rp-note');
        const submit = $('rp-send');
        const parse = () => {
            const cents = window.ChatTransfers.amountInCents(amount.value);
            return cents !== null && cents <= maxCents ? cents : null;
        };
        const stickerPanel = $('rp-stickers');
        const pickSticker = $('rp-pick-sticker');
        function selectSticker(src) {
            selectedSticker = src;
            const preview = $('rp-sticker-preview');
            if (src) preview.src = src;
            else preview.removeAttribute('src');
            preview.hidden = !src;
            $('rp-remove-sticker').hidden = !src;
            stickerPanel.hidden = true;
            pickSticker.setAttribute('aria-expanded', 'false');
        }
        pickSticker.onclick = () => {
            stickerPanel.hidden = !stickerPanel.hidden;
            pickSticker.setAttribute('aria-expanded', String(!stickerPanel.hidden));
            if (stickerPanel.hidden) return;
            const stickers = (window.myStickerLibrary || []).filter(src => typeof src === 'string');
            stickerPanel.replaceChildren();
            if (!stickers.length) stickerPanel.append(element('p', '', '表情包库还没有图片'));
            stickers.forEach((src, index) => {
                const choice = element('button', 'rp-sticker-choice');
                choice.type = 'button';
                choice.setAttribute('aria-label', '选择第 ' + (index + 1) + ' 张表情包');
                const image = stickerImage(src);
                image.loading = 'lazy';
                choice.append(image);
                choice.onclick = () => {selectSticker(src); pickSticker.focus();};
                stickerPanel.append(choice);
            });
        };
        $('rp-remove-sticker').onclick = () => {selectSticker(''); pickSticker.focus();};
        $('chat-red-packet-btn').onclick = () => {
            const thread = lookup(activeId());
            if (!thread) return;
            composeId = thread.id;
            form.reset();
            selectSticker('');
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
            send(thread, true, cents, note.value.trim(), selectedSticker);
        };
        document.querySelectorAll('[data-rp-close]').forEach(close => {
            close.onclick = () => close.closest('dialog').close();
        });
        $('rp-detail').addEventListener('close', () => { activePacket = null; });
        $('rp-auto-toggle').onclick = () => {
            settings.giftAutoEnabled = settings.giftAutoEnabled === false;
            syncSettings();
            throttledSaveData();
        };
        $('rp-frequency').oninput = event => {
            settings.giftFrequency = Number(event.target.value);
            syncSettings();
            throttledSaveData();
        };
        syncSettings();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reconcile(); });
        window.addEventListener('pageshow', reconcile);
        reconcile();
    }

    window.ChatRedPackets = {init, renderMessage, renderNotice, maybeFromRole, sendFromRole, syncSettings};
})();
