(() => {
    'use strict';

    const queue = [];
    const chatInvites = new Map();
    const activities = new Map();
    const lifetime = 5 * 60 * 1000;
    let current;
    let dialog;
    let expiryTimer;
    const enabled = () => typeof settings !== 'undefined' && settings.anytimeInvitesEnabled === true;
    const expired = item => Boolean(item.expiresAt && Date.now() >= item.expiresAt);
    const valid = item => !expired(item) && (!item.valid || item.valid());
    const viewingChat = id => window.HomeShell?.isViewingConversation?.(id) === true;
    const canPopUp = item => !window.GameQuiet?.active() && (enabled() || item.test) &&
        !viewingChat(item.conversationId || item.roleId);
    const roleProfile = id => window.XavierConversations?.profile(id);
    const flightLabel = text => text === '飞行棋 · 群聊局' ? '飞行棋' : text;
    const save = () => {
        if (typeof throttledSaveData === 'function') throttledSaveData();
        window.XavierConversations?.saveMusicInviteChanges?.();
    };

    function element(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function displayTitle(item, fallbackName) {
        if (item.result) return flightLabel(item.result.mode) + ' · ' + item.result.outcome;
        const gameEnding = item.titleSuffix || (item.icon === '♟'
            ? item.title?.match(/(：现在有空啦，一起玩| 想和你一起玩)$/u)?.[1] : null);
        if (!gameEnding) return item.title;
        const name = (item.roleId && window.XavierConversations?.profile(item.roleId)?.name) || fallbackName;
        return name ? name + gameEnding : item.title;
    }

    function createCard(item, actions, status, fallbackName) {
        const card = element('div', 'mi-card');
        const head = element('div', 'mi-head');
        const icon = element('span', 'mi-ico', item.icon || '♪');
        icon.setAttribute('aria-hidden', 'true');
        if ((item.activity || item.iconClass) && !item.song) {
            const glyph = item.text === '一起看' ? 'fa-film' :
                item.text?.startsWith('飞行棋') ? 'fa-plane' :
                item.text === '五子棋' ? 'fa-chess-board' :
                item.text === '箭头消除' ? 'fa-location-arrow' : 'fa-clone';
            icon.replaceChildren(element('i', 'fas ' + (item.iconClass || glyph)));
        }
        head.append(icon, element('span', 'mi-title', displayTitle(item, fallbackName)));
        card.append(head);
        if (item.text || item.image) {
            const track = element('div', 'mi-track');
            if (item.text) {
                if (item.song) track.append(element('span', 'mi-q', '《'));
                track.append(element('span', 'mi-track-name', item.text));
                if (item.song) track.append(element('span', 'mi-q', '》'));
            }
            if (item.image) {
                const image = element('img', '');
                image.src = item.image;
                image.alt = '头像预览';
                image.style.cssText = 'width:88px;height:88px;border-radius:50%;object-fit:cover';
                track.append(image);
            }
            card.append(track);
        }
        const accepted = (item.acceptedMembers || []).filter(member => member.at <= Date.now());
        const faces = accepted.length && ['waiting','ready','offered'].includes(item.phase)
            ? window.GroupStarGame?.acceptedFaces(accepted) : null;
        if (faces) card.append(faces);
        if (item.phase === 'waiting' && !faces) {
            const waiting = element('div', 'mi-pending');
            waiting.append(element('span', 'mi-pending-dot'),
                document.createTextNode('等待 ' + (item.group ? '群成员' : roleProfile(item.roleId)?.name || '对方') + ' 回应…'));
            card.append(waiting);
        } else if (status) card.append(element('div', 'mi-state-tag', status));
        else if (actions.length) {
            const row = element('div', 'mi-btns');
            for (const action of actions) {
                const button = element('button', 'mi-btn' + (action.primary ? ' mi-primary' : ''), action.label);
                button.type = 'button';
                button.onclick = event => { event.stopPropagation(); action.run?.(); };
                row.append(button);
            }
            card.append(row);
        }
        return card;
    }

    function makeDialog() {
        const node = element('dialog', 'anytime-invite-dialog');
        node.setAttribute('aria-label', '互动邀请');
        node.addEventListener('cancel', event => {
            event.preventDefault();
            finish();
        });
        document.body.append(node);
        return node;
    }

    function run(action) {
        if (typeof action !== 'function') return;
        try { Promise.resolve(action()).catch(error => console.warn('邀请处理失败', error)); }
        catch (error) { console.warn('邀请处理失败', error); }
    }

    function finish(action) {
        current = null;
        clearTimeout(expiryTimer);
        if (dialog?.open) dialog.close();
        run(action);
        queueMicrotask(pump);
    }

    function pump() {
        if (current || document.hidden || document.querySelector('dialog[open]')) return;
        while (queue.length && (!valid(queue[0]) || !canPopUp(queue[0]))) {
            const skipped = queue.shift();
            if (!valid(skipped)) run(expired(skipped) ? skipped.expire || skipped.dismiss : skipped.dismiss);
        }
        if (!queue.length) return;
        current = queue.shift();
        if (!dialog) dialog = makeDialog();
        const item = current;
        const buttons = (item.actions || [{label:'知道了', primary:true}]).map(action => ({
            ...action, run: () => finish(valid(item) ? action.run : expired(item) ? item.expire || item.dismiss : item.dismiss)
        }));
        const card = createCard(item, buttons);
        dialog.replaceChildren(card);
        dialog.showModal();
        if (item.expiresAt) expiryTimer = setTimeout(() => finish(item.expire || item.dismiss), Math.max(0, item.expiresAt - Date.now()));
    }

    function enqueue(item) {
        if (!canPopUp(item)) return false;
        queue.push(item);
        pump();
        return true;
    }

    function publish(item) {
        if (window.GameQuiet?.isPartner(item.roleId)) return;
        const id = 'activity-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        const metadata = {id, title:item.title, titleSuffix:item.titleSuffix, roleId:item.roleId,
            text:item.text, icon:item.icon, expiresAt:item.expiresAt, expiredLabel:item.expiredLabel};
        let timer;
        function resolve(status, action) {
            if (!chatInvites.delete(id)) return;
            clearTimeout(timer);
            metadata.status = status;
            for (const card of document.querySelectorAll('[data-activity-invite="' + id + '"]')) {
                card.replaceWith(renderChatCard({activityInvite:metadata}));
            }
            if (typeof throttledSaveData === 'function') throttledSaveData();
            window.XavierConversations?.saveMusicInviteChanges?.();
            run(action);
        }
        const dismiss = () => resolve('邀请已结束', item.dismiss);
        const expire = () => resolve(item.expiredLabel || '邀请已结束', item.dismiss);
        const pending = {
            ...item, dismiss, expire,
            actions:item.actions.map(action => ({
                ...action,
                run: () => valid(item) ? resolve(action.primary ? '已接受' : '已拒绝', action.run) : expired(item) ? expire() : dismiss()
            }))
        };
        chatInvites.set(id, pending);
        window.XavierConversations.addToSingle(item.roleId, {type:'system', sender:'system', text:item.title, activityInvite:metadata});
        timer = setTimeout(expire, Math.max(0, item.expiresAt - Date.now()));
        enqueue(pending);
    }

    function later(callback, direction = 'incoming') {
        const outgoing = direction === 'outgoing';
        if (Math.random() >= (outgoing ? 0.6 : 0.5)) return;
        const session = SESSION_ID;
        setTimeout(() => {
            if (SESSION_ID === session) run(callback);
        }, (2 + Math.random() * (outgoing ? 3 : 13)) * 60000);
    }

    function hasGameInvite(phoneRole) {
        return [...activities.values()].some(entry => entry.item.gameInvite && entry.session === SESSION_ID &&
            (entry.info.phase === 'started' || (live(entry) && ['offered','waiting','ready'].includes(entry.info.phase)))) ||
            Boolean(window.GroupStarGame?.hasPending()) ||
            Boolean(window.GameQuiet?.active() && (!phoneRole || window.GameQuiet.isGamePartner(phoneRole)));
    }

    function checkGameInvite(notify = false, phoneRole) {
        if (!hasGameInvite(phoneRole)) return true;
        if (notify) {
            const message = '请先处理当前的游戏邀请或结束对局';
            const modal = document.querySelector('dialog.chat-games-dialog[open]');
            if (modal) {
                const body = modal.querySelector('.chat-games-body') || modal;
                let notice = body.querySelector('.chat-games-invite-notice');
                if (!notice) {
                    notice = element('p','chat-games-invite-notice');
                    notice.setAttribute('role','status');
                    body.append(notice);
                }
                notice.textContent = message;
            } else window.showNotification?.(message, 'info');
        }
        return false;
    }

    function refreshDeadline(entry, duration) {
        clearTimeout(entry.expiry);
        entry.info.expiresAt = Date.now() + duration;
        entry.expiry = setTimeout(() => expireActivity(entry),duration);
    }

    function publishActivity(item) {
        const roleId = item.roleId;
        const manual = Boolean(item.manualPhone && window.GameQuiet?.phoneTime(roleId) !== undefined);
        if (item.gameInvite && !checkGameInvite(item.direction === 'outgoing',manual ? roleId : undefined)) return;
        if (!roleProfile(roleId) || (manual ? window.GameQuiet?.isGamePartner(roleId) : window.GameQuiet?.isPartner(roleId))) return;
        const outgoing = item.direction === 'outgoing';
        const waitingForPhone = manual && !outgoing;
        const info = {
            id: 'activity-' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random()),
            roleId: item.roleId, title: item.title, titleSuffix: item.titleSuffix, text: item.text,
            activity: true, direction: item.direction, phase: outgoing ? 'waiting' : 'offered',
            ...(item.group ? {group:true} : {}),
            ...(item.acceptedMembers ? {acceptedMembers:item.acceptedMembers.map(({id,name,at}) => ({id,name,at}))} : {}),
            ...(!waitingForPhone ? {expiresAt:Date.now() + lifetime} : {})
        };
        const entry = {info, item, session:SESSION_ID, waitingForPhone};
        activities.set(info.id, entry);
        const message = {type:'system', sender:'system', text:item.title, activityInvite:info,
            ...(manual ? {roleId,phoneAuthorId:roleId} : {})};
        if (item.conversationId) window.XavierConversations.addActivityMessage(item.conversationId,message);
        else window.XavierConversations.addToSingle(item.roleId,message);
        if (!waitingForPhone) entry.expiry = setTimeout(() => expireActivity(entry), lifetime);
        const now = Date.now();
        const responseTimes = new Set((info.acceptedMembers || []).map(member => member.at).filter(at => at > now));
        for (const at of responseTimes) setTimeout(() => {
            if (live(entry) && ['waiting','offered','ready'].includes(info.phase)) refreshCards(entry);
        }, at - now);
        if (outgoing) {
            setTimeout(() => {
                if (!live(entry) || info.phase !== 'waiting') return;
                const reply = item.respond?.() || 'accept';
                if (reply === 'waiting') return;
                if (reply === 'accept') {
                    if (item.readyLifetime) refreshDeadline(entry,item.readyLifetime);
                    update(entry, 'ready');
                    if (!item.group && !document.hidden && viewingChat(item.conversationId || item.roleId) &&
                        !document.querySelector('dialog[open]')) {
                        beginActivity(entry);
                    }
                } else if (reply === 'later') {
                    update(entry, 'later');
                    retryActivity(item, 'outgoing');
                } else update(entry, 'declined');
            }, item.delay ?? (5000 + Math.random() * 55000));
        } else if (!waitingForPhone) enqueueActivityOffer(entry);
        return info.id;
    }

    function enqueueActivityOffer(entry) {
        const {item,info} = entry;
        enqueue({
            ...item, ...info, valid: () => live(entry) && info.phase === 'offered' && item.valid?.() !== false,
            expire: () => expireActivity(entry), actions:activityActions(entry)
        });
    }

    window.addEventListener('partner-phone-close', event => {
        for (const entry of activities.values()) {
            if (!entry.waitingForPhone || entry.info.roleId !== event.detail || !live(entry)) continue;
            entry.waitingForPhone = false;
            refreshDeadline(entry,lifetime);
            refreshCards(entry);
            save();
            enqueueActivityOffer(entry);
        }
    });

    function retryActivity(item, direction) {
        later(() => {
            const role = roleProfile(item.roleId);
            if (!role || item.valid?.() === false) return;
            const titleSuffix = item.incomingSuffix || ' 想和你一起玩';
            publishActivity({...item, direction:'incoming', titleSuffix, title:role.name + titleSuffix});
        }, direction);
    }

    function live(entry) {
        return entry.session === SESSION_ID && Boolean(roleProfile(entry.info.roleId)) && !expired(entry.info);
    }

    function refreshCards(entry) {
        for (const card of document.querySelectorAll('[data-activity-invite="' + entry.info.id + '"]')) {
            card.replaceWith(renderChatCard({activityInvite:entry.info}));
        }
    }

    function update(entry, phase) {
        entry.info.phase = phase;
        refreshCards(entry);
        save();
        if (phase === 'declined' || phase === 'later') {
            clearTimeout(entry.expiry);
            activities.delete(entry.info.id);
        }
    }

    function expireActivity(entry) {
        if (!['waiting', 'offered', 'ready'].includes(entry.info.phase)) return;
        if (entry.session === SESSION_ID) update(entry, 'expired');
        activities.delete(entry.info.id);
    }

    function beginActivity(entry) {
        if (!live(entry)) { expireActivity(entry); return; }
        const {info, item} = entry;
        if (!['offered', 'ready'].includes(info.phase)) return;
        if (item.valid?.() === false || window.GameQuiet?.isPartner(info.roleId)) return;
        const destination = item.conversationId || info.roleId;
        if (!viewingChat(destination) && !window.XavierConversations.openById(destination)) return;
        clearTimeout(entry.expiry);
        update(entry, 'started');
        Promise.resolve().then(() => item.begin(info.id)).then(opened => {
            if (opened === false) cancelActivity(info.id);
        }).catch(error => {
            console.warn('活动未能开始', error);
            cancelActivity(info.id);
        });
    }

    function activityActions(entry) {
        const ready = entry.info.phase === 'ready';
        const accept = {label:ready ? (entry.item.startLabel || '开始游戏') : '接受', primary:true,
            run: () => {
                if (current?.id === entry.info.id) finish(() => beginActivity(entry));
                else beginActivity(entry);
            }};
        if (ready) return [accept];
        return [{label:'拒绝', run: () => { if (live(entry)) update(entry, 'declined'); }},
            {label:'稍后', run: () => {
                if (!live(entry)) return;
                refreshDeadline(entry,lifetime);
                update(entry, 'ready');
            }}, accept];
    }

    function completeActivity(id, result) {
        const entry = activities.get(id);
        if (!entry || entry.session !== SESSION_ID || entry.info.phase !== 'started') return false;
        entry.info.result = result;
        update(entry, 'finished');
        activities.delete(id);
        return true;
    }

    function cancelActivity(id) {
        const entry = activities.get(id);
        if (entry?.session === SESSION_ID && entry.info.phase === 'started') {
            update(entry, 'closed');
            activities.delete(id);
        }
    }

    function settlement(result, fallbackName) {
        const card = element('div', 'memory-chat-result-card' + (result.key === 'flight' ? ' flight-chat-card' : ''));
        const display = window.MemoryMatch?.describeChatResult(result, fallbackName) || result;
        const outcome = element('strong', 'memory-chat-result-outcome', display.outcome);
        if (result.won === true) outcome.dataset.winner = 'user';
        else if (result.won === false && (result.key === 'gomoku' || result.key === 'flight' || result.mode === '记忆竞速')) outcome.dataset.winner = 'partner';
        card.append(element('div', 'memory-chat-result-mode', flightLabel(result.mode)), outcome);
        if (result.key === 'arrow') {
            const scores = element('div', 'memory-chat-result-scores');
            scores.append(element('div', '', display.partner + '：消除 ' + result.partnerCount + ' 条'),
                element('div', '', result.player + '：消除 ' + result.myCount + ' 条'));
            card.append(scores);
        }
        if (result.reply) card.append(element('p', 'memory-chat-result-reply', display.partner + '：' + result.reply));
        return card;
    }

    function renderActivity(info, fallbackName) {
        if (info.result) {
            const wrapper = element('div', 'memory-chat-result');
            wrapper.append(settlement(info.result, fallbackName));
            return wrapper;
        }
        const existing = activities.get(info.id);
        const entry = existing?.session === SESSION_ID ? existing : null;
        const pending = ['waiting', 'offered', 'ready'].includes(info.phase);
        const phase = pending && expired(info) ? 'expired' : info.phase;
        const labels = {expired:'已过期', later:'已稍后', declined:'已拒绝', started:'已开始', closed:'活动已结束'};
        const actions = entry && !entry.waitingForPhone && live(entry) &&
            ['offered', 'ready'].includes(phase) ? activityActions(entry) : [];
        const status = labels[phase] || (!entry && pending ? '邀请已结束' : null);
        const card = createCard({...info, text:flightLabel(info.text), phase:status ? '' : phase}, actions, status, fallbackName);
        if (info.text?.startsWith('飞行棋')) card.classList.add('flight-chat-card');
        if (entry) card.dataset.activityInvite = info.id;
        return card;
    }

    function renderChatCard(message, fallbackName) {
        const info = message.activityInvite;
        if (!info) return null;
        if (info.activity) return renderActivity(info, fallbackName);
        const pending = chatInvites.get(info.id);
        const active = pending && valid(pending);
        const fallback = (expired(info) && info.expiredLabel) || '邀请已结束';
        const card = createCard(active ? pending : info, active ? pending.actions : [], active ? null : info.status || fallback, fallbackName);
        if (active) card.dataset.activityInvite = info.id;
        return card;
    }

    function settingChanged() {
        if (enabled()) { pump(); return; }
        for (let index = queue.length - 1; index >= 0; index--) {
            if (!queue[index].test) queue.splice(index, 1);
        }
        if (current && !current.test) finish();
    }

    window.addEventListener('game-quiet-change', () => {
        if (window.GameQuiet?.active() && current) finish();
        else pump();
    });
    document.addEventListener('visibilitychange', pump);
    document.addEventListener('close', () => queueMicrotask(pump), true);
    window.AnytimeInvites = {enabled, enqueue, publish, publishActivity, completeActivity, cancelActivity, checkGameInvite,
        renderChatCard, displayTitle, viewingChat, settingChanged, settlement};
})();

