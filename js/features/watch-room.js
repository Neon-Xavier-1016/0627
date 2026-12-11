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
    const date = at => new Date(at).toLocaleString('zh-CN', {hour12:false});
    const icon = name => '<i class="fas fa-' + name + '" aria-hidden="true"></i>';
    const button = (action, label, attrs = '') => '<button type="button" data-wr="' + action + '" ' + attrs + '>' + label + '</button>';
    let root, pop, db, key, view = 'room', recordId, current = null, saveQueue = Promise.resolve();
    let lastTick = 0, tickBusy = false, savingError = false, mode = false, folded = false;
    let composer = '', viewedRoom, inviteAfter = Date.now() + 5 * minute, pendingIncoming;
    let operation = Promise.resolve();
    let releaseRoomLock, roomLockKey;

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
    const avatar = person => '<span class="wr-avatar">' + (person.avatar
        ? '<img src="' + escape(person.avatar) + '" alt="">' : escape(person.name.slice(0,1))) + '</span>';
    const stamp = text => current.messages.push({id:uid(),type:'system',text,at:Date.now()});
    const header = (title, extra = '') => '<header class="wr-header">' +
        button('back', icon('chevron-left'), 'aria-label="返回"') + '<h2>' + title + '</h2>' + extra + '</header>';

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
            db.records.unshift(db.active);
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
                operation = operation.then(() => act(target.dataset.wr,target)).catch(error => {
                    console.warn('[观影厅]',error);
                    notice(error.message || '操作未完成，请重试');
                });
            });
            node.addEventListener('cancel',event => {
                event.preventDefault();
                if (node === pop) pop.close();
                else back();
            });
        }
        root.addEventListener('input', event => {
            if (event.target.matches('[data-wr-compose]')) composer = event.target.value;
        });
        root.addEventListener('keydown',event => {
            if (event.target.matches('[data-wr-compose]') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                operation = operation.then(send).catch(console.warn);
            }
        });
        root.addEventListener('close', () => {
            mode = false;
            root.classList.remove('wr-wide');
            if (!current) releaseLock();
        });
        pop.addEventListener('close', () => {
            if (!current && !root.open) releaseLock();
        });
    }

    function itemHTML(item) {
        const mine = item.sender === 'user';
        if (item.type === 'system') return '<p class="wr-system">' + escape(item.text) + '</p>';
        return '<article class="wr-message ' + (mine?'wr-mine':'') + '">' + avatar(item) +
            '<div>' + (room()?.group && !mine ? '<small>' + escape(item.name) + '</small>' : '') +
            (item.image ? '<img class="wr-sticker" src="' + escape(item.image) + '" alt="表情包">' :
                '<p class="wr-bubble">' + escape(item.text) + '</p>') +
            '<time>' + new Date(item.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}) + '</time></div></article>';
    }

    function renderMessages() {
        const host = root.querySelector('[data-wr-messages]');
        const item = room();
        if (!host || !item) return;
        const nearBottom = host.scrollHeight - host.scrollTop - host.clientHeight < 70;
        const count = Number(host.dataset.count) || 0;
        if (host.dataset.room !== item.id || count > item.messages.length) {
            host.replaceChildren();
            host.dataset.count = '0';
        }
        const start = Number(host.dataset.count) || 0;
        if (item.messages.length > start) host.insertAdjacentHTML('beforeend',item.messages.slice(start).map(itemHTML).join(''));
        host.dataset.room = item.id;
        host.dataset.count = item.messages.length;
        if (nearBottom || !start) host.scrollTop = host.scrollHeight;
    }

    function participantsHTML(item) {
        if (!item) return '';
        if (!item.group) {
            const partner = item.participants[0];
            return '<span class="wr-with">' + (view === 'detail' ? '和 ' : partner?.inside ? '正在和 ' : '等待 ') +
                escape(partner?.name || 'Ta') + ' 一起看</span>';
        }
        const members = view === 'detail' ? item.participants : present(item);
        return '<div class="wr-members" aria-label="参与者">' + members.map(person =>
            '<span title="' + escape(person.name) + '">' + avatar(person) + '</span>').join('') + '</div>';
    }

    function render() {
        mount();
        if (view === 'history') {
            const records = db.records.filter(item => item.threadId === viewedRoom.id);
            root.classList.remove('wr-wide');
            root.innerHTML = header('观看历史') + '<div class="wr-history">' +
                (records.map(item => '<article><div><h3>' + new Date(item.startedAt).toLocaleDateString('zh-CN') +
                    '观看</h3><p>本次同看 ' + duration(item.elapsed) + '</p><p>和 ' +
                    escape(item.participants.map(person=>person.name).join('、')) + ' 一起看</p></div>' +
                    button('detail','查看','data-id="' + item.id + '"') + '</article>').join('') ||
                    '<p class="wr-empty">还没有观看历史</p>') + '</div>';
            return;
        }
        const item = room();
        root.classList.toggle('wr-wide',mode && view !== 'detail');
        root.classList.toggle('wr-folded',folded);
        const readonly = view === 'detail';
        root.innerHTML = header('观影厅', button('history','…','aria-label="观看历史"')) +
            '<p class="wr-duration" data-wr-duration>本次同看 ' + duration(item?.elapsed || 0) + '</p>' +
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
            participantsHTML(item) + '</div>' + (!readonly ? button('invite',icon('user-plus'),'aria-label="邀请一起看"') : '') +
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
        const rail=document.createElement('div');
        rail.className='wr-swipe-rail';
        rail.setAttribute('aria-label','沿视频右侧上下滑动切换视频');
        rail.innerHTML=icon('arrows-alt-v');
        host.replaceChildren(frame,rail);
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

    function showPop(html) {
        pop.innerHTML = button('pop-close','×','class="wr-pop-close" aria-label="关闭"') + html +
            '<p data-wr-pop-status class="wr-status" role="status"></p>';
        if (!pop.open) pop.showModal();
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
            checkpointAt:Date.now(),elapsed:0,participants:[],playlist:[],index:0,messages:[]};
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
        stamp(person.name+' 加入了一起看');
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
        if (folded && mode) root.querySelector('.wr-unfold')?.classList.add('wr-new');
    }

    function refreshPresence() {
        const target=root.querySelector('[data-wr-members]');
        if (target) target.innerHTML=participantsHTML(current);
        renderMessages();
    }

    async function send(image) {
        if (view!=='room' || !current || !present(current).length) return notice('先邀请一位角色一起看吧');
        if (!image && !composer.trim()) return;
        const me = user();
        current.messages.push({id:uid(),name:me.name,avatar:me.avatar,sender:'user',text:image?'':composer.trim(),...(image?{image}:{}),at:Date.now()});
        composer='';
        const field=root.querySelector('[data-wr-compose]');
        if(field)field.value='';
        for (const person of present(current)) person.nextTalk=Date.now()+replyDelay();
        renderMessages();
        await save();
    }

    function emojis() {
        const entries = typeof customEmojis !== 'undefined' ? customEmojis : [];
        const images = window.myStickerLibrary || [];
        showPop('<h3>表情</h3><div class="wr-emojis">'+entries.filter(value=>typeof value==='string').map((value,index)=>
            button('insert-emoji',escape(value),'data-index="'+index+'"')).join('')+
            images.map((image,index)=>button('send-sticker','<img src="'+escape(image)+'" alt="表情包">','data-index="'+index+'"')).join('')+
            (!entries.length&&!images.length?'<p>在聊天设置里添加表情后，这里就会显示</p>':'')+'</div>');
    }

    async function inviteMembers() {
        if (view!=='room') return;
        await startRoom();
        showPop('<h3>邀请一起看</h3><div class="wr-invite-list">'+viewedRoom.members.map(person=>
            button('invite-one',avatar(person)+escape(person.name), 'data-id="'+escape(person.id)+'" '+
                (current.participants.some(member=>member.id===person.id&&member.inside)?'disabled':''))
            ).join('')+'</div><label class="wr-auto"><input type="checkbox" data-wr-auto '+(db.autoInvite?'checked':'')+
            '>允许角色主动邀请</label>');
        pop.querySelector('[data-wr-auto]').onchange=event=>{db.autoInvite=event.target.checked;save();};
    }

    async function inviteOne(person) {
        if (!person || !current) return;
        const target=current;
        if (target.pending?.includes(person.id)) return;
        target.pending ||= [];
        target.pending.push(person.id);
        stamp('邀请 '+person.name+' 一起看');
        pop.close();
        refreshPresence();
        await save();
        setTimeout(async()=>{
            if(current!==target || storeKey()!==key) return;
            target.pending=target.pending.filter(id=>id!==person.id);
            if(Math.random()<.85) await join(person);
            else {stamp(person.name+' 这次暂时没空');await save();refreshPresence();}
        },Math.min(30000,replyDelay()));
    }

    async function finish() {
        if(!current)return;
        checkpoint();
        stamp('本次一起看结束');
        current.endedAt=Date.now();
        current.participants.forEach(person=>{person.inside=false;});
        if (current.participants.length || current.messages.length) db.records.unshift(current);
        db.active=null;
        current=null;
        window.GameQuiet?.sync();
        await save();
        mode=false;
        composer='';
        view='history';
        render();
    }

    function checkpoint() {
        const now=Date.now();
        const gap=now-lastTick;
        if(current && !document.hidden && gap>0 && gap<15000 && present(current).length) current.elapsed+=gap;
        if(current)current.checkpointAt=now;
        lastTick=now;
    }

    function back() {
        if(mode){mode=false;root.classList.remove('wr-wide');return;}
        if(view==='detail'){view='history';render();return;}
        if(view==='history'){view='room';render();return;}
        root.close();
    }

    async function act(action,target) {
        if(action==='back')return back();
        if(action==='pop-close')return pop.close();
        if(action==='history'){view='history';mode=false;return render();}
        if(action==='detail'){recordId=target.dataset.id;view='detail';return render();}
        if(action==='playlist')return playlist();
        if(action==='invite')return inviteMembers();
        if(action==='invite-one')return inviteOne(viewedRoom.members.find(person=>person.id===target.dataset.id));
        if(action==='send')return send();
        if(action==='emoji')return emojis();
        if(action==='insert-emoji'){
            composer+=(typeof customEmojis!=='undefined'?customEmojis:[])[Number(target.dataset.index)]||'';
            root.querySelector('[data-wr-compose]').value=composer;
            return pop.close();
        }
        if(action==='send-sticker'){pop.close();return send(window.myStickerLibrary[Number(target.dataset.index)]);}
        if(action==='next'||action==='prev')return changeVideo(action==='next'?1:-1);
        if(action==='wide'){mode=!mode;root.classList.toggle('wr-wide',mode);return;}
        if(action==='fold'){
            folded=!folded;
            root.classList.toggle('wr-folded',folded);
            root.querySelector('.wr-unfold')?.classList.remove('wr-new');
            return;
        }
        if(action==='finish'){
            showPop('<h3>结束这次观影？</h3><p>这次的时长、片单和聊天会存进观看历史。</p>'+button('finish-confirm','结束并保存','class="wr-primary"'));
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
        view='room';
        mode=false;
        render();
        if(!root.open)root.showModal();
        const panel=document.getElementById('chat-media-panel');
        if(panel)panel.hidden=true;
    }

    async function tick() {
        if(tickBusy || typeof SESSION_ID==='undefined'||!SESSION_ID)return;
        tickBusy=true;
        try {
            if(key && key!==storeKey()){
                if(root?.open)root.close();
                if(pop?.open)pop.close();
                await ensure();
            }
            checkpoint();
            if(!current){
                if(savingError && db)await save();
                return;
            }
            if(document.hidden)return;
            let changed=false;
            const now=Date.now();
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
                    stamp(person.name+' 暂时离开了观影厅');
                    window.GameQuiet?.sync();
                    changed=true;
                }
            }
            const time=root?.querySelector('[data-wr-duration]');
            if(time && view==='room')time.textContent='本次同看 '+duration(current.elapsed);
            if(changed && view==='room' && root?.open)refreshPresence();
            if(changed || now-(current.savedAt||0)>=5000 || savingError){
                current.savedAt=now;
                await save();
            }
        } finally {tickBusy=false;}
    }

    async function autoInvite() {
        if(document.hidden || Date.now()<inviteAfter || window.DailyGreetingPriority?.locked ||
            window.GameQuiet?.active() || current || document.querySelector('dialog[open],.modal[style*="display: flex"]'))return;
        if(typeof SESSION_ID==='undefined'||!SESSION_ID || !window.HomeShell?.isChat())return;
        if(Math.random()>.03)return;
        await ensure();
        if(!db.autoInvite){releaseLock();return;}
        const context=conversations()?.watchContext();
        if(!context?.members.length){releaseLock();return;}
        const welcome=document.getElementById('welcome-animation');
        if(welcome && getComputedStyle(welcome).display!=='none' && !welcome.classList.contains('hidden')){releaseLock();return;}
        mount();
        pendingIncoming={person:context.members[Math.floor(Math.random()*context.members.length)],context};
        inviteAfter=Date.now()+45*minute;
        showPop('<h3>'+escape(pendingIncoming.person.name)+' 想和你一起看</h3><p>去观影厅选个视频，一起待一会儿。</p>'+
            button('decline-invite','稍后')+button('accept-invite','接受邀请','class="wr-primary"'));
    }

    document.addEventListener('visibilitychange',()=>{
        // Visibility events settle the last foreground segment before pausing.
        const now=Date.now();
        if(document.hidden && current && present(current).length && now-lastTick<15000)current.elapsed+=Math.max(0,now-lastTick);
        lastTick=now;
        if(current)save();
    });
    window.addEventListener('pagehide',()=>{checkpoint();if(current)save();});
    document.addEventListener('click',event=>{
        if(event.target.closest('#chat-watch-room-btn'))operation=operation.then(open).catch(console.warn);
    });
    window.WatchRoom={
        open:()=>{operation=operation.then(()=>open()).catch(console.warn);return operation;},
        playState:()=>current && present(current).length?{partnerIds:present(current).map(person=>person.id)}:null
    };
    setInterval(()=>tick().catch(console.warn),1000);
    setInterval(()=>autoInvite().catch(console.warn),minute);
})();
