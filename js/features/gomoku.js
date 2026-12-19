(() => {
    'use strict';

    const size = 15;
    const total = size * size;
    const user = 1;
    const partner = 2;
    const axes = [[1, 0], [0, 1], [1, 1], [1, -1]];
    const stars = new Set([48, 56, 112, 168, 176]);
    const memory = new Map();
    const xavier = document.currentScript?.dataset.site === 'xavier';
    const commonWin = '这一局是我赢了( •̀ ω •́ )y';
    const commonLoss = '明明玩的是玩游戏，但感觉你杀气腾腾(○｀ 3′○)';
    const replyPools = xavier ? {
        partner: [commonWin, '我承认我是坏兔！你能原谅坏兔吗 ˖Ი𐑼⋆', '不气不气，下次让你赢回来', '他是不是偷偷进修了？'],
        user: [commonLoss, '......想回家', '好运来了真是挡也挡不住', '求{用户名字}大人手下留情']
    } : {
        partner: [commonWin, '老婆我错了！原谅我吧', '不气不气，下次让你赢回来'],
        user: [commonLoss, '宝宝好厉害！崇拜✪ ω ✪', '求{用户名字}大人手下留情']
    };
    let active = null;
    const emojiPool = () => typeof customEmojis !== 'undefined' && Array.isArray(customEmojis)
        ? [...new Set(customEmojis.filter(value => typeof value === 'string' && value.trim()))] : [];

    function resultReply(won, playerName) {
        if (won === null) return '';
        const replies = replyPools[won ? 'user' : 'partner'];
        return replies[Math.floor(Math.random() * replies.length)].replace('{用户名字}', () => playerName);
    }

    const inside = (row, col) => row >= 0 && row < size && col >= 0 && col < size;
    const indexAt = (row, col) => row * size + col;

    function run(board, index, side, dr, dc) {
        let row = Math.floor(index / size) + dr;
        let col = index % size + dc;
        const cells = [];
        while (inside(row, col) && board[indexAt(row, col)] === side) {
            cells.push(indexAt(row, col));
            row += dr;
            col += dc;
        }
        return {cells, open: inside(row, col) && board[indexAt(row, col)] === 0};
    }

    function winningLine(board, index, side) {
        for (const [dr, dc] of axes) {
            const before = run(board, index, side, -dr, -dc).cells;
            const after = run(board, index, side, dr, dc).cells;
            if (before.length + after.length >= 4) return [...before, index, ...after];
        }
        return [];
    }

    function score(board, index, side) {
        let value = 0;
        for (const [dr, dc] of axes) {
            const before = run(board, index, side, -dr, -dc);
            const after = run(board, index, side, dr, dc);
            const length = before.cells.length + after.cells.length + 1;
            const open = Number(before.open) + Number(after.open);
            if (length >= 5) return 100000;
            if (open) value += [0, 0, 5, 28, 140][length] * open * open;
        }
        return value;
    }

    function chooseMove(board, results, random = Math.random, avoid = -1) {
        const wins = results.filter(outcome => outcome === user).length;
        // Start near the desired player win rate and adjust from recent decisive games.
        const winRate = (wins + 3) / (results.length + 5);
        const strength = Math.max(0, Math.min(1, 0.5 + (winRate - 0.6) * 2));
        const choices = [];
        const threats = [];
        for (let index = 0; index < total; index++) {
            if (board[index] || index === avoid) continue;
            const attack = score(board, index, partner);
            if (attack === 100000) return index;
            const defense = score(board, index, user);
            if (defense === 100000) threats.push(index);
            const distance = Math.abs(Math.floor(index / size) - 7) + Math.abs(index % size - 7);
            choices.push({index, rank: attack + defense * 1.1 + (14 - distance) * 0.25});
        }
        if (threats.length) return threats[0];
        choices.sort((a, b) => b.rank - a.rank);
        if (!choices.length) return avoid;
        const top = Math.min(choices.length, 2 + Math.round((1 - strength) * 7));
        const tactical = choices[0].rank >= 140;
        if (random() < (tactical ? 0.52 : 0.24) + strength * 0.45) return choices[0].index;
        return choices[Math.floor(random() * top)].index;
    }

    function newGame(first) {
        return {first, moves: [], board: new Uint8Array(total), winner: 0, line: [], partnerAsked: false};
    }

    function turn(game) {
        return game.moves.length % 2 ? 3 - game.first : game.first;
    }

    function finished(game) {
        return game.winner || game.moves.length === total;
    }

    function place(game, index) {
        if (!Number.isInteger(index) || index < 0 || index >= total ||
            game.board[index] || game.winner || game.moves.length === total) return false;
        const side = turn(game);
        game.moves.push(index);
        game.board[index] = side;
        game.line = winningLine(game.board, index, side);
        if (game.line.length) game.winner = side;
        return true;
    }

    function restore(key) {
        if (memory.has(key)) return memory.get(key);
        let saved;
        try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
        const first = saved?.first === partner ? partner : user;
        let nextFirst = saved?.nextFirst === partner ? partner : user;
        let game = Array.isArray(saved?.moves) ? newGame(first) : null;
        if (game) {
            for (const index of saved.moves.slice(0, total)) {
                if (!place(game, index)) { game = null; break; }
            }
            if (game) {
                game.partnerAsked = Boolean(saved.partnerAsked);
                nextFirst = 3 - first;
                if (finished(game)) game = null;
            }
        }
        const results = Array.isArray(saved?.results) ?
            saved.results.filter(outcome => outcome === user || outcome === partner).slice(-16) : [];
        const history = Array.isArray(saved?.history) ?
            saved.history.filter(entry => entry?.key === 'gomoku').slice(0, 30) : [];
        const record = {game, results, nextFirst, history};
        memory.set(key, record);
        return record;
    }

    function save(match) {
        const {game, nextFirst, results, history} = match.record;
        const board = game && !finished(game) ?
            {first: game.first, moves: game.moves, partnerAsked: game.partnerAsked} : {};
        try { localStorage.setItem(match.key, JSON.stringify({...board, nextFirst, results, history})); }
        catch { /* The game remains available for this page session when storage is unavailable. */ }
    }

    function play(match, index) {
        const {game, results} = match.record;
        if (!place(game, index)) return false;
        if (game.winner) {
            results.push(game.winner);
            if (results.length > 16) results.shift();
        }
        if (finished(game)) recordResult(match);
        else save(match);
        return true;
    }

    function recordResult(match) {
        const {game, history} = match.record;
        const won = game.winner ? game.winner === user : null;
        const winnerName = won === true ? match.playerName : match.role.name;
        const outcome = won === null ? '和棋' : winnerName + '赢了';
        const reply = resultReply(won, match.playerName);
        const summary = {
            key: 'gomoku', mode: '五子棋', won, outcome, reply, completedAt: Date.now(),
            roleId: match.role.id, partner: match.role.name, player: match.playerName
        };
        match.summary = summary;
        history.unshift(summary);
        if (history.length > 30) history.pop();
        save(match);
        window.GameQuiet?.sync();
        if (!window.AnytimeInvites?.completeActivity(match.inviteId, summary)) window.XavierConversations?.addToSingle(match.role.id, {
            sender: 'system', type: 'memory-match-result',
            text: [summary.mode, outcome, reply && match.role.name + '：' + reply].filter(Boolean).join('\n'),
            memoryMatchResult: summary
        });
    }

    function isCurrent(match) {
        return active === match && match.session === SESSION_ID && match.board.isConnected;
    }

    function schedule(match, delay, callback) {
        clearTimeout(match.timer);
        match.timer = setTimeout(() => {
            match.timer = null;
            if (isCurrent(match)) callback();
        }, delay);
    }

    function lastMoveOf(game, side) {
        const last = game.moves.length - 1;
        return turn(game) === side ? last - 1 : last;
    }

    function undo(match, side) {
        const game = match.record.game;
        const index = lastMoveOf(game, side);
        if (index < 0) return;
        const removed = game.moves.splice(index);
        for (const cell of removed) game.board[cell] = 0;
        if (side === partner) match.avoidPartner = removed[0];
        save(match);
    }

    function askUndo(match) {
        const {game} = match.record;
        if (match.request || finished(game) || lastMoveOf(game, user) < 0 ||
            match.askedAt === game.moves.length) return;
        match.askedAt = game.moves.length;
        match.request = user;
        match.emoji.hidden = true;
        match.note = '在等' + match.role.name + '回复悔棋请求…';
        paint(match);
        schedule(match, 650 + Math.random() * 700, () => {
            const accepted = Math.random() < 0.72;
            if (accepted) {
                undo(match, user);
                match.askedAt = -1;
            }
            match.request = 0;
            continueTurn(match, accepted ? match.role.name + '同意了悔棋' : match.role.name + '想继续这盘棋');
        });
    }

    function answerUndo(match, accepted) {
        if (match.request !== partner) return;
        if (accepted) undo(match, partner);
        match.request = 0;
        continueTurn(match, accepted ? '已让' + match.role.name + '重下一手' : '继续下棋');
    }

    function thinkTime(game) {
        const progress = Math.min(1, game.moves.length / 55);
        const last = game.moves.at(-1);
        let nearby = 0;
        if (last !== undefined) {
            const row = Math.floor(last / size);
            const col = last % size;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    if (inside(row + dr, col + dc) && game.board[indexAt(row + dr, col + dc)]) nearby++;
                }
            }
        }
        return Math.min(8000, 650 + Math.random() * 850 + progress * 4800 + nearby * 95);
    }

    function continueTurn(match, note = '', allowUndoRequest = false) {
        const {game} = match.record;
        clearTimeout(match.timer);
        match.timer = null;
        match.note = note;
        match.emoji.textContent = '';
        match.emoji.hidden = true;
        if (finished(game)) {
            paint(match);
            return;
        }
        if (turn(game) === partner) {
            paint(match);
            schedule(match, thinkTime(game), () => {
                const index = chooseMove(game.board, match.record.results, Math.random, match.avoidPartner);
                match.avoidPartner = -1;
                play(match, index);
                continueTurn(match, '', true);
            });
            return;
        }
        if (allowUndoRequest && game.moves.length >= 8 && !game.partnerAsked && Math.random() < 0.025) {
            game.partnerAsked = true;
            save(match);
            match.request = partner;
            match.note = match.role.name + '想悔一步，可以吗？';
            paint(match);
            return;
        }
        paint(match);
        const emojiInterval = () => 3000 + Math.random() * 2000;
        const visibleTime = 1500;
        function tryEmoji() {
            const pool = emojiPool();
            if (!pool.length || Math.random() >= 0.48) {
                schedule(match, emojiInterval(), tryEmoji);
                return;
            }
            match.emoji.textContent = pool[Math.floor(Math.random() * pool.length)];
            match.emoji.hidden = false;
            const nextInterval = emojiInterval();
            schedule(match, visibleTime, () => {
                match.emoji.hidden = true;
                match.emoji.textContent = '';
                schedule(match, nextInterval - visibleTime, tryEmoji);
            });
        }
        schedule(match, 6000 + emojiInterval(), tryEmoji);
    }

    const colorOf = (game, side) => side === game.first ? '黑棋' : '白棋';

    function label(game, index) {
        const side = game.board[index];
        const location = '第' + (Math.floor(index / size) + 1) + '行，第' + (index % size + 1) + '列';
        return location + '，' + (side ? colorOf(game, side) : '空位');
    }

    function paint(match) {
        const {game} = match.record;
        const ended = finished(game);
        const thinking = !ended && !match.request && turn(game) === partner;
        const last = game.moves.at(-1);
        match.status.textContent = game.winner === user ? match.playerName + '赢了！' :
            game.winner === partner ? match.role.name + '赢了！' :
            ended ? '和棋' : match.request ? match.note :
            thinking ? match.role.name + '正在思考…' : '轮到你了 · 执' + colorOf(game, user)[0];
        const reply = ended && match.summary?.reply;
        match.notice.textContent = reply ? match.role.name + '：' + reply : ended || match.request ? '' : match.note;
        match.notice.hidden = !match.notice.textContent;
        match.answer.hidden = match.request !== partner;
        match.left.textContent = match.role.name + ' · ' + colorOf(game, partner);
        match.right.textContent = colorOf(game, user) + ' · ' + match.playerName;
        match.board.setAttribute('aria-busy', String(thinking));
        match.cells.forEach((cell, index) => {
            cell.dataset.stone = game.board[index] ? (game.board[index] === game.first ? 1 : 2) : 0;
            cell.classList.toggle('gomoku-last', last === index);
            cell.classList.toggle('gomoku-win', game.line.includes(index));
            cell.setAttribute('aria-label', label(game, index));
            cell.setAttribute('aria-disabled', String(Boolean(game.board[index] || thinking || ended || match.request)));
        });
        match.undo.disabled = Boolean(ended || match.request || lastMoveOf(game, user) < 0 ||
            match.askedAt === game.moves.length);
        match.restart.textContent = ended ? '再来一局' : '重新开局';
    }

    function clickCell(match, index) {
        if (active !== match || match.request || turn(match.record.game) !== user) return;
        if (play(match, index)) continueTurn(match);
    }

    function startRound(match) {
        const record = match.record;
        record.game = newGame(record.nextFirst);
        record.nextFirst = 3 - record.nextFirst;
        match.avoidPartner = -1;
        match.askedAt = -1;
        match.request = 0;
        save(match);
    }

    function stop() {
        if (!active) return;
        clearTimeout(active.timer);
        window.AnytimeInvites?.cancelActivity(active.inviteId);
        if (finished(active.record.game)) active.record.game = null;
        active = null;
    }

    function element(tag, className, text = '') {
        const node = document.createElement(tag);
        node.className = className;
        node.textContent = text;
        return node;
    }

    function control(text, action) {
        const button = element('button', 'chat-games-button', text);
        button.type = 'button';
        button.onclick = action;
        return button;
    }

    function avatar(source, name) {
        if (!source) return element('span', 'gomoku-avatar gomoku-initial', Array.from(name)[0]);
        const image = element('img', 'gomoku-avatar');
        image.src = source;
        image.alt = '';
        return image;
    }

    function open(role, show, back, inviteId, reinvite) {
        stop();
        const key = getStorageKey('gomoku:' + role.id);
        const board = element('div', 'gomoku-board');
        board.setAttribute('role', 'group');
        board.setAttribute('aria-label', '15 路五子棋棋盘，方向键移动，回车落子');
        const status = element('p', 'chat-games-status');
        status.setAttribute('role', 'status');
        const restart = control('', () => {
            const {game} = match.record;
            if (game.moves.length && !finished(game) && !confirm('结束当前棋局并重新开始？')) return;
            if (reinvite) { reinvite(); return; }
            window.AnytimeInvites?.cancelActivity(match.inviteId);
            match.inviteId = null;
            startRound(match);
            match.showBoard();
            continueTurn(match);
            window.GameQuiet?.sync();
        });
        const exit = control('返回聊天', back);
        const undoButton = control('悔棋', () => askUndo(match));
        const notice = element('p', 'chat-games-status gomoku-note');
        notice.setAttribute('role', 'status');
        const answer = element('div', 'chat-games-actions gomoku-answer');
        answer.append(control('同意', () => answerUndo(match, true)), control('不同意', () => answerUndo(match, false)));
        const emoji = element('span', 'gomoku-emoji');
        emoji.hidden = true;
        emoji.setAttribute('role', 'status');
        const left = element('span', 'gomoku-player-label');
        const right = element('span', 'gomoku-player-label');
        const playerName = (typeof settings !== 'undefined' && settings.myName) || '我';
        const match = {role, key, inviteId, session: SESSION_ID, record: restore(key), board, status, notice, answer, emoji,
            restart, undo: undoButton, left, right, playerName, cells: [], timer: null, request: 0, askedAt: -1};
        active = match;
        if (!match.record.game) startRound(match);
        let cursor = 112;
        for (let index = 0; index < total; index++) {
            const cell = element('button', stars.has(index) ? 'gomoku-cell gomoku-star' : 'gomoku-cell');
            cell.type = 'button';
            cell.tabIndex = index === cursor ? 0 : -1;
            cell.onclick = () => clickCell(match, index);
            cell.onfocus = () => {
                match.cells[cursor].tabIndex = -1;
                cursor = index;
                cell.tabIndex = 0;
            };
            match.cells.push(cell);
            board.append(cell);
        }
        board.onkeydown = event => {
            const offsets = {ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0]};
            if (!Object.hasOwn(offsets, event.key) || event.target !== match.cells[cursor]) return;
            event.preventDefault();
            const [dr, dc] = offsets[event.key];
            const row = Math.floor(cursor / size) + dr;
            const col = cursor % size + dc;
            if (inside(row, col)) match.cells[indexAt(row, col)].focus();
        };
        const controls = element('div', 'chat-games-actions');
        controls.append(undoButton, restart, exit);
        const players = element('div', 'gomoku-players');
        const opponent = element('div', 'gomoku-player');
        const me = element('div', 'gomoku-player gomoku-me');
        const myAvatar = typeof DOMElements !== 'undefined' ? DOMElements.me?.avatar?.querySelector('img')?.src : '';
        opponent.append(avatar(role.avatar, role.name), left, emoji);
        me.append(right, avatar(myAvatar, playerName));
        players.append(opponent, me);
        match.showBoard = () => show('五子棋', players, status, notice, answer, board, controls);

        match.showBoard();
        continueTurn(match);
        window.GameQuiet?.sync();
    }

    window.Gomoku = {
        open, stop, resultReply, emojiPool, historyFor: id => restore(getStorageKey('gomoku:' + id)).history,
        playState: () => {
            if (!active || !active.board.isConnected || active.session !== SESSION_ID) return null;
            const {game} = active.record;
            return finished(game) ? null : {partnerId: active.role.id};
        }
    };
})();
