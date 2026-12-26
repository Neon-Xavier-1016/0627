(() => {
    const day = 86400000;
    const user = () => ({name: settings.myName || '我', avatar: settings.myAvatar});
    const timestamp = entry => +new Date(entry?.timestamp || 0);
    const date = new Intl.DateTimeFormat('zh-CN', {month:'numeric', day:'numeric'});
    const time = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const searchDate = new Intl.DateTimeFormat('zh-CN',{
        year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false
    });
    const stateKey = id => getStorageKey('partnerWechat:' + id);
    const nextChange = now => now + (2 + Math.floor(Math.random() * 6)) * day;
    const unblockTimers = new Map();

    function prefs(id, thread) {
        try { return JSON.parse(localStorage.getItem(stateKey(id)))?.[thread] || {}; }
        catch { return {}; }
    }

    function save(id, thread, fields) {
        const key = stateKey(id);
        const all = JSON.parse(localStorage.getItem(key) || '{}');
        all[thread] = {...all[thread], ...fields};
        localStorage.setItem(key, JSON.stringify(all));
    }

    async function setWallpaper(id, source, thread = id) {
        const photos = await window.PartnerPhotos.library(id);
        const photo = photos.find(item => item.src === source);
        if (!photo) return false;
        save(id,thread,{wallpaper:photo.id,wallpaperAt:nextChange(Date.now())});
        return true;
    }

    function isBlocked(id) {
        if (!id) return false;
        const {blocked, unblockAt} = prefs(id,id);
        return Boolean(blocked && (!unblockAt || Date.now() < unblockAt));
    }

    function unblockAfterExit(id) {
        if (!id || !isBlocked(id)) return;
        const key = stateKey(id);
        const now = Date.now();
        const unblockAt = prefs(id,id).unblockAt || now + 30000 + Math.floor(Math.random() * 90001);
        const wait = unblockAt - now;
        save(id,id,{unblockAt});
        clearTimeout(unblockTimers.get(key));
        unblockTimers.set(key,setTimeout(() => {
            unblockTimers.delete(key);
            if (stateKey(id) !== key || prefs(id,id).unblockAt !== unblockAt) return;
            save(id,id,{blocked:false,unblockAt:0});
            window.ChatBlock?.sync();
        },wait));
    }

    async function chatWallpaper(id,thread) {
        const now = window.GameQuiet?.phoneTime(id) ?? Date.now();
        if (thread === id) {
            const choices = await window.PartnerPhotos.wallpaperChoices(id);
            const state = prefs(id,thread);
            if (choices.length && !(state.wallpaperAt > now)) {
                const others = choices.filter(photo => photo.id !== state.wallpaper);
                const selected = others[Math.floor(Math.random() * others.length)] || choices[0];
                save(id,thread,{wallpaper:state.wallpaper && !state.wallpaperAt ? state.wallpaper : selected.id,
                    wallpaperAt:nextChange(now)});
            }
        }
        const state = prefs(id,thread);
        if (!state.wallpaper) return '';
        return (await window.PartnerPhotos.library(id)).find(item => item.id === state.wallpaper)?.src || '';
    }

    function nameFor(id, thread) {
        if (thread.id !== id) return thread.name;
        let value = prefs(id,id);
        const now = window.GameQuiet?.phoneTime(id) ?? Date.now();
        const pool = (Array.isArray(settings.imagePool?.myNamePool) ? settings.imagePool.myNamePool : [])
            .filter(name => typeof name === 'string' && name.trim());
        if (!value.renameAt || now >= value.renameAt || (pool.length && !pool.includes(value.remark))) {
            const names = [...new Set(pool)].filter(name => name !== value.remark);
            const remark = names.length ? names[Math.floor(Math.random() * names.length)] :
                (pool[0] || user().name);
            value = {...value,remark,renameAt:nextChange(now)};
            if (!value.manualPin) value.pinned = Math.random() < .6;
            save(id,id,value);
        }
        return pool.length ? value.remark || user().name : user().name;
    }

    function node(tag, cls, text) {
        const item = document.createElement(tag);
        if (cls) item.className = cls;
        if (text !== undefined) item.textContent = text;
        return item;
    }
    function button(text, click, cls) {
        const item = node('button',cls,text);
        item.type = 'button';
        item.onclick = click;
        return item;
    }
    function image(src, alt = '') {
        const item = node('img');
        item.src = src;
        item.alt = alt;
        item.loading = 'lazy';
        return item;
    }
    function avatar(profile) {
        const item = node('span','pw-avatar',profile.avatar ? undefined : Array.from(profile.name || '我')[0]);
        if (profile.avatar) item.append(image(profile.avatar));
        return item;
    }

    function favoritesFor(id, threads) {
        const key = stateKey(id) + ':favorites';
        let saved;
        try { saved = JSON.parse(localStorage.getItem(key) || '{}'); }
        catch { saved = {}; }
        const cutoff = window.GameQuiet?.phoneTime(id) ?? Date.now();
        let changed = false;
        for (const thread of threads) {
            for (const entry of thread.messages) {
                const at = timestamp(entry);
                if (entry.sender !== 'user' || (entry.type && entry.type !== 'normal') ||
                    entry.chatBlockTipId || !entry.text || !at || at >= cutoff) continue;
                const sentences = entry.text.match(/[^。！？!？?…；;\n]+[。！？!？?…；;]*/g) || [];
                sentences.forEach((sentence,index) => {
                    const text = sentence.trim();
                    if (!text) return;
                    const source = thread.id + ':' + (entry.id || at) + ':' + index;
                    let hash = 2166136261;
                    for (const char of key + '|' + source + '|' + text) hash = Math.imul(hash ^ char.codePointAt(0),16777619);
                    hash = Math.imul(hash ^ (hash >>> 16),0x85ebca6b);
                    hash = Math.imul(hash ^ (hash >>> 13),0xc2b2ae35);
                    hash ^= hash >>> 16;
                    if ((hash >>> 0) / 4294967296 >= .05 || saved[source]) return;
                    saved[source] = {text,at};
                    changed = true;
                });
            }
        }
        if (changed) {
            try { localStorage.setItem(key,JSON.stringify(saved)); }
            catch (error) { console.warn('保存手机收藏失败',error); }
        }
        return Object.entries(saved).map(([source,entry]) => ({...entry,source}))
            .sort((a,b) => b.at - a.at);
    }

    function open(container, person, desktop) {
        const id = person.id;
        const conversations = window.XavierConversations;
        const moments = window.moments;
        const root = node('section','partner-wechat pw-moments-host');
        const phone = container.closest('dialog');
        const stack = [{view:'messages'}];
        let content, badge, refreshView, renderedState, busy = false;
        let timer;
        container.replaceChildren(root);
        container.partnerPhoneBack = back;
        phone?.addEventListener('close',cleanup,{once:true});
        timer = setInterval(refresh, 2400);
        chatWallpaper(id,id).catch(console.error);
        favoritesFor(id,conversations.phoneThreads(id));
        render();

        function cleanup() {
            clearInterval(timer);
            phone?.removeEventListener('close',cleanup);
        }
        function back() {
            if (stack.length === 1) {
                cleanup();
                desktop();
            } else {
                stack.pop();
                render();
            }
            return true;
        }
        function go(view, fields = {}) {
            stack.push({view,...fields});
            render();
        }
        function tab(view) {
            stack.splice(0,stack.length,{view});
            render();
        }
        function refresh() {
            if (!root.isConnected || (phone && !phone.open)) return cleanup();
            if (badge) badge.hidden = !hasMomentBadge();
            refreshView?.();
        }

        function unreadMoments() {
            const read = new Set(prefs(id,'momentInbox').read || []);
            return moments.phoneActivity(id).filter(activity => activity.pending !== false && !read.has(activity.key));
        }

        function hasMomentBadge() {
            const seenAt = prefs(id,'momentInbox').feedSeenAt || 0;
            return unreadMoments().length > 0 || moments.phoneFeed(id,'me').some(post =>
                post.timestamp > seenAt && !moments.phoneLiked(post,id) &&
                !(post.comments || []).some(comment => moments.phoneCommentOwner(comment) === id));
        }

        function openActivity(markRead) {
            const items = moments.phoneActivity(id);
            const unseen = unreadMoments();
            if (unseen.length) save(id,'momentInbox',{read:items.map(item => item.key)});
            go('activity',{items:markRead ? unseen : items,unreadOnly:markRead});
        }
        async function mutate(action, success = render) {
            if (busy) return;
            busy = true;
            const panel = content;
            try {
                await action();
                if (panel.isConnected) success();
            } catch (error) {
                console.error('[手机微信]', error);
                if (panel.isConnected) panel.append(node('p','pw-empty','操作未完成，请重试'));
            } finally { busy = false; }
        }
        function visible(thread) {
            const cutoff = prefs(id,thread.id).clearedAt || 0;
            return thread.messages.filter(entry => timestamp(entry) > cutoff && !entry.chatBlockTipId && entry.type !== 'chat-block-tip');
        }
        function favoriteMessageKey(thread, entry) {
            return thread.id + ':' + (entry.id || timestamp(entry));
        }

        function jumpToFavorite(favorite, status) {
            const key = favorite.source.slice(0,favorite.source.lastIndexOf(':'));
            for (const thread of threads()) {
                const entry = visible(thread).find(message =>
                    favoriteMessageKey(thread,message) === key && message.sender === 'user' &&
                    (!message.type || message.type === 'normal') &&
                    timestamp(message) === favorite.at && message.text?.includes(favorite.text));
                if (entry) {
                    go('chat',{threadId:thread.id, favoriteKey:key});
                    return;
                }
            }
            status.textContent = '';
            requestAnimationFrame(() => { status.textContent = '聊天记录已被删除'; });
        }

        function sentByMe(entry) {
            return entry.sender !== 'user' && (entry.phoneAuthorId || entry.roleId || id) === id;
        }
        function threads() {
            nameFor(id,{id});
            return conversations.phoneThreads(id).sort((a,b) =>
                Number(Boolean(prefs(id,b.id).pinned)) - Number(Boolean(prefs(id,a.id).pinned)) ||
                timestamp(visible(b).at(-1)) - timestamp(visible(a).at(-1)));
        }
        function pickPhotos(onPick) { go('photos',{onPick}); }
        function chooseBackground(title,album,apply) {
            const panel = content;
            return mutate(async () => {
                const photo = await window.PartnerPhotos.chooseImage(id,{title,album});
                if (!photo || !panel.isConnected) return;
                if (!photo.id) await window.PartnerPhotos.addToAlbum(id,album,photo.src,photo.name);
                await apply(photo.src);
                if (panel.isConnected) render();
            },() => {});
        }
        function render() {
            if (content && renderedState) renderedState.scroll = content.scrollTop;
            refreshView = null;
            badge = null;
            const state = stack.at(-1);
            renderedState = state;
            const {view} = state;
            const thread = state.threadId ? threads().find(item => item.id === state.threadId) : null;
            if (state.threadId && !thread) return back();
            const header = view === 'chat' ? chatHeader(thread) : node('header','pw-header');
            if (view !== 'chat' && stack.length > 1) {
                const previous = button('‹',back,'pw-round');
                previous.setAttribute('aria-label','返回');
                header.append(previous);
            }
            const titles = {messages:'消息',feed:'朋友圈',favorites:'收藏',details:'聊天详情',
                photos:'从图库选择',editor:state.post ? '编辑朋友圈' : '发朋友圈',profile:'朋友圈',search:'查找聊天内容',
                signature:'编辑个签',reply:'回复',image:'照片',activity:'与我的互动消息',pins:'置顶',post:'详情'};
            if (view !== 'chat') header.append(node('h2','',view === 'pins' && state.owner
                ? viewerProfile(state.owner).name + '的置顶'
                : (view === 'profile' ? viewerProfile(state.owner).name : titles[view])));
            if (view === 'post' && moments.phoneOwner(state.post) === id) {
                header.append(button('…',() => openPostMenu(state.post),'pw-round'));
            }
            content = node('main','pw-content pw-' + view);
            if (view === 'profile') content.classList.add('pw-moment-list');
            if (view === 'search') root.replaceChildren(content);
            else root.replaceChildren(header,content);
            header.hidden = view === 'feed';
            if (view === 'messages' || view === 'feed' || view === 'favorites') {
                const nav = node('nav','pw-tabs');
                const navButton = (label, icon, page) => {
                    const control = button('',() => tab(page));
                    control.append(node('i',icon),node('span','',label));
                    control.setAttribute('aria-pressed',String(view === page));
                    return control;
                };
                const messages = navButton('消息','far fa-comment-dots','messages');
                const feed = navButton('朋友圈','fas fa-camera','feed');
                const favorites = navButton('收藏','far fa-star','favorites');
                messages.setAttribute('aria-pressed',String(view === 'messages'));
                feed.setAttribute('aria-pressed',String(view === 'feed'));
                badge = node('i','pw-dot');
                badge.hidden = !hasMomentBadge();
                badge.setAttribute('aria-label','有未读朋友圈消息');
                feed.append(badge);
                nav.append(messages,feed,favorites);
                root.append(nav);
            }
            if (view === 'messages') showMessages();
            if (view === 'chat') showChat(thread,state);
            if (view === 'details') showDetails(thread);
            if (view === 'search') showSearch(thread);
            if (view === 'photos') showPhotoPicker(state);
            if (view === 'feed') showFeed(state);
            if (view === 'profile' || view === 'pins' || view === 'post') showNativeAlbum(state);
            if (view === 'activity') showActivity(state);
            if (view === 'editor') showEditor(state);
            if (view === 'reply') showReply(state);
            if (view === 'signature') showSignature(state);
            if (view === 'image') content.append(image(state.source,'朋友圈照片'));
            if (view === 'favorites') {
                const saved = favoritesFor(id,conversations.phoneThreads(id));
                const status = node('p','pw-favorite-status');
                status.setAttribute('role','status');
                content.append(status);
                for (const entry of saved) {
                    const row = button('',() => jumpToFavorite(entry,status),'pw-favorite');
                    row.append(node('span','pw-favorite-text',entry.text),node('time','',date.format(entry.at)));
                    content.append(row);
                }
                if (!saved.length) content.append(node('p','pw-empty','暂无收藏'));
            }
            if (view !== 'chat') content.scrollTop = state.scroll || 0;
        }

        function showMessages() {
            let previous;
            const list = content;
            refreshView = () => {
                const rows = threads().map(thread => {
                    const last = visible(thread).at(-1);
                    const setting = prefs(id,thread.id);
                    return {thread,last,setting,name:nameFor(id,thread),
                        unread:visible(thread).filter(entry => entry.sender === 'user' && timestamp(entry) > (setting.readAt || 0)).length};
                });
                const signature = JSON.stringify(rows.map(({thread,last,setting,name,unread}) =>
                    [thread.id,thread.avatar,last?.id,last?.text,setting.pinned,setting.muted,name,unread]));
                if (signature === previous) return;
                previous = signature;
                list.replaceChildren(...rows.map(({thread,last,setting,name,unread}) => {
                    const row = button('',() => go('chat',{threadId:thread.id}), 'xv-row pw-thread-row');
                    if (setting.pinned) row.dataset.pinned = '';
                    const portrait = node('span','xv-row-avatar');
                    const face = avatar(thread.id === id ? user() : thread);
                    face.classList.add('xv-avatar');
                    portrait.append(face);
                    if (unread) portrait.append(setting.muted ? node('span','xv-unread-dot') :
                        node('span','hs-badge xv-unread',unread > 99 ? '99+' : unread));
                    const text = node('span','xv-copy pw-thread-text');
                    text.append(node('strong','',name),node('small','',last ? thread.describe(last) : '暂无消息'));
                    const stamp = node('small','xv-row-meta pw-thread-time',last ?
                        (+new Date() - timestamp(last) < day ? time.format(timestamp(last)) : date.format(timestamp(last))) : '');
                    if (setting.muted) stamp.append(node('i','fas fa-bell-slash'));
                    row.append(portrait,text,stamp);
                    return row;
                }));
            };
            refreshView();
        }

        function chatHeader(thread) {
            const header = node('header','header pw-native-chat-header');
            const inner = node('div','header-inner');
            const toolbar = node('div');
            toolbar.dataset.original = 'hs-chat-toolbar';
            const control = (original,label,fallback,action) => {
                const item = button('',action);
                item.dataset.original = original;
                item.setAttribute('aria-label',label);
                const icon = document.querySelector('#' + original + ' svg');
                if (icon) item.append(icon.cloneNode(true));
                else item.textContent = fallback;
                return item;
            };
            toolbar.append(control('hs-chat-back','返回','‹',back));
            const counterpart = thread.id === id ? user() : thread;
            const account = node('div','user-info');
            const portrait = node('div','avatar-container');
            portrait.dataset.original = 'partner-avatar-container';
            const picture = avatar(counterpart);
            picture.classList.add('avatar');
            const nativeShape = document.getElementById(thread.id === id ? 'my-avatar-container' : 'partner-avatar-container');
            if (nativeShape) for (const shape of nativeShape.classList) {
                if (shape.startsWith('avatar-shape-')) portrait.classList.add(shape);
            }
            portrait.append(picture);
            const name = node('div','username',nameFor(id,thread));
            name.dataset.original = 'partner-name';
            account.append(name,portrait);
            if (thread.id === id) {
                const status = node('div','status');
                status.dataset.original = 'partner-status';
                status.append(node('span','',settings.myStatus || '在线'));
                account.append(status);
            }
            inner.append(toolbar,account,control('hs-chat-more','聊天详情','…',() => go('details',{threadId:thread.id})));
            header.append(inner);
            return header;
        }

        function showChat(thread, state) {
            const body = content;
            body.classList.add('chat-container');
            chatWallpaper(id,thread.id).then(source => {
                const wallpaper = person.appearance?.chatBackground || source || thread.background;
                if (wallpaper && body.isConnected) {
                    body.style.backgroundImage = 'url(' + JSON.stringify(wallpaper) + ')';
                    body.classList.add('pw-chat-wallpaper');
                }
            }).catch(console.error);
            const list = node('div','pw-bubbles');
            body.append(list);
            let previousCount;
            let limit = state.limit || 80;
            const entries = visible(thread);
            const targetIndex = state.searchTarget != null
                ? entries.findIndex(entry => entry.id === state.searchTarget)
                : state.favoriteKey ? entries.findIndex(entry => favoriteMessageKey(thread,entry) === state.favoriteKey) : -1;
            delete state.searchTarget;
            if (targetIndex >= 0) limit = Math.max(limit,entries.length - targetIndex + 20);
            refreshView = () => {
                const entries = visible(threads().find(item => item.id === thread.id) || thread);
                const signature = entries.map(entry => [entry.id,entry.text,entry.image?.length]).join('|');
                if (signature === previousCount) return;
                const nearBottom = !previousCount || body.scrollHeight - body.clientHeight - body.scrollTop < 95;
                previousCount = signature;
                list.replaceChildren();
                if (entries.length > limit) list.append(button('更早的消息',() => {
                    limit += 80;
                    state.limit = limit;
                    previousCount = null;
                    refreshView();
                    body.scrollTop = 0;
                },'pw-more'));
                const shown = entries.slice(-limit);
                if (window.renderPartnerPhoneMessages) {
                    list.append(window.renderPartnerPhoneMessages(shown,thread,person,
                        {...user(),name:nameFor(id,{id})},source => go('image',{source})));
                } else for (const entry of shown) {
                    const row = messageRow(entry,thread);
                    row.dataset.id = String(entry.id);
                    list.append(row);
                }
                if (!entries.length) list.append(node('p','pw-empty','暂无消息'));
                const latest = entries.reduce((value, entry) => Math.max(value,timestamp(entry)),0);
                if (latest > (prefs(id,thread.id).readAt || 0)) save(id,thread.id,{readAt:latest});
                if (nearBottom) body.scrollTop = body.scrollHeight;
            };
            refreshView();
            if (targetIndex >= 0) {
                const entry = entries[targetIndex];
                const target = [...list.children].find(row => row.dataset.id === String(entry.id));
                if (target) {
                    target.classList.add('pw-favorite-target');
                    target.addEventListener('animationend',event => {
                        if (event.animationName === 'pw-favorite-flash') target.classList.remove('pw-favorite-target');
                    });
                    target.tabIndex = -1;
                    requestAnimationFrame(() => {
                        if (!target.isConnected) return;
                        target.focus({preventScroll:true});
                        target.scrollIntoView({block:'center'});
                    });
                }
            }

            const input = node('textarea','message-input pw-native-input');
            input.rows = 1;
            input.autocomplete = 'off';
            input.setAttribute('aria-label','发消息');
            input.value = state.draft || '';
            input.oninput = () => { state.draft = input.value; };
            const composer = node('form','input-area chat-composer pw-original-composer');
            const send = fields => mutate(async () => {
                if (!await conversations.phoneSend(id,thread.id,fields)) throw new Error('Message unavailable');
            },() => {
                state.draft = '';
                input.value = '';
                submit.hidden = true;
                showPanel('');
                refreshView();
                body.scrollTop = body.scrollHeight;
            });
            const panel = node('div','sticker-picker-popover pw-native-stickers');
            panel.hidden = true;
            const tools = node('div','pw-native-media-panel');
            tools.hidden = true;
            tools.setAttribute('role','group');
            tools.setAttribute('aria-label','聊天工具');
            const toggle = button('',() => {
                const opening = panel.hidden;
                showPanel(opening ? 'stickers' : '');
                if (opening) renderStickers(false);
            },'input-btn composer-line-btn combo-btn');
            toggle.setAttribute('aria-label','表情和拍一拍');
            toggle.setAttribute('aria-expanded','false');
            toggle.append(node('i','far fa-face-smile'));
            const add = button('',() => {
                showPanel(tools.hidden ? 'tools' : '');
            },'input-btn composer-line-btn pw-media-toggle');
            add.setAttribute('aria-label','更多聊天工具');
            add.setAttribute('aria-expanded','false');
            add.append(node('span','composer-plus'));
            const submit = node('button','pw-native-send','发送');
            submit.hidden = !input.value.trim();
            input.oninput = () => {
                state.draft = input.value;
                submit.hidden = !input.value.trim();
            };
            input.onkeydown = event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                    event.preventDefault();
                    if (input.value.trim()) send({text:input.value.trim()});
                }
            };
            const continueControl = node('div','continue-btn-wrapper');
            const autoReply = node('button','action-btn input-btn composer-line-btn');
            autoReply.type = 'button';
            autoReply.disabled = true;
            autoReply.setAttribute('aria-label','查看手机时自动回复暂停');
            autoReply.append(node('i','far fa-comment'));
            continueControl.append(autoReply);
            const buttons = node('div','input-buttons');
            buttons.append(toggle,add,submit,panel);
            composer.append(continueControl,input,buttons);
            composer.onsubmit = event => {
                event.preventDefault();
                if (input.value.trim()) send({text:input.value.trim()});
            };
            const media = [
                ['chat-watch-room-btn','观影厅','fa-film',() => window.WatchRoom.phoneInvite(id,thread.id)],
                ['attachment-btn','发送图片','fa-image',() => pickPhotos(async source => {
                    if (!await conversations.phoneSend(id,thread.id,{image:source,type:'image'})) throw new Error('图片未发出');
                    back();
                })],
                ['call-toolbar-btn','视频通话','fa-video',() => send({
                    text:user().name + '无法接听' + person.name + '的来电', type:'call-event',
                    callIcon:'fa-phone-slash', callDisposition:'unanswered', callDirection:'outgoing',
                })],
                ['chat-music-btn','悬浮音乐播放器','fa-music',() => window.MusicInvite.phoneInvite(id)],
                ['chat-moment-status-btn','此刻状态','fa-heart',() => shareStatus()],
                ['chat-games-btn','游戏','fa-gamepad',() => moments.phoneMenu([
                    ...Object.entries(window.ChatGames.activityNames).map(([kind,label]) =>
                        ({label,action:() => runTool(() => window.ChatGames.phoneInvite(kind,id,thread.id))})),
                    {label:'飞行棋',action:() => runTool(() => window.FlightChess.phoneInvite(id,thread.id))},
                ],root)],
                ['chat-transfer-btn','转账',null,() => window.ChatTransfers.sendFromRole(id)],
                ['chat-red-packet-btn','红包',null,() => window.ChatRedPackets.sendFromRole(id)],
            ];
            const showPanel = type => {
                tools.hidden = type !== 'tools';
                panel.hidden = type !== 'stickers';
                panel.classList.toggle('active',!panel.hidden);
                add.setAttribute('aria-expanded',String(!tools.hidden));
                toggle.setAttribute('aria-expanded',String(!panel.hidden));
            };
            function runTool(action) {
                mutate(async () => {
                    const result = await action();
                    if (!result) throw new Error('操作未完成');
                },() => {
                    refreshView();
                    body.scrollTop = body.scrollHeight;
                });
            }
            function shareStatus() {
                const options = window.MomentStatus.phoneOptions(id);
                moments.phoneMenu(options.map(option => ({
                    label:option.label,action:() => runTool(() => conversations.phoneSend(id,thread.id,option.message))
                })),root);
            }
            for (const [original,label,icon,action] of media) {
                if (thread.id !== id && !['chat-watch-room-btn','attachment-btn','chat-games-btn'].includes(original)) continue;
                const control = document.getElementById(original)?.cloneNode(true) ||
                    button('',null,'input-btn');
                control.removeAttribute('id');
                control.removeAttribute('hidden');
                control.removeAttribute('style');
                control.removeAttribute('onclick');
                control.type = 'button';
                control.disabled = false;
                control.classList.add('input-btn');
                control.setAttribute('aria-label',label);
                control.title = label;
                if (!control.children.length && icon) control.append(node('i','fas ' + icon));
                if (!control.children.length && original === 'chat-transfer-btn') control.append(node('span','transfer-menu-icon','⇄'));
                if (!control.children.length && original === 'chat-red-packet-btn') control.append(node('span','rp-envelope','¥'));
                control.onclick = () => {
                    showPanel('');
                    if (['attachment-btn','call-toolbar-btn','chat-games-btn','chat-moment-status-btn'].includes(original)) action();
                    else runTool(action);
                };
                tools.append(control);
            }
            function renderStickers(pokes) {
                const tabs = node('div','combo-tabs-header');
                const stickers = button('',() => renderStickers(false),'combo-tab-btn');
                stickers.append(node('i','fas fa-user'),document.createTextNode(' 我'));
                const poke = button('拍一拍',() => renderStickers(true),'combo-tab-btn');
                (pokes ? poke : stickers).classList.add('active');
                stickers.setAttribute('aria-pressed',String(!pokes));
                poke.setAttribute('aria-pressed',String(pokes));
                tabs.append(stickers,poke);
                const items = node('div','combo-content-area');
                if (pokes) {
                    const texts = typeof customPokes !== 'undefined' ? customPokes : [];
                    const pool = texts.length ? texts : (typeof CONSTANTS !== 'undefined' ? CONSTANTS.POKE_ACTIONS : []) || [];
                    for (const text of new Set(pool)) items.append(button(text,() => {
                        send({type:'system',text:window._formatPartnerPokeText?.(person.name + ' ' + text) || (person.name + ' ' + text)});
                    },'pw-poke'));
                } else {
                    const grid = node('div','pw-sticker-grid');
                    for (const src of window.StickerAssets?.available(id) || []) {
                        const tile = button('',() => send({image:src,type:'sticker',isSticker:true}));
                        tile.append(image(src,'发送表情'));
                        grid.append(tile);
                    }
                    items.append(grid);
                }
                panel.replaceChildren(tabs,items);
            }
            const footer = node('div','input-area-wrapper pw-native-composer-wrap');
            footer.append(composer,tools);
            root.append(footer);

            if (thread.id === id && isBlocked(id)) {
                for (const field of composer.elements) field.disabled = true;
                composer.append(node('small','pw-empty','当前无法发送消息'));
            }
        }

        function messageProfile(entry) {
            if (entry.sender === 'user') return {...user(),name:nameFor(id,{id})};
            if (entry.sender === 'system' || entry.type === 'system' || entry.type === 'call-event') {
                return {name:entry.author || '系统'};
            }
            return sentByMe(entry) ? person :
                conversations.profile(entry.roleId) || {name:entry.author || entry.sender,avatar:entry.avatar};
        }

        function messageRow(entry,thread) {
            if (entry.type === 'system' || entry.type === 'call-event') return node('p','pw-system',thread.describe(entry));
            const own = sentByMe(entry);
            const profile = messageProfile(entry);
            const row = node('div','pw-bubble-row');
            row.dataset.own = String(own);
            const bubble = node('div','pw-bubble');
            if (thread.id !== id && !own) bubble.append(node('small','',profile.name));
            if (entry.image) bubble.append(image(entry.image, entry.isSticker ? '表情' : '照片'));
            if (entry.text || !entry.image) bubble.append(node('span','',entry.text || thread.describe(entry)));
            row.append(avatar(profile),bubble);
            return row;
        }

        function showDetails(thread) {
            const setting = prefs(id,thread.id);
            const layout = node('div','xv-settings xv-chat-detail');
            const options = node('div','xv-detail-card');
            const backgrounds = node('div','xv-detail-card');
            const actions = node('div','xv-detail-actions');
            const row = (label,action,icon) => {
                const control = button(label,action,'xv-detail-row');
                if (icon) {
                    const symbol = node('i','fas ' + icon);
                    symbol.setAttribute('aria-hidden','true');
                    control.append(symbol);
                }
                return control;
            };
            function toggle(label, field) {
                const item = node('label','xv-detail-row',label);
                const input = node('input','pw-detail-switch');
                input.type = 'checkbox';
                input.role = 'switch';
                input.checked = field === 'blocked' ? isBlocked(id) : Boolean(setting[field]);
                input.onchange = () => {
                    save(id,thread.id,{[field]:input.checked,...(field === 'pinned' ? {manualPin:true} : {}),
                        ...(field === 'blocked' ? {unblockAt:0} : {})});
                    if (field === 'blocked') window.ChatBlock?.sync();
                };
                item.append(input);
                return item;
            }
            if (thread.id === id) {
                const remark = node('div','xv-detail-row pw-detail-remark');
                remark.append(node('span','','备注'),node('span','',nameFor(id,thread)));
                layout.append(remark);
            }
            options.append(row('查找聊天内容',() => go('search',{threadId:thread.id}),'fa-search'),
                toggle('置顶聊天','pinned'),toggle('消息免打扰','muted'));
            if (thread.id === id) options.append(toggle('拉黑对方','blocked'));
            backgrounds.append(row('设置当前聊天背景',() => chooseBackground('设置当前聊天背景','wallpapers',async source => {
                if (!await setWallpaper(id,source,thread.id)) throw new Error('Photo unavailable');
            }),'fa-camera'));
            if (setting.wallpaper) backgrounds.append(row('恢复默认背景',() => {
                save(id,thread.id,{wallpaper:'',wallpaperAt:nextChange(Date.now())});
                render();
            }));
            actions.append(button('清空聊天记录',() => {
                if (!confirm('清空他这边显示的聊天记录？')) return;
                save(id,thread.id,{clearedAt:Date.now()});
                back();
            },'xv-detail-row xv-danger'));
            layout.append(options,backgrounds,actions);
            content.append(layout);
        }

        function showSearch(thread) {
            const layout = node('div','xv-settings');
            const bar = node('div','xv-search-bar');
            const field = node('label','xv-search-field');
            const icon = node('i','fas fa-search');
            icon.setAttribute('aria-hidden','true');
            const input = node('input');
            input.type = 'search';
            input.placeholder = '搜索关键词';
            input.enterKeyHint = 'search';
            input.setAttribute('aria-label','搜索关键词');
            field.append(icon,input);
            bar.append(field,button('取消',back,'xv-search-cancel'));
            const status = node('p','xv-search-status');
            status.setAttribute('role','status');
            const found = node('div','xv-search-results');
            const update = () => {
                const query = input.value.trim();
                const lower = query.toLowerCase();
                const pattern = query && new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
                const results = query ? visible(thread).map(entry => ({entry,text:thread.describe(entry)}))
                    .filter(({text}) => text.toLowerCase().includes(lower)).slice(-80).reverse() : [];
                status.textContent = !query ? '输入关键词，查找当前聊天' :
                    results.length ? results.length + ' 条结果' : '没有找到含这个关键词的消息';
                found.replaceChildren(...results.map(({entry,text:description}) => {
                    const profile = messageProfile(entry);
                    const system = entry.type === 'system' || entry.type === 'call-event';
                    const text = !system && entry.text ? entry.text : description;
                    const result = button('',() => {
                        const chat = stack.at(-3);
                        const latest = threads().find(item => item.id === thread.id);
                        if (!latest || !visible(latest).some(message => message.id === entry.id)) {
                            status.textContent = '这条消息已删除';
                            return;
                        }
                        chat.searchTarget = entry.id;
                        stack.splice(-2);
                        render();
                    },'xv-search-result');
                    const badge = avatar(profile);
                    badge.classList.add('xv-avatar');
                    badge.setAttribute('aria-hidden','true');
                    const copy = node('span','xv-search-copy');
                    const meta = node('span','xv-search-meta');
                    const at = timestamp(entry);
                    meta.append(node('strong','',profile.name),node('time','',at ? searchDate.format(at) : ''));
                    const excerpt = node('span','xv-search-excerpt');
                    let offset = 0;
                    for (const match of text.matchAll(pattern)) {
                        excerpt.append(text.slice(offset,match.index),node('mark','xv-search-mark',match[0]));
                        offset = match.index + match[0].length;
                    }
                    excerpt.append(text.slice(offset));
                    copy.append(meta,excerpt);
                    if (entry.image && !system) {
                        copy.append(image(entry.image,entry.isSticker ? '表情' : '照片'));
                    }
                    result.append(badge,copy);
                    return result;
                }));
            };
            input.addEventListener('input',event => { if (!event.isComposing) update(); });
            input.addEventListener('compositionend',update);
            layout.append(bar,status,found);
            content.append(layout);
            update();
            input.focus({preventScroll:true});
        }

        function showPhotoPicker(state) {
            const target = content;
            target.append(node('p','pw-empty','正在读取图库…'));
            const upload = node('input');
            upload.type = 'file';
            upload.accept = 'image/*';
            upload.hidden = true;
            upload.onchange = () => {
                const file = upload.files[0];
                upload.value = '';
                if (!file || !file.type.startsWith('image/') || file.type === 'image/svg+xml') return;
                mutate(async () => {
                    const source = await optimizeImage(file,1280,.84);
                    await state.onPick(source);
                },() => {});
            };
            const local = button('从本机相册选择',() => upload.click(),'pw-inline');
            target.prepend(local,upload);
            const choices = window.PartnerPhotos.library(id);
            choices.then(photos => {
                if (!target.isConnected) return;
                const grid = node('div','pw-picker');
                for (const photo of photos) {
                    const item = button('',() => mutate(() => state.onPick(photo.src),() => {}));
                    item.append(image(photo.src,photo.name || '选择照片'));
                    grid.append(item);
                }
                target.replaceChildren(local,upload,node('p','pw-empty','他的手机相册'),
                    photos.length ? grid : node('p','pw-empty','图库暂无照片'));
            }).catch(() => {
                if (target.isConnected) target.replaceChildren(local,upload,node('p','pw-empty','图库读取失败'));
            });
        }

        function profileLink(owner, profile) {
            const item = button('',() => go('profile',{owner}),'pw-profile-link');
            item.append(avatar(profile),node('strong','',profile.name));
            return item;
        }

        function showNativeAlbum(state) {
            const albumRoot = moments.phoneAlbumShell();
            const scroller = albumRoot.querySelector('.moment-album-body');
            const page = albumRoot.querySelector('.moment-album-content');
            const title = albumRoot.querySelector('h2');
            const menu = albumRoot.querySelector('[data-album-menu]');
            const isProfile = state.view === 'profile';
            const isPins = state.view === 'pins';
            const owner = state.owner;
            albumRoot.classList.toggle('is-profile',isProfile);
            albumRoot.querySelector('[data-album-back]').onclick = back;
            root.replaceChildren(albumRoot);
            content = scroller;
            if (state.view === 'post') {
                title.textContent = '详情';
                const post = moments.phoneFeed(id).find(item => item.id === state.post.id);
                if (!post) {
                    page.append(node('p','moments-empty','动态已删除'));
                    return;
                }
                menu.hidden = moments.phoneOwner(post) !== id;
                menu.onclick = () => openPostMenu(post);
                page.append(momentCard(post,true));
                return;
            }
            const profile = viewerProfile(owner);
            const posts = moments.phoneFeed(id,owner).sort((a,b) => b.timestamp - a.timestamp);
            const canPublish = isProfile && owner === id;
            const renderProfile = data => {
                const scroll = scroller.scrollTop;
                page.innerHTML = moments.phoneAlbumContent(data,posts,isPins,canPublish,state.limit || 20);
                scroller.scrollTop = scroll;
            };
            title.textContent = isPins ? (owner === id ? '我的置顶' : profile.name + '的置顶') : profile.name;
            menu.hidden = !canPublish;
            menu.setAttribute('aria-label','主页选项');
            const chooseCover = () => chooseBackground('更换朋友圈背景','backgrounds',source => moments.phoneCover(id,source));
            menu.onclick = () => moments.phoneMenu([
                {label:'更换背景',action:chooseCover},
                {label:'编辑个签',action:() => go('signature',{text:page.querySelector('.moment-album-signature')?.textContent || ''})},
            ],root);
            page.onclick = event => {
                const button = event.target.closest('[data-album-pins],[data-album-moment],[data-album-post],[data-album-more]');
                if (!button) return;
                if (button.hasAttribute('data-album-pins')) go('pins',{owner});
                else if (button.hasAttribute('data-album-post')) go('editor');
                else if (button.hasAttribute('data-album-more')) {
                    state.limit = (state.limit || 20) + 20;
                    renderProfile(moments.phoneProfile(owner));
                } else {
                    const post = posts.find(post => String(post.id) === button.dataset.albumMoment);
                    if (post) go('post',{post});
                }
            };
            if (canPublish) bindCoverChange(page,'.moment-album-cover',chooseCover);
            if (isProfile) scroller.onscroll = () => moments.phoneSyncAlbumHeader(albumRoot,scroller);
            renderProfile(profile);
            moments.phoneLoadProfile(owner).then(data => {
                if (page.isConnected) renderProfile({...profile,cover:data.cover,signature:data.signature});
            }).catch(console.error);
        }

        function bindCoverChange(host, selector, chooseCover) {
            let tap;
            const eligible = event => event.target.closest(selector) &&
                !event.target.closest('.moments-cover-identity');
            host.addEventListener('dblclick',event => {
                if (eligible(event)) chooseCover();
            });
            host.addEventListener('pointerup',event => {
                if (event.pointerType !== 'touch' || !eligible(event)) return;
                const previous = tap;
                tap = {time:event.timeStamp,x:event.clientX,y:event.clientY};
                if (previous && tap.time - previous.time < 450 &&
                    Math.hypot(tap.x - previous.x,tap.y - previous.y) < 32) {
                    tap = null;
                    chooseCover();
                }
            });
        }

        function showFeed(state) {
            const target = content;
            const posts = moments.phoneFeed(id);
            const latest = posts.reduce((at,post) => Math.max(at,post.timestamp),0);
            if (latest > (prefs(id,'momentInbox').feedSeenAt || 0)) {
                save(id,'momentInbox',{feedSeenAt:latest});
            }
            if (badge) badge.hidden = !hasMomentBadge();
            target.classList.add('moments-container','pw-original-feed');
            target.dataset.original = 'momentsContainer';
            const dom = moments.phoneFeedShell();
            root.insertBefore(dom.nav,target);
            target.append(dom.cover,dom.banner,dom.list);
            const profile = viewerProfile(id);
            dom.coverPhoto.src = profile.cover || '';
            dom.name.textContent = profile.name;
            dom.portrait.src = profile.avatar || '';
            dom.identity.onclick = () => go('profile',{owner:id});
            dom.publish.onclick = () => go('editor');
            dom.history.onclick = () => openActivity(false);
            dom.unread.onclick = () => openActivity(true);
            dom.banner.hidden = !unreadMoments().length;
            dom.unread.querySelector('span').textContent = unreadMoments().length + '条新消息';
            dom.unread.querySelector('img').src = user().avatar || '';
            bindCoverChange(target,'.moments-cover',() =>
                chooseBackground('更换朋友圈背景','backgrounds',source => moments.phoneCover(id,source)));
            target.onscroll = () => moments.phoneSyncNav(target,dom.nav);
            requestAnimationFrame(target.onscroll);
            moments.phoneLoadProfile(id).then(data => {
                if (target.isConnected && data.cover) dom.coverPhoto.src = data.cover;
            }).catch(console.error);
            const count = state.limit || 20;
            for (const post of posts.slice(0,count)) dom.list.append(momentCard(post));
            if (!posts.length) dom.list.append(node('p','moments-empty','暂无动态'));
            if (posts.length > count) dom.list.append(button('加载更多',() => {
                state.limit = count + 20;
                render();
            },'moment-album-more moment-feed-more'));
            const revision = items => items.map(post => [post.id,post.content,post.isPinned,post.likes?.length,
                post.comments?.length]).join('|') + unreadMoments().map(item => item.key).join(',');
            const shown = revision(posts);
            refreshView = () => {
                if (shown !== revision(moments.phoneFeed(id)) && !root.querySelector('.moments-menu-modal')) render();
            };
        }

        function showActivity(state) {
            const page = moments.phoneActivityShell();
            root.replaceChildren(page);
            const title = page.querySelector('h2');
            title.textContent = state.unreadOnly ? '与我的互动消息' : '全部互动消息';
            page.querySelector('.moments-back-control').onclick = back;
            const scroller = page.querySelector('.moments-activity-content');
            content = scroller;
            const list = page.querySelector('.pw-original-activity-list');
            const more = page.querySelector('.pw-original-activity-all');
            more.hidden = !state.unreadOnly;
            more.onclick = () => openActivity(false);
            const profile = viewerProfile('me');
            list.innerHTML = state.items.length
                ? state.items.map(entry => moments.phoneActivityRow(entry,{...profile,recipient:person.name})).join('')
                : '<p class="moments-activity-empty">' + (state.unreadOnly ? '暂无新消息' : '暂无互动消息') + '</p>';
            Array.from(list.children).forEach((row,index) => {
                if (state.items[index]) row.onclick = () => go('post',{post:state.items[index].post});
            });
        }


        function openPostMenu(post) {
            if (moments.phoneOwner(post) !== id) return;
            moments.phoneMenu([
                {label:post.isPinned ? '取消置顶' : '置顶', action:() => mutate(() => moments.phonePin(post.id,id))},
                {label:'编辑', action:() => go('editor',{post})},
                {label:'删除', action:() => {
                    if (confirm('确定删除这条动态吗？')) mutate(() => moments.phoneDelete(post.id,id),
                        () => stack.at(-1).view === 'post' ? back() : render());
                }},
            ],root);
        }

        function viewerProfile(owner) {
            const profile = moments.phoneProfile(owner);
            return owner === 'me' ? {...profile,name:nameFor(id,{id})} : profile;
        }

        function momentCard(post, detail = false) {
            const owner = moments.phoneOwner(post);
            const template = node('template');
            template.innerHTML = moments.phoneCard(post,id,viewerProfile,detail);
            const card = template.content.firstElementChild;
            for (const trigger of card.querySelectorAll('.moment-author-name,.moment-author-avatar')) {
                trigger.onclick = () => go('profile',{owner});
            }
            const menu = card.querySelector('.moment-menu-trigger');
            const popup = card.querySelector('.moment-menu-popup');
            menu.onclick = () => {
                const open = popup.hidden;
                for (const other of content.querySelectorAll('.moment-menu-popup:not([hidden])')) {
                    other.hidden = true;
                    other.previousElementSibling?.setAttribute('aria-expanded','false');
                }
                popup.hidden = !open;
                menu.setAttribute('aria-expanded',String(open));
            };
            popup.querySelector('.menu-action-like').onclick = () => mutate(() => moments.phoneLike(post.id,id));
            popup.querySelector('.menu-action-comment').onclick = () => go('reply',{post});
            card.addEventListener('dblclick', event => {
                if (!event.target.closest('button,[role="button"],img,[data-src]')) openPostMenu(post);
            });
            card.addEventListener('keydown',event => {
                if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    openPostMenu(post);
                }
            });
            for (const photo of card.querySelectorAll('[data-src]')) {
                photo.onclick = () => go('image',{source:photo.dataset.src});
            }
            for (const row of card.querySelectorAll('.moment-comment')) {
                const comment = post.comments.find(item => String(item.id) === row.dataset.commentId);
                if (!comment) continue;
                const reply = row.querySelector('.moment-comment-trigger');
                const replyAction = () => go('reply',{post,parent:comment});
                const menuAction = () => {
                    const actions = [{label:'回复',action:replyAction}];
                    if (moments.phoneCommentOwner(comment) === id) actions.unshift(
                        {label:'编辑',action:() => go('reply',{post,editComment:comment})},
                        {label:'删除',action:() => {
                            if (confirm('确定删除这条评论吗？')) mutate(() => moments.phoneDeleteComment(post.id,id,comment.id));
                        }});
                    moments.phoneMenu(actions,root);
                };
                reply.onclick = event => {
                    const sticker = event.target.closest('.moment-comment-sticker');
                    if (sticker) return go('image',{source:sticker.src});
                    if (event.detail === 0 || event.detail === 2) menuAction();
                };
                reply.addEventListener('contextmenu',event => {
                    event.preventDefault();
                    menuAction();
                });
                reply.onkeydown = event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        menuAction();
                    }
                };
            }
            const expand = card.querySelector('.moment-expand-text');
            if (expand && post.content?.length > 100) {
                expand.hidden = false;
                expand.onclick = () => {
                    const expanded = expand.parentElement.classList.toggle('moment-copy-expanded');
                    expand.textContent = expanded ? '收起' : '全文';
                    expand.setAttribute('aria-expanded',String(expanded));
                };
            }
            return card;
        }

        function textForm(value, placeholder, submit) {
            const form = node('form','pw-edit-form');
            const input = node('textarea');
            input.value = value || '';
            input.placeholder = placeholder;
            input.setAttribute('aria-label',placeholder);
            const finish = node('button','','保存');
            form.append(input,finish);
            form.onsubmit = event => {
                event.preventDefault();
                mutate(() => submit(input.value.trim()),back);
            };
            content.append(form);
            return {form,input,finish};
        }

        function showEditor(state) {
            state.images ||= [...(state.post?.images || [])];
            const {form,input,finish} = textForm(state.draft ?? state.post?.content,'这一刻的想法',async text => {
                if (!text && !state.images.length) throw new Error('Empty post');
                if (state.post) await moments.phoneEdit(state.post.id,id,text,state.images);
                else await moments.publish({publisher:'partner',partnerId:id,content:text,images:[...state.images]});
            });
            input.oninput = () => { state.draft = input.value; };
            finish.textContent = state.post ? '保存' : '发表';
            const photos = node('div','pw-editor-images');
            for (const [index,source] of state.images.entries()) {
                const remove = button('',() => { state.images.splice(index,1); render(); });
                remove.append(image(source,'移除照片'));
                photos.append(remove);
            }
            form.insertBefore(photos,finish);
            if (state.images.length < 9) form.insertBefore(button('添加图库照片',() => pickPhotos(source => {
                state.images.push(source);
                back();
            })),finish);
        }

        function showReply(state) {
            const editor = state.editComment;
            const {finish} = textForm(editor?.text || '',editor ? '编辑评论' : '写评论',text => {
                if (!text) throw new Error('Empty comment');
                if (editor) return moments.phoneEditComment(state.post.id,id,editor.id,text);
                return moments.phoneComment(state.post.id,id,text,state.parent?.id);
            });
            finish.textContent = editor ? '保存' : '发送';
        }
        function showSignature(state) {
            textForm(state.text,'个性签名',text => moments.phoneSignature(id,text));
        }
    }

    window.addEventListener('partner-phone-close',event => {
        try { unblockAfterExit(event.detail); }
        catch (error) { console.warn('安排解除拉黑失败',error); }
    });
    window.PartnerWeChat = {open,isBlocked,setWallpaper};
})();
