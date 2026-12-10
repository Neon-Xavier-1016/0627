// ═══════════════════════════════════════════════════════════════════
//  Q&A 模块 —— 完整版（含调查问卷：慢回答 / 快问快答）
// ═══════════════════════════════════════════════════════════════════

// ─────────── 常量 ───────────
const QA_QUESTION_PRESETS = [
    '你第一次心动是什么时候？','如果有一天我不在了，你会怎么办？','如果变成动物，你想让我变成什么？',
    '你还记得我们第一次说话吗？','你觉得我最大的缺点是什么？','你今天最想我的瞬间是什么时候？',
    '你最想和我一起做什么事？','有没有什么话一直想对我说但没说出口？','你觉得我们像什么？',
    '如果只能记住关于我的一件事，你会记住什么？','你最怕我做什么？','如果给你一个机会重新认识我，你会怎么做？',
    '你觉得我们之间最珍贵的瞬间是什么？','你最喜欢我笑起来还是认真的时候？','如果我变成一只猫，你会怎么办？',
    '你最想收到我送的什么礼物？','如果我明天要离开一年，你会对我说什么？','你觉得我们像哪部电影里的关系？',
    '你有什么瞒着我的小秘密吗？','你希望我为你改变什么吗？'
];

const QA_QUESTION_SEED = [
    '今天有没有想我？',
    '你最喜欢我哪一点？',
    '如果我们去旅行，你最想去哪里？',
    '你觉得我像什么动物？'
];

const QA_PERSONA_QUESTIONS = [
    { id: 'p1', q: '希望 Ta 怎么称呼你？',   ph: '例如：小名、昵称…' },
    { id: 'p2', q: '你对自己的描述',         ph: '一句话介绍自己' },
    { id: 'p3', q: '你最喜欢的三样东西',     ph: '例如：猫、下雨天、抹茶拿铁' },
    { id: 'p4', q: '你最不喜欢的三样东西',   ph: '例如：吵闹、香菜、迟到' },
    { id: 'p5', q: '你希望 Ta 记得的小习惯', ph: '例如：喜欢抱着杯子睡觉' },
    { id: 'p6', q: '你想让 Ta 知道的一件事', ph: '写下来吧' },
    { id: 'p7', q: '你希望 Ta 怎么哄你',     ph: '例如：不说话就抱抱' },
    { id: 'p8', q: '随便说点什么',           ph: '任何你想说的…' }
];

const QA_WEEK_MS      = 7 * 24 * 60 * 60 * 1000;
const QA_CARD_SEP     = '   ';   // 字卡之间的分隔：3 个空格

// ─────────── 数据层 ───────────
let qaData = null;
let qaOriginChat = null;
let qaMineDraft = '';

function _qaDefaultData() {
    return {
        persona: {
            completed: false,
            answers: {},
            evaluation: { cards: [], text: '', evaluatedAt: null, pendingUpdateAt: null, lastModifiedAt: null }
        },
        hisQuestions: {
            history: [], weekStart: null, weekQuota: 3, askedThisWeek: 0, lastAnsweredAt: null,
            usedQuestionIds: [], currentQuestion: null, pendingQuestion: null, pendingResponse: null,
            autoWeekStart: null, autoWeekQuota: 5, autoAskedThisWeek: 0, lastAutoAskTime: 0,

            // ★★★ 新增 ★★★
            manualWeekStart: null, manualWeekQuota: 5, manualAskedThisWeek: 0,
        },
        myQuestions: { history: [], pending: [] },
        yesNo: { history: [] },
        recentCards: [],
        questionLibrary: [],
        surveys: {
            slow: { history: [], currentPending: null },
            fast: { history: [], currentPending: null }
        }
    };
}

async function loadQaData() {
    const saved = await localforage.getItem(getStorageKey('qaData'));
    qaData = saved ? { ..._qaDefaultData(), ...saved } : _qaDefaultData();

    const def = _qaDefaultData();
    ['persona', 'hisQuestions', 'myQuestions', 'yesNo'].forEach(k => {
        if (!qaData[k]) qaData[k] = def[k];
    });
    const mine = qaData.myQuestions;
    if (!Array.isArray(mine.pending)) mine.pending = [];
    if (!Array.isArray(mine.history)) mine.history = [];
    if (mine.currentPending) {
        mine.pending.push({
            ...mine.currentPending,
            id: 'mq_' + mine.currentPending.askedAt,
            roleId: mine.currentPending.roleId || window.XavierConversations?.primaryId() || SESSION_ID
        });
        delete mine.currentPending;
    }
    if (!qaData.persona.evaluation) qaData.persona.evaluation = def.persona.evaluation;
    if (!Array.isArray(qaData.recentCards)) qaData.recentCards = [];
    if (!Array.isArray(qaData.persona.evaluation.cards)) qaData.persona.evaluation.cards = [];
    if (typeof qaData.persona.evaluation.text !== 'string') qaData.persona.evaluation.text = '';
    if (!Array.isArray(qaData.questionLibrary)) qaData.questionLibrary = [];

    // 兼容 surveys
    if (!qaData.surveys) qaData.surveys = def.surveys;
    ['slow', 'fast'].forEach(t => {
        if (!qaData.surveys[t]) qaData.surveys[t] = def.surveys[t];
        if (!Array.isArray(qaData.surveys[t].history)) qaData.surveys[t].history = [];
    });

    _qaMigrateOldGroup();
    _qaSeedQuestionLibrary();
    return qaData;
}

function saveQaData() {
    return localforage.setItem(getStorageKey('qaData'), qaData);
}

function _qaMigrateOldGroup() {
    if (!window.customReplyGroups) return;
    const idx = customReplyGroups.findIndex(g => g.isQaQuestions);
    if (idx < 0) return;
    const old = customReplyGroups[idx];
    (old.items || []).forEach(t => {
        if (typeof t === 'string' && !qaData.questionLibrary.includes(t)) {
            qaData.questionLibrary.push(t);
        }
    });
    customReplyGroups.splice(idx, 1);
    if (typeof throttledSaveData === 'function') throttledSaveData();
    saveQaData();
    console.log('✅ 已迁移旧 Q&A 分组 → questionLibrary');
}

function _qaSeedQuestionLibrary() {
    if (!qaData.questionLibrary.length && !qaData._qaLibSeeded) {
        qaData._qaLibSeeded = true;
        qaData.questionLibrary = [...QA_QUESTION_SEED];
        saveQaData();
        console.log('✅ Q&A 问题库已播种', QA_QUESTION_SEED.length, '条');
    }
}

// ─────────── 抽卡 & 抽题 ───────────
function drawReplyCards(count) {
    if (!qaData) return null;

    const disabledItems = (typeof _getDisabledItemsSet === 'function') ? _getDisabledItemsSet() : new Set();
    const recent = new Set(qaData.recentCards || []);

    const filterFn = (allowRecent) => customReplies.filter(item => {
        if (disabledItems.has(item)) return false;
        const g = customReplyGroups.find(grp => grp.items?.includes(item));
        if (g?.disabled) return false;
        if (!allowRecent && recent.has(item)) return false;
        return true;
    });

    let pool = filterFn(false);
    let usedFallback = false;
    if (!pool.length) { pool = filterFn(true); usedFallback = true; }
    if (!pool.length) return null;

    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    const picked = shuffled.slice(0, count);
    if (!usedFallback) {
        qaData.recentCards = [...picked, ...qaData.recentCards].slice(0, 5);
    } else {
        qaData.recentCards = picked.slice(0, 5);
    }
    return picked;
}

function drawQuestion() {
    if (!qaData) return null;
    const lib = qaData.questionLibrary || [];
    const used = new Set(qaData.hisQuestions.usedQuestionIds);

    if (lib.length) {
        const avail = lib.filter(t => !used.has(t));
        const source = avail.length ? avail : lib;
        return source[Math.floor(Math.random() * source.length)];
    }

    const presetAvail = QA_QUESTION_PRESETS.filter(t => !used.has(t));
    if (presetAvail.length) return presetAvail[Math.floor(Math.random() * presetAvail.length)];
    return null;
}

function _qaGeneratePersonaEval() {
    const cards = drawReplyCards(_qaRandInt(8, 12));
    const list = cards || ['（梦角暂时想不出话）'];
    qaData.persona.evaluation.cards = list;
    qaData.persona.evaluation.text = list.join(QA_CARD_SEP);
    qaData.persona.evaluation.evaluatedAt = Date.now();
}

// ─────────── 小工具 ───────────
function _qaEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, m => (
        {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]
    ));
}
function _qaRandRange(min, max) { return Math.random() * (max - min) + min; }
function _qaRandInt(min, max)   { return Math.floor(_qaRandRange(min, max + 1)); }

function _qaRoles() {
    const profiles = window.XavierConversations?.profiles() || [];
    if (profiles.length) return profiles;
    const id = typeof SESSION_ID === 'undefined' ? null : SESSION_ID;
    return id ? [{ id, name: settings.partnerName || '梦角' }] : [];
}

function _qaResponder(record) {
    const roles = _qaRoles();
    const role = record.roleId ? roles.find(item => item.id === record.roleId) : roles.length === 1 ? roles[0] : null;
    return role?.name || record.roleName || '回答者未知';
}

function _qaChooseRole(title, occupied = new Set()) {
    const roles = _qaRoles();
    const available = roles.filter(role => !occupied.has(role.id));
    if (roles.length < 2 || !available.length) return Promise.resolve(available[0] || null);
    if (document.getElementById('qa-role-dialog')) return Promise.resolve(null);
    return new Promise(resolve => {
        const dialog = document.createElement('dialog');
        dialog.id = 'qa-role-dialog';
        dialog.className = 'qa-dialog qa-role-dialog';
        dialog.setAttribute('aria-labelledby', 'qa-role-dialog-title');
        dialog.innerHTML = `<h2 id="qa-role-dialog-title">${_qaEsc(title)}</h2>
            <div class="qa-role-list">${roles.map((role, index) => `
                <button type="button" data-role-index="${index}" ${occupied.has(role.id) ? 'disabled' : ''}>
                    <span>${_qaEsc(role.name)}</span>${occupied.has(role.id) ? '<small>等待回答</small>' : ''}
                </button>`).join('')}</div>
            <button type="button" class="modal-btn modal-btn-secondary" data-qa-cancel>取消</button>`;
        let selected = null;
        dialog.addEventListener('click', event => {
            const choice = event.target.closest('[data-role-index]');
            if (choice && !choice.disabled) selected = roles[Number(choice.dataset.roleIndex)];
            if (selected || event.target === dialog || event.target.closest('[data-qa-cancel]')) dialog.close();
        });
        dialog.addEventListener('close', () => {
            dialog.remove();
            resolve(selected);
        }, { once: true });
        document.body.append(dialog);
        dialog.showModal();
    });
}

function _qaMineOccupied() {
    return new Set(qaData.myQuestions.pending.map(item => item.roleId));
}

function _qaBindBacks(content) {
    if (!content) return;
    content.querySelectorAll('.qa-back-btn').forEach(btn => {
        btn.removeAttribute('onclick');
        btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); _qaRenderHome(); };
    });
}

