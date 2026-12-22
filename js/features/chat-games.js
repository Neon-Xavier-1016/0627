(() => {
    'use strict';
    const columns = 21, rows = 25, unit = 22, margin = 10;
    const directions = [[1,0], [0,1], [-1,0], [0,-1]];
    const names = {memory:'记忆牌', random:'随机牌', race:'记忆竞速'};
    const inside = ([x,y]) => x >= 0 && x < columns && y >= 0 && y < rows;
    const key = ([x,y]) => y * columns + x;
    const advance = ([x,y], [dx,dy]) => [x+dx,y+dy];
    const gridPoint = ([x,y]) => [margin+(x+.5)*unit, margin+(y+.5)*unit];
    const pick = (list, random = Math.random) => list[Math.floor(random() * list.length)];
    const width = columns * unit + 2 * margin, height = rows * unit + 2 * margin;
    const conversations = () => window.XavierConversations;
    let dialog, body, heading, role, session, round, turnTimer, frame, showDots = false;
    const boardCache = new Map();
    const drawn = new Map();
    const totalLevels = 80;

    function seeded(seed) {
        return () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }

    function exitCells(head, direction) {
        const path = [];
        for (let cell = advance(head, direction); inside(cell); cell = advance(cell, direction)) {
            path.push(key(cell));
        }
        return path;
    }

    function makeBoard(seed) {
        const random = seeded(seed);
        const occupied = new Set();
        const pieces = [];
        for (let attempt=0; attempt<5000 && occupied.size<columns*rows*.83 && pieces.length<54; attempt++) {
            const head = [Math.floor(random()*columns), Math.floor(random()*rows)];
            if (occupied.has(key(head))) continue;
            const direction = pick(directions,random);
            const ray = exitCells(head,direction);
            if (ray.some(cell => occupied.has(cell))) continue;
            const blocked = new Set(ray);
            const backward = [-direction[0],-direction[1]];
            const neck = advance(head,backward);
            if (!inside(neck) || occupied.has(key(neck))) continue;
            const cells = [head,neck];
            let current = neck, headingBack = backward;
            blocked.add(key(head));
            blocked.add(key(neck));
            const preferLong = attempt < 180 && pieces.length < 9;
            const lengths = preferLong ? [15,18,21,26] : [2,3,4,5,6,8,10,12,16,21];
            const target = pick(lengths,random);
            while (cells.length < target) {
                const choices = directions.flatMap(step => {
                    const next = advance(current,step);
                    if (!inside(next) || occupied.has(key(next)) || blocked.has(key(next))) return [];
                    return step[0]===headingBack[0] && step[1]===headingBack[1] ? [step,step,step,step] : [step];
                });
                if (!choices.length) break;
                headingBack = pick(choices,random);
                current = advance(current,headingBack);
                cells.push(current);
                blocked.add(key(current));
            }
            if (preferLong && cells.length < 7) continue;
            cells.forEach(cell => occupied.add(key(cell)));
            pieces.push({id:pieces.length, cells:cells.reverse(), direction, ray});
        }
        return pieces;
    }

    function buildLevel(seed) {
        const score = pieces => pieces.reduce((total,piece)=>total+piece.cells.length,0)
            + 20*Number(pieces.some(piece=>piece.cells.length>=13))
            + 20*Number(pieces.some(piece=>piece.cells.length<=4));
        let best = [], bestScore = 0;
        for (let index=0; index<8; index++) {
            const candidate = makeBoard(seed + index*8191);
            const rating = score(candidate);
            if (rating > bestScore) {
                best = candidate;
                bestScore = rating;
            }
            if (rating >= columns*rows*.79+40) break;
        }
        return best;
    }

    function track(piece) {
        const points = piece.cells.map(gridPoint);
        const [x,y] = points.at(-1), [dx,dy] = piece.direction;
        const outside = dx ? (dx > 0 ? width-x : x) : (dy > 0 ? height-y : y);
        const length = (points.length-1)*unit;
        const travel = outside + length + unit;
        points.push([x+dx*travel,y+dy*travel]);
        return {points,length,travel};
    }

    function pointAt(path, distance) {
        const position = Math.max(0, Math.min(path.length+path.travel,distance));
        const segment = Math.min(path.points.length-2, Math.floor(position/unit));
        const first = path.points[segment], next = path.points[segment+1];
        const offset = position - segment*unit;
        const span = Math.abs(next[0]-first[0])+Math.abs(next[1]-first[1]);
        return [first[0]+(next[0]-first[0])*offset/span, first[1]+(next[1]-first[1])*offset/span];
    }

    function canExit(piece, occupied) {
        return !piece.ray.some(cell => occupied.has(cell));
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function button(text, activate, icon, primary = false) {
        const node = el('button', primary ? 'chat-games-button primary' : 'chat-games-button');
        node.type = 'button';
        if (icon) {
            const glyph = el('i', icon);
            glyph.setAttribute('aria-hidden','true');
            node.append(glyph);
        }
        node.append(document.createTextNode(text));
        node.onclick = activate;
        return node;
    }

    function mount() {
        if (dialog) return;
        dialog = el('dialog','chat-games-dialog');
        dialog.dataset.activityDialog = 'chat-games';
        dialog.setAttribute('aria-labelledby','chat-games-title');
        const header = el('header','chat-games-header');
        heading = el('h2','');
        heading.id = 'chat-games-title';
        const close = button('×', () => dialog.close());
        close.setAttribute('aria-label','关闭');
        header.append(heading,close);
        body = el('div','chat-games-body');
        dialog.append(header,body);
        dialog.addEventListener('click', event => { if (event.target===dialog) dialog.close(); });
        dialog.addEventListener('close', () => { if (!dialog.open) abandonRound(); });
        document.body.append(dialog);
    }

    function show(title,...content) {
        heading.textContent = title;
        body.replaceChildren(...content);
        if (!dialog.open) dialog.showModal();
    }

    function roleRecords() {
        const storageKey = getStorageKey('arrowGameRecords:' + role.id);
        let records = [];
        try { records = JSON.parse(localStorage.getItem(storageKey)) || []; } catch {}
        return {records:Array.isArray(records) ? records : [], storageKey};
    }

    function duration(ms) {
        const seconds = Math.floor(ms/1000);
        return Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
    }

    function drawSeed() {
        const storageKey = getStorageKey('arrowGameLevelCycle');
        let used = drawn.get(storageKey);
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey));
            if (Array.isArray(saved)) used = saved;
        } catch {}
        used = Array.isArray(used) ? [...new Set(used.filter(n => Number.isInteger(n) && n>=1 && n<=totalLevels))] : [];
        const last = used.at(-1);
        if (used.length===totalLevels) used = [];
        const choices = Array.from({length:totalLevels},(_,index)=>index+1).filter(seed=>!used.includes(seed) && (used.length || seed!==last));
        const seed = pick(choices);
        used.push(seed);
        drawn.set(storageKey,used);
        try { localStorage.setItem(storageKey,JSON.stringify(used)); } catch {}
        return seed;
    }

    function scoreLines(record) {
        const lines = [
            record.solo ? '' : role.name+'：消除 '+record.partnerCount+' 条',
            (record.player || settings.myName || '我')+'：消除 '+record.myCount+' 条'
        ];
        return lines.filter(Boolean);
    }

    function showHistory(group) {
        abandonRound();
        const list = el('ul','chat-games-records');
        const id = group?.id || role.id;
        const arrows = group ? [] : roleRecords().records.map(record => ({...record,arrow:true}));
        const memory = group ? [] : window.MemoryMatch?.historyFor(id) || [];
        const gomoku = group ? [] : window.Gomoku?.historyFor(id) || [];
        const flights = conversations()?.flightHistory(id) || [];
        const stars = group ? window.GroupStarGame?.historyFor(id) || [] : [];
        const records = [...arrows, ...memory, ...gomoku, ...flights, ...stars].sort((a,b) => (b.completedAt||0)-(a.completedAt||0));
        for (const record of records) {
            const entry = el('li');
            const title = record.key === 'flight' || record.key === 'stars' ? record.mode.replace(' · 群聊局','') + ' · ' + record.outcome
                : record.arrow ? '箭头消除 · 用时' + duration(record.elapsed)
                : record.key === 'gomoku' ? '五子棋 · ' +
                    (window.MemoryMatch?.describeChatResult(record, role.name).outcome || record.outcome)
                : '一起翻牌 · ' + (names[record.mode] || '翻牌') + ' · ' + (record.won ? '胜利' : '失败');
            entry.append(el('strong','',title));
            const date = record.completedAt ? new Date(record.completedAt).toLocaleDateString('zh-CN') + ' · ' : '';
            entry.append(el('small','',date+(group ? group.name : record.solo ? '自己玩' : '和 '+role.name+' 一起玩')));
            if (record.arrow && Number.isInteger(record.myCount)) {
                for (const line of scoreLines(record)) entry.append(el('p','',line));
            }
            if (!record.arrow && record.reply) entry.append(el('p','',(record.partner || role?.name || '')+'：'+record.reply));
            list.append(entry);
        }
        if (!records.length) list.append(el('li','','还没有完成的对局。'));
        show('最近记录',button('返回游戏',group ? () => open(group.id) : showMenu),list);
    }

    function showMenu() {
        abandonRound();
        const choices = el('div','chat-games-choices');
        choices.append(button('一起翻牌', () => {
            dialog.close();
            window.MemoryMatch?.open();
        },'fa-solid fa-clone'),button('箭头消除',showArrowMenu,'fas fa-location-arrow'),
            button('五子棋', showGomokuMenu, 'fas fa-chess-board'),
            button('飞行棋', () => openFlight(role.id), 'fas fa-plane'));
        show('游戏',choices,button('最近记录',() => showHistory()));
    }

    function showArrowMenu() {
        abandonRound();
        const actions = el('div','chat-games-actions');
        actions.append(button('邀请 '+role.name, inviteArrows,'',true),button('自己玩',() => start(true)));
        show('箭头消除',actions,button('返回游戏',showMenu));
    }

    function showGomokuMenu() {
        abandonRound();
        show('五子棋', button('邀请 ' + role.name, () => invitePartner('gomoku'), '', true),
        button('返回游戏', showMenu));
    }

    function inviteArrows() {
        invitePartner('arrow');
    }

    const activityNames = {arrow:'箭头消除', gomoku:'五子棋'};

    function startActivity(kind, id, inviteId) {
        const selected = conversations()?.profile(id);
        if (!selected || !activityNames[kind]) return false;
        mount();
        if (dialog.open) return false;
        session = SESSION_ID;
        role = selected;
        if (kind === 'gomoku') window.Gomoku.open(role, show, () => dialog.close(), inviteId, () => invitePartner('gomoku'));
        else start(false, inviteId);
        return true;
    }

    function invitePartner(kind) {
        if (!window.AnytimeInvites.checkGameInvite(true)) return;
        const id = role.id;
        dialog.close();
        conversations()?.openById(id);
        window.AnytimeInvites.publishActivity({
            roleId:id, direction:'outgoing', gameInvite:true,
            title:(settings.myName || '我') + ' 邀请你一起玩', text:activityNames[kind],
            valid:() => !dialog?.open,
            respond:() => {
                const roll = Math.random();
                return roll < .08 ? 'reject' : roll < .18 ? 'later' : 'accept';
            },
            begin:inviteId => startActivity(kind, id, inviteId)
        });
    }

    function abandonRound() {
        window.AnytimeInvites?.cancelActivity(round?.inviteId);
        window.Gomoku?.stop();
        clearTimeout(turnTimer);
        cancelAnimationFrame(frame);
        round = null;
        window.GameQuiet?.sync();
    }

    function start(solo, inviteId) {
        abandonRound();
        const seed = drawSeed();
        if (!boardCache.has(seed)) boardCache.set(seed,buildLevel(seed));
        const pieces = boardCache.get(seed).map(piece => ({...piece,path:track(piece)}));
        const occupied = new Set(pieces.flatMap(piece => piece.cells.map(key)));
        const status = el('p','chat-games-status');
        status.setAttribute('role','status');
        const canvas = el('canvas','chat-games-board');
        canvas.width = width*2;
        canvas.height = height*2;
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label','箭头棋盘。点按线条，或用方向键选线、回车移除。');
        const ctx = canvas.getContext('2d');
        ctx.scale(2,2);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        round = {solo,inviteId,startedAt:Date.now(),pieces,occupied,status,canvas,ctx,turn:'me',selected:null,animating:null,
            initialCount:pieces.length, myCount:0, partnerCount:0};
        canvas.addEventListener('click', event => {
            if (round?.canvas!==canvas || round.turn!=='me' || round.animating) return;
            const bounds = canvas.getBoundingClientRect();
            const x = (event.clientX-bounds.left)*width/bounds.width;
            const y = (event.clientY-bounds.top)*height/bounds.height;
            const piece = hit(x,y);
            if (piece) attempt(piece);
        });
        canvas.addEventListener('keydown', event => {
            if (!round || round.turn!=='me' || round.animating) return;
            if (event.key==='Enter' || event.key===' ') {
                event.preventDefault();
                if (round.selected) attempt(round.selected);
                return;
            }
            const step = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : 0;
            if (!step) return;
            event.preventDefault();
            const index = round.selected ? round.pieces.indexOf(round.selected)+step : step===1 ? 0 : -1;
            round.selected = round.pieces[(index+round.pieces.length)%round.pieces.length];
            draw();
        });
        const dots = button('圆点辅助线', () => {
            showDots = !showDots;
            dots.setAttribute('aria-pressed',String(showDots));
            draw();
        });
        dots.setAttribute('aria-pressed',String(showDots));
        show('箭头消除',status,canvas,dots);
        window.GameQuiet?.sync();
        status.textContent = solo ? '点选线条，从箭头方向抽离' : '轮到你';
        draw();
        canvas.focus({preventScroll:true});
    }

    function hit(x,y) {
        let nearest = null, distance = unit*.48;
        for (const piece of round.pieces) {
            const points = piece.path.points;
            for (let i=1; i<piece.cells.length; i++) {
                const a=points[i-1], b=points[i];
                const dx = x-Math.max(Math.min(a[0],b[0]),Math.min(x,Math.max(a[0],b[0])));
                const dy = y-Math.max(Math.min(a[1],b[1]),Math.min(y,Math.max(a[1],b[1])));
                const d = Math.hypot(dx,dy);
                if (d<distance) { nearest=piece; distance=d; }
            }
        }
        return nearest;
    }

    function drawLine(ctx,piece,offset,color,shift = 0) {
        const path = piece.path;
        const tail = pointAt(path,offset);
        const end = offset + path.length;
        const head = pointAt(path,end);
        const back = pointAt(path,Math.max(offset,end-5));
        ctx.save();
        ctx.translate(shift,0);
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = 5.3;
        ctx.beginPath();
        ctx.moveTo(...tail);
        for(let i=1;i<piece.cells.length;i++) {
            if(i*unit>offset && i*unit<end) ctx.lineTo(...path.points[i]);
        }
        ctx.lineTo(...head);
        ctx.stroke();
        const dx=Math.sign(head[0]-back[0]), dy=Math.sign(head[1]-back[1]);
        ctx.beginPath();
        ctx.moveTo(head[0]+dx*8,head[1]+dy*8);
        ctx.lineTo(head[0]-dx*5-dy*6,head[1]-dy*5+dx*6);
        ctx.lineTo(head[0]-dx*5+dy*6,head[1]-dy*5-dx*6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    function draw() {
        const {ctx,pieces,animating,selected} = round;
        ctx.clearRect(0,0,width,height);
        if (showDots) {
            ctx.fillStyle = '#d8d3e4';
            ctx.beginPath();
            for (let y=0;y<rows;y++) {
                for (let x=0;x<columns;x++) {
                    const [px,py] = gridPoint([x,y]);
                    ctx.moveTo(px+1.7,py);
                    ctx.arc(px,py,1.7,0,Math.PI*2);
                }
            }
            ctx.fill();
        }
        for (const piece of pieces) {
            const motion = animating?.piece===piece ? animating : null;
            drawLine(ctx,piece,motion?.offset || 0,motion?.blocked ? '#d16a7a' : selected===piece ? '#8658a4' : '#192038',motion?.shift || 0);
        }
    }

    function attempt(piece) {
        if (!round || round.animating || session!==SESSION_ID) return;
        const active = round;
        const blocked = !canExit(piece,active.occupied);
        const motion = {piece,blocked,offset:0,shift:0};
        active.animating = motion;
        const startTime = performance.now();
        const ms = blocked ? 350 : piece.path.travel / .75;
        function step(now) {
            if (round!==active || !dialog.open || session!==SESSION_ID) return;
            const progress = Math.max(0,Math.min(1,(now-startTime)/ms));
            if (blocked) motion.shift = Math.sin(progress*Math.PI*4)*5;
            else motion.offset = piece.path.travel*progress;
            draw();
            if (progress<1) { frame=requestAnimationFrame(step); return; }
            active.animating = null;
            if (!blocked) {
                if (active.turn==='me') active.myCount++;
                else active.partnerCount++;
                active.pieces.splice(active.pieces.indexOf(piece),1);
                piece.cells.forEach(cell=>active.occupied.delete(key(cell)));
                active.selected = null;
                if (!active.pieces.length) return finish(active);
            }
            draw();
            nextTurn(active,blocked);
        }
        frame=requestAnimationFrame(step);
    }

    function nextTurn(active,blocked) {
        if (active.solo || active.turn==='partner') {
            active.turn='me';
            active.status.textContent = blocked ? '这条线前面还有遮挡 · 轮到你' : '轮到你';
            return;
        }
        active.turn='partner';
        active.status.textContent = blocked ? '这条线前面还有遮挡 · '+role.name+' 正在想' : role.name+' 正在想';
        turnTimer=setTimeout(() => {
            if (round!==active || !dialog.open) return;
            const possible = active.pieces.filter(piece=>canExit(piece,active.occupied));
            const obstructed = active.pieces.filter(piece=>!canExit(piece,active.occupied));
            const chance = .18*Math.max(0,active.pieces.length-2)/Math.max(1,active.initialCount-2);
            const mistake = obstructed.length && Math.random()<chance;
            const choice = pick(mistake ? obstructed : possible);
            if (choice) attempt(choice);
        },1000+Math.random()*(active.pieces.length>active.initialCount*.7 ? 2000 : 5000));
    }

    function finish(active) {
        const completedAt = Date.now();
        const elapsed = completedAt-active.startedAt;
        const outcome = '用时'+duration(elapsed);
        const solo = active.solo;
        const inviteId = active.inviteId;
        active.inviteId = null;
        const record = {completedAt,elapsed,solo,myCount:active.myCount,partnerCount:active.partnerCount,
            player:settings.myName || '我'};
        abandonRound();
        const {records,storageKey} = roleRecords();
        try {
            localStorage.setItem(storageKey,JSON.stringify([record,...records].slice(0,30)));
        } catch (err) { console.warn('箭头消除记录保存失败',err); }
        if (!solo) {
            const summary = {key:'arrow',mode:'箭头消除',outcome,roleId:role.id,partner:role.name,reply:'最后一根也滑出去了。',
                myCount:record.myCount,partnerCount:record.partnerCount,player:record.player};
            if (!window.AnytimeInvites?.completeActivity(inviteId, summary)) conversations()?.addToSingle(role.id,{sender:'system',type:'memory-match-result',
                text:[summary.mode,outcome,role.name+'：'+summary.reply].join('\n'),memoryMatchResult:summary});
        }
        const actions = el('div','chat-games-actions');
        actions.append(button('再来一局',()=>solo ? start(true) : invitePartner('arrow'),'',true),
            button('返回聊天',()=>dialog.close()));
        const summary = {key:solo ? 'solo-arrow' : 'arrow', mode:'箭头消除', outcome, partner:role.name,
            player:record.player, myCount:record.myCount, partnerCount:record.partnerCount,
            reply:solo ? '' : '最后一根也滑出去了。'};
        show('箭头消除',window.AnytimeInvites.settlement(summary),actions);
    }

    function open(id, history = false) {
        const api = conversations();
        const target = id || api?.openConversationId() || api?.primaryId();
        const group = api?.watchContext(target);
        if (group?.group) {
            if (typeof SESSION_ID === 'undefined' || !SESSION_ID) return;
            window.WatchRoom?.dismissIncomingInvite();
            mount();
            session = SESSION_ID;
            if (history) { showHistory(group); return; }
            show('游戏',
                button('暗牌夺星', () => openStarMenu(target), 'fas fa-star'),
                button('飞行棋', () => openFlight(target), 'fas fa-plane'),
                button('最近记录', () => showHistory(group)));
            return;
        }
        const selected = api?.profile(target);
        if (!selected || typeof SESSION_ID==='undefined' || !SESSION_ID) return;
        window.WatchRoom?.dismissIncomingInvite();
        mount();
        session=SESSION_ID;
        role=selected;
        if (history) showHistory();
        else showMenu();
    }

    document.addEventListener('visibilitychange', () => {
        if (dialog?.open && session!==SESSION_ID) dialog.close();
    });
    function openFlight(id) {
        const context = conversations()?.watchContext(id);
        if (!context || typeof SESSION_ID === 'undefined' || !SESSION_ID) return;
        mount();
        session = SESSION_ID;
        window.FlightChess?.setup(context, show, () => open(id));
    }

    function openStarMenu(id) {
        const context = conversations()?.watchContext(id);
        if (!context?.group) return;
        mount();
        session = SESSION_ID;
        const invite = button('邀请游戏', () => {
            if (!window.AnytimeInvites.checkGameInvite(true)) return;
            window.GroupStarGame?.chooseInvite(context,2,5,show,() => openStarMenu(id),members => {
                if (!window.AnytimeInvites.checkGameInvite(true)) return;
                dialog.close();
                window.GroupStarGame?.inviteFromChat(id,members);
            });
        },'',true);
        invite.disabled = context.members.length < 2;
        show('暗牌夺星',invite,button('返回游戏',() => open(id)));
    }

    function phoneInvite(kind,id,threadId) {
        const context = conversations()?.watchContext(threadId);
        const host = context?.members.find(member => member.id === id);
        if (!host || !activityNames[kind]) return false;
        return window.AnytimeInvites.publishActivity({
            roleId:id, manualPhone:true, gameInvite:true, ...(context.group ? {conversationId:threadId,group:true} : {}),
            title:host.name + ' 邀请你一起玩', titleSuffix:' 邀请你一起玩', text:activityNames[kind],
            valid:() => !dialog?.open && Boolean(conversations()?.profile(id)),
            begin:inviteId => startActivity(kind,id,inviteId)
        });
    }

    window.ChatGames = {open, openFlight, openStarMenu, startActivity, activityNames, phoneInvite, openHistory:id=>open(id,true),isOpen:()=>Boolean(dialog?.open || window.FlightChess?.playState()),
        playState:()=>window.FlightChess?.playState() || (dialog?.open ? window.Gomoku?.playState() ||
            (round ? {partnerId:round.solo ? null : role.id} : null) : null)};
})();
