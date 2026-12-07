(() => {
    const moods = [
        [/晚安|睡啦|睡觉了|好梦/u, true],
        [/早安|早上好/u, true],
        [/终于|成功|好消息|拿到|买到|搞定|做到了|庆祝|生日快乐/u],
        [/委屈|难过|辛苦|累死|好累|哭了|抱抱|心疼/u],
        [/哈哈|笑死|笑疯/u],
        [/想你|爱你|喜欢你|可爱/u],
        [/谢谢|多谢|比心/u, true],
        [/惊喜|居然|没想到/u]
    ];
    const newPartnerReactions = new WeakSet();
    const pendingPartnerReactions = new WeakSet();
    const rounds = new WeakMap();
    const entries = new WeakMap();
    let press;
    let suppressClick;

    function reactionLibrary() {
        if (!hasLoadedCustomEmojis()) return [];
        return [...new Set(customEmojis
            .filter(item => typeof item === 'string')
            .map(item => item.trim())
            .filter(Boolean))];
    }

    function closeMenus(except) {
        document.querySelectorAll('.message-meta-actions.active').forEach(menu => {
            if (menu !== except) menu.classList.remove('active');
        });
    }

    function positionMenu(menu) {
        const chat = menu.closest('.chat-container')?.getBoundingClientRect();
        const viewport = window.visualViewport;
        const viewportLeft = viewport?.offsetLeft ?? 0;
        const viewportRight = viewportLeft + (viewport?.width ?? window.innerWidth);
        const left = Math.max(viewportLeft, chat?.left ?? viewportLeft) + 8;
        const right = Math.min(viewportRight, chat?.right ?? viewportRight) - 8;
        if (right <= left) return;
        const style = menu.style;
        style.setProperty('--message-menu-max-width', `${right - left}px`);
        style.removeProperty('--message-menu-shift');
        const rect = menu.getBoundingClientRect();
        const shift = rect.left < left ? left - rect.left : rect.right > right ? right - rect.right : 0;
        style.setProperty('--message-menu-shift', `${shift}px`);
    }

    function positionOpenMenu() {
        const menu = document.querySelector('.message-meta-actions.active');
        if (menu) positionMenu(menu);
    }

    function showMenu(entry, fromTouch = false) {
        const menu = entries.get(entry);
        if (!menu?.isConnected) return;
        if (fromTouch) {
            const selection = window.getSelection();
            if (selection?.anchorNode && entry.contains(selection.anchorNode)) selection.removeAllRanges();
        }
        closeMenus(menu);
        menu.classList.add('active');
        positionMenu(menu);
    }

    window.addEventListener('resize', positionOpenMenu);
    window.visualViewport?.addEventListener('resize', positionOpenMenu);
    window.visualViewport?.addEventListener('scroll', positionOpenMenu);

    const entryFor = target => target.closest?.('.message-wrapper, .has-chat-entry-actions');
    function cancelPress() {
        clearTimeout(press?.timer);
        press = null;
    }

    window.addEventListener('pointerdown', event => {
        cancelPress();
        suppressClick = null;
        const target = event.target;
        if (!target.closest?.('.message-meta-actions')) closeMenus();
        const entry = entryFor(target);
        if (!event.isPrimary || event.pointerType === 'mouse' || event.button !== 0 ||
            !entries.has(entry) || target.closest('.message-meta-actions, .message-reaction-dialog, .message-avatar')) return;
        press = {id: event.pointerId, x: event.clientX, y: event.clientY, entry};
        press.timer = setTimeout(() => {
            if (!entry.isConnected) return;
            suppressClick = entry;
            showMenu(entry, true);
        }, 480);
    }, true);
    window.addEventListener('pointermove', event => {
        if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress();
    }, true);
    window.addEventListener('pointerup', cancelPress, true);
    window.addEventListener('pointercancel', cancelPress, true);
    window.addEventListener('scroll', cancelPress, true);
    window.addEventListener('selectstart', event => {
        const entry = entryFor(event.target);
        if (entry && (entry === press?.entry || entry === suppressClick)) event.preventDefault();
    }, true);
    window.addEventListener('click', event => {
        if (!suppressClick?.contains(event.target) || event.target.closest('.message-meta-actions')) return;
        suppressClick = null;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
    window.addEventListener('contextmenu', event => {
        const entry = entryFor(event.target);
        if (!entries.has(entry) || event.target.closest('.message-meta-actions')) return;
        event.preventDefault();
        event.stopPropagation();
        const fromTouch = press?.entry === entry || suppressClick === entry || event.pointerType === 'touch';
        if (fromTouch) {
            suppressClick = entry;
            cancelPress();
        }
        showMenu(entry, fromTouch);
    }, true);
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeMenus();
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        const entry = entryFor(event.target);
        if (!entries.has(entry)) return;
        event.preventDefault();
        showMenu(entry);
        entries.get(entry).querySelector('button')?.focus();
    });

    function openPicker(reaction, commit) {
        const dialog = document.createElement('dialog');
        dialog.className = 'message-reaction-dialog';
        dialog.setAttribute('aria-label', '贴表情');
        dialog.innerHTML = `
            <form>
                <div class="message-reaction-presets"></div>
                <label>输入 Emoji 或颜文字 <input required maxlength="32" autocomplete="off" enterkeyhint="done"></label>
                <div class="message-reaction-controls">
                    <button type="button" data-cancel>取消</button>
                    <button type="submit">贴上</button>
                </div>
            </form>`;
        const input = dialog.querySelector('input');
        const controls = dialog.querySelector('.message-reaction-controls');
        const buttons = dialog.querySelector('.message-reaction-presets');
        const finish = value => {
            dialog.close();
            commit(value);
        };
        const library = reactionLibrary();
        buttons.hidden = library.length === 0;
        for (const emoji of library) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = emoji;
            button.addEventListener('click', () => finish(emoji));
            buttons.append(button);
        }
        if (reaction?.by === 'user') {
            input.value = reaction.value;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '取下';
            remove.addEventListener('click', () => finish(''));
            controls.prepend(remove);
        }
        input.addEventListener('input', () => input.setCustomValidity(''));
        dialog.querySelector('form').addEventListener('submit', event => {
            event.preventDefault();
            const value = input.value.trim();
            if (!value) {
                input.setCustomValidity('请输入表情或颜文字');
                input.reportValidity();
                return;
            }
            finish(value);
        });
        dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => dialog.remove(), {once: true});
        document.body.append(dialog);
        dialog.showModal();
    }

    function canHaveSticker(message) {
        return message.type !== 'qa-survey-share' && !isStickerMessage(message) && !/^(?:transfer|red-packet)(?:-|$)/.test(message.type || '');
    }

    function isSystemPrompt(message) {
        return message.type === 'system' || message.sender === 'system' || message.automaticSource === 'music-invite';
    }

    function makeReaction(by, value, message) {
        const latest = Math.max(message?.reaction?.placedAt || 0, message?.selfReaction?.placedAt || 0);
        return {by, value, placedAt: Math.max(Date.now(), latest + 1)};
    }

    function renderBadges(anchor, message) {
        const reactions = [message.reaction, message.selfReaction].filter(reaction =>
            reaction?.value && (reaction.by !== 'partner' || !isSystemPrompt(message)));
        if (!reactions.length) return;
        reactions.sort((first, second) => (second.placedAt || 0) - (first.placedAt || 0));
        const badge = document.createElement('span');
        badge.className = 'message-reaction-badge';
        badge.classList.toggle('message-reaction-pair', reactions.length > 1);
        for (const reaction of reactions) {
            const bubble = document.createElement('span');
            bubble.className = 'message-reaction-bubble';
            bubble.classList.toggle('message-reaction-by-partner', reaction.by === 'partner');
            bubble.textContent = reaction.value;
            bubble.title = reaction.value;
            bubble.setAttribute('aria-label', `${reaction.by === 'partner' ? '对方' : '我'}贴的表情 ${reaction.value}`);
            badge.append(bubble);
        }
        anchor.classList.add('message-reaction-anchor');
        anchor.append(badge);
    }

    function setUserReaction(message, value, field) {
        if (!canHaveSticker(message)) return;
        if (value) {
            message[field] = message[field]?.by === 'user' && message[field].placedAt
                ? {...message[field], value} : makeReaction('user', value, message);
        }
        else if (message[field]?.by === 'user') delete message[field];
    }

    function wire(entry, menu, anchor, message, saveReaction, {own = message.sender === 'user'} = {}) {
        entries.set(entry, menu);
        if (!entry.hasAttribute('tabindex')) entry.tabIndex = 0;
        entry.setAttribute('aria-keyshortcuts', 'Shift+F10');
        entry.classList.add('message-has-menu');
        if (!anchor || !canHaveSticker(message)) return;
        renderBadges(anchor, message);
        const field = own ? 'selfReaction' : 'reaction';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'meta-action-btn message-reaction-btn';
        button.title = own ? '给自己贴表情' : '贴表情';
        button.setAttribute('aria-label', button.title);
        button.innerHTML = '<i class="far fa-smile" aria-hidden="true"></i>';
        const before = menu.querySelector('.favorite-action-btn');
        if (before) before.after(button);
        else menu.prepend(button);
        button.addEventListener('click', event => {
            event.stopPropagation();
            menu.classList.remove('active');
            openPicker(message[field], value => saveReaction(value, field));
        });
    }

    function canReceivePartnerReaction(message) {
        return settings.chatReactionsEnabled !== false && message.sender === 'user' &&
            !isSystemPrompt(message) &&
            !message.chatBlockTipId && !message.reaction && !message.partnerReacted &&
            message.type !== 'recall' && isVisibleChatMessage(message) && canHaveSticker(message) &&
            Boolean(message.text || message.image || message.type === 'voice');
    }

    function partnerReactionDelay() {
        const roll = Math.random();
        if (roll < 0.70) return 5000 + (roll / 0.70) * 25000;
        if (roll < 0.95) return 30000 + ((roll - 0.70) / 0.25) * 60000;
        return 90000 + ((roll - 0.95) / 0.05) * 90000;
    }

    function rollPartnerReaction(history, message, isCurrent, onApplied) {
        if (!canReceivePartnerReaction(message) || pendingPartnerReactions.has(message) ||
            !reactionLibrary().length) return;
        let recent = 0;
        let reactions = 0;
        const index = history.lastIndexOf(message);
        for (let i = (index < 0 ? history.length : index) - 1; i >= 0 && recent < 12; i--) {
            const item = history[i];
            if (item.sender !== 'user' || !isVisibleChatMessage(item) || isSystemPrompt(item)) continue;
            recent++;
            if (item.partnerReacted || item.reaction?.by === 'partner' || pendingPartnerReactions.has(item)) reactions++;
        }
        const chance = [0.10, 0.05, 0.02][Math.min(reactions, 2)];
        if (Math.random() >= chance) return;
        pendingPartnerReactions.add(message);
        newPartnerReactions.add(message);
        setTimeout(() => {
            pendingPartnerReactions.delete(message);
            const library = reactionLibrary();
            if (!library.length || !isCurrent() || !history.includes(message) || !canReceivePartnerReaction(message) ||
                window.MemoryMatch?.isPlayingTogether()) {
                newPartnerReactions.delete(message);
                return;
            }
            const value = library[Math.floor(Math.random() * library.length)];
            message.reaction = makeReaction('partner', value, message);
            message.partnerReacted = true;
            onApplied();
        }, partnerReactionDelay());
    }

    function planReply(history) {
        const candidates = [];
        const previous = rounds.get(history);
        let previousEnd = history.length - 1;
        for (; previousEnd >= 0; previousEnd--) {
            const message = history[previousEnd];
            if (isSystemPrompt(message) || !isVisibleChatMessage(message)) continue;
            if (message.sender !== 'user' || message === previous?.latest) break;
            if (!message.chatBlockTipId && !isStickerMessage(message)) candidates.push(message);
        }
        if (!candidates.length) {
            if (previous) {
                previous.canSelfReact = false;
                previous.canRemove = false;
            }
            return false;
        }
        const latest = candidates[0];
        const reacted = candidates.some(message => newPartnerReactions.has(message));
        candidates.forEach(message => newPartnerReactions.delete(message));
        const eligible = !previous?.reacted && settings.chatReactionsEnabled !== false;
        rounds.set(history, {latest, reacted, canSelfReact: eligible, canRemove: eligible, previousEnd});
        const text = latest.text?.trim() || '';
        return settings.chatReactionsEnabled !== false && reacted && candidates.length === 1 &&
            text.length > 0 && text.length <= 16 && !/[？?]/u.test(text) &&
            reactionLibrary().length > 0 &&
            moods.some(([pattern, canStandAlone]) => canStandAlone && pattern.test(text)) &&
            Math.random() < 0.25;
    }

    function partnerSelfReaction(history, text) {
        const round = rounds.get(history);
        if (!round?.canSelfReact || round.reacted || settings.chatReactionsEnabled === false ||
            !history.includes(round.latest)) return undefined;
        round.canSelfReact = false;
        if (!moods.some(([pattern]) => pattern.test(text)) || Math.random() >= 0.06) return undefined;
        const emojis = reactionLibrary();
        if (!emojis.length) return undefined;
        round.reacted = true;
        return makeReaction('partner', emojis[Math.floor(Math.random() * emojis.length)]);
    }

    function removePartnerReaction(history) {
        const round = rounds.get(history);
        if (!round?.canRemove || round.reacted || settings.chatReactionsEnabled === false ||
            !history.includes(round.latest)) return false;
        round.canRemove = false;
        const end = round.previousEnd + 1;
        const choices = [];
        for (const message of history.slice(Math.max(0, end - 12), end)) {
            if (!canHaveSticker(message)) continue;
            if (message.reaction?.by === 'partner') choices.push({message, field: 'reaction'});
            if (message.selfReaction?.by === 'partner') choices.push({message, field: 'selfReaction'});
        }
        if (!choices.length || Math.random() >= 0.04) return false;
        const {message, field} = choices[Math.floor(Math.random() * choices.length)];
        delete message[field];
        round.reacted = true;
        return true;
    }

    window.MessageReactions = {wire, renderBadges, rollPartnerReaction, planReply, setUserReaction, partnerSelfReaction, removePartnerReaction, closeMenus};
})();