function _qaCardsParagraph(cards) {
    const list = (cards && cards.length) ? cards : ['（梦角暂时想不出话）'];
    const text = list.join(QA_CARD_SEP);
    return `<div class="qa-persona-eval-text" style="margin-top:6px;padding:12px 14px;font-size:13px;line-height:2;white-space:pre-wrap;">${_qaEsc(text)}</div>`;
}

function _qaCardsText(h) {
    if (h.cardsText != null) return h.cardsText;
    if (h.cards && h.cards.length) return h.cards.join(QA_CARD_SEP);
    return '（梦角暂时想不出话）';
}

function _qaCardsBlock(h, idx) {
    return `
        <div class="qa-cards-block" data-idx="${idx}" style="margin-top:6px;">
            <div class="qa-persona-eval-text" style="padding:12px 14px;font-size:13px;line-height:2;white-space:pre-wrap;">${_qaEsc(_qaCardsText(h))}</div>
        </div>
    `;
}

function _qaHistoryActionsHTML(idx) {
    return `
        <div style="display:flex;gap:4px;flex-shrink:0;">
            <button class="qa-eval-edit-btn qa-edit-toggle" type="button" data-idx="${idx}" style="font-size:11px;padding:2px 8px;">
                <i class="fas fa-pen" style="font-size:9px;margin-right:2px;"></i>编辑
            </button>
            <button class="qa-eval-edit-btn qa-del-toggle" type="button" data-idx="${idx}" style="font-size:11px;padding:2px 8px;color:#ef4444;">
                <i class="fas fa-trash" style="font-size:9px;"></i>
            </button>
        </div>
    `;
}

// ─────────── 状态检查 ───────────
function _qaIsInSurveyChat(survey) {
    const home = window.HomeShell;
    if (document.hidden || !home?.isChat()) return false;
    const details = document.getElementById('qa-shared-survey-dialog');
    if (survey.id && details?.open && details.dataset.qaChatSurveyId === survey.id) return true;
    if (survey.chatId && home.isViewingConversation) return home.isViewingConversation(survey.chatId);
    return [...document.querySelectorAll('[data-qa-chat-survey-id]')].some(card =>
        card.dataset.qaChatSurveyId === survey.id && card.getClientRects().length > 0);
}

function checkAllQaStatus() {
    if (!qaData) return false;
    const now = Date.now();
    let changed = false;
    const pops = [];

    // ===== 自动提问（每周 5~6 次） =====
    const hisAuto = qaData.hisQuestions;
    if (!window.GameQuiet?.holds() && !(window.QALive && window.QALive.handlesAuto()) && !hisAuto.currentQuestion && !hisAuto.pendingQuestion && !hisAuto.pendingResponse) {
        // 重置每周配额
        if (!hisAuto.autoWeekStart || now - hisAuto.autoWeekStart > QA_WEEK_MS) {
            hisAuto.autoWeekStart = now;
            hisAuto.autoAskedThisWeek = 0;
            hisAuto.autoWeekQuota = 5 + Math.floor(Math.random() * 2); // 5 或 6
            saveQaData();
        }
        // 未达上限 & 距离上次自动提问超过 2 小时
        if (hisAuto.autoAskedThisWeek < hisAuto.autoWeekQuota &&
            now - (hisAuto.lastAutoAskTime || 0) > 2 * 60 * 60 * 1000) {
            const q = drawQuestion();
            if (q) {
                const replyTime = now + (30 + Math.random() * 150) * 60 * 1000; // 30min ~ 3h
                hisAuto.pendingQuestion = { question: q, replyTime };
                hisAuto.autoAskedThisWeek++;
                hisAuto.lastAutoAskTime = now;
                saveQaData();
            }
        }
    }
    // ===== 自动提问结束 =====
    // ===== 自动提问结束 =====

    const pq = qaData.hisQuestions.pendingQuestion;
    if (pq && pq.replyTime <= now && !window.GameQuiet?.holds(pq.roleId)) {
        qaData.hisQuestions.pendingQuestion = null;
        qaData.hisQuestions.currentQuestion = { question: pq.question, askedAt: now };
        pops.push({ type: 'his-ask', title: '梦角想问你', sub: 'Ta 有问题想问你，去回答一下吧~' });
        changed = true;
    }

    const pr = qaData.hisQuestions.pendingResponse;
    if (pr && pr.replyTime <= now && !window.GameQuiet?.holds(pr.roleId)) {
        const cards = drawReplyCards(_qaRandInt(1, 5));
        qaData.hisQuestions.pendingResponse = null;
        qaData.hisQuestions.history.unshift({
            id: 'hq_' + Date.now(), question: pr.question, answer: pr.answer,
            cards: cards || ['（梦角暂时想不出话）'], answeredAt: Date.now()
        });
        if (qaData.hisQuestions.history.length > 25) qaData.hisQuestions.history.length = 25;
        qaData.hisQuestions.lastAnsweredAt = Date.now();
        qaData.hisQuestions.askedThisWeek++;

        // ★★★ 关键改动：把“上次自动提问时间”也刷新一下 ★★★
        qaData.hisQuestions.lastAutoAskTime = Date.now();

        pops.push({ type: 'his-reply', title: '梦角回应了你', sub: 'Ta 看了你的回答，快去看看吧~' });
        changed = true;
    }

    const mine = qaData.myQuestions;
    const answered = mine.pending.filter(item => item.replyTime <= now && !window.GameQuiet?.holds(item.roleId));
    for (const mp of answered) {
        const cards = drawReplyCards(_qaRandInt(1, 5));
        mine.history.unshift({
            ...mp, cards: cards || ['（梦角暂时想不出话）'], answeredAt: now
        });
        if (mine.history.length > 25) mine.history.length = 25;
        pops.push({ type: 'mine-reply', title: `${_qaResponder(mp)}回答了你的问题`, sub: mp.question });
        changed = true;
    }
    if (answered.length) {
        mine.pending = mine.pending.filter(item => item.replyTime > now || window.GameQuiet?.holds(item.roleId));
        if (document.getElementById('qa-mine-view') && !document.getElementById('qa-mine-edit-input') &&
            !document.querySelector('[data-mine-history-save]') &&
            !document.getElementById('qa-role-dialog')) _qaRenderMineView();
    }

    qaData.yesNo.history.forEach(batch => {
        if (batch.status === 'pending' && batch.replyTime <= now && !window.GameQuiet?.holds(batch.roleId)) {
            batch.status = 'replied';
            batch.answeredAt = now;
            batch.answers = batch.questions.map(() => Math.random() < 0.5 ? '是' : '否');
            pops.push({ type: 'yn-reply', recordId: batch.id, title: 'YES or NO 有回应啦', sub: `${_qaResponder(batch)}回答了你的 ${batch.questions.length} 道问题` });
            changed = true;
        }
    });

    // 调查问卷
    ['slow', 'fast'].forEach(type => {
        const surveyData = qaData.surveys[type];
        for (const pendingKey of ['currentPending', 'chatPending']) {
            const pending = surveyData[pendingKey];
            if (pending && pending.replyTime <= now && !window.GameQuiet?.holds(pending.roleId)) {
                const answers = pending.answers || pending.questions.map(q => {
                    const opts = q.options.filter(o => o.trim() !== '');
                    return opts[Math.floor(Math.random() * opts.length)];
                });
                pending.answers = answers;
                pending.status = 'replied';
                pending.answeredAt = now;
                pending.viewed = false;

                surveyData.history.unshift(pending);
                if (surveyData.history.length > 5) surveyData.history.length = 5;
                surveyData[pendingKey] = null;

                if (pendingKey !== 'chatPending' || !_qaIsInSurveyChat(pending)) {
                    pops.push({
                        type: `survey-${type}-reply`,
                        recordId: pending.id,
                        title: '问卷结果出炉',
                        sub: `${_qaResponder(pending)}回答了你发出的 ${pending.questions.length} 道题`
                    });
                }
                changed = true;
            }
        }
    });

    const ev = qaData.persona.evaluation;
    if (ev.pendingUpdateAt && ev.pendingUpdateAt <= now && !window.GameQuiet?.holds(ev.roleId)) {
        _qaGeneratePersonaEval();
        ev.pendingUpdateAt = null;
        pops.push({ type: 'persona-update', title: '梦角写好了对你的印象', sub: 'Ta 重新看了看你，有了新的想法~' });
        changed = true;
    }

    if (changed) {
        saveQaData();
        _qaUpdateBadges();
        if (typeof playSound === 'function') playSound('message');
        pops.forEach(p => showQaPopup(p));
    }
    return changed;
}

// ─────────── 弹窗 ───────────
function showQaPopup({ type, title, sub, recordId }) {
    if (window.DailyGreetingPriority?.locked) {
        window.DailyGreetingPriority.after(() => showQaPopup({ type, title, sub, recordId }));
        return;
    }
    const existing = document.getElementById('qa-popup');
    if (existing) existing.remove();

    const popup = document.createElement('div');
    popup.id = 'qa-popup';
    popup.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:var(--secondary-bg);border:1px solid var(--border-color);border-radius:20px;padding:18px 20px;z-index:8000;max-width:320px;width:88%;box-shadow:0 8px 32px rgba(0,0,0,0.18);display:flex;flex-direction:column;gap:12px;animation:slideUpNotif 0.4s cubic-bezier(0.22,1,0.36,1);';
    popup.innerHTML = `
        <style>@keyframes slideUpNotif{from{opacity:0;transform:translateX(-50%) translateY(24px) scale(0.9)}60%{transform:translateX(-50%) translateY(-4px) scale(1.02)}to{opacity:1;transform:translateX(-50%) translateY(0) scale(1)}}</style>
        <div style="display:flex;align-items:center;gap:10px;">
            <i class="fas fa-comment-dots qa-theme-icon" aria-hidden="true"></i>
            <div>
                <div style="font-size:14px;font-weight:700;color:var(--text-primary);">${_qaEsc(title)}</div>
                <div style="font-size:11px;color:var(--text-secondary);margin-top:2px;opacity:0.8;">${_qaEsc(sub)}</div>
            </div>
        </div>
        <div style="display:flex;gap:8px;">
            <button onclick="document.getElementById('qa-popup').remove();" style="flex:1;padding:8px 0;border-radius:12px;border:1px solid var(--border-color);background:var(--primary-bg);color:var(--text-secondary);font-size:13px;cursor:pointer;">稍后查看</button>
            <button type="button" data-qa-open style="flex:2;padding:8px 0;border-radius:12px;border:none;background:var(--accent-color);color:#fff;font-size:13px;font-weight:600;cursor:pointer;">立即查看 →</button>
        </div>`;
    document.body.appendChild(popup);
    popup.querySelector('[data-qa-open]').onclick = () => {
        popup.remove();
        window._qaOpenAndRoute(type, recordId);
    };
    setTimeout(() => { if (popup.parentNode) popup.remove(); }, 8000);
}

