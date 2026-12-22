(() => {
    'use strict';

    // Coordinates are the circle centers on the original 2000 × 2000 board.
    const track = [
        [1000,192],[1119,188],[1226,188],[1348,222],[1391,348],[1391,456],[1348,578],
        [1438,652],[1552,629],[1660,628],[1787,662],[1823,783],[1823,891],
        [1823,999],[1824,1109],[1823,1217],[1787,1337],[1660,1371],[1552,1371],[1438,1347],
        [1348,1422],[1391,1544],[1391,1652],[1348,1778],[1227,1812],[1119,1812],
        [1000,1812],[881,1812],[773,1812],[652,1778],[609,1652],[609,1544],[652,1422],
        [562,1347],[448,1371],[339,1371],[212,1337],[177,1217],[176,1109],
        [176,999],[176,891],[176,783],[212,662],[339,628],[448,629],[562,652],
        [652,578],[609,456],[608,347],[652,222],[773,188],[881,188]
    ];
    const colors = [
        {name:'粉', paint:'#FFCFCF', ink:'#8f4152', entry:0, flight:20, base:[[1638,181],[1832,183],[1637,374],[1833,372]],
            lane:[[1000,349],[1000,455],[1000,561],[1000,669],[1000,780],[1000,882]]},
        {name:'紫', paint:'#EDCFFF', ink:'#6d4787', entry:13, flight:33, base:[[1638,1624],[1833,1626],[1638,1818],[1832,1817]],
            lane:[[1666,1000],[1560,1000],[1454,1001],[1346,1000],[1235,1002],[1133,1003]]},
        {name:'蓝', paint:'#CFE7FF', ink:'#315f86', entry:26, flight:46, base:[[167,1625],[362,1623],[167,1817],[362,1817]],
            lane:[[1000,1652],[1000,1545],[1000,1439],[1000,1330],[1000,1220],[1000,1118]]},
        {name:'橙', paint:'#FFECCF', ink:'#87571f', entry:39, flight:7, base:[[168,185],[362,183],[167,373],[362,375]],
            lane:[[333,1001],[439,1000],[545,1000],[654,1001],[763,1001],[867,1003]]}
    ];
    const finish = 54;
    const boardSource = 'image/Flight%20Chess%20.png';
    const labels = {standard:'标准双人局', doubles:'2v2 / 双打'};
    const titleFor = mode => labels[mode] ? '飞行棋 · ' + labels[mode] : '飞行棋';
    const api = () => window.XavierConversations;
    const corners = ['top-right','bottom-right','bottom-left','top-left'];
    const randomInt = (min,max) => min + Math.floor(Math.random() * (max-min+1));
    const indexAt = (color, progress) => (colors[color].entry + 4 + progress) % track.length;
    const coordinate = (color, piece, progress) => progress < 0 ? colors[color].base[piece]
        : progress > 48 ? colors[color].lane[progress - 49] : track[indexAt(color, progress)];
    const diceSource = [
        [], [[2,2]], [[1,1],[3,3]], [[1,1],[2,2],[3,3]], [[1,1],[1,3],[3,1],[3,3]],
        [[1,1],[1,3],[2,2],[3,1],[3,3]], [[1,1],[1,3],[2,1],[2,3],[3,1],[3,3]]
    ];
    const faces = [[0,0],[0,0],[0,-90],[-90,0],[90,0],[0,90],[0,180]];
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const wait = (ms, motion = true) => new Promise(resolve =>
        setTimeout(resolve, motion && reduced() ? Math.min(ms, 35) : ms));
    let dialog;
    let view;

    function element(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text) node.textContent = text;
        return node;
    }

    function button(text, callback, cls = 'chat-games-button') {
        const node = element('button', cls, text);
        node.type = 'button';
        node.onclick = callback;
        return node;
    }

    function route(color, from, dice) {
        if (from === finish || (from < 0 && dice !== 6)) return [];
        if (from === -1) return [0];
        const path = Array.from({length:dice}, (_, i) => {
            const next = from + i + 1;
            return next > finish ? 2 * finish - next : next;
        });
        let last = path.at(-1);
        if (last >= 48 || path.includes(finish)) return path;
        if (indexAt(color,last) !== colors[color].flight && last + 4 < 48 && indexAt(color,last) % 4 === color) {
            last += 4;
            path.push(last);
        }
        if (indexAt(color,last) === colors[color].flight && last + 12 < 48) path.push(last + 12);
        return path;
    }

    function setup(context, show, back) {
        const label = context.group ? '邀请游戏' : '邀请 ' + context.members[0]?.name;
        const inviteButton = button(label, () => {
            if (!window.AnytimeInvites.checkGameInvite(true)) return;
            if (context.group) window.GroupStarGame?.chooseInvite(context,1,3,show,
                () => setup(context,show,back), members => invite(context,'group',members));
            else show('邀请游戏',
                button(labels.standard, () => invite(context, 'standard', context.members.slice(0,1))),
                button(labels.doubles, () => invite(context, 'doubles', context.members.slice(0,1))),
                button('返回飞行棋', () => setup(context, show, back)));
        }, 'chat-games-button primary');
        inviteButton.disabled = !context.members.length;
        show('飞行棋', inviteButton, button('返回游戏', back));
    }

    function invite(context, mode, members) {
        if (!members.length) return;
        if (!window.AnytimeInvites.checkGameInvite(true)) return;
        const memberIds = members.map(member => member.id);
        const lobby = context.group ? window.GroupStarGame?.planResponses(members,'user',3) : null;
        let joined = memberIds;
        document.querySelector('.chat-games-dialog[open]')?.close();
        api()?.openById(context.id);
        window.AnytimeInvites?.publishActivity({
            roleId:members[0].id, conversationId:context.id, group:context.group,
            acceptedMembers:lobby?.joined,
            gameInvite:true, direction:'outgoing', readyLifetime:120000,
            delay:lobby ? Math.max(0,lobby.completedAt - Date.now()) : randomInt(3300,6000),
            title:(settings.myName || '我') + ' 邀请' + (context.group ? '大家' : '你') + '一起玩',
            text:titleFor(mode),
            respond:() => {
                if (lobby) {
                    joined = lobby.joined.map(member => member.id);
                    return joined.length ? 'accept' : 'reject';
                }
                const chance = Math.random();
                return chance < .06 ? 'reject' : chance < .13 ? 'later' : 'accept';
            },
            valid:() => !dialog?.open && memberIds.every(id => api()?.watchContext(context.id)?.members.some(member => member.id === id)),
            begin:inviteId => {
                const thread = api()?.watchContext(context.id);
                if (!thread) return false;
                return start(thread,mode,joined.map(id => thread.members.find(member => member.id === id)).filter(Boolean),inviteId);
            }
        });
    }

    function inviteFromRole(groupId,host) {
        const context = api()?.watchContext(groupId);
        if (!context?.group) return;
        const lobby = window.GroupStarGame.planResponses(context.members,host.id,3);
        const joined = lobby.joined.map(member => member.id);
        return window.AnytimeInvites.publishActivity({
            roleId:host.id, conversationId:groupId, group:true, gameInvite:true,
            acceptedMembers:lobby.joined,
            title:host.name + ' 发起了飞行棋', titleSuffix:' 发起了飞行棋', text:'飞行棋',
            valid:() => !dialog?.open && Boolean(api()?.watchContext(groupId)),
            begin:inviteId => {
                const thread = api()?.watchContext(groupId);
                if (!thread) return false;
                const members = joined.map(id => thread.members.find(member => member.id === id)).filter(Boolean);
                return start(thread,'group',members,inviteId);
            }
        });
    }

    function start(context, mode, members, inviteId) {
        if (!members.length) return false;
        const players = [{id:'user', name:settings.myName || '你', avatar:settings.myAvatar}, ...members];
        const seats = mode === 'doubles' ? [0,1,0,1]
            : players.length === 2 ? [0,null,1,null]
            : players.length === 3 ? [0,1,2,null] : [0,1,2,3];
        const order = [0,1,2,3];
        if (players.length > 2) for (let i = 3; i > 0; i--) {
            const j = randomInt(0,i);
            [order[i],order[j]] = [order[j],order[i]];
        }
        const offset = randomInt(0,3);
        const owners = seats.map((_,color) => seats[order[(color-offset+4)%4]]);
        const draw = players.length === 2 ? offset : owners.indexOf(0);
        const game = {mode, players, owners, planes:owners.map(owner => owner === null ? [] : [-1,-1,-1,-1]),
            turn:draw, firstSeat:draw, dice:null, inviteId, moves:0};
        open(context,game);
        return true;
    }

    function open(context, game) {
        document.querySelector('.chat-games-dialog[open]')?.close();
        if (!dialog) {
            dialog = element('dialog','flight-dialog');
            dialog.dataset.activityDialog = 'chat-games';
            dialog.setAttribute('aria-label','飞行棋');
            dialog.addEventListener('close', () => {
                if (dialog.open) return;
                if (view) endGame();
            });
            dialog.addEventListener('cancel', event => {
                event.preventDefault();
                endGame();
            });
            document.body.append(dialog);
        }
        const model = {context, game, busy:false, selected:null, session:SESSION_ID, emojiTimers:new Set(), emojiHide:[]};
        view = model;
        dialog.replaceChildren();
        const header = element('header','flight-header');
        const leave = button('‹', endGame, 'flight-back');
        leave.setAttribute('aria-label','结束对局');
        header.append(leave,element('h2','','飞行棋'));
        dialog.append(header);
        mountGame(model);
        dialog.showModal();
        window.GameQuiet?.sync();
        render(model);
        startEmojiTimers(model);
    }

    function endGame() {
        const model = view;
        if (!model) return;
        stopEmojiTimers(model);
        view = null;
        if (dialog.open) dialog.close();
        window.GameQuiet?.sync();
        if (model.session !== SESSION_ID) return;
        window.AnytimeInvites?.cancelActivity(model.game.inviteId);
        api()?.openById(model.context.id);
    }

    function playerCard(player, colorsOwned) {
        const card = element('div','flight-player');
        if (player.avatar) {
            const avatar = element('img','flight-avatar');
            avatar.src = player.avatar;
            avatar.alt = '';
            card.append(avatar);
        } else card.append(element('span','flight-avatar',player.name.slice(0,1)));
        const name = element('span','flight-name',player.name);
        const paint = element('span','flight-colors',colorsOwned.map(color => color.name).join(' / '));
        card.style.setProperty('--player-ink',colorsOwned[0].ink);
        card.style.setProperty('--player-paint',colorsOwned[0].paint);
        card.append(name,paint);
        return card;
    }

    function scheduleEmoji(model, delay, action) {
        const timer = setTimeout(() => {
            model.emojiTimers.delete(timer);
            if (current(model)) action();
        },delay);
        model.emojiTimers.add(timer);
        return timer;
    }

    function showEmoji(model, index, value) {
        const bubble = model.cards[index].querySelector('.flight-emoji');
        if (!bubble) return;
        clearTimeout(model.emojiHide[index]);
        model.emojiTimers.delete(model.emojiHide[index]);
        bubble.textContent = value;
        bubble.hidden = false;
        model.emojiHide[index] = scheduleEmoji(model,1500,() => {
            bubble.hidden = true;
            bubble.textContent = '';
        });
    }

    function startEmojiTimers(model) {
        const chance = model.context.group ? .08 : .20;
        for (let index = 1; index < model.game.players.length; index++) {
            const tick = () => {
                const pool = window.Gomoku?.emojiPool() || [];
                if (pool.length && Math.random() < chance) showEmoji(model,index,pool[randomInt(0,pool.length-1)]);
                scheduleEmoji(model,randomInt(5000,8000),tick);
            };
            scheduleEmoji(model,15000+randomInt(5000,8000),tick);
        }
    }

    function stopEmojiTimers(model) {
        for (const timer of model.emojiTimers) clearTimeout(timer);
        model.emojiTimers.clear();
    }

    function toggleEmojiPicker(model) {
        if (model.picker) {
            model.picker.remove();
            model.picker = null;
            return;
        }
        const form = element('form','flight-emoji-picker');
        const list = element('div','flight-emoji-list');
        const input = element('input');
        input.placeholder = '输入 Emoji 或颜文字';
        input.setAttribute('aria-label','输入 Emoji 或颜文字');
        input.maxLength = 32;
        input.required = true;
        const send = value => {
            showEmoji(model,0,value);
            toggleEmojiPicker(model);
        };
        for (const emoji of window.Gomoku?.emojiPool() || []) list.append(button(emoji,() => send(emoji)));
        const add = element('button','chat-games-button primary','添加并发送');
        add.type = 'submit';
        form.onsubmit = event => {
            event.preventDefault();
            const value = input.value.trim();
            if (!value) return;
            if (typeof customEmojis !== 'undefined' && !customEmojis.includes(value)) {
                customEmojis.push(value);
                saveEmojiLibraryChange().catch(console.warn);
            }
            send(value);
        };
        form.append(list,input,add,button('关闭',() => toggleEmojiPicker(model)));
        model.picker = form;
        dialog.append(form);
    }

    function mountGame(model) {
        const top = element('div','flight-players');
        const bottom = element('div','flight-players');
        const game = model.game;
        const twoPlayers = game.players.length === 2;
        const firstSeat = game.firstSeat ?? game.owners.indexOf(0);
        model.cards = game.players.map((player, index) => {
            const seats = game.owners.flatMap((owner,color) => owner === index ? [color] : []);
            const userOnLeft = corners[firstSeat].endsWith('left');
            const seat = game.mode !== 'doubles' ? seats[0] : index === 0 ? firstSeat :
                seats.find(color => corners[color].endsWith('left') !== userOnLeft);
            const card = playerCard(player, [seat,...seats.filter(color => color !== seat)].map(color => colors[color]));
            const avatar = card.firstElementChild;
            const anchor = element('div','flight-avatar-anchor');
            const emoji = element('span','gomoku-emoji flight-emoji');
            emoji.hidden = true;
            emoji.setAttribute('role','status');
            avatar.replaceWith(anchor);
            if (index === 0) {
                const picker = button('',() => toggleEmojiPicker(model),'flight-avatar-picker');
                picker.setAttribute('aria-label','发送表情');
                picker.append(avatar);
                anchor.append(picker);
            } else anchor.append(avatar);
            anchor.append(emoji);
            const corner = corners[seat];
            card.dataset.side = corner.endsWith('left') ? 'left' : 'right';
            (twoPlayers || corner.startsWith('top') ? top : bottom).append(card);
            return card;
        });
        const stage = element('div','flight-stage');
        const board = element('img','flight-board');
        board.src = boardSource;
        board.alt = '四色飞行棋棋盘';
        stage.append(board);
        model.tokens = game.planes.map((pieces, color) => pieces.map((_, index) => {
            const token = button('✈︎', () => selectPiece(model,index), 'flight-token');
            token.style.setProperty('--ink',colors[color].ink);
            token.style.setProperty('--piece-color',colors[color].paint);
            token.setAttribute('aria-label',colors[color].name + '色飞机 ' + (index + 1));
            stage.append(token);
            return token;
        }));
        const spot = element('div','flight-dice');
        spot.setAttribute('role','img');
        model.cube = element('div','flight-cube');
        for (let value = 1; value <= 6; value++) {
            const side = element('span','flight-face');
            const [x,y] = faces[value];
            side.style.transform = 'rotateY(' + -y + 'deg) rotateX(' + -x + 'deg) translateZ(calc(var(--die) / 2))';
            for (const [row,col] of diceSource[value]) {
                const pip = element('i');
                pip.style.gridArea = row + ' / ' + col;
                side.append(pip);
            }
            model.cube.append(side);
        }
        spot.append(model.cube);
        stage.append(spot);
        model.status = element('p','flight-status');
        model.status.setAttribute('role','status');
        model.roll = button('投掷', () => roll(model), 'flight-roll');
        model.pieceChoices = element('div','flight-piece-choices');
        const footer = element('footer','flight-footer');
        footer.append(model.status,model.pieceChoices,model.roll);
        const layout = element('div','flight-layout');
        layout.append(top,stage,bottom,footer);
        dialog.append(layout);
        setFace(model, game.dice || 1);
    }

    function setFace(model, value, spinning = false) {
        const [x,y] = faces[value];
        model.cube.style.transform = 'rotateX(' + x + 'deg) rotateY(' + y + 'deg)';
        model.cube.parentElement.setAttribute('aria-label', spinning ? '骰子滚动中' : '骰子 ' + value + ' 点');
    }

    function locate(token, color, piece, progress, slot = 0, count = 1) {
        const [x,y] = coordinate(color,piece,progress);
        const spread = count > 1 ? (slot - (count - 1) / 2) * (count > 3 ? 11 : 18) : 0;
        token.style.left = (x + spread) / 20 + '%';
        token.style.top = y / 20 + '%';
    }

    function eligible(game) {
        return game.dice ? game.planes[game.turn].flatMap((from, i) => route(game.turn,from,game.dice).length ? [i] : []) : [];
    }

    function current(model) {
        return view === model && dialog.open && model.session === SESSION_ID;
    }

    function opponents(game, color) {
        return game.planes.flatMap((planes,seat) => game.owners[seat] === game.owners[color] ? []
            : planes.filter(progress => progress <= 48).map(progress => ({seat,progress})));
    }

    function chooseMove(game, choices) {
        const color = game.turn;
        const planes = game.planes[color];
        const rivals = opponents(game,color);
        const active = planes.filter(progress => progress >= 0 && progress < finish).length;
        const choicesWithScores = choices.map(index => {
            const from = planes[index];
            const last = route(color,from,game.dice).at(-1);
            const cell = indexAt(color,last);
            let score = (last - Math.max(0,from)) * .85;
            if (from < 0) score += [16,12,7,3][active] || 0;
            if (last === finish) score += 24;
            else if (from < 49 && last >= 49) score += 11;
            if (last <= 48) {
                const captured = rivals.filter(rival => rival.progress >= 0 && indexAt(rival.seat,rival.progress) === cell);
                score += captured.length * 18;
                for (const rival of rivals) {
                    if (captured.includes(rival)) continue;
                    for (let dice = 1; dice <= 6; dice++) {
                        const attack = route(rival.seat,rival.progress,dice).at(-1);
                        if (attack != null && attack <= 48 && indexAt(rival.seat,attack) === cell) score -= 2.5;
                    }
                }
                if (planes.some((progress,other) => other !== index && progress === last)) score -= 3;
            }
            return {index,score:score + Math.random()*9};
        });
        return choicesWithScores.reduce((best,option) => option.score > best.score ? option : best).index;
    }

    function selectPiece(model,index) {
        if (!current(model) || model.busy || model.game.owners[model.game.turn] !== 0 || !eligible(model.game).includes(index)) return;
        if (!isStacked(model.game,index) || model.selected === index) {
            model.selected = null;
            return move(model,index);
        }
        model.selected = index;
        render(model);
    }

    function isStacked(game,index) {
        const color = game.turn;
        const progress = game.planes[color][index];
        if (progress < 0 || progress === finish) return false;
        const cell = coordinate(color,index,progress).join(',');
        return game.planes.some((planes,seat) => planes.some((position,piece) =>
            (seat !== color || piece !== index) && position >= 0 && position < finish &&
            coordinate(seat,piece,position).join(',') === cell));
    }

    function render(model) {
        if (!current(model)) return;
        const game = model.game;
        const owner = game.owners[game.turn];
        const choices = eligible(game);
        const occupied = new Map();
        game.planes.forEach((planes,color) => planes.forEach((progress,index) => {
            const key = coordinate(color,index,progress === finish ? -1 : progress).join(',');
            const stack = occupied.get(key) || [];
            stack.push([color,index,progress]);
            occupied.set(key,stack);
        }));
        for (const stack of occupied.values()) stack.forEach(([color,index,progress],slot) => {
            const token = model.tokens[color][index];
            locate(token,color,index,progress === finish ? -1 : progress,slot,stack.length);
            const usable = !model.busy && game.winner == null && owner === 0 && color === game.turn && choices.includes(index);
            token.disabled = !usable;
            token.textContent = usable && isStacked(game,index) ? String(index + 1) : '✈︎';
            token.classList.toggle('flight-number',usable && isStacked(game,index));
            token.classList.toggle('flight-available',usable);
            token.classList.toggle('flight-on-track',progress >= 0 && progress < finish);
            token.classList.toggle('flight-finished',progress === finish);
            const selected = usable && model.selected === index;
            token.classList.toggle('flight-selected',selected);
            token.setAttribute('aria-pressed',String(selected));
        });
        model.cards.forEach((card,i) => card.classList.toggle('flight-active',game.winner == null && i === owner));
        model.roll.disabled = model.busy || owner !== 0 || game.dice !== null || game.winner != null;
        model.pieceChoices.replaceChildren(...(!model.busy && owner === 0 ?
            choices.filter(index => isStacked(game,index)).map(index => {
                const choice = button((index + 1) + ' 号', () => selectPiece(model,index));
                choice.setAttribute('aria-pressed',String(model.selected === index));
                return choice;
            }) : []));
        model.status.textContent = game.winner != null ? game.players[game.winner].name + ' 获胜'
            : game.players[owner].name + ' · ' + colors[game.turn].name + '色' +
                (game.dice ? (choices.length ? (owner !== 0 ? ' · 正在选飞机' : model.selected === null ?
                    ' · 选择飞机' : ' · 再点一次确认') : ' · 无棋可走') : (owner === 0 ? ' · 投掷骰子' : ' · 准备投掷'));
        if (model.busy || game.winner != null || (owner === 0 && (!game.dice || choices.length))) return;
        model.busy = true;
        const moves = game.moves || game.planes.filter(planes => planes.length).flat().filter(progress => progress >= 0).length * 4;
        const delay = owner !== 0 && (!game.dice || choices.length === 1) ? randomInt(1000,3000)
            : owner !== 0 && choices.length > 1 ? randomInt(3000, moves >= 24 ? 10000 : 5000) : 650;
        wait(delay,false).then(() => {
            if (!current(model)) return;
            model.busy = false;
            if (!game.dice) roll(model);
            else if (choices.length) move(model,chooseMove(game,choices));
            else advance(model);
        });
    }

    async function roll(model) {
        const game = model.game;
        if (!current(model) || model.busy || game.dice || game.winner != null) return;
        model.busy = true;
        render(model);
        const value = 1 + Math.floor(Math.random() * 6);
        const [x,y] = faces[value];
        setFace(model,value,true);
        const animation = model.cube.animate([
            {transform:'translate(0,0) rotateX(-18deg) rotateY(15deg)'},
            {transform:'translate(-30px,-32px) rotateX(274deg) rotateY(180deg)',offset:.32},
            {transform:'translate(26px,14px) rotateX(545deg) rotateY(525deg)',offset:.72},
            {transform:'translate(0,-6px) rotateX(' + (x+710) + 'deg) rotateY(' + (y+706) + 'deg)',offset:.89},
            {transform:'translate(0,0) rotateX(' + (x+720) + 'deg) rotateY(' + (y+720) + 'deg)'}
        ], {duration:reduced() ? 1 : 1550,easing:'cubic-bezier(.14,.61,.35,1)'});
        await animation.finished;
        if (!current(model)) return;
        setFace(model,value);
        game.dice = value;
        model.busy = false;
        render(model);
    }

    async function move(model, index) {
        const game = model.game;
        if (!current(model) || model.busy || !eligible(game).includes(index)) return;
        const color = game.turn;
        const token = model.tokens[color][index];
        const from = game.planes[color][index];
        const path = route(color,from,game.dice);
        model.busy = true;
        render(model);
        let previous = from;
        token.classList.add('flight-moving');
        token.classList.add('flight-on-track');
        for (const progress of path) {
            const jump = previous >= 0 && progress - previous > 1;
            token.style.setProperty('--step',jump ? '310ms' : '145ms');
            locate(token,color,index,progress);
            if (jump && !reduced()) token.animate([{scale:1},{scale:1.5},{scale:1}],310);
            await wait(jump ? 320 : 155);
            if (!current(model)) return;
            previous = progress;
        }
        token.classList.remove('flight-moving');
        const last = path.at(-1);
        game.planes[color][index] = last;
        game.moves = (game.moves || 0) + 1;
        if (last <= 48) game.planes.forEach((pieces, opponent) => {
            if (game.owners[color] === game.owners[opponent]) return;
            pieces.forEach((progress,i) => {
                if (progress >= 0 && progress <= 48 && indexAt(color,last) === indexAt(opponent,progress)) pieces[i] = -1;
            });
        });
        advance(model);
    }

    function advance(model) {
        const {game} = model;
        const owner = game.owners[game.turn];
        const complete = color => game.planes[color].every(progress => progress === finish);
        if (game.owners.every((player,color) => player !== owner || complete(color))) {
            game.winner = owner;
            const winner = game.players[owner];
            const summary = {key:'flight', mode:titleFor(game.mode), won:owner === 0,
                outcome:winner.name + '赢了', completedAt:Date.now(), player:game.players[0].name,
                roleId:owner === 0 ? game.players[1].id : winner.id,
                partner:owner === 0 ? game.players[1].name : winner.name,
                reply:model.context.group ? '' : window.Gomoku?.resultReply(owner === 0,game.players[0].name)};
            stopEmojiTimers(model);
            view = null;
            dialog.close();
            window.GameQuiet?.sync();
            if (!window.AnytimeInvites?.completeActivity(game.inviteId,summary)) {
                api()?.addActivityMessage(model.context.id,{type:'system',sender:'system',
                    text:summary.mode + ' · ' + summary.outcome,activityInvite:{activity:true,result:summary}});
            }
            api()?.openById(model.context.id);
            return;
        } else if (game.dice !== 6 || complete(game.turn)) {
            do { game.turn = (game.turn + 1) % 4; } while (complete(game.turn));
        }
        game.dice = null;
        model.selected = null;
        model.busy = false;
        render(model);
    }

    document.addEventListener('visibilitychange', () => {
        if (view && view.session !== SESSION_ID && dialog.open) dialog.close();
    });
    function phoneInvite(id,threadId) {
        const context = api()?.watchContext(threadId);
        const host = context?.members.find(member => member.id === id);
        if (!host) return false;
        return window.AnytimeInvites.publishActivity({
            roleId:id, manualPhone:true, gameInvite:true, ...(context.group ? {conversationId:threadId,group:true} : {}),
            title:host.name + ' 发起了飞行棋', titleSuffix:' 发起了飞行棋', text:'飞行棋',
            valid:() => Boolean(api()?.watchContext(threadId)),
            begin:inviteId => start(context,'doubles',[host],inviteId)
        });
    }

    window.FlightChess = {setup, inviteFromRole, phoneInvite, playState:() => view?.game && current(view) ?
        {partnerIds:view.game.players.slice(1).map(player => player.id)} : null};
})();
