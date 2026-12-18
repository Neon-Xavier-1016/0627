(() => {
    'use strict';
    const seed = window.CoupleSeed;
    const minute = 60000;
    const pick = list => list[Math.floor(Math.random() * list.length)];
    const delay = () => (5 + Math.random() * 55) * minute;
    const clean = text => text.normalize('NFKC').trim().replace(/\s+/g, ' ');
    const unique = list => [...new Map(list.map(text => [clean(text), text])).values()];
    const tasks = unique(seed.tasks);
    const writing = unique(seed.writing).map(text => ({text, id: 'text:' + clean(text)}));
    const choices = seed.choices.map(text => {
        const parts = text.split(/\s+[A-D]\.\s*/);
        if (parts.length === 5) return {id: 'choice:' + clean(text), text: parts[0], options: parts.slice(1)};
        const prompt = text.replace(/，你更爱吻哪里$/, '');
        const options = prompt.replace(/^是/, '').split(/，还是/).map(option => option.trim());
        return {id: 'choice:' + clean(text), text, options};
    }).filter(question => question.options.length >= 2);
    const choiceTitles = new Map(choices.map(question => [question.id, question.text]));
    const questionCount = writing.length + choices.length;
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
        ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
    const day = (date = new Date()) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
    const dateLabel = value => value.replaceAll('-', '.');
    const answerDate = value => value.split('-').map(Number).join('.') + '问答';
    const timeLabel = value => new Date(value).toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
    const deferredNotice = 'Ta 今天不会回答这道题了，明天会补答，可以在历史记录里查看。';
    const delayedUntilTomorrow = record => record.deferred && day() === record.date;
    const hasAnswer = record => Boolean(record?.savedAt);
    const isChoice = record => Boolean(record?.questions[0]?.options);
    const currentDay = () => state?.days[day()]?.record;
    const profile = () => window.XavierConversations?.homeProfile() || {};
    const roles = () => window.XavierConversations?.profiles?.() || [];
    const partnerName = item => escape(roles().find(role => role.id === item?.partner?.id)?.name ||
        item?.partner?.name || profile().partnerName || 'Ta');
    const myName = () => escape(profile().myName || '我');
    const notify = message => typeof showNotification === 'function' ? showNotification(message, 'info') : alert(message);
    const lookup = (list, id) => list.find(item => item.id === id);
    const id = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);

    let state, storageKey, dialog, view, selected, draft, origin;
    let taskReturn = 'tasks';
    let taskHistoryOrder = 'desc', taskSearchOpen = false, taskQuery = '', taskHistoryMarkup;
    let queue = Promise.resolve(), polling = false, acting = false;

    function update(change) {
        const job = queue.then(async () => {
            const key = getStorageKey('coupleActivitiesV1');
            async function readAndUpdate() {
                const stored = await localforage.getItem(key);
                const next = stored || {
                    tasks: tasks.map(title => ({id: 'task:' + clean(title), title})),
                    days: {}, popped: ''
                };
                const changed = change?.(next);
                if (changed) await localforage.setItem(key, next);
                if (getStorageKey('coupleActivitiesV1') !== key) return;
                if (storageKey && key !== storageKey) dialog?.close();
                storageKey = key;
                state = next;
            }
            if (navigator.locks) return navigator.locks.request(key, readAndUpdate);
            return readAndUpdate();
        });
        queue = job.catch(error => console.warn('[恋爱打卡与每日问答]', error));
        return job;
    }

    function replySchedule(date, exchangedAt) {
        let start = new Date(date + 'T08:00:00');
        let end = new Date(date + 'T21:30:00');
        const deferred = exchangedAt >= end.getTime();
        if (deferred) {
            start.setDate(start.getDate() + 1);
            end.setDate(end.getDate() + 1);
        }
        const earliest = exchangedAt && !deferred
            ? Math.max(start.getTime(), Math.min(exchangedAt + 5 * minute, end.getTime()))
            : start.getTime();
        return {replyAt: earliest + Math.random() * (end.getTime() - earliest), deferred};
    }

    function draw(next, date, exchangedAt) {
        const used = new Set(Object.values(next.days).flatMap(entry => entry.record?.questions.map(q => q.id) || []));
        for (const questionId of next.days[date]?.skipped || []) used.add(questionId);
        const availableWriting = writing.filter(q => !used.has(q.id));
        const availableChoices = choices.filter(q => !used.has(q.id));
        const canDrawChoices = availableChoices.length >= 5;
        let questions;
        if (canDrawChoices && (!availableWriting.length || Math.random() < 0.25)) {
            questions = Array.from({length: 5}, () => availableChoices.splice(
                Math.floor(Math.random() * availableChoices.length), 1)[0]);
        } else if (availableWriting.length) {
            questions = [pick(availableWriting)];
        }
        if (!questions) return null;
        return {id: id(), date, questions, partner: next.days[date]?.record?.partner || drawPartner(next, date),
            ...replySchedule(date, exchangedAt)};
    }

    function drawPartner(next, date) {
        const available = roles();
        if (!available.length) return {name: profile().partnerName || 'Ta'};
        if (available.length === 1) return snapshot(available[0]);
        const previous = new Date(date + 'T12:00:00');
        previous.setDate(previous.getDate() - 1);
        const previousId = next.days[day(previous)]?.record?.partner?.id;
        const last = available.find(role => role.id === previousId);
        if (!last) return snapshot(pick(available));
        if (Math.random() < 1 / (2 * available.length)) return snapshot(last);
        return snapshot(pick(available.filter(role => role.id !== previousId)));
    }

    function snapshot(role) {
        return {id: role.id, name: role.name};
    }

    const answerFrequency = next => next.answerFrequency ?? 7;

    function prepare(next) {
        const today = new Date();
        const date = day(today);
        const frequency = answerFrequency(next);
        if (!frequency) return false;
        const monday = new Date(today);
        monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
        const week = day(monday);
        let changed = false;
        if (next.answerPlan?.week !== week || next.answerPlan.frequency !== frequency) {
            const dates = Array.from({length: 7}, (_, index) => {
                const slot = new Date(monday);
                slot.setDate(monday.getDate() + index);
                return day(slot);
            });
            const scheduled = dates.filter(value => next.days[value]?.record);
            const remaining = dates.filter(value => value >= date && !scheduled.includes(value));
            while (scheduled.length < frequency && remaining.length) {
                const index = Math.floor(Math.random() * remaining.length);
                scheduled.push(remaining.splice(index, 1)[0]);
            }
            next.answerPlan = {week, frequency, dates: scheduled};
            changed = true;
        }
        if (next.days[date]?.record || !next.answerPlan.dates.includes(date)) return changed;
        const record = draw(next, date);
        if (!record) return changed;
        next.days[date] = {...next.days[date], record};
        return true;
    }

    function drawCards(min, max) {
        const pool = typeof customReplies !== 'undefined' ? customReplies : [];
        const groups = typeof customReplyGroups !== 'undefined' ? customReplyGroups : [];
        const disabled = typeof _getDisabledItemsSet === 'function' ? _getDisabledItemsSet() : new Set();
        const available = pool.filter(card => typeof card === 'string' && card.trim() &&
            !disabled.has(card) && !groups.some(group => group.disabled && group.items?.includes(card)));
        if (!available.length) return null;
        const count = min + Math.floor(Math.random() * (max - min + 1));
        const remaining = [...new Set(available)];
        return Array.from({length: count}, () => remaining.length
            ? remaining.splice(Math.floor(Math.random() * remaining.length), 1)[0] : pick(available));
    }

    function deliver(next) {
        let changed = false;
        const now = Date.now();
        for (const task of next.tasks) {
            if (!task.completed || !task.replyAt || task.replyAt > now || task.reply || window.GameQuiet?.holds(task.partner?.id)) continue;
            const cards = drawCards(2, 6);
            if (!cards) continue;
            task.reply = cards;
            delete task.replyRead;
            changed = true;
        }
        for (const entry of Object.values(next.days)) {
            const record = entry.record;
            if (!record || record.reply || record.replyAt > now || window.GameQuiet?.holds(record.partner?.id)) continue;
            const cards = drawCards(5, 10);
            if (!cards) continue;
            record.reply = cards;
            if (isChoice(record)) record.partnerChoices = record.questions.map(q => Math.floor(Math.random() * q.options.length));
            changed = true;
        }
        return changed;
    }

    function relationStart(task) {
        const roleId = task.partner?.id;
        const saved = roleId && state.relationDates?.[roleId];
        return saved || ((!roleId || roles().length <= 1) ? window.HomeShell?.relationDate?.() : '') || '';
    }

    function since(task) {
        const days = (Date.parse(task.completed) - Date.parse(relationStart(task))) / 86400000;
        return Number.isInteger(days) && days >= 0 ? `<small>在一起的${days}天</small>` : '';
    }

    function mount() {
        if (dialog) return;
        dialog = document.createElement('dialog');
        dialog.id = 'couple-panel';
        dialog.setAttribute('aria-labelledby', 'couple-heading');
        dialog.addEventListener('click', event => {
            const el = event.target.closest('[data-couple]');
            if (el && !el.disabled && !acting) run(async () => {
                if (acting) return;
                acting = true;
                try { await action(el); } finally { acting = false; }
            });
        });
        let lastTap;
        function answerBox(event) {
            if (view !== 'answer' || acting || event.target.closest('textarea')) return null;
            return event.target.closest('[data-answer-edit]');
        }
        function openBox(box) {
            const record = lookup(records(), selected);
            if (record) editAnswerBox(box.dataset.answerEdit === 'editPartner');
        }
        dialog.addEventListener('click', event => {
            if (event.pointerType !== 'touch') return;
            const box = answerBox(event);
            const now = performance.now();
            if (box && lastTap?.box === box && now - lastTap.time <= 450) {
                lastTap = null;
                openBox(box);
            } else {
                lastTap = box ? {box, time: now} : null;
            }
        });
        dialog.addEventListener('dblclick', event => {
            const box = answerBox(event);
            if (box) openBox(box);
        });
        dialog.addEventListener('input', event => {
            if (event.target.matches('[data-task-query]')) {
                taskQuery = event.target.value;
                refreshTaskHistory();
                return;
            }
            if (!draft || !event.target.dataset.field) return;
            draft[event.target.dataset.field] = event.target.value;
            if (view === 'answer') syncSave();
        });
        dialog.addEventListener('cancel', event => {
            event.preventDefault();
            run(back);
        });
        dialog.addEventListener('close', () => {
            if (dialog.open) return;
            view = null;
            draft = null;
            taskQuery = '';
            taskSearchOpen = false;
            if (origin?.isConnected) origin.focus();
            origin = null;
        });
        document.body.append(dialog);
    }

    function run(operation) {
        Promise.resolve().then(operation).catch(error => {
            console.warn('[恋爱打卡与每日问答]', error);
            notify('操作未保存，请重试。');
        });
    }

    async function open(page, source) {
        mount();
        await update(next => {
            const prepared = page !== 'tasks' && prepare(next);
            const delivered = deliver(next);
            if (page === 'answer' && next.days[day()]?.record && next.popped !== day()) {
                next.popped = day();
                return true;
            }
            return prepared || delivered;
        });
        origin = source || null;
        if (page === 'answer' && currentDay()) showAnswer(currentDay());
        else show(page === 'tasks' ? 'tasks' : 'history');
        if (!dialog.open) dialog.showModal();
    }

    const button = (action, text, attrs = '') =>
        `<button type="button" class="cp-button" data-couple="${action}" ${attrs}>${text}</button>`;
    const row = (title, controls) => `<article class="cp-row"><div class="cp-row-title">${title}</div><div class="cp-row-actions">${controls}</div></article>`;
    const cardText = list => (list || []).map(card => card.replace(/\s+/g, ' ').trim()).filter(Boolean).join('  ');
    const editedCards = text => text.split(/ {2,}|\r?\n/).map(card => card.trim()).filter(Boolean);
    const cards = list => cardText(list) ? `<p class="cp-card-text">${escape(cardText(list))}</p>` : '';
    const input = (field, label, text) => `<textarea class="cp-text" aria-label="${label}" data-field="${field}">${escape(text)}</textarea>`;

    function header(title, progress) {
        return `<header class="cp-header"><span class="cp-heart" aria-hidden="true"></span><span class="cp-heart cp-heart-small" aria-hidden="true"></span>
            <span class="cp-wave" aria-hidden="true"></span>
            ${view === 'history' || (view === 'answer' && !draft.fromHistory)
                ? button('exit', '<i aria-hidden="true"></i>', 'aria-label="退出每日问答"')
                : button('back', '<i></i>', 'aria-label="返回"')}
            ${view === 'answer' && !draft.fromHistory ? button('history', '…', 'aria-label="查看问答历史"') : ''}
            ${view === 'history' ? button('answer-settings', '<span class="fas fa-cog" aria-hidden="true"></span>', 'aria-label="问答设置"') : ''}
            ${view === 'tasks' ? button('task-history', '…' + unreadDot(!state.tasks.some(taskUnread)),
                'aria-label="查看打卡历史"') : ''}
            <h2 id="couple-heading" tabindex="-1" autofocus>${title}</h2><div class="cp-progress">${progress}</div></header>`;
    }

    function shell(title, progress, html, extra = '') {
        dialog.className = extra;
        const actions = view === 'answer' && draft.fromHistory
            ? button('answer-mine-edit', '编辑我的留言') + button('answer-partner-edit', '编辑对方留言') +
                button('answer-delete', '删除', 'data-danger')
            : view === 'task' ? button('task-modify', '编辑') + button('task-delete', '删除', 'data-danger') : '';
        const menu = actions ? `<details class="cp-record-menu"><summary aria-label="更多操作">…</summary><div>${actions}</div></details>` : '';
        dialog.innerHTML = header(title, progress) + menu + `<div class="cp-body">${html}</div>`;
    }

    const taskUnread = task => Boolean(task.completed && task.reply?.length && !task.replyRead);
    const unreadDot = hidden => `<span class="cp-unread" role="img" aria-label="有未读留言"${hidden ? ' hidden' : ''}></span>`;

    const taskSortLabel = () => taskHistoryOrder === 'desc'
        ? '当前倒序，切换为正序' : '当前正序，切换为倒序';

    function refreshTaskHistory() {
        const results = dialog.querySelector('[data-task-results]');
        if (!results) return;
        const keyword = taskQuery.trim();
        const matching = state.tasks.filter(task => task.completed &&
            (!keyword || [task.title, task.description, ...(task.reply || [])]
                .some(text => text?.includes(keyword))));
        matching.sort((a, b) => taskHistoryOrder === 'asc'
            ? a.completed.localeCompare(b.completed) : b.completed.localeCompare(a.completed));
        const html = matching.map(task => row(
            `${escape(task.title)}${taskUnread(task) ? unreadDot(false) : ''}
                <span class="cp-row-date">${dateLabel(task.completed)} · ${task.partner && roles().length > 1 ? partnerName(task) + ' · ' : ''}${since(task) || '完成'}</span>`,
            button('task-open', '查看', recordKey(task)))).join('') ||
            `<p class="cp-empty">${keyword ? '没有找到匹配的打卡' : '还没有完成的打卡'}</p>`;
        if (html !== taskHistoryMarkup) {
            results.innerHTML = html;
            taskHistoryMarkup = html;
        }
    }

    function taskProgress() {
        return `${state.tasks.filter(task => task.completed).length}/${state.tasks.length}`;
    }

    function records() {
        return Object.values(state.days).map(entry => entry.record).filter(Boolean)
            .sort((a, b) => b.date.localeCompare(a.date));
    }

    const answerProgress = () => `${records().filter(hasAnswer).length}/${questionCount}`;
    const recordKey = record => `data-id="${escape(record.id)}"`;

    function show(page) {
        view = page;
        selected = null;
        draft = null;
        render();
    }

    function showTask(task, returnTo = 'tasks', editing = false) {
        view = 'task';
        taskReturn = returnTo;
        selected = task.id;
        draft = {description: task.description || '', date: task.completed, reply: cardText(task.reply),
            relationStart: relationStart(task), editing};
        render();
    }

    function showAnswer(record, fromHistory = false, keepScroll = false) {
        if (!record) return show('history');
        view = 'answer';
        selected = record.id;
        draft = {fromHistory, mine: record.mine || '', choices: [...(record.mineChoices || [])],
            partner: cardText(record.reply), partnerChoices: [...(record.partnerChoices || [])]};
        renderAnswer(keepScroll);
    }

    function render() {
        if (view === 'tasks') {
            shell('恋爱打卡', taskProgress(), (state.tasks.filter(task => !task.completed)
                .map(task => row(escape(task.title), button('task-complete', '打卡', recordKey(task)))).join('') ||
                '<p class="cp-empty">没有待打卡的事项</p>') + '<div class="cp-list-space"></div>', 'cp-list');
            dialog.insertAdjacentHTML('beforeend', '<button type="button" class="cp-plus" data-couple="add" aria-label="添加打卡">＋</button>');
        } else if (view === 'task-history') {
            shell('恋爱打卡', taskProgress(), `<div class="cp-task-tools">
                ${button('task-sort', '<span class="cp-task-order-icon" aria-hidden="true"></span>',
                    `data-order="${taskHistoryOrder}" aria-label="${taskSortLabel()}" title="${taskSortLabel()}"`)}
                ${button('task-search', '<span class="cp-task-search-icon" aria-hidden="true"></span>',
                    `aria-label="搜索打卡" title="搜索打卡" aria-controls="cp-task-search" aria-expanded="${taskSearchOpen}"`)}
                </div><div id="cp-task-search" ${taskSearchOpen ? '' : 'hidden'}>
                    <input type="search" data-task-query aria-label="打卡关键词" placeholder="输入关键词" value="${escape(taskQuery)}">
                </div><div data-task-results aria-live="polite"></div>`, 'cp-history cp-task-history');
            taskHistoryMarkup = undefined;
            refreshTaskHistory();
        } else if (view === 'add') {
            draft ||= {items: ''};
            shell('恋爱打卡', taskProgress(), `<div class="cp-detail"><h3>添加打卡</h3>
                <label>每行输入一件事${input('items', '打卡事项，每行一件', draft.items)}</label>
                <div class="cp-footer">${button('add-save', '添加')}</div>
                ${state.tasks.length ? `<details class="cp-management"><summary>管理打卡事项</summary>
                    ${state.tasks.map(task => `<label><input type="checkbox" name="cp-remove" value="${escape(task.id)}">${escape(task.title)}</label>`).join('')}
                    ${button('remove-selected', '删除所选')}</details>` : ''}</div>`);
        } else if (view === 'task') {
            const task = lookup(state.tasks, selected);
            shell('恋爱打卡', taskProgress(), `<div class="cp-detail">
                <div class="cp-detail-title"><h3>${escape(task.title)}</h3></div>
                ${task.partner ? `<p class="cp-task-partner">和 ${partnerName(task)} 一起完成</p>` : ''}
                <label class="cp-date">完成日期 <input type="date" aria-label="完成日期" ${draft.editing ? '' : 'disabled'} data-field="date" max="${day()}" value="${escape(draft.date)}"></label>
                ${draft.editing && task.partner?.id ? `<label class="cp-date">和 ${partnerName(task)} 的起始日
                    <input type="date" aria-label="在一起的起始日" data-field="relationStart" max="${day()}" value="${escape(draft.relationStart)}">
                </label>` : ''}
                <section class="cp-inset cp-paper env-compose-paper"><h4 class="env-compose-heading">描述</h4>${draft.editing ? input('description', '打卡描述', draft.description) : `<p class="cp-card-text">${escape(draft.description)}</p>`}</section>
                <section class="cp-inset cp-paper env-compose-paper"><h4 class="env-compose-heading">${partnerName(task)} 留言</h4>
                ${draft.editing ? input('reply', 'Ta 的留言', draft.reply) : taskReply(task)}
                </section>
                ${draft.editing ? `<div class="cp-footer">${button('task-save', '保存', 'data-primary')}</div>` : ''}</div>`);
        } else if (view === 'task-partner') {
            shell('恋爱打卡', taskProgress(), `<section class="cp-detail cp-role-picker"><h3>和谁一起完成的？</h3>
                ${roles().map(role => button('task-partner-select', escape(role.name), recordKey(role))).join('')}</section>`);
        } else if (view === 'answer-settings') {
            const frequency = answerFrequency(state);
            shell('问答设置', '', `<section class="cp-detail cp-answer-settings">
                <label for="cp-answer-frequency">每周询问频率</label>
                <select id="cp-answer-frequency">${Array.from({length: 8}, (_, days) =>
                    `<option value="${days}"${frequency === days ? ' selected' : ''}>${days ? '每周 ' + days + ' 天' : '关闭每日问答'}</option>`).join('')}</select>
                <div class="cp-footer">${button('answer-settings-save', '保存', 'data-primary')}</div>
            </section>`, 'cp-questions');
        } else if (view === 'history') {
            const today = currentDay();
            const title = record => {
                const question = record.questions?.[0];
                return choiceTitles.get(question?.id) || question?.text || '问答';
            };
            const history = records().filter(record => record.date < day())
                .sort((a, b) => title(a).localeCompare(title(b), 'zh-CN'));
            shell('每日问答', answerProgress(), (today
                ? `<div class="cp-today-link">${button('answer-today', '今日问答', recordKey(today))}</div>` : '') +
                (history.map(record => row(
                    `<span class="cp-question-list-title" title="${escape(title(record))}">${escape(title(record))}</span>
                    <time class="cp-row-date" datetime="${escape(record.date)}">${escape(dateLabel(record.date))}${hasAnswer(record) ? '' : ' · 待补答'}</time>`,
                    button('answer-open', '查看', recordKey(record)))).join('') ||
                    '<p class="cp-empty">还没有历史记录</p>') +
                (!today ? '<p class="cp-empty">' + (answerFrequency(state) ? '今天暂无问答' : '每日问答已关闭') + '</p>' : ''),
                'cp-list cp-questions cp-history');
        } else if (view === 'answer') {
            renderAnswer();
        }
    }

    function taskReply(task) {
        return cards(task.reply) || (task.replyAt ? '<p class="cp-wait">等待 Ta 留言</p>' : '');
    }

    function canReveal(record) {
        return !isChoice(record) || hasAnswer(record);
    }

    function editAnswerBox(partner) {
        draft.editMine = !partner;
        draft.editPartner = partner;
        renderAnswer(true);
        dialog.querySelector(`[data-field="${partner ? 'partner' : 'mine'}"]`)?.focus();
    }

    function replyBlock(record) {
        const reveal = draft.fromHistory || record.partnerNoteEdited || canReveal(record);
        const received = reveal && record.reply;
        const deferred = delayedUntilTomorrow(record);
        const edit = button('answer-partner-edit', '编辑', 'aria-label="编辑对方留言"');
        const nudge = !record.reply && !deferred
            ? button('nudge', record.nudged ? '已催促' : '催促', record.nudged ? 'disabled' : '') : '';
        const controls = draft.editPartner
            ? button('answer-save', '保存', 'data-save-box data-primary aria-label="保存对方留言"')
            : nudge + edit;
        const contents = draft.editPartner ? input('partner', 'Ta 的回答', draft.partner) :
            (received ? cards(record.reply) : `<p class="cp-wait">${deferred ? deferredNotice : !reveal ? '保存问卷后揭晓' : '对方暂未回答'}</p>`);
        const stamp = new Date(record.replyAt);
        const sent = received ? `<time class="cp-reply-time" datetime="${stamp.toISOString()}">${day(stamp) === record.date ? '' : dateLabel(day(stamp)) + ' '}${escape(timeLabel(record.replyAt))} 回答</time>` : '';
        return `<section><div class="cp-section-head"><div class="cp-byline"><h3>${partnerName(record)}</h3>${sent}</div><div class="cp-note-actions">${controls}</div></div>
            <div data-answer-edit="editPartner" class="cp-answer-box cp-paper env-compose-paper">${contents}</div></section>`;
    }

    function renderAnswer(keepScroll = false) {
        const record = lookup(records(), selected);
        const scroll = keepScroll ? dialog.querySelector('.cp-body')?.scrollTop : 0;
        const survey = isChoice(record);
        const question = survey ? answerDate(record.date) : escape(record.questions[0].text);
        const number = records().filter(entry => entry.date < record.date)
            .filter(hasAnswer).length + 1;
        const saveMine = !draft.editPartner && (draft.editMine || !hasAnswer(record))
            ? button('answer-save', '保存', 'data-save-box data-primary aria-label="保存我的留言"')
            : button('answer-mine-edit', '编辑', 'aria-label="编辑我的留言"');
        const myBlock = `<section><div class="cp-section-head cp-mine"><h3>${myName()}</h3>${saveMine}
            </div>
            <div data-answer-edit="editMine" class="cp-answer-box cp-paper env-compose-paper">${!hasAnswer(record) || draft.editMine
                ? input('mine', survey ? '我的留言' : '我的回答', draft.mine)
                : `<p class="cp-card-text">${escape(record.mine)}</p>`}</div></section>`;
        const save = button('answer-save', '保存', 'data-save data-primary');
        const questionNumber = survey ? '' : `<p class="cp-question-number">第${number}个问题</p>`;
        const heading = `<div class="cp-question-heading"><div><h3>${question}</h3>${questionNumber}</div>${save}</div>`;
        const surveyHtml = survey ? renderSurvey(record) : '';
        const body = `<div class="cp-answer">${heading}${surveyHtml}${replyBlock(record)}${myBlock}</div>`;
        shell('每日问答', answerProgress(), body, 'cp-questions');
        syncSave();
        if (keepScroll) dialog.querySelector('.cp-body').scrollTop = scroll || 0;
    }

    function renderSurvey(record) {
        const reveal = canReveal(record);
        return `<div class="cp-survey">
            ${record.questions.map((question, index) => {
            const options = question.options.map((option, optionIndex) => {
                const mine = draft.choices[index] === optionIndex;
                const partner = reveal && draft.partnerChoices[index] === optionIndex;
                const editable = draft.editPartner ? reveal : !hasAnswer(record) || draft.editMine;
                const status = mine && partner ? 'both' : mine ? 'mine' : partner ? 'partner' : '';
                const label = mine && partner ? '双方选择' : mine ? '我的选择' : partner ? 'Ta 的选择' : '';
                return button('choose', escape(option), `data-question="${index}" data-option="${optionIndex}"
                    data-choice="${status}" aria-pressed="${mine || partner}" aria-label="${escape(option + (label ? '，' + label : ''))}" ${editable ? '' : 'disabled'}`);
            }).join('');
            return `<div class="cp-survey-item"><h4>${index + 1}. ${escape(choiceTitles.get(question.id) ?? question.text)}</h4>
                <div class="cp-options">${options}</div></div>`;
        }).join('')}</div>`;
    }

    function syncSave() {
        const record = lookup(records(), selected);
        const save = dialog.querySelector('[data-save]');
        if (!record || !save) return;
        const survey = isChoice(record);
        const untouched = survey ? !draft.choices.some(Number.isInteger) && !draft.mine.trim() : !draft.mine.trim();
        const random = !hasAnswer(record) && record.date === day() && untouched && !draft.editPartner;
        const mineChanged = draft.mine.trim() !== (record.mine || '') || (survey &&
            record.questions.some((_, index) => draft.choices[index] !== record.mineChoices?.[index]));
        const partnerChanged = draft.editPartner && (cardText(editedCards(draft.partner)) !== cardText(record.reply) ||
            (survey && record.questions.some((_, index) => draft.partnerChoices[index] !== record.partnerChoices?.[index])));
        const incomplete = survey ? !record.questions.every((_, index) => Number.isInteger(draft.choices[index]))
            : !draft.mine.trim() && !draft.editPartner;
        const partnerTextRequired = draft.editPartner && !record.reply && !draft.partner.trim();
        save.hidden = draft.editMine || draft.editPartner || (hasAnswer(record) && !mineChanged && !partnerChanged);
        save.dataset.couple = random ? 'random' : 'answer-save';
        save.textContent = random ? '随机' : '保存';
        save.disabled = !random && incomplete;
        for (const saveBox of dialog.querySelectorAll('[data-save-box]')) {
            saveBox.disabled = draft.editPartner ? partnerTextRequired : incomplete;
        }
    }

    async function back() {
        if (view === 'answer-settings') return show('history');
        if (view === 'answer' && draft.fromHistory) return show('history');
        if (view === 'task') return show(taskReturn);
        if (view === 'task-history' || view === 'add' || view === 'task-partner') return show('tasks');
        dialog.close();
    }

    async function changeTask(taskId, change) {
        await update(next => {
            const task = lookup(next.tasks, taskId);
            if (!task) return false;
            change(task, next);
            return true;
        });
    }

    async function completeTask(taskId, role) {
        await changeTask(taskId, item => {
            if (!item.completed) {
                item.completed = day();
                if (role) item.partner = snapshot(role);
            }
        });
        const task = lookup(state.tasks, taskId);
        if (task) showTask(task, 'tasks', true);
    }

    async function action(element) {
        const action = element.dataset.couple;
        const key = element.dataset.id || selected;
        const task = lookup(state.tasks, key);
        const record = lookup(records(), key);
        if (action === 'exit') return dialog.close();
        if (action === 'back') return back();
        if (action === 'history') return show('history');
        if (action === 'answer-settings') return show('answer-settings');
        if (action === 'answer-settings-save') {
            const frequency = Number(dialog.querySelector('#cp-answer-frequency').value);
            if (!Number.isInteger(frequency) || frequency < 0 || frequency > 7) return;
            await update(next => {
                if (answerFrequency(next) === frequency) return false;
                next.answerFrequency = frequency;
                delete next.answerPlan;
                prepare(next);
                return true;
            });
            return show('history');
        }
        if (action === 'task-history') {
            await update(deliver);
            return show('task-history');
        }
        if (action === 'task-sort') {
            taskHistoryOrder = taskHistoryOrder === 'desc' ? 'asc' : 'desc';
            element.dataset.order = taskHistoryOrder;
            element.title = taskSortLabel();
            element.setAttribute('aria-label', taskSortLabel());
            return refreshTaskHistory();
        }
        if (action === 'task-search') {
            taskSearchOpen = !taskSearchOpen;
            element.setAttribute('aria-expanded', String(taskSearchOpen));
            const search = dialog.querySelector('#cp-task-search');
            search.hidden = !taskSearchOpen;
            const input = search.querySelector('input');
            if (taskSearchOpen) input.focus();
            else {
                input.value = taskQuery = '';
                refreshTaskHistory();
            }
            return;
        }
        if (action === 'add') return show('add');
        if (action === 'remove-selected') {
            const selectedIds = new Set([...dialog.querySelectorAll('[name="cp-remove"]:checked')].map(input => input.value));
            if (!selectedIds.size) return notify('请先选择要删除的事项。');
            if (!confirm(`删除所选 ${selectedIds.size} 项打卡及其完成日期、描述和留言？`)) return;
            await update(next => {
                next.tasks = next.tasks.filter(item => !selectedIds.has(item.id));
                return true;
            });
            return show('tasks');
        }
        if (action === 'add-save') {
            const titles = unique(draft.items.split(/\r?\n/).map(line => line.trim()).filter(Boolean));
            if (!titles.length) return notify('请至少输入一件事。');
            let added = 0;
            await update(next => {
                const existing = new Set(next.tasks.map(item => clean(item.title)));
                const newTasks = titles.filter(title => !existing.has(clean(title)));
                next.tasks.push(...newTasks.map(title => ({id: id(), title})));
                added = newTasks.length;
                return added > 0;
            });
            if (!added) return notify('这些事项已经在清单里了。');
            return show('tasks');
        }
        if (action === 'task-complete') {
            const available = roles();
            if (available.length > 1) {
                view = 'task-partner';
                selected = key;
                return render();
            }
            return completeTask(key, available[0]);
        }
        if (action === 'task-partner-select') {
            const role = roles().find(item => item.id === key);
            if (!role) return render();
            return completeTask(selected, role);
        }
        if (action === 'task-open') {
            const returnTo = view;
            await update(next => {
                const current = lookup(next.tasks, key);
                if (!current || !taskUnread(current)) return false;
                current.replyRead = true;
                return true;
            });
            const current = lookup(state.tasks, key);
            return current?.completed ? showTask(current, returnTo) : show(returnTo);
        }
        if (action === 'task-edit') {
            draft.editReply = !draft.editReply;
            if (!draft.editReply) {
                await changeTask(key, item => { item.reply = editedCards(draft.reply); });
            }
            return render();
        }
        if (action === 'task-modify') { draft.editing = true; return render(); }
        if (action === 'task-save') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || draft.date > day()) return notify('请选择有效的完成日期。');
            if (draft.relationStart && (!/^\d{4}-\d{2}-\d{2}$/.test(draft.relationStart) || draft.relationStart > day()))
                return notify('请选择有效的起始日。');
            await changeTask(key, (item, next) => {
                const roleId = item.partner?.id;
                if (roleId && draft.relationStart !== relationStart(item)) {
                    next.relationDates ||= {};
                    if (draft.relationStart) next.relationDates[roleId] = draft.relationStart;
                    else delete next.relationDates[roleId];
                }
                item.completed = draft.date;
                item.description = draft.description.trim();
                if (item.description && !item.replyAt) item.replyAt = Date.now() + delay();
                if (item.reply || draft.reply.trim()) {
                    const updated = editedCards(draft.reply);
                    if (cardText(item.reply) !== cardText(updated)) item.reply = updated;
                }
            });
            const saved = lookup(state.tasks, key);
            if (saved?.completed) return showTask(saved, taskReturn);
            return show(taskReturn);
        }
        if (action === 'task-delete' || action === 'task-undo') {
            const deleting = action === 'task-delete';
            if ((deleting || task.description || task.replyAt || draft.description) &&
                !confirm(deleting ? '删除这项打卡及其完成日期、描述和留言？' : '取消完成会清除这次的日期、描述和留言。确定取消？')) return;
            await changeTask(key, (item, next) => {
                if (deleting) next.tasks.splice(next.tasks.indexOf(item), 1);
                else for (const field of ['completed', 'partner', 'description', 'replyAt', 'reply', 'replyRead']) delete item[field];
            });
            return show(taskReturn);
        }
        if (action === 'answer-delete') {
            if (!draft.fromHistory || !record || !confirm('删除这条问答记录？题目会放回题库。')) return;
            await update(next => {
                const entry = next.days[record.date];
                if (entry?.record?.id !== key) return false;
                const returned = new Set(record.questions.map(question => question.id));
                delete entry.record;
                entry.skipped = (entry.skipped || []).filter(questionId => !returned.has(questionId));
                return true;
            });
            return show('history');
        }
        if (action === 'answer-mine-edit' || action === 'answer-partner-edit') {
            if (view !== 'answer' || !record) return;
            return editAnswerBox(action === 'answer-partner-edit');
        }
        if (action === 'answer-open' || action === 'answer-today') {
            return showAnswer(record, action === 'answer-open');
        }
        if (action === 'choose') {
            const target = draft.editPartner ? draft.partnerChoices : draft.choices;
            target[Number(element.dataset.question)] = Number(element.dataset.option);
            renderAnswer(true);
            dialog.querySelector(`[data-question="${element.dataset.question}"][data-option="${element.dataset.option}"]`)?.focus({preventScroll:true});
            return;
        }
        if (action === 'random') {
            if (record.reply && !confirm('换题后 Ta 对这道题的回答会作废。确定换题？')) return;
            let swapped = false;
            await update(next => {
                const today = next.days[day()];
                if (!today || today.record.id !== key || hasAnswer(today.record)) return false;
                const replacement = draw(next, day(), Date.now());
                if (!replacement) return false;
                today.skipped = [...(today.skipped || []), ...today.record.questions.map(q => q.id)];
                today.record = replacement;
                swapped = true;
                return true;
            });
            if (!swapped) return notify('今天没有其他可换的题了。');
            if (delayedUntilTomorrow(currentDay())) notify(deferredNotice);
            return showAnswer(currentDay());
        }
        if (action === 'nudge') {
            await update(next => {
                const entry = next.days[record.date]?.record;
                if (entry?.id !== key || entry.reply || entry.nudged || delayedUntilTomorrow(entry)) return false;
                entry.replyAt = Math.min(entry.replyAt, Date.now() + delay());
                entry.nudged = true;
                deliver(next);
                return true;
            });
            if (record.date === day() && currentDay()?.id !== key) return show('history');
            return renderAnswer(true);
        }
        if (action === 'answer-save') {
            if (!draft.editPartner && (isChoice(record)
                ? !record.questions.every((_, index) => Number.isInteger(draft.choices[index]))
                : !draft.mine.trim())) return notify('请先完成回答。');
            let saved = false;
            await update(next => {
                const entry = next.days[record.date]?.record;
                if (entry?.id !== key) return false;
                if (draft.editPartner) {
                    const partner = editedCards(draft.partner);
                    if (!entry.reply && !partner.length) return false;
                    if (!entry.reply) entry.replyAt = Date.now();
                    entry.reply = partner;
                    entry.partnerNoteEdited = true;
                    if (isChoice(entry) && hasAnswer(entry)) entry.partnerChoices = [...draft.partnerChoices];
                } else {
                    entry.mine = draft.mine.trim();
                    if (isChoice(entry)) entry.mineChoices = [...draft.choices];
                    entry.savedAt ||= Date.now();
                }
                deliver(next);
                saved = true;
                return true;
            });
            if (!saved) return show('history');
            return showAnswer(lookup(records(), key), draft.fromHistory, true);
        }
    }

    const modalVisible = () => [...document.querySelectorAll('.modal, dialog[open]')]
        .some(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible');

    async function tick() {
        if (window.DailyGreetingPriority?.locked || acting || polling || document.hidden || typeof SESSION_ID === 'undefined' || !SESSION_ID) return;
        const welcome = document.getElementById('welcome-animation');
        if (welcome && getComputedStyle(welcome).display !== 'none' && !welcome.classList.contains('hidden')) return;
        polling = true;
        try {
            const before = view === 'answer' ? lookup(recordsSafe(), selected)?.reply : view === 'task' ? lookup(state.tasks, selected)?.reply : null;
            let popup = false;
            await update(next => {
                const prepared = prepare(next);
                const delivered = deliver(next);
                if (answerFrequency(next) && !modalVisible() && next.days[day()]?.record && next.popped !== day()) {
                    next.popped = day();
                    popup = !hasAnswer(next.days[day()].record);
                    return true;
                }
                return prepared || delivered;
            });
            if (popup && !modalVisible()) {
                mount();
                showAnswer(currentDay());
                dialog.showModal();
            } else if (view === 'answer') {
                const record = lookup(records(), selected);
                if (!record) return show('history');
                if (!before && record.reply && !draft.editPartner) {
                    draft.partner = cardText(record.reply);
                    draft.partnerChoices = [...(record.partnerChoices || [])];
                    renderAnswer(true);
                }
            } else if (view === 'tasks') {
                dialog.querySelector('.cp-unread').hidden = !state.tasks.some(taskUnread);
            } else if (view === 'task-history') {
                refreshTaskHistory();
            } else if (view === 'task') {
                const task = lookup(state.tasks, selected);
                if (!task?.completed) return show(taskReturn);
                if (!before && task.reply) {
                    draft.reply = cardText(task.reply);
                    const scroll = dialog.querySelector('.cp-body').scrollTop;
                    render();
                    dialog.querySelector('.cp-body').scrollTop = scroll;
                }
            }
        } finally {
            polling = false;
        }
    }

    const recordsSafe = () => state ? records() : [];
    window.CoupleActivities = {open: (page, source) => run(() => open(page, source))};
    document.addEventListener('visibilitychange', () => run(tick));
    window.addEventListener('pageshow', () => run(tick));
    setInterval(() => run(tick), 1500);
})();