// ─────────── 主界面 ───────────
function _qaRenderHome() {
    if (!qaData) return;
    const content = document.getElementById('qa-modal-content');
    if (!content) return;
    const personaReady = qaData.persona?.completed === true;

    content.innerHTML = `
        <div class="modal-title"><i class="fas fa-comments"></i><span>Q & A</span></div>
        <div class="qa-home-grid">
            <div class="qa-home-card" data-target="my-question">
                <div class="qa-home-card-icon"><i class="far fa-comment-dots" aria-hidden="true"></i></div>
                <div class="qa-home-card-body">
                    <div class="qa-home-card-title">我的问题</div>
                    <div class="qa-home-card-sub">你来问梦角</div>
                </div>
                <div class="qa-home-card-badge" id="qa-badge-mine"></div>
            </div>
            <div class="qa-home-card" data-target="yes-no">
                <div class="qa-home-card-icon"><i class="far fa-check-circle" aria-hidden="true"></i></div>
                <div class="qa-home-card-body">
                    <div class="qa-home-card-title">YES or NO</div>
                    <div class="qa-home-card-sub">你来问，Ta只能回答是/否</div>
                </div>
                <div class="qa-home-card-badge" id="qa-badge-yn"></div>
            </div>
            <!-- 调查问卷入口 -->
            <div class="qa-home-card" data-target="survey-slow">
                <div class="qa-home-card-icon"><i class="far fa-list-alt" aria-hidden="true"></i></div>
                <div class="qa-home-card-body">
                    <div class="qa-home-card-title">调查问卷</div>
                    <div class="qa-home-card-sub">1-10题 · 每题2分钟</div>
                </div>
                <div class="qa-home-card-badge" id="qa-badge-survey-slow"></div>
            </div>
            <div class="qa-home-card" data-target="survey-fast">
                <div class="qa-home-card-icon"><i class="fas fa-bolt" aria-hidden="true"></i></div>
                <div class="qa-home-card-body">
                    <div class="qa-home-card-title">快问快答</div>
                    <div class="qa-home-card-sub">1-10题 · 每题30秒</div>
                </div>
                <div class="qa-home-card-badge" id="qa-badge-survey-fast"></div>
            </div>
            <div class="qa-home-card" data-target="couple-tasks" role="button" tabindex="0">
                <div class="qa-home-card-icon"><i class="far fa-heart" aria-hidden="true"></i></div>
                <div class="qa-home-card-body"><div class="qa-home-card-title">恋爱打卡</div></div>
            </div>
            <div class="qa-home-card" data-target="couple-daily" role="button" tabindex="0">
                <div class="qa-home-card-icon"><i class="far fa-comment-dots" aria-hidden="true"></i></div>
                <div class="qa-home-card-body"><div class="qa-home-card-title">每日问答</div></div>
            </div>
            <div class="qa-home-card ${personaReady ? '' : 'qa-home-card-locked'}" data-target="persona">
                <div class="qa-home-card-icon"><i class="far fa-id-card" aria-hidden="true"></i></div>
                <div class="qa-home-card-body">
                    <div class="qa-home-card-title">人设卡</div>
                    <div class="qa-home-card-sub">${personaReady ? '关于我的一切' : '先回答几个问题吧'}</div>
                </div>
                <div class="qa-home-card-badge" id="qa-badge-persona"></div>
            </div>
        </div>
        <div class="modal-buttons">
            <button class="modal-btn modal-btn-secondary" id="qa-home-close">关闭</button>
        </div>
    `;

    content.querySelector('#qa-home-close').onclick = () => {
        if (typeof hideModal === 'function') hideModal(document.getElementById('qa-modal'));
    };
    content.querySelectorAll('.qa-home-card').forEach(card => {
        if (card.dataset.target.startsWith("couple-")) {
            card.onclick = () => window.CoupleActivities?.open(card.dataset.target === "couple-tasks" ? "tasks" : "answer", card);
            card.onkeydown = event => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                card.click();
            };
        } else {
        card.onclick = () => _qaRouteTo(card.dataset.target);
        }
    });
    if (window.QALive) window.QALive.attachHome(content);
    _qaUpdateBadges();
}

function _qaUpdateBadges() {
    if (!qaData) return;

    const his = qaData.hisQuestions;
    const hisBadge = document.getElementById('qa-badge-his');
    if (hisBadge) {
        if (his.currentQuestion) hisBadge.innerHTML = '<span class="qa-badge-dot"></span>';
        else if (his.pendingQuestion || his.pendingResponse) hisBadge.innerHTML = '<span class="qa-badge-spin"></span>';
        else hisBadge.innerHTML = '';
    }

    const mine = qaData.myQuestions;
    const mineBadge = document.getElementById('qa-badge-mine');
    if (mineBadge) {
        if (mine.pending.length) mineBadge.innerHTML = '<span class="qa-badge-spin"></span>';
        else mineBadge.innerHTML = '';
    }

    const yn = qaData.yesNo;
    const ynBadge = document.getElementById('qa-badge-yn');
    if (ynBadge) {
        const hasPending = yn.history.some(b => b.status === 'pending');
        const hasNew = yn.history.some(b => b.status === 'replied' && !b.viewed);
        if (hasNew) ynBadge.innerHTML = '<span class="qa-badge-dot"></span>';
        else if (hasPending) ynBadge.innerHTML = '<span class="qa-badge-spin"></span>';
        else ynBadge.innerHTML = '';
    }

    // 调查问卷红点
    ['slow', 'fast'].forEach(type => {
        const el = document.getElementById(`qa-badge-survey-${type}`);
        if (!el) return;
        const sData = qaData.surveys[type];
        const hasDot = sData.history.some(h => !h.viewed);
        const hasSpin = !!sData.currentPending;
        if (hasDot) el.innerHTML = '<span class="qa-badge-dot"></span>';
        else if (hasSpin) el.innerHTML = '<span class="qa-badge-spin"></span>';
        else el.innerHTML = '';
    });
}

// ─────────── 路由 ───────────
function _qaRouteTo(target) {
    if (!qaData) {
        if (typeof showNotification === 'function') showNotification('数据加载中…', 'warning');
        return;
    }
    if (target === 'his-question' && !qaData.persona.completed) {
        if (typeof showNotification === 'function') showNotification('先回答几个基础问题，让梦角更了解你 ✦', 'info');
        _qaRenderPersonaQuestionnaire();
        return;
    }
    if (target === 'persona') {
        if (qaData.persona.completed) _qaRenderPersonaDisplay();
        else _qaRenderPersonaQuestionnaire();
        return;
    }
    if (target === 'his-question') _qaRenderHisView();
    else if (target === 'my-question') _qaRenderMineView();
    else if (target === 'yes-no') _qaRenderYnView();
    else if (target === 'survey-slow') _qaRenderSurveyHistory('slow');
    else if (target === 'survey-fast') _qaRenderSurveyHistory('fast');
}

