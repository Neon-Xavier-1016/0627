(() => {
    'use strict';

    const minute = 60_000;
    const cooldown = 5 * 60 * minute;
    const conflict = /吵架|闹脾气|我(?:生气|不理你|讨厌你)|别(?:烦我|理我|跟我说话)|不想(?:理你|跟你说话)|你(?:好烦|太过分了|有病)|烦死了|分手吧/;
    let expiryTimer;

    const nativeId = () => window.XavierConversations?.primaryId() || SESSION_ID;
    const activeId = () => window.XavierConversations?.openConversationId() ?? nativeId();
    const autoBlocked = id => settings.chatBlockEnabled === true && settings.chatBlockRoles?.[id]?.until > Date.now();
    const blocked = id => window.PartnerWeChat?.isBlocked(id) || autoBlocked(id);
    const formatTip = name => `消息已发出，但被${name?.trim() || '对方'}拒收了。`;

    function sync() {
        clearTimeout(expiryTimer);
        const now = Date.now();
        let next = Infinity;
        let changed = false;
        for (const [id, state] of Object.entries(settings.chatBlockRoles || {})) {
            if (!state.until) continue;
            if (autoBlocked(id)) {
                next = Math.min(next, state.until);
                continue;
            }
            const expired = settings.chatBlockEnabled === true;
            state.cooldownUntil = (expired ? state.until : now) + cooldown;
            state.until = 0;
            changed = true;
            if (expired && state.cooldownUntil > now && Math.random() < 0.2) {
                const text = '好了，我气消了。';
                if (id === nativeId()) window.simulateReply(text, {proactive: true});
                else window.XavierConversations?.chatBlockReconciled(id, text);
            }
        }
        if (changed) throttledSaveData();
        const toggle = document.getElementById('chat-block-toggle');
        toggle?.setAttribute('aria-checked', String(settings.chatBlockEnabled === true));
        const disabled = blocked(activeId());
        for (const id of ['continue-btn', 'continue-reply-btn', 'shutUpBtn']) {
            const button = document.getElementById(id);
            if (button) button.disabled = disabled;
        }
        if (disabled) document.getElementById('continue-sub-btns')?.classList.remove('active');
        if (Number.isFinite(next)) expiryTimer = setTimeout(sync, Math.max(0, next - Date.now()));
    }

    function prepare(id, message) {
        const manual = window.PartnerWeChat?.isBlocked(id);
        if (!id || message.sender !== 'user' ||
            (!manual && (!settings.chatBlockEnabled || !['normal', 'sticker', 'voice'].includes(message.type || 'normal')))) return null;

        if (!blocked(id)) {
            const now = Date.now();
            const state = settings.chatBlockRoles?.[id];
            const availableAt = state?.until ? state.until + cooldown : state?.cooldownUntil || 0;
            if (availableAt > now || !conflict.test(message.text || '') || Math.random() >= 0.05) return null;
            settings.chatBlockRoles ||= {};
            const duration = Math.random() < 0.9 ? 3 + Math.random() * 2 : 5 + Math.random() * 5;
            settings.chatBlockRoles[id] = {until: now + duration * minute};
            if (id === nativeId()) window.cancelPartnerReply?.();
            sync();
        }

        const tip = {
            id: 'chat-block-' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random()),
            type: 'chat-block-tip',
            sender: 'system',
            text: formatTip(id === nativeId() ? settings.partnerName : window.XavierConversations?.profile(id)?.name),
            timestamp: message.timestamp
        };
        message.chatBlockTipId = tip.id;
        return tip;
    }

    function resend(history, message, id) {
        const messageIndex = history.indexOf(message);
        if (!message.chatBlockTipId || messageIndex < 0) return null;
        const tipId = message.chatBlockTipId;
        history.splice(messageIndex, 1);
        message.timestamp = new Date();
        const stillBlocked = blocked(id);
        if (stillBlocked) {
            const index = history.findIndex(entry => entry.id === tipId);
            if (index >= 0) {
                const [tip] = history.splice(index, 1);
                tip.timestamp = message.timestamp;
                history.push(tip);
            }
        } else {
            delete message.chatBlockTipId;
            message.status = 'sent';
        }
        history.push(message);
        return {stillBlocked, tipId};
    }

    function flashTip(container, id) {
        const tip = document.getElementById(id);
        if (tip && container.contains(tip)) tip.classList.add('chat-block-tip-flash');
    }

    function confirmResend(action) {
        const dialog = document.getElementById('chat-block-resend');
        if (dialog.open) return;
        dialog.returnValue = '';
        dialog.addEventListener('close', () => {
            if (dialog.returnValue === 'resend') action();
        }, {once: true});
        dialog.showModal();
    }

    window.ChatBlock = {
        nativeId, blocked, sync, prepare, resend, flashTip, confirmResend, formatTip,
        activeBlocked: () => blocked(activeId()),
        shouldReply: () => Math.random() < 0.65
    };
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) sync();
    });
})();
