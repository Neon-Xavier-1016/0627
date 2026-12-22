(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const key = 'multiCharacterConversations';
    const timers = new Map();
    const proactiveRounds = new Map();
    const replyGeneration = new Map();
    const drafts = new Map();
    let data, page, thread, title, screen, writing = Promise.resolve();
    let active = null;
    let threadMessageLimit = HISTORY_BATCH_SIZE;
    let defaultBackground = '';
    let listVisible = false;
    let listScreen = false;
    const uid = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
    const primary = () => data?.roles[0];
    const role = id => data?.roles.find(item => item.id === id);
    const current = () => role(data?.selected) || primary();
    const group = id => data?.groups.find(item => item.id === id);
    const conversation = id => role(id) || group(id);
    const isPrimary = id => primary()?.id === id;
    const name = item => item?.members ? item.name : (isPrimary(item?.id) ? settings.partnerName : item?.name) || '梦角';
    const avatar = item => isPrimary(item?.id) ? settings.partnerAvatar || DOMElements.partner.avatar.querySelector('img')?.getAttribute('src') || '' : item?.avatar || '';
    const history = item => isPrimary(item.id) ? messages : item.messages;
    const storedUnread = item => Number.isSafeInteger(item.unread) && item.unread > 0 ? item.unread : 0;
    const unreadCount = item => isPrimary(item.id) ? (window.HomeShell?.nativeUnreadCount?.() || 0) : storedUnread(item);
    const bg = item => item?.background || defaultBackground;
    const notice = (message, type = 'info') => showNotification(message, type);
    const fail = error => { console.error('[消息]', error); notice('操作未完成，请重试。', 'error'); };

    function el(tag, className, value) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (value !== undefined) element.textContent = value;
        return element;
    }

    function button(label, action, className = 'xv-action') {
        const element = el('button', className, label);
        element.type = 'button';
        element.addEventListener('click', () => Promise.resolve().then(action).catch(fail));
        return element;
    }

    function imageBadge(item) {
        const badge = el('span', 'xv-avatar');
        badge.setAttribute('aria-hidden', 'true');
        const src = avatar(item);
        if (src) {
            const img = el('img');
            img.src = src;
            img.alt = '';
            badge.append(img);
        } else if (item?.members) badge.textContent = '群';
        else badge.append(el('i', 'fas fa-user'));
        return badge;
    }

    function persist() {
        const snapshot = JSON.parse(JSON.stringify(data));
        writing = writing.catch(() => {}).then(() => localforage.setItem(getStorageKey(key), snapshot));
        return writing;
    }

    async function init() {
        defaultBackground = await localforage.getItem(getStorageKey('chatBackground')) || safeGetItem(getStorageKey('chatBackground')) || '';
        data = await localforage.getItem(getStorageKey(key));
        const originalCreatedAt = sessionList.find(item => item.id === SESSION_ID)?.createdAt;
        if (data?.roles?.length) {
            const original = role(SESSION_ID);
            if (originalCreatedAt && original && original.createdAt !== originalCreatedAt) {
                original.createdAt = originalCreatedAt;
                await persist();
            }
            return;
        }
        const base = {id: SESSION_ID, createdAt: originalCreatedAt || Date.now(), pinned: false};
        const others = await Promise.all(sessionList.filter(item => item.id !== SESSION_ID).map(async item => {
            const prefix = APP_PREFIX + item.id + '_';
            const [profile, record, image, background] = await Promise.all(
                ['chatSettings', 'chatMessages', 'partnerAvatar', 'chatBackground'].map(suffix => localforage.getItem(prefix + suffix))
            );
            return {
                id: item.id, name: profile?.partnerName || item.name, avatar: image || profile?.partnerAvatar || '',
                createdAt: item.createdAt || Date.now(), messages: record || [], background: background || '', pinned: false
            };
        }));
        data = {roles: [base, ...others], selected: base.id, groups: [], removed: []};
        await persist();
    }

    function mount() {
        if (page || !data) return;
        page = el('section', 'hs-page xv-page');
        page.id = 'xv-messages';
        page.hidden = true;
        document.body.append(page);
        screen = el('div', 'hs-content');
        page.append(screen);
        document.addEventListener('visibilitychange', markActiveRead);
        page.addEventListener('pointerdown', event => {
            if (event.target.closest('.xv-menu, .xv-create-toggle')) return;
            const menu = page.querySelector('.xv-menu');
            if (menu) menu.hidden = true;
            page.querySelector('.xv-create-toggle')?.setAttribute('aria-expanded', 'false');
        });
        title = el('div', '', '');
        title.id = 'xv-chat-title';
        title.hidden = true;
        document.querySelector('.header-inner').append(title);
        thread = el('div', 'chat-container');
        thread.id = 'xv-thread';
        thread.hidden = true;
        thread.setAttribute('role', 'log');
        document.querySelector('.main-chat-area').prepend(thread);
        const more = $('hs-chat-more');
        if (more) {
            more.setAttribute('aria-label', '聊天详情');
            more.setAttribute('aria-controls', 'xv-conversation-settings');
            more.removeAttribute('aria-haspopup');
            more.title = '聊天详情';
        }
        const hooks = {
            'hs-chat-more': () => openSettings(conversation(active) || primary()),
            'send-btn': sendDraft,
            'continue-reply-btn': () => {
                closeReplyMenu();
                const item = conversation(active);
                if (!item || window.ChatBlock.activeBlocked()) return;
                const ids = item.members || [item.id];
                schedule(item, [ids[Math.floor(Math.random() * ids.length)]]);
            },
            shutUpBtn: () => {
                closeReplyMenu();
                if (window.ChatBlock.activeBlocked()) return;
                stop(active);
                notice(group(active) ? '已打断群内回复' : '已打断对方回复');
            }
        };
        for (const [id, handler] of Object.entries(hooks)) {
            $(id)?.addEventListener('click', event => {
                if (id !== 'hs-chat-more' && (!active || isPrimary(active))) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                Promise.resolve().then(handler).catch(fail);
            }, true);
        }
        DOMElements.imageInput.addEventListener('change', event => {
            if (!active || isPrimary(active)) return;
            event.stopImmediatePropagation();
            sendDraft().catch(fail);
        }, true);
        $('session-manager-btn')?.addEventListener('click', event => {
            event.stopImmediatePropagation();
            openManager();
        }, true);
        const general = $('cs-panel-chat');
        if (general) {
            const caption = el('p', 'xv-hint');
            caption.id = 'xv-primary-label';
            general.prepend(caption);
        }
    }

    function show(route) {
        if (!page) return;
        listVisible = route === 'messages';
        const generalLabel = $('xv-primary-label');
        if (generalLabel) generalLabel.textContent = data.roles.length > 1 ? '总设置管理：' + name(primary()) : '';
        page.hidden = !listVisible;
        if (route !== 'chat') closeThread();
        if (listVisible) renderList();
    }

    function header(label, back, place = screen) {
        place.replaceChildren();
        const top = el('header', 'xv-top');
        if (back) {
            const go = button('‹', back, '');
            go.setAttribute('aria-label', '返回');
            top.append(go);
        }
        top.append(el('h1', '', label));
        place.append(top);
        return top;
    }

    function time(value) {
        const date = new Date(value);
        if (!value || !Number.isFinite(+date)) return '';
        return date.toDateString() === new Date().toDateString()
            ? date.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'})
            : date.toLocaleDateString('zh-CN', {month: 'numeric', day: 'numeric'});
    }

    function latest(item) {
        return history(item).findLast(message => isVisibleChatMessage(message) && message.type !== 'chat-block-tip');
    }

    function preview(item, message) {
        if (!message) return '还没有消息';
        if (message.watchResult) return '和'+(message.watchResult.participants.length>1?'大家':
            name(role(message.watchResult.participants[0]?.id))||'Ta')+'一起看 · '+Math.floor(message.watchResult.elapsed/60000)+'分钟';
        if (message.type === 'memory-match-result' && message.memoryMatchResult) {
            const result = message.memoryMatchResult;
            const display = window.MemoryMatch?.describeChatResult(result, item.members ? null : name(item)) || result;
            return [result.mode, display.outcome].filter(Boolean).join(' · ') || '[翻牌结果]';
        }
        if (message.activityInvite) {
            return window.AnytimeInvites?.displayTitle(message.activityInvite, item.members ? null : name(item))
                || message.text || '[互动卡片]';
        }
        if (message.type === 'system' && /^\s*</.test(message.text || '')) {
            const template = el('template');
            template.innerHTML = message.text;
            const music = template.content.querySelector('.mi-card');
            if (music) {
                if (music.dataset.miFrom === 'me') return '你发出了一起听邀请';
                if (music.dataset.miFrom === 'ta' && !item.members) return name(item) + ' 想和你一起听';
                if (music.dataset.miReserve === '1' && !item.members) return name(item) + ' 预订了下一首';
                const title = music.querySelector('.mi-title')?.textContent.trim();
                return title || name(item) + (music.matches('.mi-reserve') ? ' 预订了下一首' : ' 想和你一起听');
            }
            const avatarCard = template.content.querySelector('.ip-avatar-card');
            if (avatarCard) {
                const title = avatarCard.querySelector('.ip-avatar-card-head')?.textContent || '';
                return name(item) + (title.includes('给你') ? ' 给你换了个新头像' : ' 换了头像');
            }
            if (template.content.firstElementChild) return '[互动卡片]';
        }
        const content = isStickerMessage(message) ? '[表情包]' : message.image ? '[图片]' : message.type === 'voice' ? '[语音]' : message.text || '[消息]';
        if (!item.members || !message.sender || message.sender === 'system') {
            const partner = item.members ? role(message.roleId) : item;
            return formatHistoricalSystemMessage(message, partner ? name(partner) : '', content);
        }
        return (message.sender === 'user' ? settings.myName || '我' : message.author || message.sender) + '：' + content;
    }

    function detailSwitch(item, field, label, onChange) {
        const sync = () => {
            control.setAttribute('aria-checked', String(Boolean(item[field])));
            control.classList.toggle('active', Boolean(item[field]));
        };
        const control = button('', async () => {
            if (control.disabled) return;
            const previous = item[field];
            control.disabled = true;
            item[field] = !previous;
            sync();
            try {
                await persist();
                onChange?.();
            } catch (error) {
                item[field] = previous;
                sync();
                throw error;
            } finally {
                control.disabled = false;
            }
        }, 'setting-pill-row xv-pin xv-detail-row');
        control.setAttribute('role', 'switch');
        const track = el('span', 'setting-pill-switch');
        track.setAttribute('aria-hidden', 'true');
        track.append(el('span', 'setting-pill-knob'));
        control.append(el('span', 'setting-pill-label', label), track);
        sync();
        return control;
    }

    function mutedPreview(item, count, last) {
        const shell = window.HomeShell;
        const message = history(item).findLast(entry => isPrimary(item.id)
            ? shell?.isNativeUnread?.(entry.id)
            : shell?.isIncoming?.(entry)) || last;
        if (!message) return `[${count}条] 未读消息`;
        const author = item.members
            ? (message.author || (role(message.roleId) ? name(role(message.roleId)) : message.sender) || name(item))
            : name(item);
        const text = preview(item, message);
        return `[${count}条]${item.members && text.startsWith(author + '：') ? text : author + '：' + text}`;
    }

    function renderList() {
        if (!screen || !listVisible) return;
        listScreen = true;
        const top = header('消息');
        const menu = el('div', 'xv-menu');
        menu.id = 'xv-create-menu';
        menu.hidden = true;
        const setMenu = open => {
            menu.hidden = !open;
            plus.setAttribute('aria-expanded', String(open));
        };
        const plus = button('', () => setMenu(menu.hidden), 'xv-create-toggle');
        plus.append(el('i', 'fas fa-plus'));
        plus.setAttribute('aria-label', '新建');
        plus.setAttribute('aria-controls', menu.id);
        plus.setAttribute('aria-expanded', 'false');
        const options = [
            ['创建角色', 'fa-user-plus', createRole],
            ['创建群聊', 'fa-users', () => pickMembers(null, renderList)]
        ];
        for (const [label, icon, action] of options) {
            const entry = button('', () => { setMenu(false); return action(); }, 'xv-menu-entry');
            entry.append(el('i', 'fas ' + icon), el('span', '', label));
            menu.append(entry);
        }
        top.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || menu.hidden) return;
            setMenu(false);
            plus.focus();
        });
        top.append(plus, menu);
        const list = el('div', 'xv-list');
        const items = [...data.roles, ...data.groups].map(item => ({item, last: latest(item)}));
        items.sort((a, b) => Number(b.item.pinned) - Number(a.item.pinned) ||
            (new Date(b.last?.timestamp || b.item.createdAt) - new Date(a.last?.timestamp || a.item.createdAt)));
        for (const {item, last} of items) {
            const row = button('', () => openThread(item), 'xv-row');
            if (item.pinned) row.dataset.pinned = '';
            const count = unreadCount(item);
            const copy = el('span', 'xv-copy');
            const summary = item.muted && count ? mutedPreview(item, count, last) : preview(item, last);
            copy.append(el('strong', '', name(item)), el('small', '', summary));
            const portrait = el('span', 'xv-row-avatar');
            portrait.append(imageBadge(item));
            if (count) {
                const badge = item.muted
                    ? el('span', 'xv-unread-dot')
                    : el('span', 'hs-badge xv-unread', count > 99 ? '99+' : count);
                badge.setAttribute('role', 'img');
                badge.setAttribute('aria-label', count + ' 条未读消息');
                portrait.append(badge);
            }
            const meta = el('span', 'xv-row-meta');
            meta.append(el('small', '', time(last?.timestamp)));
            if (item.muted) {
                const icon = el('i', 'fas fa-bell-slash');
                icon.setAttribute('role', 'img');
                icon.setAttribute('aria-label', '消息免打扰已开启');
                meta.append(icon);
            }
            row.append(portrait, copy, meta);
            list.append(row);
        }
        screen.append(list);
    }

    async function createRole() {
        const {root, body} = detail('xv-create-role', '创建角色');
        const input = field(body, '梦角名称', 'text', '');
        input.maxLength = 80;
        body.append(button('创建', async () => {
            const name = input.value.trim();
            if (!name) return notice('请输入梦角名称。', 'warning');
            const created = {id: uid(), name, avatar: '', messages: [], createdAt: Date.now(), pinned: false};
            data.roles.push(created);
            await persist();
            hideModal(root);
            openThread(created);
        }, 'xv-action xv-primary'));
        showModal(root);
    }

    function pickMembers(item, back, place = screen, afterInvite = back) {
        if (place === screen) listScreen = false;
        header('选择群成员', back, place);
        const selected = new Set();
        const minimum = item ? 1 : 2;
        const available = data.roles.filter(candidate => !item?.members.includes(candidate.id))
            .sort((a, b) => name(a).localeCompare(name(b), 'zh-CN'));
        const list = el('div', 'xv-list');
        const confirmMembers = button('确定（0）', async () => {
            if (selected.size < minimum) return;
            const ids = [...selected];
            const joined = ids.map(id => name(role(id)));
            if (item) {
                item.members.push(...ids);
                await append(item, {sender: null, text: '你邀请' + joined.join('、') + '加入了群聊'});
                afterInvite();
                return;
            }
            const created = {
                id: uid(), name: [settings.myName || '我', ...joined.slice(0, 2)].join('、'),
                members: ids, messages: [], createdAt: Date.now(), pinned: false
            };
            data.groups.push(created);
            await append(created, {sender: null, text: '你邀请' + joined.join('、') + '加入了群聊'});
            openThread(created);
        }, 'xv-action xv-primary');
        confirmMembers.disabled = true;
        for (const candidate of available) {
            const label = el('label', 'xv-row');
            const check = el('input');
            check.type = 'checkbox';
            check.addEventListener('change', () => {
                if (check.checked) selected.add(candidate.id);
                else selected.delete(candidate.id);
                confirmMembers.textContent = '确定（' + selected.size + '）';
                confirmMembers.disabled = selected.size < minimum;
            });
            label.append(check, imageBadge(candidate), el('span', '', name(candidate)));
            list.append(label);
        }
        if (available.length < minimum) list.prepend(el('p', 'xv-hint', item ? '所有梦角都已在群中。' : '至少需要两位梦角。请先创建角色。'));
        place.append(list, confirmMembers);
    }

    function closeReplyMenu() {
        $('continue-sub-btns')?.classList.remove('active');
        $('chat-media-panel').hidden = true;
        $('chat-media-toggle').setAttribute('aria-expanded', 'false');
        $('user-sticker-picker')?.classList.remove('active');
    }

    function openThread(item) {
        if (!item) return;
        if (active === item.id) drafts.set(active, DOMElements.messageInput.value);
        if (active && active !== item.id) closeThread();
        active = item.id;
        window.ChatBlock.sync();
        DOMElements.messageInput.value = drafts.get(item.id) || '';
        DOMElements.messageInput.style.height = '';
        closeReplyMenu();
        currentReplyTo = null;
        updateReplyPreview();
        window.HomeShell.navigate('chat');
        if (!isPrimary(item.id)) {
            threadMessageLimit = HISTORY_BATCH_SIZE;
            document.body.dataset.xvThread = item.members ? 'group' : 'single';
            title.hidden = thread.hidden = false;
            renderTitle(item);
            renderThread();
            scrollThreadToEnd();
            markActiveRead();
        }
        applyThreadBackground();
    }

    function isTyping(item) {
        return !item.members && timers.get(item.id)?.size && settings.typingIndicatorEnabled;
    }

    function renderTitle(item) {
        const typing = el('button', 'chat-typing-title', window.ChatTyping.topLabel());
        typing.type = 'button';
        typing.hidden = !isTyping(item);
        typing.setAttribute('aria-haspopup', 'dialog');
        title.replaceChildren(imageBadge(item), el('span', 'xv-chat-title-name', name(item)), typing);
    }

    function closeThread() {
        if (!active) return;
        drafts.set(active, DOMElements.messageInput.value);
        DOMElements.messageInput.value = '';
        DOMElements.messageInput.style.height = '';
        closeReplyMenu();
        active = null;
        window.ChatBlock.sync();
        delete document.body.dataset.xvThread;
        title.hidden = thread.hidden = true;
        applyThreadBackground();
    }

    function applyThreadBackground() {
        const value = bg(conversation(active));
        if (value) applyBackground(value);
        else {
            document.documentElement.style.removeProperty('--chat-bg-image');
            document.body.classList.remove('with-background');
        }
    }

    function renderThread({ prependHistory = false } = {}) {
        const item = conversation(active);
        if (!item || isPrimary(item.id)) return;
        const oldHeight = thread.scrollHeight;
        const oldTop = thread.scrollTop;
        const nearBottom = oldHeight - oldTop - thread.clientHeight < 110;
        const typing = isTyping(item);
        const typingTitle = title.querySelector('.chat-typing-title');
        typingTitle.textContent = window.ChatTyping.topLabel();
        typingTitle.hidden = !typing;
        const fragment = new DocumentFragment();
        const spacer = el('div', 'xv-chat-spacer');
        fragment.append(spacer);
        const visible = item.messages.filter(isVisibleChatMessage);
        const start = item.members ? 0 : Math.max(0, visible.length - threadMessageLimit);
        const entries = visible.slice(start);
        if (start > 0) {
            const loadOlder = button('加载更早的消息', () => {
                if (active !== item.id) return;
                threadMessageLimit += HISTORY_BATCH_SIZE;
                renderThread({ prependHistory: true });
            });
            loadOlder.style.alignSelf = 'center';
            loadOlder.style.flexShrink = '0';
            fragment.append(loadOlder);
        }
        const lastSender = {current: null};
        const byId = item.members ? new Map(item.messages.map(message => [String(message.id), message])) : null;
        const view = {
            id: item.id,
            group: Boolean(item.members),
            author(message) {
                const sender = item.members ? role(message.roleId) : item;
                return sender ? {name: name(sender), avatar: avatar(sender)} :
                    {name: message.author || message.sender, avatar: message.avatar};
            },
            quoteAuthor(reply) {
                if (!item.members) return name(item);
                const quoted = byId.get(String(reply.id));
                if (quoted) return this.author(quoted).name;
                const speaker = role(reply.roleId);
                if (speaker) return name(speaker);
                return reply.author !== name(item) ? reply.author : reply.sender;
            },
            systemText: message => preview(item, message),
            saveReaction(message, value, field) {
                if (conversation(item.id) !== item || !item.messages.includes(message)) return;
                window.MessageReactions.setUserReaction(message, value, field);
                if (active === item.id) renderThread();
                persist().catch(fail);
            },
            messageAction(message, action) {
                if (action.classList.contains('reply-btn')) {
                    currentReplyTo = {
                        id: message.id,
                        sender: message.sender,
                        author: message.sender === 'user' ? settings.myName || '我' : this.author(message).name,
                        roleId: message.roleId,
                        text: message.text || ({'red-packet': '[红包]', transfer: '[转账]', voice: '[语音]'}[message.type] || (message.image ? '[图片]' : '[消息]'))
                    };
                    updateReplyPreview();
                    DOMElements.messageInput.focus();
                    return;
                }
                if (action.classList.contains('favorite-action-btn')) {
                    message.favorited = !message.favorited;
                    notice(message.favorited ? '已收藏' : '已取消收藏', 'success');
                } else if (action.classList.contains('edit-btn')) {
                    if (!item.members || !item.messages.includes(message) || message.type !== 'normal' || !message.text) return;
                    const text = prompt('编辑消息', message.text)?.trim();
                    if (!text || text === message.text) return;
                    message.text = text;
                    message.edited = true;
                    if (currentReplyTo?.id === message.id) {
                        currentReplyTo.text = text;
                        updateReplyPreview();
                    }
                } else if (action.classList.contains('delete-btn')) {
                    if (!confirm('确定要删除这条消息吗？')) return;
                    const index = item.messages.indexOf(message);
                    if (index < 0) return;
                    item.messages.splice(index, 1);
                } else return;
                renderThread();
                if (listVisible && listScreen) renderList();
                persist().catch(fail);
            },
            resend: message => {
                if (active !== item.id) return;
                resendBlocked(item, message).catch(fail);
            }
        };
        if (!entries.length) fragment.append(el('p', 'system-message', '说点什么，让对话开始吧'));
        entries.forEach((entry, index) => {
            fragment.append(createMessageFragment(entry, visible[start + index - 1], entries[index + 1], lastSender, view));
        });
        if (typing) {
            const indicator = el('div', 'typing-indicator xv-typing');
            indicator.setAttribute('role', 'status');
            const badge = imageBadge(item);
            badge.className = 'typing-indicator-avatar';
            const dots = el('div', 'typing-dots');
            dots.setAttribute('aria-hidden', 'true');
            dots.append(el('div', 'typing-dot'), el('div', 'typing-dot'), el('div', 'typing-dot'));
            if (window.ChatTyping.showAvatar()) indicator.append(badge);
            indicator.append(el('span', 'typing-indicator-label', window.ChatTyping.bottomLabel(name(item))), dots);
            fragment.append(indicator);
        }
        thread.replaceChildren(fragment);
        if (prependHistory) thread.scrollTop = oldTop + thread.scrollHeight - oldHeight;
        else if (nearBottom) scrollThreadToEnd();
    }

    function scrollThreadToEnd() {
        thread.scrollTo({top: thread.scrollHeight, behavior: 'instant'});
    }

    function markActiveRead() {
        const item = conversation(active);
        if (document.hidden || document.body.dataset.hsPage !== 'chat' || !item || isPrimary(item.id) ||
            window.HomeShell?.isViewingConversation?.(item.id) === false || !storedUnread(item)) return;
        item.unread = 0;
        window.HomeShell?.refreshUnread?.();
        persist().catch(fail);
    }

    function queuePartnerReaction(item, message) {
        const entries = item.messages;
        window.MessageReactions.rollPartnerReaction(entries, message,
            () => conversation(item.id) === item && item.messages === entries && !window.GameQuiet?.isPartner(item.id),
            () => {
                if (active === item.id) renderThread();
                persist().catch(fail);
            });
    }

    function queueConversationDreamReplyCollection(item, message, onTestComplete) {
        const entries = item.messages;
        const queued = scheduleDreamReplyCollection(message,
            () => conversation(item.id) === item && item.messages === entries && !window.GameQuiet?.isPartner(item.id) ? entries : null,
            collected => {
                if (collected) {
                    if (active === item.id) renderThread();
                    persist().catch(fail);
                }
                onTestComplete?.(collected);
            }, { test: Boolean(onTestComplete) });
        if (!queued) onTestComplete?.(null);
    }

    async function append(item, message) {
        if (conversation(item.id) !== item || isPartnerMessageBlockedByGame(message, item.members ? message.roleId : item.id)) return;
        const entry = {id: uid(), timestamp: new Date().toISOString(), type: 'normal', ...message};
        const tip = window.ChatBlock.prepare(item.members ? null : item.id, entry);
        queuePartnerReaction(item, entry);
        item.messages.push(entry);
        if (!item.members && !tip && entry.sender === 'user') queueConversationDreamReplyCollection(item, entry);
        if (entry.dreamFree === true) addDreamReplyCard('dreamfree', entry.text);
        if (tip) item.messages.push(tip);
        const shown = window.HomeShell?.isViewingConversation?.(item.id) ??
            (active === item.id && document.body.dataset.hsPage === 'chat' && !document.hidden);
        if (!shown && window.HomeShell?.isIncoming?.(entry)) {
            item.unread = storedUnread(item) + 1;
            window.HomeShell.refreshUnread?.();
        }
        window.HomeShell?.onConversationMessage?.(entry, describeMessage(entry, item));
        if (active === item.id) renderThread();
        if (listVisible && listScreen) renderList();
        await persist();
        return entry;
    }

    async function resendBlocked(item, message) {
        const block = window.ChatBlock;
        const result = block.resend(item.messages, message, item.id);
        if (!result) return;
        if (!result.stillBlocked) queuePartnerReaction(item, message);
        renderThread();
        scrollThreadToEnd();
        if (result.stillBlocked) {
            block.flashTip(thread, result.tipId);
        } else {
            playSound('send');
            schedule(item, [item.id]);
        }
        if (listVisible && listScreen) renderList();
        await persist();
    }

    function scheduleAfterSend(item, entry, generation) {
        if (!entry || conversation(item.id) !== item || replyGeneration.get(item.id) !== generation) return;
        const block = window.ChatBlock;
        if (entry.chatBlockTipId ? !block.shouldReply() : block.blocked(item.id)) return;
        schedule(item, item.members || [item.id], '', entry);
    }

    function describeMessage(message, item = primary()) {
        if (!item) return null;
        return {id: item.id, name: name(item), avatar: avatar(item), text: preview(item, message)};
    }

    async function sendDraft() {
        const item = conversation(active);
        const input = DOMElements.messageInput;
        const imageInput = DOMElements.imageInput;
        const text = input.value.trim();
        const file = imageInput.files[0];
        if (!item || (!text && !file)) return;
        const generation = replyGeneration.get(item.id);
        const replyTo = currentReplyTo;
        imageInput.value = '';
        if (file && (!file.type.startsWith('image/') || file.size > MAX_IMAGE_SIZE)) {
            notice('请选择不超过 5 MB 的图片。', 'warning');
            return;
        }
        const image = file ? await optimizeImage(file) : '';
        if (active === item.id && input.value.trim() === text) {
            input.value = '';
            input.style.height = '';
        }
        if (conversation(item.id) !== item) return;
        if (active === item.id && currentReplyTo === replyTo) {
            currentReplyTo = null;
            updateReplyPreview();
        }
        const entry = await append(item, {sender: 'user', text, image,
            ...(image && {isSticker: false}), ...(replyTo && {replyTo})});
        if (active === item.id) scrollThreadToEnd();
        playSound('send');
        scheduleAfterSend(item, entry, generation);
    }

    function clearProactiveRounds() {
        for (const round of proactiveRounds.values()) {
            for (const timer of round) clearTimeout(timer);
        }
        proactiveRounds.clear();
    }

    function startProactiveRound(intervalMs) {
        if (!data || !canSendProactiveChat()) return;
        const rooms = [...data.roles.filter(item => !isPrimary(item.id)), ...data.groups];
        for (const item of rooms) {
            if (proactiveRounds.has(item.id) || timers.get(item.id)?.size || window.ChatBlock?.blocked(item.id)) continue;
            const lastUser = item.messages.findLast(message => message.sender === 'user');
            if (lastUser && Date.now() - new Date(lastUser.timestamp).getTime() < 10_000) continue;
            const members = (item.members || [item.id]).filter(id => role(id) && !window.GameQuiet?.isPartner(id));
            if (!members.length) continue;
            const first = members.splice(Math.floor(Math.random() * members.length), 1)[0];
            const maxDelay = Math.max(10_000, intervalMs - 250);
            const stagger = () => Math.random() < .22 ? 0 : 10_000 + Math.random() * (maxDelay - 10_000);
            const slots = [{ id: first, delay: 0 },
                ...members.filter(() => Math.random() < .8).map(id => ({ id, delay: stagger() }))];
            const pending = new Set();
            proactiveRounds.set(item.id, pending);
            const generation = replyGeneration.get(item.id);
            for (const { id, delay } of slots) {
                const timer = setTimeout(() => {
                    pending.delete(timer);
                    if (!pending.size) proactiveRounds.delete(item.id);
                    if (conversation(item.id) !== item || (item.members && !item.members.includes(id)) ||
                        replyGeneration.get(item.id) !== generation || !canSendProactiveChat() ||
                        item.messages.findLast(message => message.sender === 'user') !== lastUser ||
                        window.ChatBlock?.blocked(item.id)) return;
                    schedule(item, [id], '', null, true);
                }, delay);
                pending.add(timer);
            }
        }
    }

    function schedule(item, ids, preferredReply = '', triggerMessage = null, proactive = false) {
        const pending = timers.get(item.id) || new Map();
        timers.set(item.id, pending);
        const low = Math.max(0, Number(settings.replyDelayMin) || 0);
        const high = Math.max(low, Number(settings.replyDelayMax) || low);
        const { cards: pool, spliceSources } = getReplyCardSources();
        let reactionPlanned = false;
        for (const id of ids) {
            if (!role(id) || window.GameQuiet?.isPartner(id)) continue;
            if (proactive && pending.has(id)) continue;
            clearTimeout(pending.get(id));
            const timer = setTimeout(() => {
                pending.delete(id);
                if (!pending.size) timers.delete(item.id);
                const speaker = role(id);
                if (!speaker || conversation(item.id) !== item || window.GameQuiet?.isPartner(id)) return;
                if (proactive && !canSendProactiveChat()) return;
                if (triggerMessage && !item.messages.includes(triggerMessage)) {
                    if (active === item.id) renderThread();
                    return;
                }
                if (!proactive) {
                    for (const message of item.messages) if (message.sender === 'user') message.status = 'read';
                }
                if (!item.members && triggerMessage && !triggerMessage.chatBlockTipId && shouldReadWithoutReply(triggerMessage)) {
                    append(item, {sender: name(speaker), roleId: id, author: name(speaker), avatar: avatar(speaker),
                        text: '已读不回', type: 'read-no-reply'}).catch(fail);
                    return;
                }
                const canReact = !proactive && !preferredReply && !reactionPlanned;
                if (canReact) {
                    reactionPlanned = true;
                    if (window.MessageReactions.planReply(item.messages)) {
                        if (active === item.id) {
                            renderThread();
                            playSound('message');
                        }
                        persist().catch(fail);
                        return;
                    }
                    window.MessageReactions.removePartnerReaction(item.messages);
                }
                const dreamFreeText = !preferredReply ? window.DreamFree?.build(spliceSources) : null;
                let text = preferredReply || dreamFreeText || pool[Math.floor(Math.random() * pool.length)] || '我在听。';
                const partnerEmotion = window.MomentStatus?.pickReplyEmotion?.();
                const speakerFields = {sender: name(speaker), roleId: id, author: name(speaker), avatar: avatar(speaker)};
                const voices = Array.isArray(settings.voiceLibrary) ? settings.voiceLibrary.filter(entry => entry?.id) : [];
                const voice = !preferredReply && settings.voiceMessageEnabled !== false && voices.length &&
                    Math.random() < (settings.voiceMessageChance ?? 15) / 100
                    ? voices[Math.floor(Math.random() * voices.length)] : null;
                let separateEmoji;
                if (!voice && !preferredReply && typeof customEmojis !== 'undefined' &&
                    customEmojis?.length && Math.random() < .2) {
                    const emoji = customEmojis[Math.floor(Math.random() * customEmojis.length)];
                    if (settings.emojiMixEnabled !== false) text = Math.random() < .5 ? emoji + ' ' + text : text + ' ' + emoji;
                    else separateEmoji = emoji;
                }
                const selfReaction = canReact ? window.MessageReactions.partnerSelfReaction(item.messages, voice ? voice.text || '' : text) : undefined;
                append(item, { ...speakerFields,
                    ...(voice ? { type: 'voice', voiceId: voice.id, duration: voice.duration, text: '' }
                        : { text, partnerEmotion, ...(dreamFreeText && {dreamFree: true}) }),
                    ...(selfReaction && {selfReaction}) }).catch(fail);
                if (separateEmoji) append(item, { ...speakerFields, text: separateEmoji }).catch(fail);
                if (!preferredReply) queueRolePhoto(item.id,id);
                if (!item.members && !preferredReply) {
                    window.ChatRedPackets?.maybeFromRole(id);
                }
                const stickers = window.StickerAssets?.available(id) || [];
                if (!preferredReply && stickers.length && Math.random() < 0.2) {
                    append(item, {sender: name(speaker), roleId:id, author:name(speaker), avatar:avatar(speaker),
                        image:stickers[Math.floor(Math.random() * stickers.length)], type:'sticker', isSticker:true}).catch(fail);
                }
                if (active === item.id) playSound('message');
            }, proactive ? 0 : low + Math.random() * (high - low));
            pending.set(id, timer);
        }
        if (active === item.id) renderThread();
    }

    function sendFromComposer(message, id = active) {
        const item = conversation(id);
        if (!item || isPrimary(item.id)) return false;
        const generation = replyGeneration.get(item.id);
        append(item, message).then(entry => {
            if (conversation(item.id) !== item) return;
            if (active === item.id) scrollThreadToEnd();
            playSound('send');
            scheduleAfterSend(item, entry, generation);
        }).catch(fail);
        return true;
    }

    function stop(id, member) {
        if (!member) replyGeneration.set(id, (replyGeneration.get(id) || 0) + 1);
        const pending = timers.get(id);
        if (!pending) return;
        if (member) {
            clearTimeout(pending.get(member));
            pending.delete(member);
        } else {
            for (const timer of pending.values()) clearTimeout(timer);
            pending.clear();
        }
        if (!pending.size) timers.delete(id);
        if (active === id) renderThread();
    }

    function modal(id, label) {
        let root = $(id);
        if (!root) {
            root = el('div', 'modal');
            root.id = id;
            root.setAttribute('role', 'dialog');
            root.setAttribute('aria-modal', 'true');
            root.append(el('div', 'modal-content'));
            document.body.append(root);
        }
        root.setAttribute('aria-label', label);
        const content = root.firstElementChild;
        content.replaceChildren(el('div', 'modal-title', label));
        const body = el('div', 'xv-settings');
        content.append(body, button('关闭', () => hideModal(root)));
        return {root, body};
    }

    function detail(id, label) {
        let root = $(id);
        if (!root) {
            root = el('section', 'modal hs-settings-detail xv-detail');
            root.id = id;
            root.append(el('div', 'modal-content'));
            root.addEventListener('keydown', event => {
                if (event.key !== 'Escape') return;
                event.stopPropagation();
                hideModal(root);
            });
            document.body.append(root);
        }
        root.setAttribute('aria-label', label);
        const back = button('‹', () => hideModal(root), 'hs-setting-back');
        back.setAttribute('aria-label', '返回上一级');
        const bar = el('header', 'hs-setting-top');
        bar.append(back, el('span', '', label));
        const body = el('div', 'xv-settings');
        root.firstElementChild.replaceChildren(bar, body);
        return {root, body};
    }

    function field(body, label, type, value) {
        const wrapper = el('label', '', label);
        const input = el('input');
        input.type = type;
        if (type === 'file') input.accept = 'image/*';
        else input.value = value;
        wrapper.append(input);
        body.append(wrapper);
        return input;
    }

    function imageField(parent, label) {
        const input = el('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.hidden = true;
        const pick = el('button', 'xv-detail-row xv-image-pick');
        pick.type = 'button';
        const caption = el('span', '', label);
        const icon = el('i', 'fas fa-camera');
        icon.setAttribute('aria-hidden', 'true');
        pick.append(caption, icon);
        pick.addEventListener('click', () => input.click());
        input.addEventListener('change', () => {
            caption.textContent = input.files[0]?.name || label;
        });
        parent.append(pick, input);
        return input;
    }

    function openSettings(item) {
        if (!item) return;
        const grouped = Boolean(item.members);
        const {root, body} = detail('xv-conversation-settings', '聊天详情');
        body.classList.add('xv-chat-detail');
        if (grouped) {
            const members = el('div', 'xv-members' + (settings.myAvatarShape === 'square' ? ' xv-square' : ''));
            const me = {name: settings.myName || '我', avatar: settings.myAvatar};
            for (const member of [me, ...item.members.map(role).filter(Boolean)]) {
                const cell = el('div', 'xv-member');
                cell.append(imageBadge(member), el('span', '', name(member)));
                members.append(cell);
            }
            const cell = el('div', 'xv-member');
            const add = button('+', () => {
                const picker = detail('xv-add-members', '选择群成员');
                const closePicker = () => hideModal(picker.root);
                pickMembers(item, closePicker, picker.root.firstElementChild, () => {
                    closePicker();
                    openSettings(item);
                });
                showModal(picker.root);
            }, 'xv-avatar');
            add.setAttribute('aria-label', '添加群成员');
            cell.append(add, el('span', '', '添加成员'));
            members.append(cell);
            body.append(members);
        }
        const profile = el('div', 'xv-detail-profile');
        const nickname = el('input', 'xv-detail-name');
        nickname.type = 'text';
        nickname.value = name(item);
        nickname.placeholder = '输入新名字';
        nickname.setAttribute('aria-label', grouped ? '群名称' : '聊天对象名称');
        nickname.maxLength = 80;
        profile.append(nickname);
        const photo = imageField(profile, grouped ? '选择群头像' : '选择新头像');
        body.append(profile);
        let removeAvatar = false;
        if (grouped && item.avatar) {
            const preview = imageBadge(item);
            profile.prepend(preview);
            const reset = button('恢复默认群头像', () => {
                removeAvatar = true;
                photo.value = '';
                photo.dispatchEvent(new Event('change'));
                preview.remove();
                reset.hidden = true;
            });
            profile.append(reset);
        }
        const options = el('div', 'xv-detail-card');
        const pin = detailSwitch(item, 'pinned', '置顶聊天');
        const mute = detailSwitch(item, 'muted', '消息免打扰', () => window.HomeShell?.refreshMessageBanner?.());
        const search = el('button', 'xv-detail-row xv-detail-search');
        search.type = 'button';
        const searchIcon = el('i', 'fas fa-search');
        searchIcon.setAttribute('aria-hidden', 'true');
        search.append(el('span', '', '查找聊天内容'), searchIcon);
        search.addEventListener('click', () => openChatSearch(item, root, search));
        options.append(search, pin, mute,
            button('聊天选项', () => window.HomeShell.openChatDisplay(), 'xv-detail-row'));
        const backgrounds = el('div', 'xv-detail-card');
        const background = imageField(backgrounds, '设置当前聊天背景');
        if (item.background) backgrounds.append(button('恢复默认背景', async () => {
            item.background = '';
            await persist();
            applyThreadBackground();
            openSettings(item);
        }, 'xv-detail-row'));
        body.append(options, backgrounds);
        const actions = el('div', 'xv-detail-actions');
        body.append(actions);
        actions.append(button('保存设置', async () => {
            const value = nickname.value.trim();
            if (!value) return notice('名称不能为空。', 'warning');
            const [nextAvatar, nextBg] = await Promise.all([
                photo?.files[0] ? optimizeImage(photo.files[0], 320) : null,
                background.files[0] ? optimizeImage(background.files[0], 1280) : null
            ]);
            if (conversation(item.id) !== item) return;
            if (isPrimary(item.id)) await updatePrimary(value, nextAvatar ?? avatar(item));
            else {
                item.name = value;
                if (nextAvatar) item.avatar = nextAvatar;
                else if (removeAvatar) item.avatar = '';
            }
            if (nextBg) item.background = nextBg;
            if (active === item.id) renderTitle(item);
            await persist();
            applyThreadBackground();
            window.HomeShell.refresh();
            hideModal(root);
        }, 'xv-detail-row xv-detail-save'));
        actions.append(button('清空聊天记录', async () => {
            if (!confirm('清空「' + name(item) + '」的聊天记录？会话和设置会保留。')) return;
            stop(item.id);
            if (isPrimary(item.id)) {
                clearTimeout(window._pendingReplyTimer);
                window._pendingReplyTimer = null;
                window.cancelPartnerReply?.();
                messages = [];
                window.HomeShell?.setNativeUnread?.();
                displayedMessageCount = HISTORY_BATCH_SIZE;
                renderMessages();
                await saveData();
            } else {
                item.messages = [];
                if (active === item.id) threadMessageLimit = HISTORY_BATCH_SIZE;
                item.unread = 0;
                window.HomeShell?.refreshUnread?.();
                await persist();
                renderThread();
            }
            hideModal(root);
        }, 'xv-detail-row xv-danger'));
        if (grouped) actions.append(button('解散群聊', async () => {
            if (!confirm('解散「' + name(item) + '」？群聊及其聊天记录将被移除。')) return;
            removeGroup(item.id);
            await persist();
            hideModal(root);
            window.HomeShell.navigate('messages');
        }, 'xv-detail-row xv-danger'));
        showModal(root);
    }

    async function updatePrimary(value, photo) {
        settings.partnerName = value;
        settings.partnerAvatar = photo;
        localStorage.setItem('partnerName', value);
        localStorage.removeItem('partnerAvatar');
        updateAvatar(DOMElements.partner.avatar, photo);
        updateUI();
        renderMessages();
        await saveData();
    }

    function removeGroup(id) {
        stop(id);
        drafts.delete(id);
        data.groups = data.groups.filter(item => item.id !== id);
        window.HomeShell?.refreshUnread?.();
    }

    function openManager() {
        const {root, body} = detail('xv-manage', '会话管理');
        for (const item of data.roles) {
            const row = el('div', 'xv-row');
            const copy = el('span', 'xv-copy');
            copy.append(el('strong', '', name(item)));
            if (item.createdAt) {
                const date = new Date(item.createdAt);
                if (Number.isFinite(+date)) {
                    const created = el('time', 'xv-meta', '创建于 ' + date.toLocaleDateString('zh-CN'));
                    created.dateTime = date.toISOString();
                    copy.append(created);
                }
            }
            if (isPrimary(item.id)) copy.append(el('small', '', '总设置管理的梦角'));
            row.append(imageBadge(item), copy);
            if (data.roles.length > 1) row.append(button('删除角色', () => deleteRole(item), 'xv-action xv-danger'));
            body.append(row);
        }
        showModal(root);
    }

    async function deleteRole(item) {
        if (data.roles.length < 2 || !role(item.id)) return;
        const affected = data.groups.filter(group => group.members.includes(item.id));
        const descriptions = affected.map(group => group.name + (group.members.length === 2 ? '（将解散）' : '（移除该成员）'));
        if (!confirm('删除「' + name(item) + '」及其单聊记录？' +
            (descriptions.length ? '\n受影响的群聊：\n' + descriptions.join('\n') : ''))) return;
        const promote = isPrimary(item.id);
        data.removed ||= [];
        data.removed.push({id: item.id, name: name(item)});
        stop(item.id);
        if (promote) {
            clearTimeout(window._pendingReplyTimer);
            window._pendingReplyTimer = null;
            window.cancelPartnerReply?.();
        }
        for (const group of affected) {
            if (group.members.length === 2) removeGroup(group.id);
            else {
                stop(group.id, item.id);
                group.members = group.members.filter(id => id !== item.id);
            }
        }
        data.roles = data.roles.filter(candidate => candidate.id !== item.id);
        if (data.selected === item.id) data.selected = primary().id;
        if (promote) {
            const next = primary();
            messages = next.messages || [];
            const count = storedUnread(next);
            window.HomeShell?.setNativeUnread?.(count ? messages.filter(window.HomeShell.isIncoming).slice(-count) : []);
            delete next.unread;
            displayedMessageCount = HISTORY_BATCH_SIZE;
            await updatePrimary(next.name, next.avatar || '');
            delete next.messages;
        }
        drafts.delete(item.id);
        window.HomeShell?.refreshUnread?.();
        await persist();
        show('settings');
        window.HomeShell.refresh();
        openManager();
    }

    function mountStatsRolePicker() {
        const picker = $('stats-role-picker');
        const select = $('stats-role-select');
        const selected = active && role(active) ? active : current()?.id;
        select.replaceChildren(...(data?.roles || []).map(item => new Option(name(item), item.id)));
        if (selected) select.value = selected;
        picker.hidden = select.options.length < 2;
        const refresh = () => {
            $('batch-favorite-function').hidden = !isPrimary(select.value);
            renderStatsContent();
            const tab = document.querySelector('#stats-modal .stats-nav-btn.active')?.dataset.tab || 'stats';
            window.switchStatsTab(tab);
            if (tab === 'search') window._runMsgSearch();
        };
        select.onchange = refresh;
        refresh();
    }

    function statsThread() {
        const item = role($('stats-role-select')?.value) || primary();
        if (!item) return null;
        return {
            id: item.id, name: name(item), avatar: avatar(item), entries: history(item),
            removeFavorite(message) {
                message.favorited = false;
                if (isPrimary(item.id)) throttledSaveData();
                else persist().catch(fail);
                if (active === item.id) {
                    if (isPrimary(item.id)) renderMessages(true);
                    else renderThread();
                }
            }
        };
    }

    function mountRelationship(container) {
        if (!data || data.roles.length < 2) return;
        const wrapper = el('label', '', '首页梦角');
        const select = el('select');
        for (const item of data.roles) {
            const option = el('option', '', name(item));
            option.value = item.id;
            select.append(option);
        }
        select.value = current().id;
        select.onchange = () => {
            data.selected = select.value;
            checkPartnerDailyMood();
            window.HomeShell.refresh();
            persist().catch(fail);
        };
        wrapper.append(select);
        container.prepend(wrapper);
    }

    function choose(label, memberIds) {
        const candidates = (data?.roles || []).filter(item => !memberIds || memberIds.includes(item.id));
        if (candidates.length <= 1) {
            const item = candidates[0];
            return Promise.resolve(item ? {id: item.id, name: name(item)} : null);
        }
        return new Promise(resolve => {
            const {root, body} = modal('xv-choose-role', label);
            root.querySelector('.modal-content > button').onclick = () => resolve(null);
            for (const item of candidates) {
                const choice = button('', () => {
                    hideModal(root);
                    resolve({id: item.id, name: name(item)});
                }, 'xv-row');
                choice.append(imageBadge(item), el('span', '', name(item)));
                body.append(choice);
            }
            showModal(root);
        });
    }

    function addToSingle(id, message) {
        const item = id ? role(id) : primary();
        if (!item || isPartnerMessageBlockedByGame(message, item.id)) return;
        if (isPrimary(item.id)) {
            addMessage({id: Date.now() + Math.random(), timestamp: new Date(), type: 'normal', ...message});
            return;
        }
        append(item, {...message, roleId: message.sender === 'user' ? undefined : item.id}).catch(fail);
    }

    async function addSurveyResult(id, snapshot) {
        const item = conversation(id);
        if (!item) return false;
        const message = { sender: 'user', type: 'qa-survey-share', text: '问卷结果', qaSurvey: snapshot, status: 'sent' };
        if (!isPrimary(item.id)) return Boolean(await append(item, message));
        const added = addMessage({ id: uid(), timestamp: new Date(), ...message });
        if (!added) return false;
        await saveData();
        return true;
    }

    function commitTransferChanges(id, entries, reveal) {
        const item = role(id);
        if (!item) return;
        const native = isPrimary(id);
        const shown = window.HomeShell?.isViewingConversation?.(id) ?? active === id;
        const recent = entries.filter(entry => Date.now() - new Date(entry.timestamp).getTime() < 10_000);
        if (native) {
            const container = DOMElements.chatContainer;
            const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 90;
            renderMessages(!(reveal || (shown && nearBottom)));
            for (const entry of recent) window.HomeShell?.onMessage(entry, nearBottom);
            saveData().catch(fail);
        } else {
            for (const entry of recent) {
                if (!shown && window.HomeShell?.isIncoming?.(entry)) item.unread = storedUnread(item) + 1;
                window.HomeShell?.onConversationMessage?.(entry, describeMessage(entry, item));
            }
            if (!shown && recent.length) window.HomeShell?.refreshUnread?.();
            if (active === id) {
                renderThread();
                if (reveal) scrollThreadToEnd();
            }
            persist().catch(fail);
        }
        if (listVisible && listScreen) renderList();
    }

    function findMessageRow(item, messageId) {
        if (active !== item.id) openThread(item);
        const native = isPrimary(item.id);
        const container = native ? DOMElements.chatContainer : thread;
        const selector = `.message-wrapper[data-msg-id="${CSS.escape(String(messageId))}"]`;
        const find = () => container.querySelector(selector);
        let target = find();
        if (!target && (native || !item.members)) {
            const visible = history(item).filter(isVisibleChatMessage);
            const index = visible.findIndex(entry => String(entry.id) === String(messageId));
            if (index < 0) return null;
            const needed = visible.length - Math.max(0, index - 12);
            if (native) {
                displayedMessageCount = Math.max(displayedMessageCount, needed);
                renderMessages(true);
            } else {
                threadMessageLimit = Math.max(threadMessageLimit, needed);
                renderThread();
            }
            target = find();
        }
        return target;
    }

    function revealMessage(id, messageId) {
        const item = role(id);
        if (!item) return false;
        const target = findMessageRow(item, messageId);
        if (!target) return false;
        target.scrollIntoView({block: 'center', behavior: 'smooth'});
        target.classList.remove('reply-jump-flash');
        requestAnimationFrame(() => target.classList.add('reply-jump-flash'));
        setTimeout(() => target.classList.remove('reply-jump-flash'), 1_500);
        return true;
    }

    function literalSearch(value) {
        return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    }

    function searchableText(message, template) {
        if (!message.sender || message.sender === 'system' || !isVisibleChatMessage(message) ||
            (message.type && !['normal', 'image'].includes(message.type)) || typeof message.text !== 'string') return '';
        const text = message.text;
        if (!template || !/[<&]/.test(text)) return text;
        template.innerHTML = text.replace(/<br\s*\/?>/gi, '\n');
        template.content.querySelectorAll('style, script').forEach(node => node.remove());
        return template.content.textContent;
    }

    function markedText(text, pattern) {
        const fragment = document.createDocumentFragment();
        let offset = 0;
        for (const match of text.matchAll(pattern)) {
            fragment.append(text.slice(offset, match.index), el('mark', 'xv-search-mark', match[0]));
            offset = match.index + match[0].length;
        }
        fragment.append(text.slice(offset));
        return fragment;
    }

    function clearSearchMarks(marks) {
        for (const mark of marks) {
            const parent = mark.parentNode;
            if (!parent) continue;
            mark.replaceWith(mark.textContent);
            parent.normalize();
        }
    }

    function highlightMessage(row, pattern) {
        const container = row.closest('.chat-container');
        clearSearchMarks(container.querySelectorAll('.xv-search-mark'));
        const body = row.querySelector('.xv-message-text');
        if (!body) return;
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
            acceptNode(node) {
                if (node.nodeName === 'SCRIPT' || node.nodeName === 'STYLE') return NodeFilter.FILTER_REJECT;
                return node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR' ?
                    NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
        });
        const nodes = [];
        let text = '';
        while (walker.nextNode()) {
            const node = walker.currentNode;
            if (node.nodeName === 'BR') text += '\n';
            else {
                nodes.push({node, start: text.length});
                text += node.data;
            }
        }
        const matches = [...text.matchAll(pattern)];
        const marks = [];
        let matchIndex = 0;
        for (const {node, start} of nodes) {
            const end = start + node.length;
            while (matches[matchIndex] && matches[matchIndex].index + matches[matchIndex][0].length <= start) matchIndex++;
            if (!matches[matchIndex] || matches[matchIndex].index >= end) continue;
            const fragment = document.createDocumentFragment();
            let offset = 0;
            for (let i = matchIndex; matches[i] && matches[i].index < end; i++) {
                const from = Math.max(0, matches[i].index - start);
                const to = Math.min(node.length, matches[i].index + matches[i][0].length - start);
                const mark = el('mark', 'xv-search-mark', node.data.slice(from, to));
                marks.push(mark);
                fragment.append(node.data.slice(offset, from), mark);
                offset = to;
            }
            fragment.append(node.data.slice(offset));
            node.replaceWith(fragment);
        }
        if (marks.length) setTimeout(() => clearSearchMarks(marks), 2500);
    }

    function openChatSearch(item, details, opener) {
        const {root, body} = detail('xv-chat-search', '查找聊天内容');
        root.firstElementChild.querySelector('.hs-setting-top').remove();
        const bar = el('div', 'xv-search-bar');
        const field = el('label', 'xv-search-field');
        const icon = el('i', 'fas fa-search');
        icon.setAttribute('aria-hidden', 'true');
        const input = el('input');
        input.type = 'search';
        input.placeholder = '搜索关键词';
        input.enterKeyHint = 'search';
        input.setAttribute('aria-label', '搜索关键词');
        field.append(icon, input);
        const cancel = button('取消', () => {
            hideModal(root);
            opener.focus();
        }, 'xv-search-cancel');
        bar.append(field, cancel);
        const status = el('p', 'xv-search-status');
        status.setAttribute('aria-live', 'polite');
        const list = el('div', 'xv-search-results');
        const loadMore = button('显示更多', () => renderResults(false), 'xv-search-more');
        body.append(bar, status, list, loadMore);
        const template = isPrimary(item.id) ? el('template') : null;
        const dateFormat = new Intl.DateTimeFormat('zh-CN', {year:'numeric', month:'2-digit', day:'2-digit',
            hour:'2-digit', minute:'2-digit', hour12:false});
        const entries = history(item).slice().reverse().map(message => ({
            message, text: searchableText(message, template), time: new Date(message.timestamp ?? 0).getTime() || 0
        })).filter(entry => entry.text).sort((a, b) => b.time - a.time);
        let results = [];
        let offset = 0;
        let pattern;
        function renderResults(reset) {
            if (reset) {
                const query = input.value.trim();
                pattern = query ? literalSearch(query) : null;
                const firstMatch = pattern && new RegExp(pattern.source, 'iu');
                results = firstMatch ? entries.flatMap(entry => {
                    const match = firstMatch.exec(entry.text);
                    return match ? [{...entry, index: match.index, length: match[0].length}] : [];
                }) : [];
                offset = 0;
                list.replaceChildren();
                status.textContent = !query ? '输入关键词，查找当前聊天' :
                    results.length ? `${results.length} 条结果` : '没有找到含这个关键词的消息';
            }
            for (const {message, text, time, index, length} of results.slice(offset, offset + 60)) {
                const sendByMe = message.sender === 'user';
                const author = sendByMe ? {name: settings.myName || '我', avatar: settings.myAvatar} :
                    role(message.roleId) || (item.members ? {name: message.author || message.sender, avatar: message.avatar} : item);
                const result = button('', () => {
                    if (conversation(item.id) !== item || !history(item).includes(message)) return notice('这条消息已删除。');
                    hideModal(details);
                    const row = findMessageRow(item, message.id);
                    if (!row) return notice('找不到这条消息。');
                    highlightMessage(row, pattern);
                    row.focus({preventScroll: true});
                    requestAnimationFrame(() => row.scrollIntoView({block: 'center', behavior: 'instant'}));
                }, 'xv-search-result');
                const copy = el('span', 'xv-search-copy');
                const meta = el('span', 'xv-search-meta');
                meta.append(el('strong', '', sendByMe ? author.name : message.author || name(author)),
                    el('time', '', time && Number.isFinite(new Date(time).getTime()) ? dateFormat.format(time) : ''));
                const start = Math.max(0, index - 22);
                const end = Math.min(text.length, index + length + 42);
                const excerpt = el('span', 'xv-search-excerpt');
                excerpt.append(markedText((start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''), pattern));
                copy.append(meta, excerpt);
                result.append(imageBadge(author), copy);
                list.append(result);
            }
            offset += 60;
            loadMore.hidden = offset >= results.length;
        }
        input.addEventListener('input', event => { if (!event.isComposing) renderResults(true); });
        input.addEventListener('compositionend', () => renderResults(true));
        input.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            renderResults(true);
            input.blur();
        });
        renderResults(true);
        showModal(root);
        input.focus({preventScroll: true});
    }

    async function testCollectChatMessage() {
        const item = active ? conversation(active) : primary();
        if (!item || item.members) return '请先打开要测试的私聊。';
        if (settings.collectDreamReplies === false) return '请先打开「收集我的字卡」。';
        const result = await new Promise(resolve => {
            if (isPrimary(item.id)) {
                queueNativeDreamReplyCollection(null, resolve);
            } else {
                queueConversationDreamReplyCollection(item, null, resolve);
            }
        });
        return result ? '已收藏：' + result.text : '最近 6 条里没有可新增的收藏，或收藏设置已关闭。';
    }

    function queueRolePhoto(threadId,roleId) {
        const item = conversation(threadId);
        const speaker = role(roleId);
        if (!item || !speaker || window.GameQuiet?.holds(roleId)) return;
        window.PartnerPhotos?.randomChatPhoto(roleId).then(image => {
            if (!image || conversation(threadId) !== item || role(roleId) !== speaker || window.GameQuiet?.holds(roleId)) return;
            const message = {id:uid(),timestamp:new Date(),sender:name(speaker),author:name(speaker),
                avatar:avatar(speaker),roleId,image,type:'image',isSticker:false};
            if (isPrimary(threadId)) addMessage(message);
            else return append(item,message);
        }).catch(fail);
    }

    window.XavierConversations = {
        queueRolePhoto,
        testCollectChatMessage,
        init, mount, show, openNative: () => openThread(primary()), mountRelationship,
        homeProfile: () => current() ? {...settings, partnerName: name(current()), partnerAvatar: avatar(current())} : settings,
        homeKey: (value, roleId = current()?.id) => roleId && roleId !== SESSION_ID ? value + ':' + roleId : value,
        defaultBackgroundChanged: value => { defaultBackground = value; applyThreadBackground(); },
        onNativeMessage: () => { if (listVisible && listScreen) renderList(); },
        otherUnreadCount: () => {
            if (!data) return 0;
            return [...data.roles.slice(1), ...data.groups].reduce((sum, item) => sum + storedUnread(item), 0);
        },
        describeMessage,
        isMuted: id => Boolean(conversation(id || primary()?.id)?.muted),
        openById: id => { const item = conversation(id); if (!item) return false; openThread(item); return true; },
        isViewingAdditionalConversation: () => Boolean(active && !isPrimary(active)),
        watchContext(id = active) {
            const item = conversation(id) || (id ? null : primary());
            if (!item) return null;
            return {
                id: item.id, name: name(item), group: Boolean(item.members),
                members: (item.members || [item.id]).map(id => role(id)).filter(Boolean)
                    .map(person => ({id: person.id, name: name(person), avatar: avatar(person)}))
            };
        },
        starGroups() {
            return (data?.groups || []).map(item => ({
                id: item.id, name: name(item),
                members: item.members.filter(id => role(id)).map(id => ({id, name: name(role(id))})),
                games: item.messages.map(message => message.starGame).filter(Boolean)
            }));
        },
        async postStarGame(id, game) {
            const item = group(id);
            if (!item) return false;
            return Boolean(await append(item, {sender: 'system', type: 'system', text: '暗牌夺星', starGame: game}));
        },
        saveStarGame() { return persist(); },
        statusHistory(id) {
            const item = conversation(id);
            return item ? history(item).filter(entry => entry.type === 'status-moment') : [];
        },
        sendStatus(id, message) {
            const item = conversation(id);
            if (!item || (message.sender !== 'user' && item.members && !item.members.includes(message.roleId))) return false;
            if (isPrimary(id)) {
                if (isPartnerMessageBlockedByGame(message, id)) return false;
                addMessage(message);
            } else {
                append(item, message).catch(fail);
            }
            return true;
        },
        async addWatchResult(id, summary) {
            const item=conversation(id);
            if(!item)return false;
            if(history(item).some(message=>message.watchResult?.watchId===summary.watchId))return true;
            const message={id:'watch-result-'+summary.watchId,sender:null,type:'watch-room-result',
                text:'[一起看] '+Math.floor(summary.elapsed/60000)+'分钟',watchResult:summary,timestamp:new Date()};
            if(isPrimary(item.id)){
                addMessage(message);
                await saveData();
            }else await append(item,message);
            return true;
        },
        profiles: () => data?.roles.map(item => ({id: item.id, name: name(item), avatar: avatar(item)})) || [],
        transferThreads: () => data?.roles.map(item => ({id: item.id, name: name(item), avatar: avatar(item), entries: history(item)})) || [],
        mountStatsRolePicker, statsThread,
        commitTransferChanges, revealTransfer: revealMessage, revealMessage,
        saveMusicInviteChanges: () => persist().catch(fail),
        primaryId: () => primary()?.id,
        homeId: () => current()?.id,
        openConversationId: () => active,
        refreshTypingIndicator: renderThread,
        startProactiveRound, clearProactiveRounds,
        cancelRepliesForGame(roleId) {
            if (!roleId) return;
            for (const id of timers.keys()) stop(id, roleId);
        },
        chatBlockReconciled(id, text) {
            const item = role(id);
            if (item && !isPrimary(id)) schedule(item, [id], text);
        },
        profile: id => role(id) ? {id, name: name(role(id)), avatar: avatar(role(id))} : null,
        updateAppearance: async (id, kind, value) => {
            const item = role(id);
            if (!item) return;
            if (isPrimary(id)) await updatePrimary(kind === 'name' ? value : name(item), kind === 'avatar' ? value : avatar(item));
            else {
                item[kind === 'avatar' ? 'avatar' : 'name'] = value;
                await persist();
                if (active === id) { renderTitle(item); renderThread(); }
            }
            window.HomeShell?.refresh();
            if (listVisible && listScreen) renderList();
        },
        activeId: () => active && role(active) ? active : current()?.id,
        addActivityMessage(id, message) {
            const item = conversation(id);
            if (item?.members) append(item,message).catch(fail);
            else if (item) addToSingle(id,message);
        },
        async setRoleWallpaper(id, source) {
            const item = id ? role(id) : primary();
            if (!item || typeof source !== 'string' || !source) return false;
            const previous = item.background;
            item.background = source;
            try {
                await persist();
            } catch (error) {
                if (item.background === source) item.background = previous;
                throw error;
            }
            applyThreadBackground();
            return true;
        },
        phoneThreads(id) {
            const partner = role(id);
            if (!partner) return [];
            return [partner,...data.groups.filter(item => item.members.includes(id))].map(item => ({
                id:item.id, name:name(item), avatar:avatar(item), messages:history(item), background:bg(item),
                describe:message => preview(item,message) || ''
            }));
        },
        async phoneSend(id, threadId, fields) {
            const partner = role(id);
            const item = conversation(threadId);
            if (!partner || !item || (item.members ? !item.members.includes(id) :
                threadId !== id || window.PartnerWeChat.isBlocked(id))) return false;
            const entry = {...fields,id:uid(),timestamp:new Date().toISOString(),type:fields.type || 'normal',
                sender:name(partner),author:name(partner),roleId:id,avatar:avatar(partner),phoneAuthorId:id};
            if (!isPrimary(threadId)) return Boolean(await append(item,entry));
            if (!addMessage(entry)) return false;
            await saveData();
            return true;
        },
        callHistory(id) {
            const item = id ? role(id) : primary();
            return item ? history(item).filter(message => message.type === 'call-event') : [];
        },
        flightHistory(id) {
            const item = conversation(id);
            if (!item) return [];
            return history(item).flatMap(message => {
                const result = message.activityInvite?.result || message.memoryMatchResult;
                return result?.key === 'flight' ? [result] : [];
            });
        },
        choose, addToSingle, addSurveyResult, sendFromComposer
    };
})();