// ─────────── 他的问题 ───────────
function _qaRenderHisView() {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const his = qaData.hisQuestions;

    let stateHtml = '';
    if (his.currentQuestion) {
        stateHtml = `
            <div class="qa-state-card qa-state-active">
                <div class="qa-state-label"><i class="far fa-comment-dots" aria-hidden="true"></i> 梦角问你</div>
                <div class="qa-question-text">${_qaEsc(his.currentQuestion.question)}</div>
            </div>
            <textarea class="qa-answer-input" id="qa-his-answer" placeholder="写下你的回答..." rows="3"></textarea>
            <button class="modal-btn modal-btn-primary" id="qa-his-submit" style="width:100%;margin-top:10px;">发送回答</button>`;
    } else if (his.pendingResponse) {
        stateHtml = `
            <div class="qa-state-card qa-state-waiting">
                <div class="qa-state-label">等 Ta 回应</div>
                <div class="qa-dot-spinner"><span></span><span></span><span></span></div>
                <div class="qa-wait-hint">Ta 正在想怎么回复你…</div>
            </div>`;
    } else if (his.pendingQuestion) {
        stateHtml = `
            <div class="qa-state-card qa-state-waiting">
                <div class="qa-state-label">等 Ta 来问</div>
                <div class="qa-dot-spinner"><span></span><span></span><span></span></div>
                <div class="qa-wait-hint">Ta 正在想一个问题问你…</div>
            </div>`;
    } else {
        const canUrge = _qaCanUrgeHis();
        stateHtml = `
            <div class="qa-state-card">
                <div class="qa-state-label"><i class="far fa-comment-dots" aria-hidden="true"></i> 让 Ta 问你</div>
                <div class="qa-wait-hint" style="margin-top:6px;">让梦角来问你一个问题<br><span style="opacity:0.6;font-size:11px;">Ta 会在 15分钟~2小时后来问你</span></div>
            </div>
            <button class="modal-btn modal-btn-primary" id="qa-his-urge" style="width:100%;margin-top:10px;" ${canUrge ? '' : 'disabled'}>
                ${canUrge ? '催一题' : '本周已问完'}
            </button>`;
    }

    const historyHtml = his.history.length ? his.history.map((h, i) => `
        <div class="qa-history-item">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <div class="qa-history-q" style="flex:1;min-width:0;">${_qaEsc(h.question)}</div>
                ${_qaHistoryActionsHTML(i)}
            </div>
            <div class="qa-history-a" data-my-text-idx="${i}" data-prefix="我：">我：${_qaEsc(h.answer)}</div>
            ${_qaCardsBlock(h, i)}
        </div>
    `).join('') : '<div class="qa-empty">还没有记录</div>';

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>他的问题</span>
        </div>
        <div class="qa-subview-body">
            ${stateHtml}
            <div class="qa-history-title" style="display:flex;justify-content:space-between;align-items:center;">
                <span>历史记录（${his.history.length}）</span>
                <button class="qa-eval-edit-btn" id="qa-manage-lib" type="button" style="font-size:11px;">
                    📚 管理问题库 →
                </button>
            </div>
            ${historyHtml}
        </div>`;

    _qaBindBacks(content);
    _qaBindHistoryActions(content, his.history, _qaRenderHisView, 'answer');

    const urgeBtn = content.querySelector('#qa-his-urge');
    if (urgeBtn) urgeBtn.onclick = _qaUrgeHis;
    const submitBtn = content.querySelector('#qa-his-submit');
    if (submitBtn) submitBtn.onclick = _qaSubmitHisAnswer;
    const libBtn = content.querySelector('#qa-manage-lib');
    if (libBtn) libBtn.onclick = _qaOpenMyQuestionLibrary;
}

function _qaCanUrgeHis() {
    const his = qaData.hisQuestions;

    // 有进行中的状态就不能催
    if (his.currentQuestion || his.pendingQuestion || his.pendingResponse) return false;

    // ★★★ 新增：手动催题也走周配额 ★★★
    // 先确保周配额已初始化
    const now = Date.now();
    if (!his.weekStart || now - his.weekStart > QA_WEEK_MS) {
        his.weekStart = now;
        his.askedThisWeek = 0;
        his.weekQuota = 5 + Math.floor(Math.random() * 2); // 5 或 6
        saveQaData();
    }

    return his.askedThisWeek < his.weekQuota;
}

function _qaUrgeHis() {
    const his = qaData.hisQuestions;

    // ★★★ 新增：催之前再检查一次配额 ★★★
    if (!_qaCanUrgeHis()) {
        if (typeof showNotification === 'function') showNotification('本周提问次数已用完，下周再来吧~', 'warning');
        return;
    }

    const q = drawQuestion();
    if (!q) {
        if (typeof showNotification === 'function') showNotification('问题库空了，去管理问题库添加吧', 'warning');
        return;
    }
    const replyTime = Date.now() + (15 + Math.random() * 105) * 60 * 1000; // 15min ~ 2h
    his.pendingQuestion = { question: q, replyTime };

    // ★★★ 新增：手动催题也占用一次周配额 ★★★
    his.askedThisWeek++;

    // ★★★ 新增：刷新自动提问计时，避免刚催完又自动补位 ★★★
    his.lastAutoAskTime = Date.now();

    saveQaData();
    if (typeof showNotification === 'function') showNotification('已催，Ta 会在 15分钟~2小时内来问你', 'success');
    _qaRenderHisView();
}

function _qaSubmitHisAnswer() {
    const input = document.getElementById('qa-his-answer');
    if (!input || !qaData) return;
    const answer = input.value.trim();
    if (!answer) {
        if (typeof showNotification === 'function') showNotification('回答不能为空', 'warning');
        return;
    }
    const cq = qaData.hisQuestions.currentQuestion;
    if (!cq) return;

    const replyTime = Date.now() + (15 + Math.random() * 105) * 60 * 1000; // 15min ~ 2h
        qaData.hisQuestions.pendingResponse = { question: cq.question, answer, replyTime };
        qaData.hisQuestions.currentQuestion = null;
         // ★★★ 新增：回答后也刷新自动提问计时，避免 pendingResponse 结束后立刻补位 ★★★
        qaData.hisQuestions.lastAutoAskTime = Date.now();
    if (!qaData.hisQuestions.usedQuestionIds.includes(cq.question)) {
        qaData.hisQuestions.usedQuestionIds.push(cq.question);
    }
    saveQaData();
    if (typeof showNotification === 'function') showNotification('已发送，等 Ta 回应~', 'success');
    _qaRenderHisView();
}

// ─────────── 我的问题 ───────────
function _qaRenderMineView(editId = null) {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const mine = qaData.myQuestions;

    const roles = _qaRoles();
    const occupied = _qaMineOccupied();
    const full = roles.length > 0 && roles.every(role => occupied.has(role.id));
    const showComposer = roles.length !== 1 || !full;
    const waiting = mine.pending.map((item, index) => `
        <div class="qa-state-card qa-state-waiting">
            <div class="qa-state-label">等 ${_qaEsc(_qaResponder(item))} 回答</div>
            ${item.id === editId ? `
                <textarea aria-label="编辑问题" class="qa-answer-input" id="qa-mine-edit-input" rows="3">${_qaEsc(item.question)}</textarea>
                <div class="qa-inline-actions">
                    <button type="button" class="modal-btn modal-btn-secondary" data-mine-cancel>取消</button>
                    <button type="button" class="modal-btn modal-btn-primary" data-mine-save>保存</button>
                </div>` : `
                <div class="qa-question-text">${_qaEsc(item.question)}</div>
                <div class="qa-dot-spinner"><span></span><span></span><span></span></div>
                <button type="button" class="qa-eval-edit-btn" data-mine-edit="${index}">编辑</button>`}
        </div>`).join('');

    const historyHtml = mine.history.length ? mine.history.map((h, i) => `
        <div class="qa-history-item" data-mine-history-item>
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <div class="qa-history-q" style="flex:1;min-width:0;">${_qaEsc(h.question)}</div>
            </div>
            <div class="qa-answer-meta">${_qaEsc(_qaResponder(h))}回答</div>
            ${_qaCardsBlock(h, i)}
            <div class="qa-inline-actions">
                <button type="button" class="qa-eval-edit-btn" data-mine-edit-history="${i}">编辑回答</button>
                <button type="button" class="qa-eval-edit-btn qa-delete-record" data-mine-delete="${i}">删除</button>
            </div>
        </div>
    `).join('') : '<div class="qa-empty">还没有记录</div>';

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>我的问题</span>
        </div>
        <div class="qa-subview-body" id="qa-mine-view">
            ${waiting}
            ${showComposer ? `
                <textarea class="qa-answer-input" id="qa-mine-input" aria-label="新问题" placeholder="写下你想问的..." rows="3">${_qaEsc(qaMineDraft)}</textarea>
                <button class="modal-btn modal-btn-primary qa-full-button" id="qa-mine-submit" ${full || !roles.length ? 'disabled' : ''}>发出</button>
                ${full ? `<p class="qa-answer-meta">${roles.length === 2 ? '两位梦角都在回答中' : '所有梦角都在回答中'}</p>` : ''}` : ''}
            <div class="qa-history-title">已回答（${mine.history.length}）</div>
            ${historyHtml}
        </div>`;

    _qaBindBacks(content);
    const input = content.querySelector('#qa-mine-input');
    if (input) {
        input.oninput = () => { qaMineDraft = input.value; };
        content.querySelector('#qa-mine-submit').onclick = _qaSubmitMineQuestion;
    }
    content.querySelectorAll('[data-mine-edit]').forEach(button => {
        button.onclick = () => _qaRenderMineView(mine.pending[Number(button.dataset.mineEdit)]?.id);
    });
    const editor = content.querySelector('#qa-mine-edit-input');
    if (editor) {
        editor.focus();
        content.querySelector('[data-mine-cancel]').onclick = () => _qaRenderMineView();
        content.querySelector('[data-mine-save]').onclick = () => {
            const question = editor.value.trim();
            if (!question) { showNotification('问题不能为空', 'warning'); return; }
            checkAllQaStatus();
            const pending = mine.pending.find(item => item.id === editId);
            if (pending) {
                pending.question = question;
                saveQaData();
            } else {
                qaMineDraft = question;
                showNotification('Ta 已回答原题，改好的问题已留在草稿里。', 'info');
            }
            _qaRenderMineView();
        };
    }
    content.querySelectorAll('[data-mine-edit-history], [data-mine-delete]').forEach(button => {
        button.onclick = () => {
            if (button.hasAttribute('data-mine-edit-history')) {
                const record = mine.history[Number(button.dataset.mineEditHistory)];
                const item = button.closest('[data-mine-history-item]');
                if (record && item) _qaEditMineHistory(item, record);
            } else if (confirm('删除这条记录？')) {
                mine.history.splice(Number(button.dataset.mineDelete), 1);
                saveQaData();
                _qaRenderMineView();
            }
        };
    });
}

function _qaEditMineHistory(item, record) {
    item.innerHTML = `
        <label>问题<textarea class="qa-answer-input" name="question" rows="3">${_qaEsc(record.question)}</textarea></label>
        <label>回答<textarea class="qa-answer-input" name="answer" rows="4">${_qaEsc(_qaCardsText(record))}</textarea></label>
        <div class="qa-inline-actions">
            <button type="button" class="modal-btn modal-btn-secondary" data-mine-history-cancel>取消</button>
            <button type="button" class="modal-btn modal-btn-primary" data-mine-history-save>保存</button>
        </div>`;
    const question = item.querySelector('[name="question"]');
    const answer = item.querySelector('[name="answer"]');
    answer.focus();
    item.querySelector('[data-mine-history-cancel]').onclick = () => _qaRenderMineView();
    item.querySelector('[data-mine-history-save]').onclick = () => {
        if (!question.value.trim()) { showNotification('问题不能为空', 'warning'); return; }
        record.question = question.value.trim();
        record.cardsText = answer.value;
        saveQaData();
        _qaRenderMineView();
    };
}

async function _qaSubmitMineQuestion() {
    const input = document.getElementById('qa-mine-input');
    if (!input || !qaData) return;
    const q = input.value.trim();
    if (!q) {
        if (typeof showNotification === 'function') showNotification('问题不能为空', 'warning');
        return;
    }
    const role = await _qaChooseRole('这次你选择谁来回答？', _qaMineOccupied());
    if (!role || !input.isConnected || _qaMineOccupied().has(role.id)) return;
    const askedAt = Date.now();
    const replyTime = askedAt + (15 + Math.random() * 105) * 60 * 1000;
    qaData.myQuestions.pending.push({
        id: 'mq_' + askedAt + '_' + role.id, roleId: role.id, roleName: role.name,
        question: q, askedAt, replyTime
    });
    qaMineDraft = '';
    saveQaData();
    if (typeof showNotification === 'function') showNotification('已发出，等 Ta 回答~', 'success');
    _qaRenderMineView();
    window._qaUpdateEntryBadge?.();
}

// ─────────── 人设卡 ───────────
function _qaRenderPersonaQuestionnaire() {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const p = qaData.persona;
    const isEdit = p.completed === true;

    const formHtml = QA_PERSONA_QUESTIONS.map(q => {
        const val = p.answers[q.id] || '';
        return `
            <div class="qa-persona-q">
                <div class="qa-persona-q-label">${_qaEsc(q.q)}</div>
                <textarea class="qa-answer-input" data-qid="${q.id}" placeholder="${_qaEsc(q.ph)}" rows="2">${_qaEsc(val)}</textarea>
            </div>`;
    }).join('');

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>人设卡 · ${isEdit ? '修改回答' : '初次填写'}</span>
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;opacity:0.8;">
            认真回答这 8 个问题，让梦角更了解你 ✦
        </div>
        <div class="qa-persona-form" style="display:flex;flex-direction:column;gap:14px;">
            ${formHtml}
        </div>
        <button class="modal-btn modal-btn-primary" id="qa-persona-submit" style="width:100%;margin-top:16px;">
            ${isEdit ? '保存修改' : '提交'}
        </button>`;

    _qaBindBacks(content);
    content.querySelector('#qa-persona-submit').onclick = _qaSubmitPersonaQuestionnaire;
}

function _qaSubmitPersonaQuestionnaire() {
    if (!qaData) return;
    const inputs = document.querySelectorAll('#qa-modal-content textarea[data-qid]');
    const answers = {};
    let filled = 0;
    inputs.forEach(el => {
        const v = el.value.trim();
        answers[el.dataset.qid] = v;
        if (v) filled++;
    });
    if (filled === 0) {
        if (typeof showNotification === 'function') showNotification('至少回答一个问题吧~', 'warning');
        return;
    }

    const wasCompleted = qaData.persona.completed;
    qaData.persona.answers = answers;
    qaData.persona.completed = true;
    qaData.persona.evaluation.lastModifiedAt = Date.now();

    if (wasCompleted) {
        const delayMs = (30 + Math.random() * 150) * 60 * 1000;
        qaData.persona.evaluation.pendingUpdateAt = Date.now() + delayMs;
        if (typeof showNotification === 'function') showNotification('已保存，Ta 会在 30分钟-3小时内更新对你的印象 ✦', 'success');
    } else {
        _qaGeneratePersonaEval();
        if (typeof showNotification === 'function') showNotification('已提交，梦角写下了对你的印象 ✦', 'success');
    }
    saveQaData();
    _qaRenderPersonaDisplay();
}

function _qaRenderPersonaDisplay() {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const p = qaData.persona;
    const ev = p.evaluation;

    const answersHtml = QA_PERSONA_QUESTIONS.map(q => {
        const val = p.answers[q.id] || '（未回答）';
        return `
            <div class="qa-history-item">
                <div class="qa-history-q">${_qaEsc(q.q)}</div>
                <div class="qa-history-a">${_qaEsc(val)}</div>
            </div>`;
    }).join('');

    let evalText = ev.text || '';
    if (!evalText && ev.cards && ev.cards.length) {
        evalText = ev.cards.join(QA_CARD_SEP);
        ev.text = evalText;
    }
    const evalHtml = evalText
        ? `<div class="qa-persona-eval-text">${_qaEsc(evalText)}</div>`
        : '<div class="qa-empty">梦角还在写…</div>';

    const pending = ev.pendingUpdateAt && ev.pendingUpdateAt > Date.now();
    const pendingHint = pending
        ? `<div style="font-size:11px;color:var(--text-secondary);opacity:0.7;margin-top:8px;"><span class="qa-badge-spin" style="vertical-align:-2px;margin-right:4px;"></span>梦角正在更新对你的印象…</div>`
        : '';

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>人设卡</span>
        </div>
        <div style="display:flex;justify-content:flex-end;margin-bottom:10px;">
            <button class="modal-btn modal-btn-secondary" id="qa-persona-edit" style="font-size:12px;padding:6px 14px;">
                <i class="fas fa-pen"></i> 修改回答
            </button>
        </div>
        <div class="qa-history-title">关于我的一切</div>
        <div class="qa-subview-body" style="margin-bottom:18px;">${answersHtml}</div>
        <div class="qa-history-title" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Ta 眼中的我</span>
            <button class="qa-eval-edit-btn" id="qa-eval-edit" type="button"><i class="fas fa-pen" style="font-size:10px;margin-right:3px;"></i>编辑</button>
        </div>
        <div id="qa-eval-wrap" style="margin-top:4px;">${evalHtml}</div>
        ${pendingHint}
    `;

    _qaBindBacks(content);
    content.querySelector('#qa-persona-edit').onclick = () => _qaRenderPersonaQuestionnaire();
    content.querySelector('#qa-eval-edit').onclick = _qaEditPersonaEval;
}

