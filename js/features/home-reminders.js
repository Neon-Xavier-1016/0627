(function () {
    'use strict';

    const defaults = {urgent: ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'],
        daily: ['09:00', '14:00', '20:00']};
    const views = {today: '今天', planned: '计划', all: '全部', urgent: '紧急',
        completed: '完成', shopping: '采购', daily: '每日提醒', cart: '今日采购'};
    const icons = {today: 'calendar-day', planned: 'calendar-days', all: 'layer-group',
        urgent: 'bell', completed: 'circle-check', shopping: 'basket-shopping',
        daily: 'list-check', cart: 'cart-shopping'};
    const icon = name => '<i class="fas fa-' + name + '" aria-hidden="true"></i>';
    const symbol = name => '<span class="hr-symbol hr-symbol-' + name + '" aria-hidden="true"></span>';
    const dateKey = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')].join('-');
    const dateAt = (day, time = '12:00') => new Date(day + 'T' + time);
    const dayNumber = day => Date.parse(day + 'T00:00:00Z') / 86400000;
    const daysBetween = (a, b) => dayNumber(a) - dayNumber(b);
    const format = new Intl.DateTimeFormat('zh-CN', {year: 'numeric', month: 'long', day: 'numeric', weekday: 'short'});
    const dateLabel = day => day ? format.format(dateAt(day)) : '未定日期';
    const commentClock = new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
    function commentTime(timestamp, completedDay) {
        if (!Number.isFinite(timestamp) || !timestamp) return '<span class="hr-comment-time">时间未记录</span>';
        const date = new Date(timestamp);
        const label = (dateKey(date) === completedDay ? '' : dateLabel(dateKey(date)) + ' ') + commentClock.format(date);
        return `<time class="hr-comment-time" datetime="${date.toISOString()}">${html(label)}</time>`;
    }
    const todayKey = () => dateKey(new Date());
    const makeId = () => globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
    const empty = () => ({items: [], done: [], checkins: [], delivery: {}, times: defaults});
    const html = text => String(text ?? '').replace(/[&<>"']/g, ch =>
        ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[ch]);
    const action = (label, name, value = '', extra = '') =>
        '<button type="button" data-reminder-action="' + name + '" data-value="' + html(value) + '" ' + extra + '>' + html(label) + '</button>';
    const weekDays = ['一', '二', '三', '四', '五', '六', '日'];
    const everyDay = [1, 2, 3, 4, 5, 6, 0];
    const activeDaily = (item, day) => item.kind === 'daily' && (!item.phoneDay || item.date === day) &&
        (item.weekdays || everyDay).includes(dateAt(day).getDay()) && (!item.ended || day < item.ended);
    const doneOn = (state, item, day) => state.done.some(done => done.id === item.id &&
        (item.kind === 'daily' ? done.forDay === day : true));
    const pendingDaily = (state, day) => state.items.filter(item => activeDaily(item, day) && !doneOn(state, item, day));

    function streak(state, today) {
        let count = 0, last;
        for (const day of [...new Set(state.checkins)].filter(day => day <= today).sort()) {
            count = last && daysBetween(day, last) <= 3 ? count + 1 : 1;
            last = day;
        }
        const missed = last ? Math.max(0, daysBetween(today, last) - 1) : 0;
        return {count: missed >= 3 ? 0 : count, faded: missed > 0 && missed < 3, done: last === today};
    }

    function drawComments(profile, completedAt) {
        const roles = window.XavierConversations?.profiles?.() || [];
        const authors = roles.length ? roles : [{id: '', name: profile.partnerName || '梦角'}];
        return authors.flatMap(role => {
            if (authors.length > 1 && Math.random() < 0.5) return [];
            const cards = drawSceneReplyCards(2 + Math.floor(Math.random() * 3));
            const text = cards.map(card => card.replace(/\s+/g, ' ').trim()).filter(Boolean).join('  ');
            const showAt = completedAt + (1 + Math.floor(Math.random() * 59)) * 60000;
            return text ? [{roleId: role.id, name: role.name, text, showAt}] : [];
        });
    }

    function record(state, ids, today, profile, undo = false, phoneMode = false) {
        const actual = todayKey();
        for (const id of ids) {
            const item = state.items.find(item => item.id === id);
            if (!item) continue;
            delete item.autoCompleteAt;
            if (item.kind === 'shopping') {
                item.bought = !undo;
                continue;
            }
            if (undo) {
                state.done = state.done.filter(done => done.id !== id ||
                    (item.kind === 'daily' && done.forDay !== today));
            } else if (!doneOn(state, item, today)) {
                const completion = {id, date: actual, forDay: today, kind: item.kind};
                if (!phoneMode && item.kind !== 'daily') {
                    completion.comments = drawComments(profile, Date.now());
                }
                state.done.push(completion);
            }
            if (item.kind === 'daily' && today === actual) {
                const remaining = pendingDaily(state, today);
                if (!remaining.length && !state.checkins.includes(today)) state.checkins.push(today);
                if (undo && remaining.length) state.checkins = state.checkins.filter(day => day !== today);
            }
        }
    }

    function timedItems(state, kind, today, time) {
        const due = dateAt(today, time).getTime();
        return state.items.filter(item => {
            if (doneOn(state, item, today) || item.created > due) return false;
            if (kind === 'daily') return activeDaily(item, today);
            if (kind === 'urgent') return item.kind === 'urgent' && (!item.date || item.date === today) &&
                (!item.time || item.time <= time);
            return item.kind === 'once' && item.date === today && item.time === time;
        });
    }

    function nextDelivery(state, now, visible, canShow) {
        const today = dateKey(now);
        const day = state.delivery[today] ||= {};
        for (const kind of ['urgent', 'daily', 'once']) {
            const entry = day[kind] ||= {used: [], missed: []};
            if (kind !== 'once' && entry.shown >= defaults[kind].length) continue;
            let times = kind === 'once'
                ? [...new Set(state.items.filter(item => item.kind === 'once' && item.date === today && item.time)
                    .map(item => item.time))].sort()
                : (state.times[kind] || defaults[kind]);
            if (kind === 'urgent') {
                times = [...new Set(times.concat(state.items.filter(item => item.kind === 'urgent' && item.time &&
                    (!item.date || item.date === today)).map(item => item.time)))].sort();
            }
            const ready = [];
            for (const time of times) {
                if (entry.used.includes(time)) continue;
                const ago = now - dateAt(today, time);
                if (ago < 0) continue;
                const items = timedItems(state, kind, today, time);
                if (!items.length) {
                    entry.used.push(time);
                } else if (!visible || (ago >= 90000 && !entry.waiting?.includes(time))) {
                    entry.used.push(time);
                    entry.missed.push(...items.map(item => item.id));
                    entry.missedCount = (entry.missedCount || 0) + 1;
                } else if (visible && canShow) {
                    ready.push({time, items});
                } else {
                    entry.waiting ||= [];
                    if (!entry.waiting.includes(time)) entry.waiting.push(time);
                }
            }
            if (!visible || !canShow) continue;
            const missedCount = entry.missedCount || 0;
            const pending = new Set([...ready.flatMap(due => due.items.map(item => item.id)),
                ...(ready.length || missedCount >= (kind === 'once' ? 1 : 2) ? entry.missed : [])]);
            const items = state.items.filter(item => pending.has(item.id) && !doneOn(state, item, today) &&
                item.kind === kind && (!item.ended || item.ended > today));
            if (!ready.length && missedCount < (kind === 'once' ? 1 : 2)) continue;
            entry.used.push(...ready.map(due => due.time));
            entry.missed = [];
            entry.missedCount = 0;
            if (items.length) {
                entry.shown = (entry.shown || 0) + 1;
                return {kind, items};
            }
        }
        return null;
    }

    const phoneShopping = [
        ["胡萝卜", "白菜", "青菜", "上海青", "油麦菜", "菠菜", "生菜", "西兰花", "花菜", "土豆", "红薯", "山药", "莲藕", "冬瓜", "南瓜", "黄瓜", "西红柿", "茄子", "青椒", "红椒", "豆角", "四季豆", "豆芽", "芹菜", "韭菜", "洋葱", "大蒜", "生姜", "大葱", "香菜", "茼蒿", "木耳", "香菇", "金针菇", "杏鲍菇", "平菇", "玉米"],
        ["豆腐", "嫩豆腐", "老豆腐", "豆干", "豆皮", "千张", "腐竹", "油豆腐", "豆腐泡", "豆浆"],
        ["五花肉", "瘦肉", "排骨", "牛肉", "羊肉", "鸡肉", "鸭肉", "鸡腿", "鸡翅", "鸡蛋", "鸭蛋", "鹌鹑蛋", "培根", "火腿肠", "香肠"],
        ["鲫鱼", "鲈鱼", "草鱼", "虾", "螃蟹", "鱿鱼", "带鱼", "花甲", "扇贝"],
        ["苹果", "香蕉", "橙子", "橘子", "梨", "葡萄", "西瓜", "哈密瓜", "草莓", "蓝莓", "芒果", "火龙果", "猕猴桃", "柚子", "桃子", "李子"],
        ["大米", "面粉", "面条", "挂面", "小米", "糯米", "燕麦", "食用油", "生抽", "老抽", "醋", "盐", "白糖", "鸡精", "味精", "蚝油", "料酒", "豆瓣酱", "辣椒酱", "花椒", "八角", "干辣椒", "枸杞", "红枣", "海带", "紫菜", "粉丝", "粉条", "花生", "芝麻"],
        ["牛奶", "酸奶", "奶酪", "面包", "饼干", "薯片", "巧克力", "坚果", "糖果", "辣条", "泡面", "速冻饺子", "速冻包子", "汤圆", "冰淇淋"],
        ["沐浴露", "洗发水", "护发素", "牙膏", "牙刷", "洗手液", "香皂", "洗衣液", "洗衣凝珠", "柔顺剂", "洗洁精", "垃圾袋", "卫生纸", "抽纸", "湿巾", "抹布", "钢丝球", "保鲜膜", "保鲜袋", "洗洁精", "拖把", "扫帚"],
        ["洗洁精", "厨房纸巾", "百洁布", "一次性手套", "拖鞋", "雨伞", "电池", "插座", "垃圾袋"],
        ["矿泉水", "饮料", "茶叶", "咖啡", "口罩", "创可贴", "棉签"]
    ];
    const phoneTasks = [
        "整理项目资料，分类归档",
        "核对工作数据，确认无误再提交",
        "跟进对接事项，记录待反馈内容",
        "清理电脑冗余文件，备份重要文档",
        "复盘近期工作，调整处理方式",
        "检查家电状态，异常及时检修",
        "清理冰箱过期食物",
        "整理衣柜，分出待洗衣物",
        "坚持规律运动，控制训练强度",
        "读完搁置的书，简单做笔记",
        "核查水电燃气账单，及时缴费",
        "打理绿植，修剪枯叶",
        "收纳闲置杂物，保持空间整洁",
        "拆分阶段工作目标，逐步推进",
        "检查随身证件、钥匙",
        "抽空和 {user} 打电话，聊聊日常琐事",
        "记得问问 {user} 今天过得怎么样",
        "留意 {user} 的作息，提醒别熬太晚",
        "存好 {user} 分享的照片，有空翻看",
        "提前规划下次见面的行程",
        "看到合适的小物件，想着留给 {user}",
        "记得回复 {user} 发来的消息，不要搁置太久",
        "留意当地天气，提醒 {user} 增减衣物",
        "把 {user} 说过的小事记下来，见面的时候提起",
        "准备好线上可以一起看的影片",
        "给 {user} 寄一份小礼物，不刻意隆重",
        "有空和 {user} 分享自己这边的生活片段",
        "记住 {user} 在意的事，尽量放在心上",
        "约定好固定的聊天时间，保持联系",
        "攒下想和 {user} 一起做的事，等见面完成"
    ];
    const phoneDaily = [
        "记录生活碎片",
        "复盘当日工作",
        "坚持规律锻炼",
        "整理待办事项",
        "阅读并做笔记",
        "打理居家环境",
        "留存重要文件",
        "梳理项目进度",
        "规划后续目标",
        "打理绿植",
        "记下 {user} 说过的小事",
        "留存 {user} 发来的照片",
        "留意 {user} 的情绪状态",
        "积攒见面想一起做的事",
        "记住 {user} 在意的细节"
    ];

    function randomFor(key) {
        let seed = 2166136261;
        for (const char of key) seed = Math.imul(seed ^ char.charCodeAt(0),16777619);
        return () => {
            seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }
    function sample(items,count,random) {
        const pool = items.slice();
        return Array.from({length:Math.min(count,pool.length)},() =>
            pool.splice(Math.floor(random() * pool.length),1)[0]);
    }
    function shiftedDate(day,offset) {
        const date = dateAt(day);
        date.setDate(date.getDate() + offset);
        return dateKey(date);
    }
    function generatePhone(state,today,scope,user,now) {
        for (let day = state.generatedThrough ? shiftedDate(state.generatedThrough,1) : today;
            day <= today; day = shiftedDate(day,1)) {
            const index = (dateAt(day).getDay() + 6) % 7;
            const monday = shiftedDate(day,-index);
            const week = randomFor(scope + monday);
            const days = [0,1,2,3,4,5,6];
            const shopping = sample(days,3 + Number(week() < .5),week);
            const reminders = sample(days,2 + Number(week() < .5),week);
            const random = randomFor(scope + day);
            const at = minute => dateAt(day,'08:00').getTime() + minute * 60000;
            const clocks = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
            if (shopping.includes(index)) {
                const produce = sample(phoneShopping[0],4,random);
                const protein = sample(phoneShopping[2],3,random);
                const extra = sample([...new Set(phoneShopping.flat())].filter(item =>
                    !produce.includes(item) && !protein.includes(item) &&
                    (!phoneShopping[7].includes(item) && !phoneShopping[8].includes(item) || random() < .15)),3,random);
                [...produce,...protein,...extra].forEach((title,i) => {
                    state.items.push({id:day + ':cart:' + i,kind:'shopping',title,date:day,created:at(0),note:''});
                });
            }
            if (reminders.includes(index)) {
                const ordinary = sample(phoneTasks,1 + Math.floor(random() * 4),random);
                const free = state.items.filter(item => item.kind === 'daily' && activeDaily(item,day)).length;
                const daily = sample(phoneDaily,Math.max(0,Math.min(5 - free,1 + Math.floor(random() * 3))),random);
                [...ordinary,...daily].forEach((template,i) => {
                    const isDaily = i >= ordinary.length;
                    const work = /工作|项目|核对|对接|提交|规划|训练|运动|锻炼/.test(template);
                    const due = at(20 + Math.floor(random() * (work ? 520 : 630)));
                    const urgent = !isDaily && random() < .03;
                    const complete = random() < .9 ? due + (5 + Math.floor(random() * 55)) * 60000 : null;
                    state.items.push({id:day + ':task:' + i,kind:isDaily ? 'daily' : urgent ? 'urgent' : 'once',
                        title:template.replaceAll('{user}',() => user),date:day,time:clocks.format(due),
                        created:at(0),note:'',phoneDay:isDaily,autoCompleteAt:complete});
                });
            }
            state.generatedThrough = day;
        }
        for (const item of state.items) {
            if (item.autoCompleteAt && item.autoCompleteAt <= now) {
                if (!doneOn(state,item,item.date)) {
                    state.done.push({id:item.id,date:item.date,forDay:item.date,kind:item.kind});
                    if (item.kind === 'daily' && !pendingDaily(state,item.date).length && !state.checkins.includes(item.date)) {
                        state.checkins.push(item.date);
                    }
                }
                delete item.autoCompleteAt;
            }
        }
    }

    function createCard() {
        const card = document.createElement('section');
        card.className = 'hr-card hs-frosted-background';
        card.innerHTML = `<div class="hr-card-count"><strong data-hr-streak aria-live="polite">0</strong><span>天</span>
            <button type="button" data-reminder-action="finish-day" disabled>完成</button></div>
            <div class="hr-card-list" aria-label="今日事项"></div>`;
        return card;
    }

    function mount(card, options, attachCalendar = () => {}) {
        let activeView = 'overview', shoppingDate = '', activeKey, renderKey, promptDay, waitingDetail;
        const phone = options.phone;
        const host = phone ? document.createElement('div') : document.body;
        const phoneHome = phone?.querySelector('[data-phone-panel="home"]');
        const backTarget = options.backTarget;
        let previousBack;
        if (phone) {
            host.className = 'partner-reminders-screen';
            host.hidden = true;
            phone.append(host);
        }
        const listeners = new AbortController();
        const panel = document.createElement(phone ? 'section' : 'dialog');
        panel.className = 'hr-dialog';
        panel.setAttribute('aria-labelledby', phone ? 'phone-hr-heading' : 'hr-heading');
        panel.innerHTML = `<header class="hr-heading"><button type="button" data-reminder-action="back" aria-label="返回">‹</button>
            <h2 id="${phone ? 'phone-hr-heading' : 'hr-heading'}">提醒</h2><button type="button" data-reminder-action="close" aria-label="关闭">${symbol('close')}</button></header>
            <div class="hr-scroll"><div class="hr-content"></div><section class="hr-schedule"></section></div>`;
        host.append(panel);
        const content = panel.querySelector('.hr-content');
        const calendar = panel.querySelector('.hr-schedule');
        attachCalendar(calendar);
        const editor = document.createElement(phone ? 'section' : 'dialog');
        editor.className = 'hr-dialog hr-editor';
        editor.setAttribute('aria-label', '编辑提醒');
        host.append(editor);
        const prompt = document.createElement('dialog');
        prompt.className = 'hr-dialog hr-prompt';
        prompt.setAttribute('aria-labelledby', 'hr-prompt-heading');
        if (!phone) host.append(prompt);
        const syncBackground = card && !phone ? window.PartnerDay.mountBackground(card, options,
            'reminderCardBackground', '调整打卡卡片背景', true) : () => {};

        function showDialog(dialog) {
            if (!phone) {
                dialog.showModal();
                return;
            }
            if (host.hidden && backTarget) {
                previousBack = backTarget.partnerPhoneBack;
                backTarget.partnerPhoneBack = back;
            }
            host.hidden = false;
            if (phoneHome) phoneHome.inert = true;
            dialog.setAttribute('open','');
            if (dialog === editor) panel.inert = true;
            dialog.querySelector('button:not([hidden])')?.focus({preventScroll:true});
        }
        function hideDialog(dialog) {
            if (!phone) {
                dialog.close();
                return;
            }
            dialog.removeAttribute('open');
            if (dialog === editor) {
                panel.inert = false;
                panel.querySelector('[data-reminder-action="close"]')?.focus({preventScroll:true});
            }
            if (!panel.hasAttribute('open') && !editor.hasAttribute('open')) {
                host.hidden = true;
                if (phoneHome) phoneHome.inert = false;
                if (backTarget?.partnerPhoneBack === back) backTarget.partnerPhoneBack = previousBack;
            }
        }

        function back() {
            if (editor.hasAttribute('open')) hideDialog(editor);
            else if (activeView !== 'overview') open(activeView === 'shopping-day' ? 'shopping' : 'overview');
            else hideDialog(panel);
            return true;
        }

        if (phone) host.addEventListener('keydown',event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            back();
        });

        function key() {
            const scope = options.scope();
            return scope && 'homeReminders.v1:' + location.pathname.replace(/index\.html$/i, '') + ':' + scope;
        }
        function load(scope) {
            try { return {...empty(), ...JSON.parse(localStorage.getItem(scope))}; }
            catch { return empty(); }
        }
        function save(scope, state) {
            try { localStorage.setItem(scope, JSON.stringify(state)); return true; }
            catch { options.toast('保存失败，请检查网页存储空间。'); return false; }
        }
        function prune(state, today) {

            for (const day of Object.keys(state.delivery)) if (day !== today) delete state.delivery[day];
        }
        function mutate(fn) {
            const scope = key();
            if (!scope || scope !== activeKey) return false;
            const state = load(scope);
            prune(state, todayKey());
            fn(state);
            if (!save(scope, state)) return false;
            sync(true);
            return true;
        }

        function shoppingDays(state, today) {
            const days = new Map();
            for (const item of state.items) {
                if (item.kind !== 'shopping' || !item.date || item.date >= today) continue;
                if (!days.has(item.date)) days.set(item.date, []);
                days.get(item.date).push(item);
            }
            return [...days].sort(([left], [right]) => right.localeCompare(left));
        }

        function reviewRows(state, view, today, onCard = false) {
            if (view === 'completed') return state.done.flatMap(done => {
                const item = state.items.find(item => item.id === done.id);
                return item && (phone || item.kind !== 'daily') ? [{item, day: done.date, forDay: done.forDay, checked: true}] : [];
            });
            let items = state.items.filter(item => item.kind !== 'shopping' &&
                (view === 'daily' || onCard || item.kind !== 'daily'));
            if (view === 'today') items = items.filter(item => activeDaily(item, today) ||
                (item.kind !== 'daily' && item.date === today) || (item.kind === 'urgent' && !item.date &&
                    (!doneOn(state, item, today) || state.done.some(done => done.id === item.id && done.date === today))));
            if (view === 'urgent') items = items.filter(item => item.kind === 'urgent' && !doneOn(state, item, today));
            if (view === 'planned') items = items.filter(item => item.kind !== 'daily' && item.date && !doneOn(state, item, today));

            if (view === 'daily') items = items.filter(item => item.kind === 'daily' && (!item.phoneDay || item.date === today));
            if (phone) items = items.filter(item => !doneOn(state,item,today));
            return items.map(item => ({item, day: view === 'today'
                ? today : item.date, forDay: today, checked: doneOn(state, item, today)}));
        }
        function sorting(a, b) {
            const rank = item => item.kind === 'urgent' ? 0 : item.kind === 'daily' ? 1 : 2;
            return rank(a) - rank(b) || (a.time || '25:00').localeCompare(b.time || '25:00') ||
                a.created - b.created;
        }
        function rowMarkup(row, today, onCard = false) {
            const {item, checked} = row;
            const overdue = item.kind !== 'daily' && item.kind !== 'shopping' && !checked && item.date && item.date < today;
            const meta = [item.kind === 'urgent' && '紧急', item.kind === 'daily' && (item.ended ? '已结束' : '日常'),
                overdue && '已逾期', item.time && '提醒 ' + item.time, item.note].filter(Boolean);
            const kind = item.kind === 'once' && item.date ? 'planned' : item.kind;
            const text = '<span>' + html(item.title) + '</span>' +
                (meta.length ? '<small>' + html(meta.join(' · ')) + '</small>' : '');
            return `<div class="hr-row${checked ? ' hr-checked' : ''}" data-kind="${kind}">
                ${action('', 'toggle', item.id, 'class="hr-dot" aria-label="' +
                    (checked ? '撤销完成' : '完成') + ' ' + html(item.title) + '" aria-pressed="' + Boolean(checked) +
                    '" data-day="' + html(row.forDay) + '" data-undo="' + Boolean(checked) + '"' +
                    (phone || item.kind === 'daily' && !activeDaily(item, today) && !checked ? ' disabled' : ''))}
                ${onCard ? '<div class="hr-row-text">' + text + '</div>' :
                    '<button type="button" class="hr-row-text" data-reminder-action="edit" data-value="' + html(item.id) +
                    '" data-day="' + html(row.forDay) + '">' + text + '</button>'}
            </div>`;
        }
        function renderPanel(state, today) {
            const overview = activeView === 'overview';
            panel.querySelector('[data-reminder-action="back"]').hidden = overview;
            panel.querySelector('h2').textContent = overview ? '提醒' : activeView === 'today' ? '今日提醒' :
                activeView === 'shopping-day' ? '采购记录' : views[activeView];
            panel.dataset.view = activeView;
            calendar.hidden = !overview;
            if (overview) {
                const tiles = ['today', 'planned', 'all', 'urgent', 'completed', 'shopping'];
                const count = view => view === 'shopping' ? shoppingDays(state, today).length :
                    view === 'cart' ? state.items.filter(item => item.kind === 'shopping' && item.date === today && !item.bought).length :
                    reviewRows(state, view, today).filter(row => view === 'completed' || view === 'all' || (!row.checked && !row.item.ended)).length;
                content.innerHTML = `<section aria-label="提醒"><div class="hr-tiles">
                    ${tiles.map(view => `<button type="button" data-reminder-action="view" data-value="${view}" class="hr-tile hr-tile-${view}">
                        ${icon(icons[view])}
                        <strong>${count(view)}</strong><span>${views[view]}</span></button>`).join('')}
                    </div><h3>我的列表</h3><div class="hr-lists">
                    ${['daily', 'cart'].map(view => `<button type="button" data-reminder-action="view" data-value="${view}"
                        class="hr-list-${view}"><span class="hr-list-icon">${icon(icons[view])}</span><span>${views[view]}</span>
                        <span class="hr-list-count">${count(view)}</span>
                        <span class="hr-chevron" aria-hidden="true">›</span></button>`).join('')}
                    </div><div class="hr-overview-actions">
                        <button type="button" data-reminder-action="times">${icon('clock')} 提醒时段</button>
                        <button type="button" class="hr-add" data-reminder-action="add" data-value="once" aria-label="新的提醒">${symbol('plus')}</button>
                    </div></section>`;
                return;
            }
            if (activeView === 'shopping') {
                const days = shoppingDays(state, today);
                panel.style.setProperty('--hr-list-growth', Math.min(16 + days.length * 44, 253) + 'px');
                content.innerHTML = days.map(([date]) => `<div class="hr-purchase-day hr-purchase-date" data-purchase-date="${date}">
                    <time datetime="${date}" tabindex="0" title="双击可删除这一天的采购记录"
                        aria-label="${html(dateLabel(date))}，按 Delete 删除这一天的采购记录">${html(dateLabel(date))}</time>
                    ${action('查看', 'shopping-day', date, 'aria-label="查看 ' + html(dateLabel(date)) + ' 的采购记录"')}
                </div>`).join('') || '<p class="hr-empty">暂无采购记录</p>';
                return;
            }
            if (activeView === 'shopping-day') {
                const items = shoppingDays(state, today).find(([date]) => date === shoppingDate)?.[1] || [];
                panel.style.setProperty('--hr-list-growth', Math.min(items.length * 36, 253) + 'px');
                content.innerHTML = `<section class="hr-date-group">
                    <h3>${html(dateLabel(shoppingDate))}</h3>
                    ${items.map(item => `<div class="hr-purchase-day${item.bought ? ' hr-bought' : ''}">
                        <div><span class="hr-purchase-title">${html(item.title)}</span>
                            <small>${item.bought ? '已采购' : '未采购'}${item.note ? ' · ' + html(item.note) : ''}</small></div>
                    </div>`).join('') || '<p class="hr-empty">暂无采购记录</p>'}
                </section>`;
                return;
            }
            const isShopping = activeView === 'cart';
            const day = today;
            const rows = isShopping ? state.items.filter(item => item.kind === 'shopping' && item.date === day)
                .map(item => ({item, day, forDay: day, checked: item.bought})) : reviewRows(state, activeView, today);
            panel.style.setProperty('--hr-list-growth', Math.min(rows.length * 23, 253) + 'px');
            const sorted = rows.sort((a, b) => {
                const comparator = (a.day || '9999').localeCompare(b.day || '9999');
                return (activeView === 'completed' ? -comparator : comparator) || sorting(a.item, b.item);
            });
            const grouping = new Map();
            for (const row of sorted) {
                if (!grouping.has(row.day)) grouping.set(row.day, []);
                grouping.get(row.day).push(row);
            }

            const kind = isShopping ? 'shopping' : activeView === 'daily' || activeView === 'urgent' ? activeView : 'once';
            const add = activeView === 'completed' ? '' : action('', 'add', kind,
                'class="hr-dot hr-add-line" aria-label="' + (isShopping ? '添加采购商品' : '添加提醒') + '"');
            content.innerHTML = [...grouping.entries()].map(([date, group]) =>
                '<section class="hr-date-group"><h3>' + html(dateLabel(date)) + '</h3>' +
                group.map(row => rowMarkup(row, today)).join('') + '</section>').join('') +
                (!rows.length ? '<p class="hr-empty">' + (isShopping ? '这天还没有采购商品' : '暂无提醒') + '</p>' : '') + add;
        }

        function renderCard(state, today) {
            if (!card) return;
            const count = streak(state, today);
            card.querySelector('[data-hr-streak]').textContent = count.count;
            card.classList.toggle('hr-faded', count.faded);
            const finish = card.querySelector('[data-reminder-action="finish-day"]');
            const list = card.querySelector('.hr-card-list');
            finish.disabled = !!phone || !pendingDaily(state, today).length;
            finish.textContent = count.done && !pendingDaily(state,today).length ? '已完成' : '完成';
            const rows = reviewRows(state, 'today', today, true).sort((a, b) =>
                Number(a.checked) - Number(b.checked) || sorting(a.item, b.item));
            const position = list.scrollTop;
            const focused = list.contains(document.activeElement) ? document.activeElement : null;
            list.innerHTML = rows.length ? rows.map(row => rowMarkup(row, today, true)).join('') :
                action('今日暂无提醒', 'view', 'today', 'class="hr-card-empty"');
            const shopping = state.items.filter(item => item.kind === 'shopping' && item.date === today);
            if (shopping.length) {
                list.insertAdjacentHTML('beforeend', '<section class="hr-home-shopping"><h3>' +
                    action('今日采购', 'view', 'cart') + '</h3><ul>' +
                    shopping.map(item => '<li' + (item.bought ? ' class="hr-bought"' : '') +
                        '>' + html(item.title) + '</li>').join('') + '</ul></section>');
            }
            list.scrollTop = position;
            if (focused) [...list.querySelectorAll('button')].find(button => button.dataset.value === focused.dataset.value &&
                button.dataset.reminderAction === focused.dataset.reminderAction)?.focus({preventScroll: true});
        }

        function sync(force = false) {
            const scope = key();
            if (!scope) return;
            if (scope !== activeKey) {
                [prompt, editor, panel].forEach(dialog => {if (dialog.hasAttribute('open')) hideDialog(dialog);});
                shoppingDate = '';
                activeView = 'overview';
                activeKey = scope;
                force = true;
            }
            syncBackground();
            const today = todayKey();
            const state = load(scope);
            const original = JSON.stringify(state);
            prune(state, today);
            if (phone) generatePhone(state,today,scope,options.profile().userName || '她',Date.now());
            if (original !== JSON.stringify(state)) save(scope, state);
            if (prompt.open && promptDay !== today) hideDialog(prompt);
            if (editor.hasAttribute('open') && waitingDetail && waitingDetail.nextAt <= Date.now() &&
                !editor.querySelector('[data-hr-review] textarea')) {
                const {id, forDay} = waitingDetail;
                const item = state.items.find(item => item.id === id);
                const done = state.done.find(entry => entry.id === id && entry.forDay === forDay);
                if (item && done && item.kind !== 'daily') {
                    const scroll = editor.querySelector('.hr-form-body').scrollTop;
                    showCompleted(item, done);
                    editor.querySelector('.hr-form-body').scrollTop = scroll;
                } else hideDialog(editor);
            }
            const display = JSON.stringify([today, state.items, state.done, state.checkins]);
            if (force || display !== renderKey) {
                renderKey = display;
                renderCard(state, today);
                if (panel.hasAttribute('open')) renderPanel(state, today);
            }
        }

        function open(view = 'overview') {
            sync();
            if (!activeKey) return;
            activeView = view;
            renderPanel(load(activeKey), todayKey());
            if (!panel.hasAttribute('open')) {
                showDialog(panel);
            }
            panel.querySelector('.hr-scroll').scrollTop = 0;
        }

        function editorMarkup(item) {
            const isShopping = item.kind === 'shopping';
            const today = todayKey();
            const switchControl = (name, iconName, label, enabled) =>
                `<label class="hr-setting-row">${icon(iconName)}<span>${label}</span>
                    <input class="hr-switch" type="checkbox" name="${name}" role="switch"${enabled ? ' checked' : ''}${name === 'urgent' ? ' aria-describedby="hr-urgent-hint"' : ''}>
                </label>`;
            return `<form class="hr-form">
                <header><button type="button" data-reminder-action="cancel-edit" aria-label="取消">${symbol('close')}</button>
                <h2>${item.id ? '编辑' : '新的'}${isShopping ? '采购商品' : '提醒'}</h2>
                <button type="submit" class="hr-save" aria-label="保存">${symbol('check')}</button></header>
                <div class="hr-form-body">
                    <label class="hr-title-field"><input name="title" aria-label="标题" placeholder="标题" required maxlength="120" value="${html(item.title)}"></label>
                    <fieldset data-date-options><legend>${isShopping ? '采购日期' : '日期与时间'}</legend>
                        <div class="hr-settings-group">
                            ${isShopping ? '' : switchControl('use_date', 'calendar-days', '日期', item.date)}
                            <div class="hr-setting-value" data-date-field>
                                <input aria-label="日期" name="date" type="date" value="${html(item.date)}" ${isShopping ? 'readonly' : ''}>
                            </div>
                            ${isShopping ? '' : `<div data-time-options>
                                ${switchControl('use_time', 'clock', '时间', item.time)}
                                <div class="hr-setting-value" data-time-field>
                                    <input aria-label="时间" name="time" type="time" value="${html(item.time)}">
                                </div></div>
                                <div data-urgent-options>${switchControl('urgent', 'bell', '紧急', item.kind === 'urgent')}</div>`}
                        </div>
                        ${isShopping ? '' : '<p class="hr-setting-hint" id="hr-urgent-hint">将需要频繁提醒的事项标记为紧急。</p>'}
                    </fieldset>
                    ${isShopping ? '' : `<fieldset data-week-options hidden><legend>每周提醒</legend>
                        <div class="hr-weekdays">${everyDay.map((day, index) => `<label><input type="checkbox" name="weekday"
                            value="${day}"${(item.weekdays || everyDay).includes(day) ? ' checked' : ''}><span>周${weekDays[index]}</span></label>`).join('')}</div>
                    </fieldset>`}
                    <fieldset><legend>更多</legend><div class="hr-settings-group">
                        ${isShopping ? '' : `<label class="hr-setting-row hr-list-select">${icon('list-ul')}<span>列表</span>
                            <select name="list"><option value="once">提醒</option><option value="daily"${item.kind === 'daily' ? ' selected' : ''}>日常提醒</option></select>
                        </label>`}
                        <details class="hr-note-field"${item.note ? ' open' : ''}>
                            <summary class="hr-setting-row">${icon('note-sticky')}<span>备注</span><span class="hr-chevron" aria-hidden="true">›</span></summary>
                            <textarea name="note" aria-label="备注" rows="2" maxlength="300">${html(item.note)}</textarea>
                        </details></div>
                    </fieldset>
                    ${item.id ? '<div class="hr-editor-actions">' + action('删除', 'delete', item.id, 'class="hr-danger"') +
                        (item.kind === 'daily' ? action(item.ended ? '恢复日常提醒' : '结束日常提醒',
                            item.ended ? 'resume' : 'end', item.id) : '') + '</div>' : ''}
                </div>
            </form>`;
        }
        function showCompleted(item, done) {
            editor.setAttribute('aria-label', '已完成提醒');
            const legacyName = options.profile().partnerName || '梦角';
            const now = Date.now();
            const comments = done.comments || (done.review ? [{name: legacyName, text: done.review}] : []);
            const showAt = comment => comment.showAt ?? done.commentAt ?? 0;
            const nextAt = Math.min(Infinity, ...comments.map(showAt).filter(time => time > now));
            const waiting = Number.isFinite(nextAt);
            waitingDetail = waiting ? {id: item.id, forDay: done.forDay, nextAt} : null;
            editor.innerHTML = '<div class="hr-form"><header>' +
                action('×', 'cancel-edit', '', 'aria-label="关闭"') + '<h2>已完成</h2><span></span></header>' +
                '<div class="hr-form-body hr-completed-detail"><h3>' + html(item.title) + '</h3><p>' +
                html(dateLabel(done.date)) + '</p>' +
                (waiting ? '<p class="hr-comment-wait">留言会在完成后 1 小时内出现。</p>' : '') +
                comments.map((comment, index) => showAt(comment) > now ? '' : `<section class="hr-comment">
                    <header class="hr-comment-header">
                        <h4>${html(comment.name)}留言</h4>
                        ${commentTime(showAt(comment), done.date)}
                        <button type="button" class="hr-comment-save" aria-label="保存${html(comment.name)}留言" hidden>保存</button>
                    </header>
                    <div data-hr-review="${index}" tabindex="0" aria-label="${html(comment.name)}留言，双击编辑">${html(comment.text)}</div>
                </section>`).join('') + '<div class="hr-editor-actions">' +
                action('删除', 'delete-completed', item.id, 'class="hr-danger" data-day="' + html(done.forDay) + '"') +
                '</div></div></div>';
            const scope = activeKey;
            for (const note of editor.querySelectorAll('[data-hr-review]')) {
                const index = Number(note.dataset.hrReview);
                const comment = comments[index];
                const saveButton = note.closest('.hr-comment').querySelector('.hr-comment-save');
                function edit() {
                    if (note.querySelector('textarea')) return;
                    const field = document.createElement('textarea');
                    field.value = comment.text;
                    field.setAttribute('aria-label', '编辑' + comment.name + '留言');
                    saveButton.onclick = () => {
                        const text = field.value.split(/ {2,}|\r?\n/).map(card => card.trim()).filter(Boolean).join('  ');
                        if (!text || scope !== key()) return;
                        let updated = false;
                        if (mutate(state => {
                            const entry = state.done.find(row => row.id === item.id && row.forDay === done.forDay);
                            if (!entry) return;
                            entry.comments ||= [{name: legacyName, text: entry.review}];
                            if (!entry.comments[index]) return;
                            entry.comments[index].text = text;
                            updated = true;
                        }) && updated) {
                            comment.text = text;
                            note.textContent = text;
                            saveButton.hidden = true;
                            note.focus({preventScroll:true});
                        }
                    };
                    note.replaceChildren(field);
                    saveButton.hidden = false;
                    field.focus();
                }
                let lastTap = -Infinity;
                note.onclick = event => {
                    if (event.pointerType !== 'touch' || event.target.closest('textarea')) return;
                    const now = performance.now();
                    if (now - lastTap <= 450) {
                        lastTap = -Infinity;
                        edit();
                    } else lastTap = now;
                };
                note.ondblclick = edit;
                note.onkeydown = event => {
                    if (event.target !== note || event.key !== 'Enter') return;
                    event.preventDefault();
                    edit();
                };
            }
            if (!editor.hasAttribute('open')) showDialog(editor);
        }

        function stateForLimit(id,today) {
            return load(activeKey).items.filter(item => item.id !== id && activeDaily(item,today)).length;
        }

        function showEditor(kind, id, forDay) {
            const state = load(activeKey);
            const today = todayKey();
            const saved = state.items.find(item => item.id === id);
            if (id && (!saved || (saved.kind === 'shopping' && saved.date !== today))) return;
            const done = saved && state.done.find(entry => entry.id === id &&
                (saved.kind !== 'daily' || entry.forDay === (forDay || today)));
            if (done && saved.kind !== 'shopping' && (phone || saved.kind !== 'daily')) return showCompleted(saved, done);
            waitingDetail = null;
            const item = saved || {kind, date: kind === 'shopping' ? today
                : activeView === 'today' || activeView === 'planned' ? today : ''};
            const scope = activeKey;
            editor.setAttribute('aria-label', '编辑提醒');
            editor.innerHTML = editorMarkup(item);
            const form = editor.querySelector('form');
            const adapt = () => {
                if (!form.elements.list) return;
                const isDaily = form.elements.list.value === 'daily';
                const hasDate = !isDaily && form.elements.use_date.checked;
                const hasTime = !isDaily && form.elements.use_time.checked;
                form.querySelector('[data-date-field]').hidden = !hasDate;
                form.querySelector('[data-time-options]').hidden = isDaily;
                form.querySelector('[data-time-field]').hidden = !hasTime;
                form.querySelector('[data-urgent-options]').hidden = isDaily;
                form.querySelector('#hr-urgent-hint').hidden = isDaily;
                form.querySelector('[data-date-options]').hidden = isDaily;
                form.querySelector('[data-week-options]').hidden = !isDaily || !!phone;
                for (const checkbox of form.querySelectorAll('[name="weekday"]')) {
                    checkbox.disabled = !isDaily || !!phone;
                    checkbox.setCustomValidity('');
                }
                form.elements.date.disabled = !hasDate;
                form.elements.date.required = hasDate;
                form.elements.time.disabled = !hasTime;
                form.elements.time.required = hasTime;
                form.elements.urgent.disabled = isDaily;
                if (hasDate && !form.elements.date.value) form.elements.date.value = today;
                if (hasTime && !form.elements.time.value) form.elements.time.value = '09:00';
            };
            for (const name of ['list', 'use_date', 'use_time']) form.elements[name]?.addEventListener('change', adapt);
            adapt();
            form.onsubmit = event => {
                event.preventDefault();
                if (scope !== key() || (item.kind === 'shopping' && today !== todayKey())) return;
                const values = new FormData(form);
                const title = values.get('title').trim();
                if (!title) {
                    form.elements.title.setCustomValidity('请输入标题');
                    form.elements.title.reportValidity();
                    return;
                }
                const shopping = item.kind === 'shopping';
                const itemKind = shopping ? 'shopping' : values.get('list') === 'daily' ? 'daily' :
                    values.get('urgent') ? 'urgent' : 'once';
                const time = values.get('time') || '';
                const date = shopping ? today : values.get('date') || (time ? today : '');
                const weekdays = values.getAll('weekday').map(Number);
                if (itemKind === 'daily' && !phone && !weekdays.length) {
                    options.toast('请至少选择一天提醒。');
                    return;
                }
                if (phone && itemKind === 'daily' && stateForLimit(id,today) >= 5) {
                    form.elements.title.setCustomValidity('每天最多 5 条每日提醒');
                    form.elements.title.reportValidity();
                    return;
                }
                if (mutate(store => {
                    const existing = store.items.find(value => value.id === id);
                    if (id && !existing) return;
                    const changes = {title, note: values.get('note').trim(), date, time, kind: itemKind,
                        weekdays: itemKind === 'daily' && !phone ? weekdays : undefined};
                    if (phone) Object.assign(changes,{phoneDay:itemKind === 'daily',autoCompleteAt:undefined,
                        date:itemKind === 'daily' ? today : date});
                    if (existing) {
                        if (existing.kind !== itemKind) {
                            store.done = store.done.filter(entry => entry.id !== id);
                            delete existing.ended;
                            delete existing.bought;
                        }
                        Object.assign(existing, changes);
                    } else store.items.push({id: makeId(), created: Date.now(), ...changes});
                })) hideDialog(editor);
            };
            form.elements.title.oninput = () => form.elements.title.setCustomValidity('');
            showDialog(editor);
        }

        function showTimes() {
            waitingDetail = null;
            const state = load(activeKey);
            const scope = activeKey;
            editor.innerHTML = `<form class="hr-form hr-form-times"><header>
                <button type="button" data-reminder-action="cancel-edit" aria-label="取消">${symbol('close')}</button>
                <h2>提醒时段</h2><button type="submit" class="hr-save" aria-label="保存">${symbol('check')}</button></header>
                <div class="hr-form-body">${['urgent', 'daily'].map(kind => `<fieldset class="hr-times">
                    <legend>${icon(icons[kind])} ${kind === 'urgent' ? '紧急' : '日常'}</legend><div class="hr-settings-group">
                    ${(state.times[kind] || defaults[kind]).map((time, index) =>
                        '<label class="hr-time-row"><span>第 ' + (index + 1) + ' 次</span><input name="' + kind + '" type="time" required value="' + html(time) + '"></label>').join('')}
                </div></fieldset>`).join('')}</div></form>`;
            const form = editor.querySelector('form');
            form.onsubmit = event => {
                event.preventDefault();
                if (scope !== key()) return;
                const values = new FormData(form);
                const urgent = values.getAll('urgent').sort(), daily = values.getAll('daily').sort();
                if (new Set(urgent).size !== 8 || new Set(daily).size !== 3) {
                    options.toast('同一类别的提醒时间不能重复。');
                    return;
                }
                if (mutate(state => {state.times = {urgent, daily};})) hideDialog(editor);
            };
            showDialog(editor);
        }

        function dispatch(event) {
            const target = event.target.closest('[data-reminder-action]');
            if (!target || target.disabled) return;
            const {reminderAction: command, value, day, undo} = target.dataset;
            if (command === 'close') hideDialog(panel);
            if (command === 'back') open(activeView === 'shopping-day' ? 'shopping' : 'overview');
            if (command === 'view') open(value);
            if (command === 'shopping-day' && value < todayKey()) {
                shoppingDate = value;
                open('shopping-day');
            }
            if (command === 'add') showEditor(value);
            if (command === 'edit') showEditor('', value, day);
            if (command === 'times') showTimes();
            if (command === 'cancel-edit') hideDialog(editor);
            if (!phone && command === 'toggle') mutate(state => record(state, [value], day || todayKey(), options.profile(), undo === 'true', !!phone));
            if (!phone && command === 'finish-day') mutate(state => {
                const today = todayKey();
                record(state, pendingDaily(state, today).map(item => item.id), today, options.profile(), false, !!phone);
            });
            if (command === 'end' && mutate(state => {
                const item = state.items.find(item => item.id === value);
                if (item) item.ended = todayKey();
            })) hideDialog(editor);
            if (command === 'resume' && mutate(state => {
                const item = state.items.find(item => item.id === value);
                if (item) delete item.ended;
            })) hideDialog(editor);
            if (command === 'delete-completed' && window.confirm('删除这条完成记录？') && mutate(state => {
                state.items = state.items.filter(entry => entry.id !== value);
                state.done = state.done.filter(entry => entry.id !== value);
            })) hideDialog(editor);
            if (command === 'delete' && window.confirm('删除这项及其完成记录？') && mutate(state => {
                state.items = state.items.filter(item => item.id !== value);
                state.done = state.done.filter(entry => entry.id !== value);
            })) hideDialog(editor);
        }
        for (const node of [card, panel, editor]) node?.addEventListener('click', dispatch);

        function purchaseDateRow(event) {
            if (activeView !== 'shopping' || event.target.closest('button')) return null;
            return event.target.closest('[data-purchase-date]');
        }
        function deletePurchaseDay(row) {
            const date = row.dataset.purchaseDate;
            if (date >= todayKey() || !window.confirm('删除 ' + dateLabel(date) + ' 的全部采购记录？')) return;
            mutate(state => {
                state.items = state.items.filter(item => item.kind !== 'shopping' || item.date !== date);
            });
        }
        let lastPurchaseTap;
        panel.addEventListener('dblclick', event => {
            const row = purchaseDateRow(event);
            if (row) deletePurchaseDay(row);
        });
        panel.addEventListener('click', event => {
            if (event.pointerType !== 'touch') return;
            const row = purchaseDateRow(event);
            const now = performance.now();
            if (row && row === lastPurchaseTap?.row && now - lastPurchaseTap.time <= 450) {
                lastPurchaseTap = null;
                event.preventDefault();
                deletePurchaseDay(row);
            } else {
                lastPurchaseTap = row ? {row, time: now} : null;
            }
        });
        panel.addEventListener('keydown', event => {
            if (event.key !== 'Delete') return;
            const row = purchaseDateRow(event);
            if (row) {
                event.preventDefault();
                deletePurchaseDay(row);
            }
        });

        function showPrompt(batch, today) {
            const profile = options.profile();
            promptDay = today;
            prompt.innerHTML = `<form><div class="hr-prompt-profile"><span class="hs-avatar hr-prompt-avatar"></span>
                <strong>${html(profile.partnerName || '梦角')}</strong></div>
                <h2 id="hr-prompt-heading">今天是否完成这些？</h2>
                <div class="hr-prompt-items">${batch.items.map(item => `<label>
                    <input type="checkbox" name="done" value="${html(item.id)}"><span>${html(item.title)}</span></label>`).join('')}</div>
                <footer><button type="button" data-prompt-later>稍后</button><button type="submit" disabled>完成</button></footer>
                </form>`;
            options.avatar(prompt.querySelector('.hr-prompt-avatar'), profile.partnerAvatar || '');
            const form = prompt.querySelector('form');
            const scope = activeKey;
            form.querySelector('[data-prompt-later]').onclick = () => hideDialog(prompt);
            form.onchange = () => {form.querySelector('[type="submit"]').disabled = !form.querySelector(':checked');};
            form.onsubmit = event => {
                event.preventDefault();
                if (key() === scope && todayKey() === today &&
                    mutate(state => record(state, new FormData(form).getAll('done'), today, options.profile()))) hideDialog(prompt);
            };
            showDialog(prompt);
        }
        function tick() {
            sync();
            const scope = key();
            if (phone || !scope || scope !== activeKey) return;
            const now = new Date();
            const state = load(scope);
            const stamp = JSON.stringify(state.delivery);
            const visible = !document.hidden && document.hasFocus() && document.body.dataset.hsPage === 'home';
            const batch = nextDelivery(state, now, visible, !options.modalOpen());
            if (stamp !== JSON.stringify(state.delivery) && !save(scope, state)) return;
            if (batch) showPrompt(batch, dateKey(now));
        }
        const signal = listeners.signal;
        window.addEventListener('focus',tick,{signal});
        window.addEventListener('storage',event => {if (event.key === key()) sync(true);},{signal});
        document.addEventListener('visibilitychange',tick,{signal});
        const timer = setInterval(tick,phone ? 30000 : 5000);
        const dispose = () => {
            listeners.abort();
            clearInterval(timer);
            for (const dialog of [editor,panel,prompt]) {
                if (dialog.hasAttribute('open')) hideDialog(dialog);
                dialog.remove();
            }
            if (phone) host.remove();
        };
        return {open,sync,tick,dispose};
    }

    window.HomeReminders = {mount,createCard};
})();
