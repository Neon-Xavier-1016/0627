(() => {
    'use strict';
    const minute = 60000;
    const $ = selector => document.querySelector(selector);
    const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const uid = () => crypto.randomUUID();
    const conversations = () => window.XavierConversations;
    const storeKey = () => getStorageKey('watchRoomV1');
    const settingsNow = () => typeof settings !== 'undefined' ? settings : {};
    const user = () => ({id:'user', name:settingsNow().myName || '我',
        avatar:document.getElementById('my-avatar')?.querySelector('img')?.src || settingsNow().myAvatar || ''});
    const duration = ms => Math.floor(ms / minute) + ' 分钟';
    const countsAsWatch = item => !item.discarded && item.elapsed >= minute && item.participants.length > 0;
    const watchTime = elapsed => elapsed >= minute ? '本次同看 ' + duration(elapsed) : '本次同看未满 1 分钟';
    const date = at => new Date(at).toLocaleString('zh-CN', {hour12:false});
    const icon = name => '<i class="fas fa-' + name + '" aria-hidden="true"></i>';
    const button = (action, label, attrs = '') => '<button type="button" data-wr="' + action + '" ' + attrs + '>' + label + '</button>';
    let root, pop, db, key, view = 'room', recordId, current = null, saveQueue = Promise.resolve();
    let lastTick = 0, tickBusy = false, savingError = false, mode = false, folded = false;
    let composer = '', viewedRoom, inviteAfter = Date.now() + 5 * minute, pendingIncoming;
    let operation = Promise.resolve();
    let roomForeground = false;
    let messageTarget, stickerChoices = [], pressTimer, stickerTab = 'mine';
    let releaseRoomLock, roomLockKey, stickerPanel, stickerObserver;

    function releaseLock() {
        releaseRoomLock?.();
        releaseRoomLock = null;
        roomLockKey = null;
    }

    async function claimRoomLock(nextKey) {
        if (!navigator.locks || roomLockKey === nextKey) return;
        releaseLock();
        let announce;
        const acquired = new Promise(resolve => { announce = resolve; });
        navigator.locks.request('watch-room:' + nextKey, {ifAvailable:true}, lock => {
            if (!lock) { announce(false); return; }
            return new Promise(resolve => {
                releaseRoomLock = resolve;
                roomLockKey = nextKey;
                announce(true);
            });
        }).catch(() => announce(false));
        if (!await acquired) throw Error('观影厅已在另一个标签页打开，请先在那里结束观影');
        // Re-read after acquiring the lock, including when returning to this tab.
        if (!current) key = null;
    }

    const room = () => view === 'detail' ? db?.records.find(item => item.id === recordId) : current;
    const present = item => item?.participants.filter(person => person.inside) || [];
    const latestPerson = person => conversations()?.profile(person?.id) || person || {name:'Ta',avatar:''};
    const actor = message => message.sender === 'user' ? user() :
        latestPerson({id:message.sender,name:message.name || 'Ta',avatar:message.avatar || ''});
    const displayNames = item => item.participants.map(person=>latestPerson(person).name).join('、');
    const inviteVisible = () => viewedRoom?.group || !present(current).length;
    const systemLine = message => {
        if (message.actorId) return (message.prefix || '') + latestPerson({id:message.actorId,name:message.actorName}).name + message.text;
        let text=message.text;
        for(const person of room()?.participants || []) {
            const name=latestPerson(person).name;
            if(person.name && person.name!==name) text=text.split(person.name).join(name);
        }
        return text;
    };
    const stampActor = (person,text,prefix='') => current.messages.push({
        id:uid(),type:'system',text,prefix,actorId:person.id,actorName:person.name,at:Date.now()
    });
    const avatar = person => '<span class="wr-avatar">' + (person.avatar
        ? '<img src="' + escape(person.avatar) + '" alt="">' : escape(person.name.slice(0,1))) + '</span>';
    const stamp = text => current.messages.push({id:uid(),type:'system',text,at:Date.now()});
    const header = (title, extra = '', titleClass = '') => '<header class="wr-header">' +
        button('back', icon('chevron-left'), 'aria-label="返回"') +
        '<h2' + (titleClass ? ' class="' + titleClass + '"' : '') + '>' + title + '</h2>' + extra + '</header>';

    function notice(text) {
        const target = pop?.open ? pop.querySelector('[data-wr-pop-status]') : root?.querySelector('[data-wr-status]');
        if (target) target.textContent = text;
        else if (typeof showNotification === 'function') showNotification(text, 'info');
    }

    async function save() {
        const targetKey = key, snapshot = structuredClone(db);
        const job = saveQueue.catch(() => {}).then(() => localforage.setItem(targetKey, snapshot));
        saveQueue = job;
        try {
            await job;
            savingError = false;
        } catch (error) {
            savingError = true;
            notice('记录保存失败，请稍后重试');
            console.warn('[观影厅]', error);
        }
    }

    async function ensure() {
        const nextKey = storeKey();
        await claimRoomLock(nextKey);
        if (nextKey === key && db) return;
        if (current) {
            current = null;
            window.GameQuiet?.sync();
        }
        await saveQueue.catch(() => {});
        const stored = await localforage.getItem(nextKey);
        key = nextKey;
        db = stored || {records:[],active:null,autoInvite:true};
        // Only checkpointed foreground time survives a reload.
        if (db.active) {
            db.active.endedAt = db.active.checkpointAt || db.active.startedAt;
            db.active.participants.forEach(person => {person.inside = false;});
            if (countsAsWatch(db.active)) db.records.unshift(db.active);
            db.active = null;
            await save();
        }
        composer = '';
        lastTick = Date.now();
    }

    function mount() {
        if (root) return;
        root = document.createElement('dialog');
        root.id = 'watch-room';
        root.dataset.activityDialog = 'watch-room';
        root.setAttribute('aria-label','观影厅');
        pop = document.createElement('dialog');
        pop.id = 'watch-room-pop';
        pop.dataset.activityDialog = 'watch-room';
        pop.setAttribute('aria-label','观影厅操作');
        document.body.append(root,pop);
        for (const node of [root,pop]) {
            node.addEventListener('click', event => {
                const target = event.target.closest('[data-wr]');
                if (!target || target.disabled) return;
                if (target.closest('.wr-message-toolbar')) closeMessageMenu();
                operation = operation.then(() => act(target.dataset.wr,target)).catch(error => {
                    console.warn('[观影厅]',error);
                    notice(error.message || '操作未完成，请重试');
                });
            });
            node.addEventListener('cancel',event => {
                event.preventDefault();
                if (node === pop) pop.close();
                else if (stickerPanel) closeStickers();
                else if (root.querySelector('.wr-message-toolbar')) closeMessageMenu();
                else back();
            });
        }
        root.addEventListener('pointerdown', event => {
            if (!event.target.closest('.wr-message-toolbar')) closeMessageMenu();
            if (!event.target.closest('.wr-sticker-drawer,[data-wr="emoji"]')) closeStickers();
        });
        root.addEventListener('scroll', closeMessageMenu, true);
        window.addEventListener('resize', closeMessageMenu);
        root.addEventListener('contextmenu', event => {
            const message=event.target.closest('[data-wr-message]');
            if (!message) return;
            event.preventDefault();
            messageMenu(message.dataset.wrMessage);
        });
        root.addEventListener('pointerdown', event => {
            clearTimeout(pressTimer);
            const message=event.target.closest('[data-wr-message]');
            if(!message || event.pointerType!=='touch')return;
            const start={x:event.clientX,y:event.clientY};
            root._messagePress=start;
            pressTimer=setTimeout(()=>messageMenu(message.dataset.wrMessage),500);
        });
        root.addEventListener('pointermove', event=>{
            const start=root._messagePress;
            if(start && Math.hypot(event.clientX-start.x,event.clientY-start.y)>10)clearTimeout(pressTimer);
        });
        for(const name of ['pointerup','pointercancel'])root.addEventListener(name,()=>clearTimeout(pressTimer));
        root.addEventListener('dblclick',event=>{
            const message=event.target.closest('[data-wr-message]');
            if(message)messageMenu(message.dataset.wrMessage);
        });
        root.addEventListener('input', event => {
            if (event.target.matches('[data-wr-compose]')) composer = event.target.value;
        });
        root.addEventListener('keydown',event => {
            if (event.target.matches('[data-wr-compose]') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                operation = operation.then(send).catch(console.warn);
            }
        });
        root.addEventListener('close', finishRoomExit);
        pop.addEventListener('close', () => {
            if (pop.open) return;
            pendingIncoming = null;
            pop.classList.remove('wr-incoming');
            if (!current && !root.open) releaseLock();
        });
    }

    const portrait = window.matchMedia('(orientation: portrait)');

    function itemHTML(item, chatStyle) {
        const mine = item.sender === 'user';
        if (item.type === 'system') return '<p class="wr-system">' + escape(systemLine(item)) + '</p>';
        if (item.type === 'recall') return '<p class="wr-system">' + escape(mine ? '你' : actor(item).name) + '撤回了一条消息</p>';
        const person=actor(item);
        const direction = mine ? 'sent' : 'received';
        const rowClass = (mine ? ' wr-mine' : '') + (chatStyle ? ' message-wrapper ' + direction : '');
        const contentClass = chatStyle ? ' class="message-content-wrapper"' : '';
        const bubble = chatStyle ? '<div class="wr-chat-bubble message message-' + direction + '">' + escape(item.text) + '</div>' :
            '<p class="wr-bubble">' + escape(item.text) + '</p>';
        return '<article class="wr-message' + rowClass + '" data-wr-message="' + escape(item.id) + '">' + avatar(person) +
            '<div' + contentClass + '>' + (room()?.group && !mine ? '<small>' + escape(person.name) + '</small>' : '') +
            (item.image ? '<img class="wr-sticker" src="' + escape(item.image) + '" alt="表情包">' : bubble) +
            '<time>' + new Date(item.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}) + '</time></div></article>';
    }

    function renderMessages() {
        const host = root.querySelector('[data-wr-messages]');
        const item = room();
        if (!host || !item) return;
        const nearBottom = host.scrollHeight - host.scrollTop - host.clientHeight < 70;
        const chatStyle = !mode && portrait.matches;
        const signature = String(chatStyle) + JSON.stringify(item.messages) +
            JSON.stringify(item.participants.map(latestPerson)) + user().name;
        if(host.dataset.room!==item.id || host._signature!==signature) {
            const top=host.scrollTop;
            closeMessageMenu();
            host.innerHTML=item.messages.map(message => itemHTML(message, chatStyle)).join('');
            host._signature=signature;
            host.dataset.room=item.id;
            host.scrollTop=nearBottom?host.scrollHeight:top;
        }
    }

    function participantsHTML(item) {
        if (!item) return '';
        if (!item.group) {
            const partner = latestPerson(item.participants[0] || viewedRoom.members[0]);
            return '<span class="wr-with">' + (view === 'detail' ? '和 ' : item.participants[0]?.inside ? '正在和 ' : '等待 ') +
                escape(partner?.name || 'Ta') + ' 一起看</span>';
        }
        const members = view === 'detail' ? item.participants : present(item);
        return '<div class="wr-members" aria-label="参与者">' + members.map(snapshot => {
            const person=latestPerson(snapshot);
            return '<span title="' + escape(person.name) + '">' + avatar(person) + '</span>'; }).join('') + '</div>';
    }

    function render() {
        mount();
        closeStickers();
        if (view === 'history') {
            const records = db.records.filter(item => item.threadId === viewedRoom.id && countsAsWatch(item));
            root.classList.remove('wr-wide');
            root.innerHTML = header('观看历史') + '<div class="wr-history">' +
                (records.map(item => '<article><div><h3>' + new Date(item.startedAt).toLocaleDateString('zh-CN') +
                    '观看</h3><p>本次同看 ' + duration(item.elapsed) + '</p><p>和 ' +
                    escape(displayNames(item)) + ' 一起看</p></div>' +
                    button('detail','查看','data-id="' + item.id + '"') + '</article>').join('') ||
                    '<p class="wr-empty">还没有观看历史</p>') + '</div>';
            return;
        }
        const item = room();
        root.classList.toggle('wr-wide',mode && view !== 'detail');
        root.classList.toggle('wr-folded',folded);
        const readonly = view === 'detail';
        root.innerHTML = header('观影厅', button('room-menu','…','aria-label="观影厅菜单"'), 'wr-room-title') +
            '<p class="wr-duration" data-wr-duration>' + watchTime(item?.elapsed || 0) + '</p>' +
            '<div class="wr-layout"><section class="wr-screen"><div class="wr-links">' +
            button('playlist',escape(item?.playlist[item.index]?.title || '在此放入链接') + ' ' + icon('chevron-down')) +
            (!readonly ? button('wide',icon(mode?'compress':'expand'),'aria-label="放大或还原观看"') : '') +
            '</div><div class="wr-video" data-wr-video>' +
            (item?.playlist.length ? '<p class="wr-empty">正在载入视频</p>' :
                button('playlist','＋','class="wr-video-add" aria-label="添加视频"')) + '</div>' +
            '<div class="wr-video-actions">' + button('prev',icon('chevron-up'),'aria-label="上一个视频"') +
            button('next',icon('chevron-down'),'aria-label="下一个视频"') +
            '<a data-wr-original target="_blank" rel="noopener noreferrer" hidden>去原网站看</a></div>' +
            '<p class="wr-status" data-wr-status role="status"></p></section>' +
            '<section class="wr-chat"><div class="wr-chat-title"><h3>聊天框</h3><div data-wr-members>' +
            participantsHTML(item) + '</div>' + (!readonly ? button('invite',icon('user-plus'),'aria-label="邀请一起看" '+(inviteVisible()?'':'hidden')) : '') +
            button('fold',icon('chevron-right'),'aria-label="收起聊天" class="wr-fold-control"') + '</div>' +
            '<div class="wr-messages" data-wr-messages></div>' +
            (!readonly ? '<div class="wr-composer"><textarea rows="1" data-wr-compose aria-label="观影聊天" placeholder="说点什么…">' +
                escape(composer) + '</textarea>' + button('emoji',icon('smile'),'aria-label="表情"') +
                button('send',icon('paper-plane'),'aria-label="发送"') + '</div>' : '') + '</section>' +
            '</div>' + button('wide',icon('compress'), 'class="wr-cinema-exit" aria-label="退出放大观看"') +
            button('fold',icon('comment-dots'), 'class="wr-unfold" aria-label="展开聊天"') +
            (!readonly ? '<footer class="wr-footer">' + button('finish','结束观影') + '</footer>' : '');
        renderMessages();
        loadVideo();
        const video = root.querySelector('[data-wr-video]');
        let start;
        video.addEventListener('touchstart',event => {
            const point = event.touches[0];
            start = {x:point.clientX,y:point.clientY};
        },{passive:true});
        video.addEventListener('touchend',event => {
            const point = event.changedTouches[0];
            if (!start) return;
            if (Math.abs(point.clientY-start.y)>65 && Math.abs(point.clientX-start.x)<50) changeVideo(point.clientY<start.y?1:-1);
            start = null;
        },{passive:true});
    }

    function parseLink(text) {
        const source = text.trim();
        const embedded = source.match(/src\s*=\s*["']([^"']+)/i);
        const value = embedded ? embedded[1] : source;
        const bv = value.match(/BV[a-zA-Z0-9]{10}/)?.[0];
        if (bv) {
            const part = Number(value.match(/[?&]p=(\d+)/)?.[1]) || 1;
            return {id:uid(),title:bv + (part>1?' · P'+part:''),url:'https://www.bilibili.com/video/'+bv+'/?p='+part,
                embed:'https://player.bilibili.com/player.html?bvid='+bv+'&p='+part+'&autoplay=0',kind:'iframe'};
        }
        let url;
        try { url = new URL(value); } catch { throw Error('请粘贴完整的 B 站视频链接、BV 号或 MP4 地址'); }
        if (url.protocol !== 'https:') throw Error('请使用 HTTPS 视频链接');
        if (/\.mp4$/i.test(url.pathname)) return {id:uid(),title:decodeURIComponent(url.pathname.split('/').pop()),url:url.href,embed:url.href,kind:'video'};
        if (url.hostname === 'b23.tv') throw Error('请用浏览器打开短链接，再复制包含 BV 号的网址');
        throw Error('第一版支持 B 站视频链接、嵌入代码和 MP4 直链');
    }

    function loadVideo() {
        const item = room(), track = item?.playlist[item.index];
        const host = root.querySelector('[data-wr-video]');
        if (!host || !track) return;
        const frame = document.createElement(track.kind === 'video' ? 'video':'iframe');
        const source = new URL(track.embed);
        if (track.kind === 'iframe') {
            source.searchParams.set('autoplay','1');
            source.searchParams.set('muted','0');
        }
        frame.src = source.href;
        if (track.kind === 'video') {
            frame.controls=true;
            frame.playsInline=true;
            frame.autoplay=true;
        }
        else {
            frame.title=track.title;
            frame.allow='fullscreen; autoplay; encrypted-media; picture-in-picture';
            frame.allowFullscreen=true;
            frame.referrerPolicy='strict-origin-when-cross-origin';
        }
        host.replaceChildren(frame);
        if (track.kind === 'video') {
            frame.play().catch(() => {
                if (host.contains(frame)) notice('点一下视频播放');
            });
        }
        const original = root.querySelector('[data-wr-original]');
        original.href=track.url;
        original.hidden=false;
    }

    function changeVideo(direction) {
        const item=room();
        if (!item?.playlist.length) return;
        const index=Math.max(0,Math.min(item.playlist.length-1,item.index+direction));
        if(index===item.index) return;
        item.index=index;
        root.querySelector('[data-wr="playlist"]').innerHTML=escape(item.playlist[index].title)+' '+icon('chevron-down');
        loadVideo();
        if (view !== 'detail') save();
    }

    function showPop(html, incoming = false) {
        closeStickers();
        pop.classList.toggle('wr-incoming', incoming);
        pop.innerHTML = button('pop-close','×','class="wr-pop-close" aria-label="关闭"') + html +
            '<p data-wr-pop-status class="wr-status" role="status"></p>';
        if (!pop.open) {
            if (incoming) pop.show();
            else pop.showModal();
        }
    }

    function dismissIncomingInvite() {
        if (!pendingIncoming) return;
        pendingIncoming = null;
        if (pop?.open && pop.classList.contains('wr-incoming')) pop.close();
    }

    function playlist() {
        const item = room();
        showPop('<h3>观影片单</h3><div class="wr-playlist">' +
            (item?.playlist.map((track,index)=>'<div>' + button('play-track',escape(track.title),
                'data-index="'+index+'"') + (view !== 'detail' ? button('remove-track','×','data-index="'+index+'" aria-label="移除视频"') : '') + '</div>').join('') || '<p>片单还是空的</p>') +
            '</div>' + (view !== 'detail' ? '<label>视频链接<textarea data-wr-links rows="4" placeholder="每行一条 B 站链接，或粘贴嵌入代码"></textarea></label>' +
            button('add-links','添加链接','class="wr-primary"') : ''));
    }

    async function startRoom() {
        if (current) return current;
        current = {id:uid(),threadId:viewedRoom.id,group:viewedRoom.group,startedAt:Date.now(),
            checkpointAt:Date.now(),elapsed:0,participants:[],playlist:[],index:0,messages:[],
            autoJoinAt:Date.now()+minute,autoJoinChecked:false};
        db.active=current;
        lastTick=Date.now();
        await save();
        return current;
    }

    async function join(person) {
        if (!current || storeKey()!==key || !viewedRoom.members.some(member=>member.id===person.id)) return;
        if (window.ChatGames?.playState?.() || window.MemoryMatch?.playState?.()) {
            notice('请先结束当前游戏，再邀请一起看');
            return;
        }
        if (window.callFeature?.isBusy()) {
            notice('请先结束当前通话，再邀请一起看');
            return;
        }
        if (window.MusicInvite?.isListening()) window.MusicInvite.stopListening();
        document.querySelector('audio#audio')?.pause();
        let member=current.participants.find(item=>item.id===person.id);
        if (member?.inside) return;
        if (!member) {
            member={...person,inside:false};
            current.participants.push(member);
        }
        member.inside=true;
        member.joinedAt=Date.now();
        member.nextTalk=Date.now()+replyDelay();
        member.exitCheck=Date.now()+25*minute;
        stampActor(person,' 加入了一起看');
        lastTick=Date.now();
        window.GameQuiet?.sync();
        await save();
        if (view==='room' && root.open) refreshPresence();
    }

    function replyDelay() {
        const prefs=settingsNow();
        const low=Math.max(1000,Number(prefs.replyDelayMin)||1000);
        const high=Math.max(low,Number(prefs.replyDelayMax)||low);
        return low+Math.random()*(high-low);
    }

    function wordPool() {
        if (typeof getReplyCardSources === 'function') return getReplyCardSources().cards || [];
        return typeof customReplies !== 'undefined' ? customReplies : [];
    }

    function speak(person) {
        const texts=wordPool().filter(value=>typeof value==='string' && value.trim());
        const stickers=window.StickerAssets?.available(person.id) || [];
        const images=stickers.length && Math.random()<.15;
        const text=texts.length?texts[Math.floor(Math.random()*texts.length)]:'';
        if (!images && !text) return;
        current.messages.push({id:uid(),sender:person.id,name:person.name,avatar:person.avatar,at:Date.now(),
            text:images?'':text,...(images?{image:stickers[Math.floor(Math.random()*stickers.length)]}:{})});
        const message=current.messages.at(-1);
        if (Math.random()<.03) message.recallAt=Date.now()+3000+Math.random()*9000;
        if (folded && mode) root.querySelector('.wr-unfold')?.classList.add('wr-new');
    }

    function refreshPresence() {
        const target=root.querySelector('[data-wr-members]');
        if (target) target.innerHTML=participantsHTML(current);
        const invite=root.querySelector('[data-wr="invite"]');
        if(invite)invite.hidden=!inviteVisible();
        renderMessages();
    }

    async function send(image) {
        if (view!=='room' || !current || !present(current).length) return notice('先邀请一位角色一起看吧');
        if (!image && !composer.trim()) return;
        const me = user();
        current.messages.push({id:uid(),name:me.name,avatar:me.avatar,sender:'user',text:image?'':composer.trim(),...(image?{image}:{}),at:Date.now()});
        if (image) closeStickers();
        composer='';
        const field=root.querySelector('[data-wr-compose]');
        if(field)field.value='';
        for (const person of present(current)) person.nextTalk=Date.now()+replyDelay();
        renderMessages();
        await save();
    }

    function closeStickers() {
        stickerObserver?.disconnect();
        stickerObserver=null;
        stickerPanel?.remove();
        stickerPanel=null;
        root?.querySelector('[data-wr="emoji"]')?.setAttribute('aria-expanded','false');
    }

    function positionStickers() {
        if(!stickerPanel?.isConnected)return;
        const chat=stickerPanel.parentElement;
        const composer=chat.querySelector('.wr-composer');
        const chatBox=chat.getBoundingClientRect();
        const composerBox=composer.getBoundingClientRect();
        const bounds=root.getBoundingClientRect();
        stickerPanel.style.bottom=(chatBox.bottom-composerBox.top+5)+'px';
        stickerPanel.style.maxHeight=Math.max(0,Math.min(360,composerBox.top-bounds.top-12))+'px';
    }

    function emojis() {
        if(view!=='room')return;
        const chat=root.querySelector('.wr-chat');
        if(!chat)return;
        root.querySelector('[data-wr-compose]')?.blur();
        if(!stickerPanel){
            stickerPanel=document.createElement('section');
            stickerPanel.className='wr-sticker-drawer';
            stickerPanel.setAttribute('aria-label','表情包');
            chat.append(stickerPanel);
            stickerObserver=new ResizeObserver(positionStickers);
            stickerObserver.observe(chat);
            stickerObserver.observe(chat.querySelector('.wr-composer'));
        }
        const own=window.myStickerLibrary||[];
        const partner=viewedRoom.members.flatMap(person=>window.StickerAssets?.available(person.id)||[]);
        stickerChoices=[...new Set(stickerTab==='mine'?own:partner)];
        stickerPanel.innerHTML='<div class="wr-drawer-tabs" role="tablist" aria-label="表情包来源">'+
            button('sticker-tab',icon('user')+' 我','role="tab" data-tab="mine" aria-controls="wr-sticker-panel" aria-selected="'+(stickerTab==='mine')+'"')+
            button('sticker-tab',icon('heart')+' 对方','role="tab" data-tab="partner" aria-controls="wr-sticker-panel" aria-selected="'+(stickerTab==='partner')+'"')+
            '</div><div class="wr-drawer-grid" id="wr-sticker-panel" role="tabpanel" aria-label="'+(stickerTab==='mine'?'我的表情':'他的表情')+'">'+
            stickerChoices.map((image,index)=>button('send-sticker','<img loading="lazy" src="'+escape(image)+'" alt="表情包">',
                'data-index="'+index+'" aria-label="发送表情包"')).join('')+
            (!stickerChoices.length?'<p>这里还没有可用的表情包</p>':'')+'</div>';
        positionStickers();
        root.querySelector('[data-wr="emoji"]')?.setAttribute('aria-expanded','true');
    }

    function closeMessageMenu() {
        root?.querySelector('.wr-message-toolbar')?.remove();
    }

    function messageMenu(id) {
        const item=room(), message=item?.messages.find(entry=>entry.id===id);
        if(!message || ['system','recall'].includes(message.type))return;
        const row=root.querySelector('[data-wr-message="'+CSS.escape(id)+'"]');
        if(!row)return;
        closeMessageMenu();
        messageTarget={roomId:item.id,id};
        const toolbar=document.createElement('div');
        toolbar.className='wr-message-toolbar';
        toolbar.setAttribute('role','toolbar');
        toolbar.setAttribute('aria-label','消息操作');
        toolbar.innerHTML=
            (message.sender==='user'?button('message-recall',icon('undo'),'aria-label="撤回" title="撤回"'):'')+
            (!message.image?button('message-edit',icon('pen'),'aria-label="编辑" title="编辑"'):'')+
            button('message-delete',icon('trash-alt'),'aria-label="删除" title="删除"');
        root.append(toolbar);
        const bounds=root.getBoundingClientRect();
        const chat=root.querySelector('.wr-chat').getBoundingClientRect();
        const anchor=(row.querySelector('.wr-bubble,.wr-chat-bubble,.wr-sticker')||row).getBoundingClientRect();
        const menu=toolbar.getBoundingClientRect();
        const left=Math.max(bounds.left+6,chat.left+4);
        const right=Math.min(bounds.right-6,chat.right-4);
        const top=Math.max(bounds.top+6,chat.top+4);
        const bottom=Math.min(bounds.bottom-6,chat.bottom-4);
        const x=Math.max(left,Math.min(anchor.right-menu.width,right-menu.width));
        const preferred=anchor.top-menu.height-6;
        const y=Math.max(top,Math.min(preferred>=top?preferred:anchor.bottom+6,bottom-menu.height));
        toolbar.style.left=(x-bounds.left)+'px';
        toolbar.style.top=(y-bounds.top)+'px';
    }

    function selectedMessage() {
        const item=[current,...db.records].find(item=>item?.id===messageTarget?.roomId);
        return {item,message:item?.messages.find(message=>message.id===messageTarget?.id)};
    }

    function menu() {
        if(view!=='detail') {
            pop.close();
            view='history';
            mode=false;
            render();
            return;
        }
        showPop('<h3>观影记录</h3><div class="wr-message-menu">'+
            button('delete-record-confirm','删除这条记录','data-id="'+escape(recordId)+'"')+'</div>');
    }

    async function inviteMembers() {
        if (view!=='room' || !inviteVisible()) return;
        viewedRoom=conversations()?.watchContext(viewedRoom.id)||viewedRoom;
        await startRoom();
        showPop('<h3>邀请一起看</h3><div class="wr-invite-list">'+viewedRoom.members.map(snapshot=>{
            const person=latestPerson(snapshot);
            return button('invite-one',avatar(person)+escape(person.name), 'data-id="'+escape(person.id)+'" '+
                (current.participants.some(member=>member.id===person.id&&member.inside)?'disabled':''))
            ; }).join('')+'</div><label class="wr-auto"><input type="checkbox" data-wr-auto '+(db.autoInvite?'checked':'')+
            '>允许角色主动邀请</label>');
        pop.querySelector('[data-wr-auto]').onchange=event=>{db.autoInvite=event.target.checked;save();};
    }

    function launchWatch(context, person, inviteId) {
        const start = operation.then(async () => {
            if (window.ChatGames?.playState?.() || window.MemoryMatch?.playState?.() || window.callFeature?.isBusy()) return false;
            if (current && current.threadId !== context.id) return false;
            await open(context);
            await join(person);
            if (!present(current).some(member => member.id === person.id)) return false;
            current.inviteIds ||= {};
            current.inviteIds[person.id] = inviteId;
            await save();
            return true;
        });
        operation = start.catch(error => console.warn('[观影厅]', error));
        return start;
    }

    function inviteOne(person) {
        if (!person || !current || !viewedRoom.members.some(member=>member.id===person.id)) return;
        if (!current.group && present(current).length) return;
        const context = viewedRoom;
        current.autoJoinChecked = true;
        save();
        pop.close();
        closeRoom();
        conversations()?.openById(context.id);
        window.AnytimeInvites.publishActivity({
            roleId:person.id, direction:'outgoing', title:user().name + ' 邀请你一起看',
            incomingSuffix:' 想和你一起看', text:'一起看', startLabel:'开始观影',
            delay:Math.min(30000, replyDelay()),
            respond:() => {
                const roll = Math.random();
                return roll < .85 ? 'accept' : roll < .95 ? 'later' : 'reject';
            },
            begin:inviteId => launchWatch(context, person, inviteId)
        });
    }

    async function finish() {
        if(!current)return;
        checkpoint();
        stamp('本次一起看结束');
        current.endedAt=Date.now();
        const finished=current;
        const counted = countsAsWatch(finished);
        if(counted && !finished.group)finished.closingLine=[
            '这次看得很开心，下次也一起吧。','能和你一起待着，连片尾都舍不得跳过。','影片结束了，还想再陪你一会儿。'
        ][Math.floor(Math.random()*3)];
        current.participants.forEach(person=>{person.inside=false;});
        if (counted) db.records.unshift(finished);
        db.active=null;
        current=null;
        window.GameQuiet?.sync();
        await save();
        let replaced = false;
        for (const [personId, inviteId] of Object.entries(finished.inviteIds || {})) {
            const person = latestPerson(finished.participants.find(member => member.id === personId));
            if (!counted) window.AnytimeInvites.cancelActivity(inviteId);
            else replaced = window.AnytimeInvites.completeActivity(inviteId, {
                key:'watch', mode:'一起看', outcome:'同看 ' + duration(finished.elapsed),
                partner:person.name, reply:finished.closingLine || ''
            }) || replaced;
        }
        if(counted && (!replaced || finished.group)) {
            try { await conversations()?.addWatchResult(finished.threadId,{
                watchId:finished.id,group:finished.group,elapsed:finished.elapsed,
                participants:finished.participants.map(person=>({id:person.id,name:person.name})),
                line:finished.closingLine||''
            }); } catch(error) {console.warn('[观影结果]',error);notice('观影记录已保存，聊天卡片暂时发送失败');}
        }
        mode=false;
        composer='';
        view='history';
        render();
    }

    function checkpoint(watching = Boolean(root?.open)) {
        const now=Date.now();
        const gap=now-lastTick;
        if(watching && current && !document.hidden && gap>0 && gap<15000 && present(current).length) current.elapsed+=gap;
        if(current)current.checkpointAt=now;
        lastTick=now;
    }

    function finishRoomExit() {
        if (root.open || !roomForeground) return;
        roomForeground = false;
        checkpoint(true);
        if (pop.open) pop.close();
        closeStickers();
        closeMessageMenu();
        mode = folded = false;
        root.classList.remove('wr-wide', 'wr-folded');
        window.GameQuiet?.sync();
        if (current) save();
        else releaseLock();
    }

    function closeRoom() {
        if (root?.open) root.close();
        if (root) finishRoomExit();
    }

    function back() {
        if(mode){mode=false;root.classList.remove('wr-wide');renderMessages();return;}
        if(view==='detail'){view='history';render();return;}
        if(view==='history'){view='room';render();return;}
        closeRoom();
    }

    async function act(action,target) {
        if(action==='back')return back();
        if(action==='pop-close')return pop.close();
        if(action==='room-menu')return menu();
        if(action==='history'){pop.close();view='history';mode=false;return render();}
        if(action==='delete-record-confirm'){
            return showPop('<h3>删除这条观影记录？</h3><p>该记录的聊天和片单会一起删除。</p>'+button('delete-record','删除','data-id="'+escape(target.dataset.id)+'"'));
        }
        if(action==='delete-record'){
            db.records=db.records.filter(item=>item.id!==target.dataset.id);
            await save();pop.close();view='history';return render();
        }
        if(action.startsWith('message-')){
            const {item,message}=selectedMessage();
            if(!message || message.type==='recall'){pop.close();return;}
            if(action==='message-edit'){
                showPop('<h3>编辑消息</h3><textarea data-wr-edit>'+escape(message.text)+'</textarea>'+button('message-save','保存'));
                return;
            }
            if(action==='message-save'){
                const text=pop.querySelector('[data-wr-edit]').value.trim();
                if(!text)return notice('请输入消息内容');
                message.text=text;message.edited=true;delete message.recallAt;
            }
            if(action==='message-delete')item.messages.splice(item.messages.indexOf(message),1);
            if(action==='message-recall' && message.sender==='user'){
                message.type='recall';message.text='';delete message.image;delete message.recallAt;
            }
            await save();pop.close();return renderMessages();
        }
        if(action==='detail'){recordId=target.dataset.id;view='detail';return render();}
        if(action==='playlist')return playlist();
        if(action==='invite')return inviteMembers();
        if(action==='invite-one')return inviteOne(viewedRoom.members.find(person=>person.id===target.dataset.id));
        if(action==='send')return send();
        if(action==='emoji')return stickerPanel?closeStickers():emojis();
        if(action==='sticker-tab'){
            stickerTab=target.dataset.tab;
            return emojis();
        }
        if(action==='send-sticker'){
            if (!stickerPanel?.contains(target)) return;
            const image=stickerChoices[Number(target.dataset.index)];
            if(image) return send(image);
            return;
        }
        if(action==='next'||action==='prev')return changeVideo(action==='next'?1:-1);
        if(action==='wide'){
            mode=!mode;
            root.classList.toggle('wr-wide',mode);
            renderMessages();
            if(stickerPanel)requestAnimationFrame(positionStickers);
            return;
        }
        if(action==='fold'){
            closeStickers();
            folded=!folded;
            root.classList.toggle('wr-folded',folded);
            root.querySelector('.wr-unfold')?.classList.remove('wr-new');
            return;
        }
        if(action==='finish'){
            showPop('<h3>结束这次观影？</h3><p>同看满 1 分钟才会计入观看历史。</p>'+button('finish-confirm','结束观影','class="wr-primary"'));
            return;
        }
        if(action==='finish-confirm'){pop.close();return finish();}
        if(action==='add-links'){
            const input=pop.querySelector('[data-wr-links]');
            const value=input.value.trim();
            const embeds=value.match(/<iframe\b[\s\S]*?<\/iframe>/gi) || [];
            const lines=value.replace(/<iframe\b[\s\S]*?<\/iframe>/gi,'').split(/\r?\n/).filter(text=>text.trim());
            const tracks=[...embeds,...lines].map(parseLink);
            if(!tracks.length)return;
            await startRoom();
            current.playlist.push(...tracks);
            await save();
            pop.close();
            render();
            return;
        }
        if(action==='play-track'){
            const item=room();
            item.index=Number(target.dataset.index);
            pop.close();
            render();
            if(view!=='detail')await save();
            return;
        }
        if(action==='remove-track'){
            current.playlist.splice(Number(target.dataset.index),1);
            current.index=Math.max(0,Math.min(current.index,current.playlist.length-1));
            await save();
            render();
            return playlist();
        }
        if(action==='accept-invite'){
            const incoming=pendingIncoming;
            pendingIncoming=null;
            pop.close();
            if(!incoming)return;
            await open(incoming.context);
            await startRoom();
            return join(incoming.person);
        }
        if(action==='decline-invite'){pendingIncoming=null;return pop.close();}
    }

    async function open(contextOverride) {
        mount();
        await ensure();
        const context=contextOverride || conversations()?.watchContext();
        if(!context)return;
        if(current && current.threadId!==context.id) {
            notice('已有一场观影正在进行，请先结束后再换房间');
            return;
        }
        viewedRoom=context;
        await startRoom();
        view='room';
        mode=false;
        render();
        if (!root.open) {
            root.showModal();
            roomForeground = root.open;
            lastTick = Date.now();
            window.GameQuiet?.sync();
        }
        const panel=document.getElementById('chat-media-panel');
        if(panel)panel.hidden=true;
    }

    async function tick() {
        if(tickBusy || typeof SESSION_ID==='undefined'||!SESSION_ID)return;
        tickBusy=true;
        try {
            if(key && key!==storeKey()){
                closeRoom();
                if(pop?.open)pop.close();
                await ensure();
            }
            checkpoint();
            if(!current){
                if(savingError && db)await save();
                return;
            }
            if(document.hidden || !root?.open)return;
            let changed=false;
            const now=Date.now();
            viewedRoom=conversations()?.watchContext(current.threadId)||viewedRoom;
            if(!current.autoJoinChecked && now>=(current.autoJoinAt||current.startedAt+minute)) {
                current.autoJoinChecked=true;
                for(const person of viewedRoom.members) {
                    if(current.pending?.includes(person.id) || current.participants.some(member=>member.id===person.id&&member.inside))continue;
                    if(Math.random()<.6)await join(person);
                }
                changed=true;
            }
            for(const message of current.messages){
                if(!message.recallAt || message.recallAt>now)continue;
                message.type='recall';message.text='';delete message.image;delete message.recallAt;
                changed=true;
            }
            if(current){
                const ready=present(current).filter(person=>person.nextTalk<=now);
                if(ready.length){
                    speak(ready[Math.floor(Math.random()*ready.length)]);
                    for(const person of ready)person.nextTalk=now+replyDelay();
                    changed=true;
                }
            }
            for(const person of present(current)){
                if(person.exitCheck>now)continue;
                person.exitCheck=now+5*minute;
                if(Math.random()<.03){
                    person.inside=false;
                    stampActor(person,' 暂时离开了观影厅');
                    window.GameQuiet?.sync();
                    changed=true;
                }
            }
            const time=root?.querySelector('[data-wr-duration]');
            if(time && view==='room')time.textContent=watchTime(current.elapsed);
            if(view==='room' && root?.open)refreshPresence();
            if(changed || now-(current.savedAt||0)>=5000 || savingError){
                current.savedAt=now;
                await save();
            }
        } finally {tickBusy=false;}
    }

    function canShowAutoInvite() {
        return typeof SESSION_ID !== 'undefined' && SESSION_ID && !document.hidden && !current &&
            Date.now() >= inviteAfter && !window.DailyGreetingPriority?.locked && Boolean(window.HomeShell) &&
            !window.ChatGames?.isOpen() && !window.GameQuiet?.active() &&
            !document.querySelector('dialog[open],.modal[style*="display: flex"]');
    }

    async function autoInvite() {
        if (!canShowAutoInvite() || Math.random() > .03) return;
        const inviteSession = SESSION_ID;
        await ensure();
        if (SESSION_ID !== inviteSession || !canShowAutoInvite() || !db.autoInvite) {
            if (!current && !root?.open && !pop?.open) releaseLock();
            return;
        }
        const api = conversations();
        const context = api?.watchContext(api.openConversationId() || api.primaryId());
        if(!context?.members.length){releaseLock();return;}
        const welcome=document.getElementById('welcome-animation');
        if(welcome && getComputedStyle(welcome).display!=='none' && !welcome.classList.contains('hidden')){releaseLock();return;}
        const person = context.members[Math.floor(Math.random()*context.members.length)];
        inviteAfter=Date.now()+45*minute;
        releaseLock();
        publishWatchInvite(context, person);
    }

    function publishWatchInvite(context, person, manualPhone = false) {
        return window.AnytimeInvites.publishActivity({
            roleId:person.id, title:person.name + ' 想和你一起看', titleSuffix:' 想和你一起看',
            incomingSuffix:' 想和你一起看', text:'一起看', manualPhone,
            ...(manualPhone && context.group ? {conversationId:context.id,group:true} : {}),
            valid:() => !current || current.threadId === context.id,
            begin:inviteId => launchWatch(context, person, inviteId)
        });
    }

    document.addEventListener('visibilitychange',()=>{
        // Visibility events settle the last foreground segment before pausing.
        const now=Date.now();
        if(document.hidden && root?.open && current && present(current).length && now-lastTick<15000)current.elapsed+=Math.max(0,now-lastTick);
        lastTick=now;
        if(current)save();
    });
    window.addEventListener('pagehide',()=>{checkpoint();if(current)save();});
    portrait.addEventListener('change', () => { if (root?.open) renderMessages(); });
    document.addEventListener('click',event=>{
        if(event.target.closest('#chat-watch-room-btn'))operation=operation.then(open).catch(console.warn);
    });
    function renderChatCard(message) {
        const summary=message.watchResult;
        if(!summary)return null;
        const people=summary.participants.map(latestPerson);
        const card=document.createElement('div');
        card.className='wr-result-card';
        const title=document.createElement('div');
        title.className='wr-result-title';
        const film=document.createElement('i');
        film.className='fas fa-film';
        film.setAttribute('aria-hidden','true');
        title.append(film,document.createTextNode(' 和 '+(people.length>1?'大家':people[0]?.name||'Ta')+' 一起看'));
        const time=document.createElement('strong');
        time.className='wr-result-time';
        time.textContent=duration(summary.elapsed);
        card.append(title,time);
        if(!summary.group && people.length && summary.line){
            const line=document.createElement('p');
            line.textContent=people[0].name+'：'+summary.line;
            card.append(line);
        }
        return card;
    }

    window.WatchRoom={
        renderChatCard, dismissIncomingInvite,
        phoneInvite(roleId,threadId) {
            const context = conversations()?.watchContext(threadId);
            const person = context?.members.find(member => member.id === roleId);
            return person && publishWatchInvite(context,person,true);
        },
        testInvite(roleId) {
            const api = conversations();
            const id = roleId || api?.openConversationId() || api?.primaryId();
            const context = api?.watchContext(id);
            const person = context?.members.find(member => member.id === id) || context?.members[0];
            if (!person || (current && current.threadId !== context.id)) return;
            return publishWatchInvite(context, person);
        },
        open:()=>{operation=operation.then(()=>open()).catch(console.warn);return operation;},
        playState:()=>root?.open && current && present(current).length?{partnerIds:present(current).map(person=>person.id)}:null
    };
    setInterval(()=>tick().catch(console.warn),1000);
    setInterval(()=>autoInvite().catch(console.warn),minute);
})();
