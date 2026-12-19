(() => {
    'use strict';
    const title = '暗牌夺星';
    const me = 'user', lobbyMs = 30000, expiryMs = 120000, revealMs = 2200, hour = 3600000;
    const api = () => window.XavierConversations;
    const groups = () => api()?.starGroups() || [];
    const rng = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
    const pick = items => items[rng(0, items.length - 1)];
    const findGroup = id => groups().find(group => group.id === id);
    const name = (game, id) => id === me ? (typeof settings !== 'undefined' && settings.myName || '你') : api()?.profile(id)?.name ||
        game.responses.find(reply => reply.id === id)?.name || '梦角';
    const viewing = id => window.HomeShell?.isViewingConversation?.(id) === true;
    const hasPending = () => posting || groups().some(group => isLive(group.games.at(-1)));
    let dialog, groupId, selectedId, lastRender, preview, lastTap, boostOn = false, historyOpen = false, posting = false;

    function element(tag, text, cls) {
        const el = document.createElement(tag);
        if (text) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    }
    function button(label, action) {
        const el = element('button', label, 'chat-games-button');
        el.type = 'button';
        el.onclick = action;
        return el;
    }
    function lobby(game, now) {
        const ids = new Set(findGroup(game.groupId)?.members.map(member => member.id));
        const eligible = game.responses.filter(reply => ids.has(reply.id));
        const {accepted,completedAt} = responseTiming(eligible,game.createdAt,5);
        const joined = accepted.filter(reply => reply.at <= Math.min(now, completedAt)).slice(0, 5);
        return {joined, done: now >= completedAt, completedAt};
    }
    function responseTiming(responses, createdAt, limit) {
        const accepted = responses.filter(reply => reply.accepted).sort((a,b) => a.at - b.at);
        const allAnsweredAt = Math.max(createdAt,...responses.map(reply => reply.at));
        return {accepted,completedAt:Math.min(allAnsweredAt,accepted[limit-1]?.at ?? Infinity,createdAt+lobbyMs)};
    }
    function planResponses(members, host, limit = 5, createdAt = Date.now()) {
        const responses = members.map(({id,name}) => ({id,name,
            at:createdAt + (id === host ? 0 : rng(1000,lobbyMs)),
            accepted:id === host || Math.random() < (members.length <= 3 ? .98 : .94)}));
        const {accepted,completedAt} = responseTiming(responses,createdAt,limit);
        return {responses,completedAt,joined:accepted.filter(reply => reply.at <= completedAt).slice(0,limit)};
    }
    function phase(game, now = Date.now()) {
        if (game.abandonedAt != null) return 'abandoned';
        if (game.match) return game.match.rounds.length >= game.match.stakes.length ? 'ended' : 'playing';
        if (game.declined) return 'declined';
        const {joined,done,completedAt} = lobby(game,now);
        if (done && joined.length < 2) return 'small';
        if (now >= (game.deferredUntil ?? completedAt + expiryMs)) return 'expired';
        if (game.deferredUntil && !game.accepted) return 'deferred';
        if (!game.accepted) return 'offered';
        return done ? 'ready' : 'waiting';
    }
    const isLive = game => game && ['offered','deferred','ready','waiting','playing'].includes(phase(game));
    function save() {
        api().saveStarGame().catch(error => {
            console.warn('[暗牌夺星]', error);
            window.showNotification?.('本局保存失败，请保持页面开启。', 'warning');
        });
    }
    async function invite(id, host = me, targets) {
        const group = findGroup(id);
        const members = group?.members.filter(member => !targets || targets.includes(member.id));
        if (!members || members.length < 2 || !window.AnytimeInvites?.checkGameInvite(host === me)) return null;
        posting = true;
        try {
            const createdAt = Date.now();
            const {responses} = planResponses(members,host,5,createdAt);
            const game = {id:'stars-'+createdAt+'-'+Math.random().toString(36).slice(2),
                createdAt, groupId:id, responses, host, accepted:host===me};
            return await api().postStarGame(id,game) ? game : null;
        } finally { posting = false; refresh(); }
    }
    async function inviteFromChat(id,members) {
        api().openById(id);
        try {
            await invite(id,me,members.map(member => member.id));
        } catch (error) {
            console.warn('[暗牌夺星]',error);
            window.showNotification?.('邀请发送失败，请重试。','warning');
        }
    }

    function chooseInvite(context,min,max,show,back,send) {
        const {members} = context;
        const limit = Math.min(max,members.length);
        const menu = () => {
            const direct = button('定向邀请', () => {
                const list = element('div','','flight-members');
                const inputs = members.map(member => {
                    const label = element('label');
                    const input = element('input');
                    input.type = 'checkbox';
                    label.append(input,document.createTextNode(member.name));
                    list.append(label);
                    return input;
                });
                const submit = button('发出邀请', () => send(members.filter((_,i) => inputs[i].checked)));
                const update = () => {
                    const count = inputs.filter(input => input.checked).length;
                    for (const input of inputs) input.disabled = count >= limit && !input.checked;
                    submit.disabled = count < min;
                };
                list.onchange = update;
                update();
                show('定向邀请',element('p','选择 '+min+' 至 '+limit+' 位角色'),list,submit,button('返回',menu));
            });
            const random = button('随机邀请', () => {
                const pool = [...members];
                const count = rng(min,limit);
                const selected = Array.from({length:count},() => pool.splice(rng(0,pool.length-1),1)[0]);
                send(selected);
            });
            direct.disabled = random.disabled = limit < min;
            show('邀请游戏',direct,random,button('返回',back));
        };
        menu();
    }
    function deal(count) {
        const values = Array.from({length:21}, (_, index) => index + 1);
        for (let index = values.length - 1; index > 0; index--) {
            const other = rng(0,index);
            [values[index],values[other]] = [values[other],values[index]];
        }
        // One number per trio of seats. Every seat belongs to ten trios and each pair to four.
        const hands = Array.from({length:6}, () => []);
        let index = 0;
        for (let a=0; a<4; a++) {
            for (let b=a+1; b<5; b++) {
                for (let c=b+1; c<6; c++) {
                    for (const seat of [a,b,c]) hands[seat].push(values[index]);
                    index++;
                }
            }
        }
        return hands.slice(0,count).map(hand => hand.sort((a,b)=>a-b));
    }

    function launch(game) {
        if (phase(game) !== 'ready') return false;
        const ids = [me,...lobby(game,Date.now()).joined.map(reply=>reply.id)];
        const hands = deal(ids.length);
        game.match = {players:ids.map((id,index)=>({id,cards:hands[index],score:0})),
            stakes:Array.from({length:7},()=>({stars:rng(1,3),high:Math.random()<.5,target:rng(7,15)})), rounds:[], carry:0};
        prepareRound(game);
        save();
        return true;
    }
    function accept(game) {
        const status = phase(game);
        if (status !== 'offered' && status !== 'deferred') return;
        game.accepted = true;
        save();
        api().openById(game.groupId);
        if (launch(game)) open(game.groupId,game.id);
        refresh();
    }
    function later(game) {
        if (phase(game) !== 'offered') return;
        game.deferredUntil = Date.now() + 300000;
        save();
        refresh();
    }
    function decline(game) {
        if (phase(game) !== 'offered') return;
        game.declined = true;
        save();
        refresh();
    }
    const qualifies = (card, stake) => stake.target == null ||
        (stake.high ? card > stake.target : card < stake.target);

    function botMove(person,match) {
        const index=match.rounds.length, stake=match.stakes[index];
        const prize=stake.stars+match.carry, future=match.stakes.slice(index+1);
        const hand=person.cards;
        const opposition=match.players.filter(other=>other!==person).map(other=>{
            const used=new Set(match.rounds.map(round=>round.plays.find(move=>move.id===other.id)?.card));
            return Array.from({length:21},(_,i)=>i+1).filter(card=>!used.has(card));
        });
        const strength=(card,high)=>(high?card-1:21-card)/20;
        const opponents=opposition.map(pool=>{
            const weights=pool.map(card=>qualifies(card,stake)?1+strength(card,stake.high)*(prize>=3?4:2):.35);
            const total=weights.reduce((sum,weight)=>sum+weight,0);
            return pool.map((card,i)=>({card,chance:weights[i]/total}));
        });
        const ranked=hand.map(card=>{
            const chance=qualifies(card,stake)?opponents.reduce((win,pool)=>win*(1-pool.reduce((risk,choice)=>{
                const beats=stake.high?choice.card>card:choice.card<card;
                return risk+(choice.card===card || (beats && qualifies(choice.card,stake))?choice.chance:0);
            },0)),1):0;
            const reserve=future.reduce((sum,next)=>sum+(qualifies(card,next)?strength(card,next.high)*next.stars:0),0)/
                Math.max(1,future.length);
            return {card,chance,value:prize*chance-reserve*.42+Math.random()*.06};
        }).sort((a,b)=>b.value-a.value);
        const {card,chance}=ranked[0];
        const futurePrize=Math.max(0,...future.map(next=>next.stars));
        const leadingScore=Math.max(...match.players.map(player=>player.score));
        const desiredChance=(person.score < leadingScore ? .56 : .68)-.10*(match.players.length-3);
        const boost=chance>=desiredChance && (prize>=2 || futurePrize===0 || Math.random()<.4);
        return {card,boost};
    }

    function prepareRound(game) {
        const match = game.match;
        if (match.pending || match.revealed || phase(game) !== 'playing') return;
        const now = Date.now();
        match.pending = {bots: match.players.slice(1).map(person => ({
            id:person.id, at:now+rng(3000,8000), ...botMove(person,match)
        }))};
    }

    function play(game, card) {
        if (phase(game) !== 'playing') return;
        const match=game.match, human=match.players[0];
        if (!human.cards.includes(card) || match.revealed) return;
        prepareRound(game);
        if (match.pending.human) return;
        match.pending.human={id:me,card,boost:boostOn};
        preview=lastTap=null;
        boostOn=false;
        save();
        refresh();
    }

    function finishRound(game, now) {
        const match=game.match, pending=match?.pending;
        if (!pending?.human || pending.bots.some(move=>move.at>now)) return;
        const stake=match.stakes[match.rounds.length], prize=stake.stars+match.carry;
        const plays=[pending.human,...pending.bots].map(({id,card,boost})=>({id,card,boost}));
        const unique=plays.filter(move=>qualifies(move.card,stake)&&plays.filter(other=>other.card===move.card).length===1)
            .sort((a,b)=>stake.high?b.card-a.card:a.card-b.card);
        const winner=unique[0], earned=winner?prize*(winner.boost?2:1):0;
        for (const move of plays) {
            const person=match.players.find(entry=>entry.id===move.id);
            person.cards=person.cards.filter(card=>card!==move.card);
            if(winner?.id===person.id)person.score+=earned;
            else if(move.boost)person.score-=prize;
        }
        match.carry=winner?0:prize;
        match.rounds.push({plays,winner:winner?.id,prize,earned,high:stake.high});
        match.pending=null;
        match.revealed=true;
        match.revealedUntil=now+revealMs;
        if(phase(game)==='ended')game.finishedAt=now;
        save();
    }

    function avatar(game,id) {
        const label=name(game,id);
        const src=id===me?(typeof settings!=='undefined'&&settings.myAvatar):api()?.profile(id)?.avatar;
        return personFace(label,src);
    }

    function personFace(label,src) {
        const face=element('span',src?'':Array.from(label)[0],'star-face');
        face.title=label;
        face.setAttribute('aria-label',label);
        if(src){
            const img=element('img');
            img.src=src;
            img.alt=label;
            face.append(img);
        }
        return face;
    }

    function acceptedFaces(replies) {
        const row=element('div','','star-invite-faces');
        row.setAttribute('aria-label','已接受邀请');
        for(const reply of replies){
            const profile=api()?.profile(reply.id);
            row.append(personFace(profile?.name || reply.name || '梦角',profile?.avatar));
        }
        return row;
    }

    function scoreboard(game,{compact=false,full=false}={}) {
        const ranked=[...game.match.players].sort((a,b)=>b.score-a.score);
        const winners=ranked.filter(person=>person.score===ranked[0].score);
        const draw=winners.length>=3;
        const label=draw?'本轮平局':winners.map(person=>name(game,person.id)).join('、')+
            (winners.length===1?'赢了':'并列第一');
        const outcome=element('strong',label,'memory-chat-result-outcome');
        if(!draw)outcome.dataset.winner=winners.some(person=>person.id===me)?'user':'partner';
        const card=element('div','',compact?'mi-card star-chat-result':'memory-chat-result-card');
        const scores=element('div','','memory-chat-result-scores');
        const displayed=full?ranked:ranked.slice(0,3);
        for(const person of displayed){
            const rank=ranked.findIndex(entry=>entry.score===person.score)+1;
            scores.append(element('div',(full?'第 '+rank+' 名 · ':'')+name(game,person.id)+' · 得分 '+person.score));
        }
        card.append(element('div',title,'memory-chat-result-mode'),outcome,scores);
        return card;
    }

    function lobbyCard(game, compact) {
        const now=Date.now(), status=phase(game,now);
        if(status==='ended'&&compact){
            return scoreboard(game,{compact:true});
        }
        const card=element('section','','mi-card star-invite');
        const head=element('div','','mi-head'), icon=element('span','','mi-ico');
        icon.append(element('i','','fas fa-star'));
        head.append(icon,element('span',name(game,game.host)+' 邀请你一起玩','mi-title'));
        const track=element('div','','mi-track');
        track.append(element('span',title,'mi-track-name'));
        card.append(head,track);
        if(status==='waiting'){
            const voters=lobby(game,now).joined;
            const row=acceptedFaces(voters);
            if(!voters.length)row.append(element('span','等待回应…','mi-pending'));
            card.append(row);
        }
        const statusText={expired:'邀请已超时',declined:'已拒绝',small:'少于两位梦角参加',abandoned:'对局已结束'};
        if(statusText[status])card.append(element('p',statusText[status],'mi-state-tag'));
        const ops=element('div','','mi-btns');
        if(status==='offered')ops.append(button('拒绝',()=>decline(game)),button('稍后',()=>later(game)),
            inviteButton('接受',()=>accept(game)));
        if(status==='deferred')ops.append(inviteButton('开始游戏',()=>accept(game)));
        if(status==='ready')ops.append(inviteButton('开始游戏',()=>{if(launch(game))open(game.groupId,game.id);}));
        if(compact&&status==='playing')ops.append(inviteButton('继续游戏',()=>open(game.groupId,game.id)));
        if(ops.childElementCount)card.append(ops);
        return card;
    }

    function inviteButton(label,action) {
        const el=button(label,action);
        el.className='mi-btn mi-primary';
        return el;
    }

    function playedPile(match,id,pendingLabel) {
        const pile=element('div','','star-stack');
        for(const round of match.rounds){
            const move=round.plays.find(entry=>entry.id===id);
            if(move)appendPlayedCard(pile,String(move.card),'star-revealed');
        }
        if(pendingLabel)appendPlayedCard(pile,'','star-facedown').setAttribute('aria-label',pendingLabel);
        return pile;
    }

    function appendPlayedCard(pile,value,state) {
        const card=element('span',value,'star-playing-card '+state);
        card.style.setProperty('--card-layer',pile.children.length);
        pile.append(card);
        return card;
    }

    function seat(game,person,locked,boosted) {
        const area=element('section','','star-seat');
        const info=element('div','','star-seat-info');
        info.append(avatar(game,person.id),element('span',name(game,person.id)),element('small','得分 '+person.score));
        const pile=playedPile(game.match,person.id,locked?'已扣牌':'');
        if(boosted)pile.append(element('span','加码','star-boost-tag'));
        area.append(info,pile);
        return area;
    }

    function board(game,playing,now) {
        const match=game.match, human=match.players[0];
        const content=element('section','','star-game-board');
        if(!playing){
            content.append(scoreboard(game,{full:historyOpen}));
            return content;
        }
        const table=element('div','','star-table');
        const last=match.revealed?match.rounds.at(-1):null;
        for(const person of match.players.slice(1)){
            const pending=match.pending?.bots.find(entry=>entry.id===person.id&&entry.at<=now);
            const revealed=last?.plays.find(entry=>entry.id===person.id);
            table.append(seat(game,person,Boolean(pending),Boolean((revealed??pending)?.boost)));
        }
        const center=element('div','','star-center');
        const humanMove=match.pending?.human;
        const roundIndex=match.rounds.length-(last?1:0);
        const {high,target}=match.stakes[roundIndex];
        const numeral='一二三四五六七'[roundIndex]??String(roundIndex+1);
        center.append(element('strong','第'+numeral+'轮 比'+(target??(high?0:22))+(high?'大':'小')));
        const previewCard=element('span',preview==null?'':String(preview),'star-playing-card star-preview');
        previewCard.hidden=preview==null;
        center.append(previewCard);
        if(last)center.append(element('p',last.winner?name(game,last.winner)+' 得 '+last.earned+' 分':'平局'));
        else if(humanMove)center.append(element('p','等其他人出牌…'));
        const hand=element('div','','star-hand'), locked=Boolean(last||match.pending?.human);
        for(const value of human.cards){
            const card=button(String(value),()=>{
                const now=performance.now();
                if(lastTap?.value===value && now-lastTap.at<=480){play(game,value);return;}
                preview=value;
                lastTap={value,at:now};
                previewCard.textContent=String(value);
                previewCard.hidden=false;
                for(const item of hand.children)item.setAttribute('aria-pressed',String(item===card));
            });
            card.className='star-playing-card';
            card.dataset.starHand=value;
            card.setAttribute('aria-label','牌面 '+value);
            if(!match.revealed && !qualifies(value,match.stakes[match.rounds.length])){
                card.title='未达到本轮点数，可弃掉这张牌';
            }
            card.disabled=locked;
            card.setAttribute('aria-pressed',String(preview===value));
            hand.append(card);
        }
        const footer=element('div','','star-player-footer');
        const updateBoost=()=>{
            const boosted=last?last.plays.find(move=>move.id===me)?.boost:humanMove?.boost??boostOn;
            boost.textContent=boosted?(locked?'已加码':'取消加码'):'加码';
            boost.setAttribute('aria-pressed',String(Boolean(boosted)));
        };
        const boost=button('加码',()=>{
            if(locked)return;
            boostOn=!boostOn;
            updateBoost();
        });
        boost.disabled=locked;
        boost.title='每轮出牌前可加码。赢了得双倍分，没赢扣掉本轮分值。';
        updateBoost();
        const userInfo=element('div','','star-seat-info');
        userInfo.append(element('span',name(game,me)),element('small','得分 '+human.score));
        footer.append(avatar(game,me),userInfo,boost);
        content.append(table,center,hand,footer);
        return content;
    }

    function closeGame() {
        const game=findGroup(groupId)?.games.find(item=>item.id===selectedId);
        if(game && phase(game)==='playing'){
            game.abandonedAt=Date.now();
            game.match.pending=null;
            save();
        }
        dialog.close();
        refresh();
    }

    function open(id, gameId) {
        if (!findGroup(id)) return;
        if (!dialog) {
            dialog=element('dialog','','chat-games-dialog star-dialog');
            dialog.setAttribute('aria-label',title);
            dialog.addEventListener('cancel',event=>{
                event.preventDefault();
                closeGame();
            });
            document.body.append(dialog);
        }
        groupId=id;
        selectedId=gameId;
        historyOpen=findGroup(id).games.some(game=>game.id===gameId && phase(game)==='ended');
        preview=lastTap=null;
        boostOn=false;
        lastRender='';
        if (!dialog.open) dialog.showModal();
        refresh();
    }
    function renderCard(message) {
        const game=message.starGame;
        if(!game)return null;
        const card=lobbyCard(game,true);
        card.dataset.starGame=game.id;
        card.dataset.starGroup=game.groupId;
        return card;
    }
    function stamp(game, now) {
        const status=phase(game,now);
        const match=game.match;
        return [game.id,status,match?.rounds.length,match?.revealed,match?.pending?.human?.card,
            match?.pending?.bots.filter(move=>move.at<=now).length,
            match?0:lobby(game,now).joined.length].join(':');
    }
    function historyList(group) {
        const list=element('section','','star-game-board');
        const finished=group.games.filter(game=>phase(game)==='ended').reverse();
        if(!finished.length)list.append(element('p','还没有已完成的对局。'));
        for(const game of finished){
            const date=new Date(game.finishedAt||game.createdAt).toLocaleString('zh-CN');
            const names=game.match.players.map(person=>name(game,person.id)).join('、');
            const entry=element('div','','star-round');
            entry.append(element('p',date),element('p',names),button('查看结果',()=>open(group.id,game.id)));
            list.append(entry);
        }
        return list;
    }
    function refresh() {
        const now=Date.now();
        for(const group of groups()){
            const game=group.games.at(-1);
            if(game && game.host!==me && !game.deferredUntil && viewing(group.id) && !document.querySelector('dialog[open]') &&
                phase(game,now)==='ready' && launch(game)){
                open(group.id,game.id);
            }
            if(!game || phase(game,now)!=='playing')continue;
            const match=game.match;
            if(match.revealed && now >= (match.revealedUntil ?? now))match.revealed=false;
            if(!match.revealed && !match.pending){
                prepareRound(game);
                save();
            }
            finishRound(game,now);
        }
        for(const card of document.querySelectorAll('[data-star-game]')){
            const game=findGroup(card.dataset.starGroup)?.games.find(item=>item.id===card.dataset.starGame);
            if(!game)continue;
            const key=stamp(game,now);
            if(card.dataset.starStamp!==key){
                const updated=renderCard({starGame:game});
                updated.dataset.starStamp=key;
                card.replaceWith(updated);
            }
        }
        if(!dialog?.open)return;
        const group=findGroup(groupId);
        if(!group){dialog.close();return;}
        const game=group.games.find(item=>item.id===selectedId);
        const finishing=!historyOpen && game?.match?.revealed && now<game.match.revealedUntil &&
            phase(game,now)==='ended';
        const playing=game && (phase(game,now)==='playing' || finishing);
        const key=[historyOpen,playing,game?stamp(game,now):posting,group.games.length].join(':');
        if(key===lastRender)return;
        lastRender=key;
        dialog.classList.toggle('star-game-playing',Boolean(playing));
        dialog.classList.toggle('star-game-wide',Boolean(playing && game.match.players.length===6));

        const goBack=()=>{
            if(historyOpen && game)selectedId=undefined;
            else {
                historyOpen=false;
                selectedId=undefined;
            }
            refresh();
        };
        const head=element('header','','chat-games-header');
        head.append(element('h2',historyOpen && !game?'对局历史':title));
        const close=button('×',closeGame);
        close.setAttribute('aria-label',playing && !finishing?'结束对局':'关闭');
        head.append(close);

        let content;
        if(game?.match && phase(game,now)!=='abandoned'){
            content=board(game,playing,now);
        }else if(game){
            content=lobbyCard(game,false);
        }else if(historyOpen){
            content=historyList(group);
        }else{
            content=element('div','','chat-games-actions star-menu');
            const create=button('邀请游戏',()=>{
                if(!window.AnytimeInvites?.checkGameInvite(true))return;
                dialog.close();
                window.ChatGames?.openStarMenu(group.id);
            });
            create.disabled=group.members.length<2 || posting;
            content.append(create);
        }
        dialog.replaceChildren(head,content);
        if(!playing && (historyOpen || (game && !isLive(game))))dialog.append(button('返回',goBack));
    }

    async function proactive() {
        if(document.hidden || typeof SESSION_ID==='undefined' || !SESSION_ID || !window.AnytimeInvites?.checkGameInvite() ||
            window.AnytimeInvites?.enabled()===false)return;
        const key=getStorageKey('groupStarInvites'), now=Date.now();
        const saved=JSON.parse(localStorage.getItem(key)) || {next:now+rng(1,3)*hour,sent:[]};
        if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(saved));
        const sent=saved.sent.filter(at=>now-at<6*hour);
        if(saved.next>now || sent.length>=2)return;
        const group=pick(groups().filter(item=>item.members.length>=2&&!isLive(item.games.at(-1))));
        if(!group)return;
        const host=pick(group.members);
        localStorage.setItem(key,JSON.stringify({next:now+rng(2,4)*hour,sent:[...sent,now]}));
        if(window.FlightChess && Math.random()<.5){
            window.FlightChess.inviteFromRole(group.id,host);
            return;
        }
        const game=await invite(group.id,host.id);
        if(!game || viewing(group.id))return;
        window.AnytimeInvites?.enqueue({roleId:host.id,conversationId:group.id,iconClass:'fa-star',
            title:host.name+' 发起了暗牌夺星',text:group.name,
            expiresAt:lobby(game,Date.now()).completedAt+expiryMs,
            valid:()=>findGroup(group.id)?.games.includes(game)&&phase(game)==='offered',
            actions:[{label:'拒绝',run:()=>decline(game)},{label:'稍后',run:()=>later(game)},
                {label:'接受',primary:true,run:()=>accept(game)}]});
    }

    function historyFor(id) {
        return (findGroup(id)?.games || []).filter(game => phase(game) === 'ended').map(game => {
            const ranked = [...game.match.players].sort((a,b) => b.score-a.score);
            const winners = ranked.filter(person => person.score === ranked[0].score);
            const outcome = winners.length >= 3 ? '本轮平局' :
                winners.map(person => name(game,person.id)).join('、') + (winners.length === 1 ? '赢了' : '并列第一');
            return {key:'stars',mode:title,outcome,completedAt:game.finishedAt || game.createdAt};
        });
    }

    window.GroupStarGame={open,renderCard,hasPending,chooseInvite,inviteFromChat,planResponses,historyFor,acceptedFaces};
    setInterval(refresh,1000);
    setInterval(()=>proactive().catch(error=>console.warn('[暗牌夺星]',error)),45000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();