function _qaEditPersonaEval() {
    const wrap = document.getElementById('qa-eval-wrap');
    if (!wrap || !qaData) return;
    const ev = qaData.persona.evaluation;
    const cur = ev.text || (ev.cards || []).join(QA_CARD_SEP);

    wrap.innerHTML = `
        <textarea class="qa-answer-input" id="qa-eval-input" rows="6" style="width:100%;box-sizing:border-box;line-height:1.9;">${_qaEsc(cur)}</textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button class="modal-btn modal-btn-secondary" id="qa-eval-cancel" style="font-size:12px;padding:6px 14px;">取消</button>
            <button class="modal-btn modal-btn-primary" id="qa-eval-save" style="font-size:12px;padding:6px 14px;">保存</button>
        </div>
    `;

    document.getElementById('qa-eval-cancel').onclick = () => _qaRenderPersonaDisplay();
    document.getElementById('qa-eval-save').onclick = () => {
        const v = document.getElementById('qa-eval-input').value.trim();
        qaData.persona.evaluation.text = v;
        saveQaData();
        if (typeof showNotification === 'function') showNotification('✓ 已保存', 'success');
        _qaRenderPersonaDisplay();
    };
}

// ─────────── 问一句 ───────────
function _qaRenderYnView() {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const yn = qaData.yesNo;

    const pendingBatch = yn.history.find(b => b.status === 'pending');
    if (pendingBatch) { _qaRenderYnWaiting(pendingBatch); return; }
    const newBatch = yn.history.find(b => b.status === 'replied' && !b.viewed);
    if (newBatch) { _qaRenderYnResult(newBatch); return; }
    _qaRenderYnInput();
}

function _qaRenderYnInput() {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const yn = qaData.yesNo;

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>YES or NO</span>
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;opacity:0.8;">
            写下 1-10 道是非题，梦角会在 2-5 分钟内回答 ✦
        </div>
        <div id="qa-yn-inputs"></div>
        <button class="modal-btn modal-btn-secondary" id="qa-yn-add" style="width:100%;margin-top:6px;">
            <i class="fas fa-plus"></i> 添加一道
        </button>
        <button class="modal-btn modal-btn-primary" id="qa-yn-submit" style="width:100%;margin-top:10px;">发出</button>
        <div class="qa-history-title">历史记录（${yn.history.filter(b => b.status === 'replied').length}）</div>
        <div id="qa-yn-history"></div>
    `;

    _qaBindBacks(content);

    const inputWrap = content.querySelector('#qa-yn-inputs');
    let items = [''];

    function renderInputs() {
        inputWrap.innerHTML = items.map((v, i) => `
            <div class="qa-yn-input-row">
                <div class="qa-yn-num">${i + 1}</div>
                <input type="text" class="qa-answer-input" data-idx="${i}" value="${_qaEsc(v)}" placeholder="例如：是不是很晚睡觉？" style="flex:1;padding:10px 12px;">
                ${items.length > 1 ? `<button class="qa-yn-remove" type="button" data-remove="${i}"><i class="fas fa-times"></i></button>` : ''}
            </div>
        `).join('');
        inputWrap.querySelectorAll('input').forEach(inp => {
            inp.oninput = e => { items[parseInt(e.target.dataset.idx)] = e.target.value; };
        });
        inputWrap.querySelectorAll('[data-remove]').forEach(btn => {
            btn.onclick = () => { items.splice(parseInt(btn.dataset.remove), 1); renderInputs(); };
        });
    }
    renderInputs();

    content.querySelector('#qa-yn-add').onclick = () => {
        if (items.length >= 10) {
            if (typeof showNotification === 'function') showNotification('最多 10 道', 'warning');
            return;
        }
        items.push('');
        renderInputs();
        setTimeout(() => {
            const last = inputWrap.querySelectorAll('input')[items.length - 1];
            if (last) last.focus();
        }, 60);
    };

    content.querySelector('#qa-yn-submit').onclick = () => {
        const questions = items.map(s => s.trim()).filter(Boolean);
        if (!questions.length) {
            if (typeof showNotification === 'function') showNotification('至少写一道题', 'warning');
            return;
        }
        _qaSubmitYesNo(questions);
    };

    const historyWrap = content.querySelector('#qa-yn-history');
    const replied = [];
    yn.history.forEach((b, idx) => {
        if (b.status === 'replied') replied.push({ batch: b, realIdx: idx });
    });

    if (!replied.length) {
        historyWrap.innerHTML = '<div class="qa-empty">还没有记录</div>';
    } else {
        historyWrap.innerHTML = replied.map(({ batch, realIdx }) => `
            <div class="qa-history-item" style="margin-bottom:10px;">
                <div class="qa-record-head">
                    <span><span style="color:var(--accent-color);">${_qaEsc(_qaResponder(batch))}回答</span> <span class="qa-answer-meta">${_qaResponseDate(batch)}</span></span>
                    <button class="qa-eval-edit-btn qa-yn-del" type="button" data-idx="${realIdx}" aria-label="删除这组记录" style="font-size:11px;padding:2px 8px;color:#ef4444;">
                        <i class="fas fa-trash" style="font-size:9px;"></i>
                    </button>
                </div>
                ${_qaYnAnswers(batch)}
            </div>
        `).join('');

        historyWrap.querySelectorAll('.qa-yn-del').forEach(btn => {
            btn.onclick = () => {
                const i = parseInt(btn.dataset.idx);
                if (!confirm('删除这条记录？')) return;
                qaData.yesNo.history.splice(i, 1);
                saveQaData();
                if (typeof showNotification === 'function') showNotification('已删除', 'success');
                _qaRenderYnInput();
            };
        });
    }
}

function _qaResponseDate(record) {
    const date = new Date(record.answeredAt || record.submittedAt || record.askedAt);
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString('zh-CN') : '';
}

function _qaYnAnswers(batch, result = false) {
    const rows = batch.questions.map((question, index) => {
        const answer = _qaEsc(batch.answers?.[index] || '—');
        if (result) return `<div class="qa-yn-result-item show">
            <div class="qa-yn-result-q">${_qaEsc(question)}</div>
            <div class="qa-record-head">
                <span class="qa-answer-meta">${_qaEsc(_qaResponder(batch))}回答</span>
                <span class="qa-yn-result-a">${answer}</span>
            </div></div>`;
        return `<div class="qa-yn-history-row"><span class="qa-q">${_qaEsc(question)}</span><span class="qa-a">${answer}</span></div>`;
    });
    return rows.slice(0, 2).join('') + (rows.length > 2
        ? `<details class="qa-more-answers"><summary>显示更多 · 还有 ${rows.length - 2} 题</summary>${rows.slice(2).join('')}</details>`
        : '');
}

async function _qaSubmitYesNo(questions) {
    const submit = document.getElementById('qa-yn-submit');
    const role = await _qaChooseRole('这次你选择谁来回答？');
    if (!role || !submit?.isConnected || qaData.yesNo.history.some(batch => batch.status === 'pending')) return;
    const replyTime = Date.now() + (2 + Math.random() * 3) * 60 * 1000;
    qaData.yesNo.history.unshift({
        id: 'yn_' + Date.now(), questions, answers: null, roleId: role.id, roleName: role.name,
        submittedAt: Date.now(), replyTime, status: 'pending', viewed: false
    });
    if (qaData.yesNo.history.length > 25) qaData.yesNo.history.length = 25;
    saveQaData();
    if (typeof showNotification === 'function') showNotification('已发出，等 Ta 回应~', 'success');
    _qaRenderYnView();
}

function _qaRenderYnWaiting(batch) {
    const content = document.getElementById('qa-modal-content');
    if (!content) return;
    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>YES or NO</span>
        </div>
        <div class="qa-state-card qa-state-waiting">
            <div class="qa-state-label">等 ${_qaEsc(_qaResponder(batch))} 回应</div>
            <div class="qa-dot-spinner"><span></span><span></span><span></span></div>
            <div class="qa-wait-hint">已发出 ${batch.questions.length} 道题<br>Ta 会在 2-5 分钟内回答</div>
        </div>
    `;
    _qaBindBacks(content);
}

