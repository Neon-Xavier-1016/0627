(() => {
    'use strict';

    const queue = [];
    const chatInvites = new Map();
    let current;
    let dialog;
    let expiryTimer;
    const enabled = () => typeof settings !== 'undefined' && settings.anytimeInvitesEnabled === true;
    const expired = item => Boolean(item.expiresAt && Date.now() >= item.expiresAt);
    const valid = item => !expired(item) && (!item.valid || item.valid());
    const viewingChat = id => window.HomeShell?.isViewingConversation?.(id) === true;
    const canPopUp = item => !window.GameQuiet?.active() && (enabled() || item.test) && !viewingChat(item.roleId);

    function element(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function displayTitle(item, fallbackName) {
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
        if (status) card.append(element('div', 'mi-state-tag', status));
        else {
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
        if (current || document.hidden) return;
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

    function renderChatCard(message, fallbackName) {
        const info = message.activityInvite;
        if (!info) return null;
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
    window.AnytimeInvites = {enabled, enqueue, publish, renderChatCard, displayTitle, viewingChat, settingChanged};
})();