function _qaRenderYnResult(batch) {
    const content = document.getElementById('qa-modal-content');
    if (!content) return;

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>YES or NO · 回应</span>
        </div>
        <div id="qa-yn-result-list" style="display:flex;flex-direction:column;gap:10px;"></div>
        <button class="modal-btn modal-btn-secondary" id="qa-yn-done" style="width:100%;margin-top:16px;">知道了</button>
    `;
    _qaBindBacks(content);

    const list = content.querySelector('#qa-yn-result-list');
    list.innerHTML = _qaYnAnswers(batch, true);

    content.querySelector('#qa-yn-done').onclick = () => {
        batch.viewed = true;
        saveQaData();
        _qaRenderYnInput();
    };
}

// ─────────── 编辑辅助 ───────────
function _qaShowEditPicker(anchorBtn, onPick) {
    const old = document.getElementById('qa-edit-picker');
    if (old) old.remove();

    const rect = anchorBtn.getBoundingClientRect();
    const picker = document.createElement('div');
    picker.id = 'qa-edit-picker';
    picker.style.cssText = `
        position:fixed;
        top:${Math.min(rect.bottom + 4, window.innerHeight - 100)}px;
        right:${Math.max(window.innerWidth - rect.right, 8)}px;
        background:var(--secondary-bg);
        border:1px solid var(--border-color);
        border-radius:10px;
        box-shadow:0 6px 24px rgba(0,0,0,0.22);
        padding:4px;
        z-index:99999;
        min-width:130px;
    `;
    picker.innerHTML = `
        <button class="qa-picker-item" data-pick="my" style="width:100%;padding:8px 12px;border:none;background:transparent;text-align:left;font-size:13px;color:var(--text-primary);cursor:pointer;border-radius:7px;font-family:var(--font-family);display:flex;align-items:center;gap:8px;">
            <i class="fas fa-user" style="font-size:11px;color:var(--accent-color);width:14px;"></i>我的话
        </button>
        <button class="qa-picker-item" data-pick="cards" style="width:100%;padding:8px 12px;border:none;background:transparent;text-align:left;font-size:13px;color:var(--text-primary);cursor:pointer;border-radius:7px;font-family:var(--font-family);display:flex;align-items:center;gap:8px;">
            <i class="fas fa-heart" style="font-size:11px;color:var(--accent-color);width:14px;"></i>梦角的话
        </button>
    `;
    document.body.appendChild(picker);

    picker.querySelectorAll('.qa-picker-item').forEach(item => {
        item.onclick = (e) => {
            e.stopPropagation();
            picker.remove();
            onPick(item.dataset.pick);
        };
    });

    setTimeout(() => {
        const closeHandler = (e) => {
            if (!picker.contains(e.target) && e.target !== anchorBtn) {
                picker.remove();
                document.removeEventListener('click', closeHandler);
            }
        };
        document.addEventListener('click', closeHandler);
    }, 30);
}

function _qaEditMyText(content, list, i, field, afterSave) {
    const h = list[i];
    const cur = h[field] || '';
    const el = content.querySelector(`[data-my-text-idx="${i}"]`);
    if (!el) return;
    const prefix = el.dataset.prefix || '';

    el.innerHTML = `
        ${prefix}
        <textarea class="qa-answer-input" rows="3" style="width:100%;box-sizing:border-box;line-height:1.7;font-size:13px;margin-top:4px;">${_qaEsc(cur)}</textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px;">
            <button class="modal-btn modal-btn-secondary qa-my-cancel" style="font-size:12px;padding:6px 14px;">取消</button>
            <button class="modal-btn modal-btn-primary qa-my-save" style="font-size:12px;padding:6px 14px;">保存</button>
        </div>
    `;
    const ta = el.querySelector('textarea');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    el.querySelector('.qa-my-cancel').onclick = () => afterSave();
    el.querySelector('.qa-my-save').onclick = () => {
        list[i][field] = ta.value;
        saveQaData();
        if (typeof showNotification === 'function') showNotification('✓ 已保存', 'success');
        afterSave();
    };
}

function _qaEditCards(content, list, i, afterSave) {
    const h = list[i];
    const cur = _qaCardsText(h);
    const block = content.querySelector(`.qa-cards-block[data-idx="${i}"]`);
    if (!block) return;

    block.innerHTML = `
        <textarea class="qa-answer-input" rows="4" style="width:100%;box-sizing:border-box;line-height:1.9;font-size:13px;">${_qaEsc(cur)}</textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button class="modal-btn modal-btn-secondary qa-cards-cancel" style="font-size:12px;padding:6px 14px;">取消</button>
            <button class="modal-btn modal-btn-primary qa-cards-save" style="font-size:12px;padding:6px 14px;">保存</button>
        </div>
    `;
    const ta = block.querySelector('textarea');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    block.querySelector('.qa-cards-cancel').onclick = () => afterSave();
    block.querySelector('.qa-cards-save').onclick = () => {
        list[i].cardsText = ta.value;
        saveQaData();
        if (typeof showNotification === 'function') showNotification('✓ 已保存', 'success');
        afterSave();
    };
}

function _qaBindHistoryActions(content, list, afterSave, myField) {
    content.querySelectorAll('.qa-edit-toggle').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const i = parseInt(btn.dataset.idx);
            if (!list[i]) return;
            _qaShowEditPicker(btn, (pick) => {
                if (pick === 'my') _qaEditMyText(content, list, i, myField, afterSave);
                else _qaEditCards(content, list, i, afterSave);
            });
        };
    });

    content.querySelectorAll('.qa-del-toggle').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const i = parseInt(btn.dataset.idx);
            if (!list[i]) return;
            if (!confirm('删除这条记录？')) return;
            list.splice(i, 1);
            saveQaData();
            if (typeof showNotification === 'function') showNotification('已删除', 'success');
            afterSave();
        };
    });
}

function _qaOpenMyQuestionLibrary() {
    if (!window.QALive) return;
    hideModal(document.getElementById('qa-modal'));
    window.QALive.open('custom');
}

// ─────────── 入口 ───────────
async function openQaModal(entry) {
    const modal = document.getElementById('qa-modal');
    if (!modal) { console.error('❌ qa-modal 不存在'); return; }

    modal.classList.remove('qa-opened-from-notice');
    const conversations = window.XavierConversations;
    qaOriginChat = (entry === 'chat-fast' || window.HomeShell?.isChat())
        ? conversations?.openConversationId() || conversations?.primaryId()
        : null;
    if (typeof showModal === 'function') showModal(modal);
    else modal.style.display = 'flex';

    try { if (!qaData) await loadQaData(); } catch (e) { console.error('❌ loadQaData:', e); qaData = _qaDefaultData(); }
    try { checkAllQaStatus(); } catch (e) { console.error('❌ checkAllQaStatus:', e); }
    try { if (entry === 'chat-fast') _qaRenderSurveyCreate('fast', true); else _qaRenderHome(); } catch (e) { console.error('❌ _qaRenderHome:', e); }
}

window._qaOpenAndRoute = async function(type, recordId) {
    const map = {
        'his-ask': 'his-question', 'his-reply': 'his-question',
        'mine-reply': 'my-question', 'yn-reply': 'yes-no',
        'persona-update': 'persona',
        'survey-slow-reply': 'survey-slow',
        'survey-fast-reply': 'survey-fast'
    };
    const target = map[type];
    await openQaModal();
    if (type === 'survey-slow-reply' || type === 'survey-fast-reply') {
        document.getElementById('qa-modal')?.classList.add('qa-opened-from-notice');
        const surveyType = type === 'survey-slow-reply' ? 'slow' : 'fast';
        const history = qaData.surveys[surveyType].history;
        const survey = recordId ? history.find(item => item.id === recordId) : history[0];
        if (survey) { _qaRenderSurveyDetail(surveyType, survey); return; }
    }
    if (type === 'yn-reply' && recordId) {
        document.getElementById('qa-modal')?.classList.add('qa-opened-from-notice');
        const record = qaData.yesNo.history.find(item => item.id === recordId && item.status === 'replied');
        if (record) { _qaRenderYnResult(record); return; }
    }
    if (target) _qaRouteTo(target);
};

// ═══════════════════════════════════════════════════════════════════
//  调查问卷模块（慢回答 / 快问快答）
// ═══════════════════════════════════════════════════════════════════

// ─────────── 发卷视图 ───────────
const QA_CHAT_SURVEY_STEP = 5_000;

function _qaRenderSurveyCreate(type, fromChat = false) {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const isSlow = type === 'slow';
    const pendingKey = fromChat ? 'chatPending' : 'currentPending';
    const maxQ = 10; // 🔥 统一改成10题
    const timePerQ = isSlow ? 2 : 0.5; // 分钟

    let draft = {
        questions: [{ q: '', options: ['', ''] }]
    };

    function render() {
        const titleText = isSlow ? '调查问卷' : '快问快答';
        const descText = fromChat ? '最多10题，每题用时5秒，交卷后显示答案' : isSlow ? '最多10题，每题等待2分钟' : '最多10题，每题等待30秒';

        content.innerHTML = `
            <div class="qa-subview-head">
                <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
                <span>${titleText} · 发卷</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-bottom:14px;opacity:0.8;">
                ${descText}<br>用户自定义题目与选项，Ta 会从中随机选择。
            </div>
            <div id="qa-survey-form" style="display:flex;flex-direction:column;gap:16px;"></div>
            <button class="modal-btn modal-btn-secondary" id="qa-survey-add-q" style="width:100%;margin-top:12px;">
                <i class="fas fa-plus"></i> 添加题目 (${draft.questions.length}/${maxQ})
            </button>
            <button class="modal-btn modal-btn-primary" id="qa-survey-submit" style="width:100%;margin-top:10px;">发出问卷</button>
        `;

        _qaBindBacks(content);
        if (fromChat) content.querySelector('.qa-back-btn').onclick = () => hideModal(document.getElementById('qa-modal'));
        const formWrap = content.querySelector('#qa-survey-form');

        formWrap.innerHTML = draft.questions.map((q, qi) => `
            <div class="qa-survey-block" data-qi="${qi}" style="background:var(--primary-bg);border:1px solid var(--border-color);border-radius:14px;padding:14px;position:relative;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <span style="font-size:13px;font-weight:600;color:var(--accent-color);">第 ${qi + 1} 题</span>
                    ${draft.questions.length > 1 ? `<button class="qa-survey-del-q" data-qi="${qi}" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:12px;"><i class="fas fa-trash"></i></button>` : ''}
                </div>
                <input type="text" class="qa-answer-input qa-survey-q-input" data-qi="${qi}" value="${_qaEsc(q.q)}" placeholder="输入题目，例如：你是谁？" style="width:100%;padding:10px 12px;margin-bottom:10px;">
                <div style="font-size:11px;color:var(--text-secondary);margin-bottom:6px;">选项（最多6个，至少2个）</div>
                <div class="qa-survey-options" style="display:flex;flex-direction:column;gap:6px;">
                    ${q.options.map((opt, oi) => `
                        <div style="display:flex;align-items:center;gap:8px;">
                            <input type="text" class="qa-answer-input qa-survey-opt-input" data-qi="${qi}" data-oi="${oi}" value="${_qaEsc(opt)}" placeholder="选项 ${oi + 1}" style="flex:1;padding:8px 10px;font-size:13px;">
                            ${q.options.length > 2 ? `<button class="qa-survey-del-opt" data-qi="${qi}" data-oi="${oi}" style="background:none;border:none;color:var(--text-secondary);cursor:pointer;padding:4px;"><i class="fas fa-times"></i></button>` : ''}
                        </div>
                    `).join('')}
                </div>
                ${q.options.length < 6 ? `<button class="qa-survey-add-opt" data-qi="${qi}" style="background:none;border:none;color:var(--accent-color);cursor:pointer;font-size:12px;margin-top:8px;padding:0;"><i class="fas fa-plus"></i> 添加选项</button>` : ''}
            </div>
        `).join('');

        formWrap.querySelectorAll('.qa-survey-q-input').forEach(inp => {
            inp.oninput = e => { draft.questions[parseInt(e.target.dataset.qi)].q = e.target.value; };
        });
        formWrap.querySelectorAll('.qa-survey-opt-input').forEach(inp => {
            inp.oninput = e => {
                const qi = parseInt(e.target.dataset.qi);
                const oi = parseInt(e.target.dataset.oi);
                draft.questions[qi].options[oi] = e.target.value;
            };
        });

        formWrap.querySelectorAll('.qa-survey-del-q').forEach(btn => {
            btn.onclick = () => {
                if (draft.questions.length <= 1) return;
                draft.questions.splice(parseInt(btn.dataset.qi), 1);
                render();
            };
        });

        formWrap.querySelectorAll('.qa-survey-del-opt').forEach(btn => {
            btn.onclick = () => {
                const qi = parseInt(btn.dataset.qi);
                const oi = parseInt(btn.dataset.oi);
                if (draft.questions[qi].options.length <= 2) return;
                draft.questions[qi].options.splice(oi, 1);
                render();
            };
        });

        formWrap.querySelectorAll('.qa-survey-add-opt').forEach(btn => {
            btn.onclick = () => {
                const qi = parseInt(btn.dataset.qi);
                if (draft.questions[qi].options.length >= 6) return;
                draft.questions[qi].options.push('');
                render();
            };
        });

        content.querySelector('#qa-survey-add-q').onclick = () => {
            if (draft.questions.length >= maxQ) {
                if (typeof showNotification === 'function') showNotification(`最多 ${maxQ} 道题`, 'warning');
                return;
            }
            draft.questions.push({ q: '', options: ['', ''] });
            render();
        };

        content.querySelector('#qa-survey-submit').onclick = async event => {
            const submit = event.currentTarget;
            if (qaData.surveys[type][pendingKey]) {
                if (typeof showNotification === 'function') showNotification('当前还有一份问卷等待回答，请先等 Ta 交卷', 'warning');
                return;
            }
            const questions = [];
            for (let i = 0; i < draft.questions.length; i++) {
                const q = draft.questions[i];
                if (!q.q.trim()) {
                    if (typeof showNotification === 'function') showNotification(`第 ${i + 1} 题题干不能为空`, 'warning');
                    return;
                }
                const validOpts = [...new Set(q.options.map(option => option.trim()).filter(Boolean))];
                if (validOpts.length < 2) {
                    if (typeof showNotification === 'function') showNotification(`第 ${i + 1} 题至少需要 2 个有效选项`, 'warning');
                    return;
                }
                questions.push({ q: q.q.trim(), options: validOpts });
            }

            const chatId = fromChat ? qaOriginChat : null;
            const role = await _qaChooseRole('这次你选择谁来回答？');
            if (!role || !submit.isConnected || qaData.surveys[type][pendingKey]) return;
            const delay = questions.length * (fromChat ? QA_CHAT_SURVEY_STEP : timePerQ * 60 * 1000);
            const replyTime = Date.now() + delay;
            const newSurvey = {
                id: 'sv_' + type + (fromChat ? '_chat_' : '_') + Date.now(),
                type,
                title: titleText + ' · ' + questions.length + '题',
                roleId: role.id, roleName: role.name,
                questions,
                answers: null,
                status: 'pending',
                submittedAt: Date.now(),
                replyTime,
                viewed: false
            };

            qaData.surveys[type][pendingKey] = newSurvey;
            if (fromChat) {
                submit.disabled = true;
                newSurvey.chatId = chatId;
                newSurvey.revealStep = QA_CHAT_SURVEY_STEP;
                newSurvey.answers = questions.map(q => q.options[Math.floor(Math.random() * q.options.length)]);
                try {
                    await saveQaData();
                    const conversations = window.XavierConversations;
                    if (!chatId || !await conversations?.addSurveyResult(chatId, {...newSurvey})) {
                        throw new Error('找不到原聊天');
                    }
                } catch (error) {
                    if (qaData.surveys[type][pendingKey] === newSurvey) qaData.surveys[type][pendingKey] = null;
                    saveQaData().catch(console.warn);
                    submit.disabled = false;
                    console.warn('[聊天发卷]', error);
                    if (typeof showNotification === 'function') showNotification('暂时无法确认发卷，请先查看聊天记录。', 'warning');
                    return;
                }
                if (submit.isConnected) hideModal(document.getElementById('qa-modal'));
            } else {
                saveQaData();
                if (typeof showNotification === 'function') showNotification(`已发出，Ta 将在 ${draft.questions.length * timePerQ} 分钟后交卷`, 'success');
                _qaRenderSurveyHistory(type);
            }

            setTimeout(() => {
                if (typeof checkAllQaStatus === 'function') checkAllQaStatus();
                const hasSurveyHistory = content.querySelector(`[data-survey-history="${type}"]`);
                if (hasSurveyHistory) {
                    _qaRenderSurveyHistory(type);
                }
            }, fromChat ? delay : delay + 1000);
        };
    }

    render();
}

// ─────────── 历史列表 ───────────
function _qaRenderSurveyHistory(type) {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const isSlow = type === 'slow';
    const sData = qaData.surveys[type];
    const titleText = isSlow ? '调查问卷' : '快问快答';

    let listHtml = '';

    // 等待中提示
    for (const p of [sData.currentPending, sData.chatPending].filter(Boolean)) {
        listHtml += `
            <div style="background:rgba(var(--accent-color-rgb),0.08);border:1px dashed rgba(var(--accent-color-rgb),0.4);border-radius:14px;padding:14px;margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <div style="font-size:13px;font-weight:600;color:var(--accent-color);">等 ${_qaEsc(_qaResponder(p))} 交卷</div>
                    <div class="qa-dot-spinner" style="transform:scale(0.7);"><span></span><span></span><span></span></div>
                </div>
                <div style="font-size:12px;color:var(--text-secondary);margin-top:6px;">
                    ${p.questions.length} 道题 · 预计 ${p === sData.chatPending ? Math.ceil((p.replyTime - p.submittedAt) / 1000) + ' 秒' : p.questions.length * (isSlow ? 2 : 0.5) + ' 分钟'}后交卷
                </div>
            </div>
        `;
    }

    // 历史记录
    if (sData.history.length) {
        listHtml += sData.history.map((h, idx) => {
            const q1 = h.questions[0]?.q || '';
            const q2 = h.questions[1]?.q || '';
            const hasDot = !h.viewed;
            return `
                <div class="qa-survey-history-item" data-idx="${idx}" style="background:var(--primary-bg);border:1px solid var(--border-color);border-radius:14px;padding:14px;margin-bottom:10px;cursor:pointer;position:relative;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                        <span style="font-size:12px;font-weight:600;color:var(--text-primary);">${_qaEsc(_qaResponder(h))} · ${h.questions.length} 题</span>
                        <span style="font-size:11px;color:var(--text-secondary);">${_qaResponseDate(h)}</span>
                    </div>
                    <div style="font-size:12px;color:var(--text-secondary);line-height:1.6;">
                        1. ${_qaEsc(q1.length > 15 ? q1.slice(0, 15) + '...' : q1)}<br>
                        ${q2 ? `2. ${_qaEsc(q2.length > 15 ? q2.slice(0, 15) + '...' : q2)}` : ''}
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;">
                        <span style="font-size:11px;font-weight:600;color:#2ecc71;background:rgba(46,204,113,0.1);padding:3px 10px;border-radius:10px;">✓ 已交卷</span>
                        <div class="qa-inline-actions">
                            <button type="button" class="qa-eval-edit-btn" data-survey-view>${h.questions.length} 题 · 查看详情${hasDot ? ' · 未读' : ''}</button>
                            <button type="button" class="qa-eval-edit-btn qa-delete-record" data-survey-delete>删除</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    } else if (!sData.currentPending && !sData.chatPending) {
        listHtml = `<div class="qa-empty" style="padding:40px 0;">还没有问卷记录<br><span style="font-size:11px;opacity:0.6;">点击下方按钮发起第一份问卷</span></div>`;
    }

    content.innerHTML = `
        <div class="qa-subview-head">
            <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
            <span>${titleText} · 历史记录</span>
        </div>
        <div data-survey-history="${type}" style="margin-bottom:14px;">
            ${listHtml}
        </div>
        <button class="modal-btn modal-btn-primary" id="qa-survey-new" style="width:100%;">
            <i class="fas fa-plus"></i> 发起新问卷
        </button>
    `;

    _qaBindBacks(content);

    content.querySelectorAll('.qa-survey-history-item').forEach(el => {
        el.onclick = event => {
            const idx = parseInt(el.dataset.idx);
            if (event.target.closest('[data-survey-delete]')) {
                if (!confirm('删除这份问卷记录？')) return;
                sData.history.splice(idx, 1);
                saveQaData();
                _qaUpdateBadges();
                window._qaUpdateEntryBadge?.();
                _qaRenderSurveyHistory(type);
                return;
            }
            const survey = sData.history[idx];
            if (survey) _qaRenderSurveyDetail(type, survey);
        };
    });

    content.querySelector('#qa-survey-new').onclick = () => {
        if (sData.currentPending) {
            if (typeof showNotification === 'function') showNotification('当前还有一份问卷等待回答，请先等 Ta 交卷', 'warning');
            return;
        }
        _qaRenderSurveyCreate(type);
    };
}

function _qaSurveyQuestions(survey, start, end, showAnswers = true) {
    return survey.questions.slice(start, end).map((question, i) => {
        const index = start + i;
        const selected = showAnswers ? question.options.indexOf(survey.answers?.[index]) : -1;
        const options = `<div class="qa-survey-options">${question.options.map((option, position) =>
            `<span class="qa-survey-opt-bubble${position === selected ? ' selected' : ''}">${_qaEsc(option)}
            ${position === selected ? '<span class="qa-visually-hidden">（已选）</span>' : ''}</span>`).join('')}</div>`;
        return `<div class="qa-survey-detail-q" data-gidx="${index}">
            <div class="qa-survey-question">${index + 1}. ${_qaEsc(question.q)}</div>
            ${options}
        </div>`;
    }).join('');
}

async function _qaShareSurvey(survey, button) {
    if (!Array.isArray(survey.answers) || button.disabled) return;
    const conversations = window.XavierConversations;
    if (!conversations) return;
    button.disabled = true;
    try {
        const picked = qaOriginChat ? null : await _qaChooseRole('发到哪个梦角的聊天？');
        const chatId = qaOriginChat || picked?.id;
        if (!chatId || !button.isConnected) return;
        const snapshot = {
            type: survey.type,
            roleId: survey.roleId,
            roleName: _qaResponder(survey),
            submittedAt: survey.submittedAt,
            answeredAt: survey.answeredAt,
            questions: survey.questions.map(item => ({ q: item.q, options: [...item.options] })),
            answers: [...survey.answers]
        };
        if (!await conversations.addSurveyResult(chatId, snapshot)) {
            showNotification('找不到这条会话，问卷没有发出。', 'warning');
            return;
        }
        hideModal(document.getElementById('qa-modal'));
        conversations.openById(chatId);
    } catch (error) {
        console.warn('[问卷转发]', error);
        showNotification('暂时无法确认保存，请先查看聊天记录。', 'warning');
    } finally {
        button.disabled = false;
    }
}

function _qaSharedSurveyDoneAt(survey) {
    return Number.isFinite(survey.revealStep) && survey.revealStep > 0 && Number.isFinite(survey.submittedAt)
        ? survey.submittedAt + survey.questions.length * survey.revealStep : 0;
}

function _qaRenderWhenSurveyDone(container, survey, limit, animateDetails = false) {
    const doneAt = _qaSharedSurveyDoneAt(survey);
    function render() {
        const done = Date.now() >= doneAt;
        if (done && animateDetails && doneAt && survey.questions.length > 1) {
            container.innerHTML = _qaSurveyQuestions(survey, 0, 1) + _qaSurveyQuestions(survey, 1, limit, false);
            const rows = container.querySelectorAll('.qa-survey-detail-q');
            function revealNext(index) {
                setTimeout(() => {
                    if (!container.isConnected) return;
                    rows[index].outerHTML = _qaSurveyQuestions(survey, index, index + 1);
                    if (index + 1 < rows.length) revealNext(index + 1);
                }, 350);
            }
            revealNext(1);
        } else {
            container.innerHTML = _qaSurveyQuestions(survey, 0, limit, done);
        }
        if (!done) setTimeout(() => {
            if (!container.isConnected) return;
            render();
            checkAllQaStatus();
        }, Math.max(0, doneAt - Date.now()));
    }
    render();
}

function _qaOpenSharedSurvey(survey, trigger) {
    if (document.getElementById('qa-shared-survey-dialog')) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'qa-shared-survey-dialog';
    if (_qaSharedSurveyDoneAt(survey) && survey.id) dialog.dataset.qaChatSurveyId = survey.id;
    dialog.className = 'qa-dialog qa-share-dialog';
    dialog.setAttribute('aria-labelledby', 'qa-share-title');
    dialog.innerHTML = `<header>
        <h2 id="qa-share-title">${_qaEsc(_qaResponder(survey))}的回答</h2>
        <p class="qa-answer-meta">${_qaResponseDate(survey)} · 共 ${survey.questions.length} 题</p>
        </header><div class="qa-share-dialog-body"></div>
        <footer><button type="button" class="modal-btn modal-btn-primary qa-full-button" autofocus>关闭</button></footer>`;
    _qaRenderWhenSurveyDone(dialog.querySelector('.qa-share-dialog-body'), survey, undefined, true);
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
        dialog.remove();
        if (trigger.isConnected) trigger.focus({ preventScroll: true });
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
}

window.renderQaSurveyMessage = function(message) {
    const survey = message.qaSurvey;
    if (message.type !== 'qa-survey-share' || !survey?.questions?.length) return null;
    const card = document.createElement('article');
    card.className = 'qa-shared-card';
    if (_qaSharedSurveyDoneAt(survey) && survey.id) card.dataset.qaChatSurveyId = survey.id;
    card.innerHTML = `<header>
        <div>${_qaEsc(_qaResponder(survey))}的回答</div>
        <p class="qa-answer-meta">${_qaResponseDate(survey)} · 共 ${survey.questions.length} 题</p>
        </header>
        <div data-qa-first-question></div>
        ${survey.questions.length > 1 ? '<button type="button" class="qa-shared-more">查看更多 <i class="fas fa-chevron-right" aria-hidden="true"></i></button>' : ''}`;
    _qaRenderWhenSurveyDone(card.querySelector('[data-qa-first-question]'), survey, 1);
    const more = card.querySelector('.qa-shared-more');
    if (more) more.onclick = event => {
        event.stopPropagation();
        _qaOpenSharedSurvey(survey, more);
    };
    return card;
};

// ─────────── 问卷详情页 ───────────
function _qaRenderSurveyDetail(type, survey) {
    const content = document.getElementById('qa-modal-content');
    if (!content || !qaData) return;
    const isFirstView = !survey.viewed;

    survey.viewed = true;
    saveQaData();
    _qaUpdateBadges();
    if (typeof window._qaUpdateEntryBadge === 'function') window._qaUpdateEntryBadge();

    const PAGE_SIZE = 5;
    let currentPage = 0;
    const totalPages = Math.ceil(survey.questions.length / PAGE_SIZE);

    // 找到真正的滚动容器（#qa-modal-content 本身有 overflow-y:auto）
    function getScrollContainer() {
        return content.scrollHeight > content.clientHeight ? content : content.parentElement;
    }

    // 用原生平滑滚动，性能最好
    function scrollToItem(el) {
        const container = getScrollContainer();
        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const relativeTop = elRect.top - containerRect.top + container.scrollTop;
        const targetTop = Math.max(0, relativeTop - container.clientHeight / 2 + el.clientHeight / 2);
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }

    function renderPage() {
        const start = currentPage * PAGE_SIZE;
        const end = Math.min(start + PAGE_SIZE, survey.questions.length);
        const qHtml = _qaSurveyQuestions(survey, start, end);

        content.innerHTML = `
            <div class="qa-subview-head">
                <button class="qa-back-btn" type="button"><i class="fas fa-arrow-left"></i></button>
                <span>${_qaEsc(_qaResponder(survey))} · ${survey.questions.length} 题</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);text-align:center;margin-bottom:24px;opacity:0.7;">
                ${new Date(survey.submittedAt).toLocaleString()} · 共 ${survey.questions.length} 题
            </div>
            <div id="qa-survey-detail-body" style="display:flex;flex-direction:column;padding-bottom:20px;">
                ${qHtml}
            </div>

            <!-- 🔥 修改后的底部区域：抵消弹窗原有的内边距，紧贴底部 -->
            <div style="margin: 0 -20px -20px; padding: 12px 20px 0; border-top: 1px solid var(--border-color);">
                ${totalPages > 1 ? `
                    <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-bottom:12px;">
                        <button class="modal-btn modal-btn-secondary" id="qa-page-prev" ${currentPage === 0 ? 'disabled' : ''} style="padding:6px 16px;font-size:12px;">上一页</button>
                        <span style="font-size:12px;color:var(--text-secondary);">${currentPage + 1} / ${totalPages}</span>
                        <button class="modal-btn modal-btn-secondary" id="qa-page-next" ${currentPage === totalPages - 1 ? 'disabled' : ''} style="padding:6px 16px;font-size:12px;">下一页</button>
                    </div>
                ` : ''}
                <button type="button" class="modal-btn modal-btn-secondary qa-full-button" id="qa-survey-share">发到聊天</button>
                <button type="button" class="modal-btn modal-btn-primary qa-full-button" id="qa-survey-back-list">返回列表</button>
            </div>
        `;

        content.querySelector('.qa-back-btn').onclick = () => _qaRenderSurveyHistory(type);
        content.querySelector('#qa-survey-back-list').onclick = () => _qaRenderSurveyHistory(type);
        const share = content.querySelector('#qa-survey-share');
        share.disabled = !Array.isArray(survey.answers);
        share.onclick = event => _qaShareSurvey(survey, event.currentTarget);

        if (totalPages > 1) {
            const prevBtn = content.querySelector('#qa-page-prev');
            const nextBtn = content.querySelector('#qa-page-next');
            if (prevBtn) prevBtn.onclick = () => { currentPage--; renderPage(); };
            if (nextBtn) nextBtn.onclick = () => { currentPage++; renderPage(); };
        }

        // 首次查看：逐条显示 + 滑动
        if (isFirstView && survey.answers) {
            const container = getScrollContainer();
            // 复位到顶部
            container.scrollTo({ top: 0, behavior: 'auto' });

            const items = content.querySelectorAll('.qa-survey-detail-q');
            items.forEach((el, i) => {
                el.style.cssText = 'opacity:0;transform:translateY(16px);transition:opacity .5s ease,transform .5s ease;';
                setTimeout(() => {
                    if (!el.isConnected) return;
                    el.style.opacity = '1';
                    el.style.transform = 'translateY(0)';
                    // 稍等一下让入场动画开始，再触发滚动
                    setTimeout(() => scrollToItem(el), 60);
                }, 400 + i * 900);
            });
        } else {
            content.querySelectorAll('.qa-survey-detail-q').forEach(el => {
                el.style.opacity = '1';
                el.style.transform = 'translateY(0)';
            });
        }
    }

    renderPage();
}
// 导出
window.openQaModal         = openQaModal;
window.loadQaData          = loadQaData;
window.saveQaData          = saveQaData;
window.drawReplyCards      = drawReplyCards;
window.drawQuestion        = drawQuestion;
window.checkAllQaStatus    = checkAllQaStatus;
window.showQaPopup         = showQaPopup;
window._qaRouteTo          = _qaRouteTo;
window._qaRenderHome       = _qaRenderHome;
window._qaUpdateBadges     = _qaUpdateBadges;
window._qaRenderYnView     = _qaRenderYnView;
window._qaOpenMyQuestionLibrary = _qaOpenMyQuestionLibrary;
window._qaRenderPersonaView = function() {
    if (!qaData) return;
    if (qaData.persona.completed) _qaRenderPersonaDisplay();
    else _qaRenderPersonaQuestionnaire();
};
window._qaRenderSurveyHistory = _qaRenderSurveyHistory;

// ─────────── 预加载 & 后台检测器 ───────────
setTimeout(() => {
    if (!qaData && typeof loadQaData === 'function') {
        loadQaData().catch(e => console.warn('qaData 预加载失败', e));
    }
}, 1500);

(function() {
    let _qaBgTimer = null;
    let _qaBgBusy = false;
    let _qaBgStarted = false;

    async function _qaBackgroundCheck() {
        if (_qaBgBusy) return;
        _qaBgBusy = true;
        try {
            if (!qaData) {
                if (typeof loadQaData === 'function') {
                    await loadQaData();
                }
            }
            if (qaData && typeof checkAllQaStatus === 'function') {
                checkAllQaStatus();
            }
            _qaUpdateEntryBadge();
        } catch (e) {
            console.warn('Q&A 后台检查失败:', e);
        } finally {
            _qaBgBusy = false;
        }
    }

    function _qaUpdateEntryBadge() {
        const entry = document.getElementById('qa-function');
        if (!entry || !qaData) return;

        const his = qaData.hisQuestions || {};
        const mine = qaData.myQuestions || {};
        const yn = qaData.yesNo || {};
        const sv = qaData.surveys || {};

        const hasDot =
            !!his.currentQuestion ||
            (yn.history || []).some(b => b.status === 'replied' && !b.viewed) ||
            (sv.slow?.history || []).some(h => !h.viewed) ||
            (sv.fast?.history || []).some(h => !h.viewed);

        const hasSpin =
            !!his.pendingQuestion ||
            !!his.pendingResponse ||
            !!mine.pending?.length ||
            (yn.history || []).some(b => b.status === 'pending') ||
            !!sv.slow?.currentPending ||
            !!sv.fast?.currentPending || !!sv.fast?.chatPending;

        let spin = entry.querySelector('.qa-entry-spin');

        if (hasSpin && !hasDot) {
            if (!spin) {
                spin = document.createElement('span');
                spin.className = 'qa-entry-spin';
                spin.style.cssText = 'position:absolute;top:8px;right:12px;width:12px;height:12px;border-radius:50%;border:2px solid rgba(var(--accent-color-rgb),0.25);border-top-color:var(--accent-color);animation:qaSpin 0.8s linear infinite;';
                entry.style.position = 'relative';
                entry.appendChild(spin);
            }
            spin.style.display = 'block';
        } else if (spin) {
            spin.style.display = 'none';
        }
    }

    function _qaStart() {
        if (_qaBgStarted) return;
        _qaBgStarted = true;
        setTimeout(_qaBackgroundCheck, 3000);
        _qaBgTimer = setInterval(_qaBackgroundCheck, 60000);
        console.log('✅ Q&A 后台检测器已启动');
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            _qaBackgroundCheck();
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', _qaStart);
    } else {
        setTimeout(_qaStart, 3000);
    }

    window._qaBackgroundCheck = _qaBackgroundCheck;
    window._qaUpdateEntryBadge = _qaUpdateEntryBadge;
})();

console.log('✅ Q&A 模块已加载（含调查问卷）');
