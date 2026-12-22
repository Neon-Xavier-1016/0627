(function () {
    'use strict';

    const budget = 18;
    const minsPerDay = 1440;
    const pad = value => String(value).padStart(2, '0');
    const dateKey = date => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
    const roleKey = key => window.XavierConversations?.homeKey(key) || key;
    const dayKey = date => 'partnerDay:' + location.pathname.replace(/index\.html$/i, '') + ':' + roleKey(date);
    const nowMinute = date => date.getHours() * 60 + date.getMinutes();
    const clock = minute => pad(Math.floor(minute % minsPerDay / 60)) + '：' + pad(minute % 60);

    const commonWeather = ['晴空万里', '多云转晴', '阴天有云', '细雨蒙蒙', '清风徐徐', '雨后初晴',
        '夜色宁静', '月光皎洁', '晴间多云', '微风拂面', '多云天气', '雾气朦胧',
        '星光璀璨', '朝霞满天', '夕阳西下', '雨后清新', '阳光明媚'];
    const seasonalWeather = [
        ['冬日暖阳', '冻雨', '雨夹雪', '微微寒冷', '小雪纷飞', '雪花飞舞'],
        ['春雨绵绵', '暖风轻拂', '春风和煦', '花香四溢', '绿意盎然'],
        ['暑气蒸腾', '午后阵雨', '大雨滂沱', '雷雨交加', '海风轻拂', '山间清爽'],
        ['秋高气爽', '秋雨微凉', '秋叶飘落', '山间清爽']
    ];

    function random(seed) {
        let state = 2166136261;
        for (const ch of seed) state = Math.imul(state ^ ch.codePointAt(0), 16777619);
        return () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 4294967296;
        };
    }

    function weatherKey(date) {
        return ['customWeather', date.getFullYear(), date.getMonth() + 1, date.getDate()].join('_');
    }
    function weather(date = new Date()) {
        const key = weatherKey(date);
        let salt = '';
        try {
            const custom = localStorage.getItem(roleKey(key)) || localStorage.getItem(key);
            if (custom) return custom;
            salt = localStorage.getItem('_dgUserSalt');
            if (!salt) {
                salt = String(Math.floor(Math.random() * 999983) + 1);
                localStorage.setItem('_dgUserSalt', salt);
            }
        } catch {}
        const season = Math.floor(((date.getMonth() + 1) % 12) / 3);
        const pool = commonWeather.concat(seasonalWeather[season]);
        return pool[Math.floor(random(roleKey(dateKey(date)) + salt + '|weather')() * pool.length)];
    }
    function setWeather(value, date = new Date(), key = roleKey(weatherKey(date))) {
        localStorage.setItem(key, value);
        window.dispatchEvent(new Event('partner-weather-changed'));
    }

    const thoughts = {
        '放松': ['这会儿只想慢慢待着', '想和你一起发会儿呆'],
        '开心': ['下次也想带你一起', '有点想把这份开心分给你'],
        '专注': ['忙完这阵就来找你', '先把手头这件事做完'],
        '期待': ['不知道你现在在做什么', '等会儿想和你说说话'],
        '平静': ['刚刚想到你了', '今天也有一点想你']
    };

    function describe(plan, minute, move, rng) {
        const visit = plan.visits.find(item => item.start <= minute && minute < item.end);
        if (!visit) return {minute, move, place: '在路上', action: '在忙', mood: '平静', thought: '刚刚想到你了'};
        const place = window.WydWhere.PLACES.find(item => item.id === visit.placeId);
        const segment = visit.segments?.find(item => item.start <= minute && minute < item.end) || visit;
        const label = place?.name || '在路上';
        const action = segment.category === '在路上' ? '赶路' : (segment.category || '在忙').replace(/中$/, '');
        const feeling = /工作|学习|读书|处理|练习/.test(action) ? '专注'
            : /洗漱|休息|发呆|散步|听歌/.test(action) ? '放松'
            : /吃|玩|甜品|购物/.test(action) ? '开心'
            : visit.phase === 'commute' ? '期待' : (rng() < .5 ? '平静' : '放松');
        const pool = thoughts[feeling];
        return {minute, move, label, place: place?.isHome ? '家' : label,
            action, mood: feeling, thought: pool[Math.floor(rng() * pool.length)],
            detail: segment.text};
    }

    function evenlyPick(list, count, rng, preferMove = false) {
        count = Math.min(count, list.length);
        return Array.from({length: count}, (_, index) => {
            const start = Math.floor(index * list.length / count);
            const end = Math.floor((index + 1) * list.length / count);
            const group = list.slice(start, end);
            const moves = preferMove ? group.filter(item => item.move) : [];
            const pool = moves.length ? moves : group;
            return pool[Math.floor(rng() * pool.length)];
        });
    }

    function makeDay(plan, seed, issued = [], shown = [], after = -1) {
        const rng = random(seed);
        const wake = Math.max(0, Math.min(minsPerDay - 1, Math.round(plan.wakeMin)));
        const bed = Math.max(0, Math.round(plan.sleepMin));
        const sleep = bed <= wake ? bed + minsPerDay : bed;
        const end = Math.min(minsPerDay, sleep);
        const used = new Set(issued.map(item => item.minute));
        const moves = new Set(plan.visits.filter((visit, index) => {
            return visit.phase !== 'sleep' && (!index || visit.placeId !== plan.visits[index - 1].placeId);
        }).map(visit => Math.round(visit.start)).filter(minute => minute >= wake && minute < end));
        moves.add(wake);
        const starts = [...moves].filter(minute => minute > after && !used.has(minute)).sort((a, b) => a - b);
        const remaining = Math.max(0, budget - 1 - issued.length);
        const required = starts.slice(0, remaining);
        const spare = Array.from({length: Math.max(0, end - wake)}, (_, index) => wake + index)
            .filter(minute => minute > after && !used.has(minute) && !moves.has(minute));
        const newTimes = required.concat(evenlyPick(spare, remaining - required.length, rng));
        const events = issued.concat(newTimes.map(minute => describe(plan, minute, moves.has(minute), rng)))
            .sort((a, b) => a.minute - b.minute);
        const last = {minute: sleep, label: window.WydWhere.PLACES.find(item => item.id === plan.homeId)?.name || '家',
            place: '家', action: '睡觉', mood: '梦中', thought: '晚安', sleep: true};
        events.push(last);
        const timeline = shown.concat(evenlyPick(events.filter(item => !item.sleep && item.minute > after),
            Math.max(0, 9 - shown.length), rng, true).map(item => item.minute), sleep).sort((a, b) => a - b);
        return {events, timeline, wake, sleep};
    }

    function load(date) {
        try { return JSON.parse(localStorage.getItem(dayKey(date))); } catch { return null; }
    }

    let cachedKey, cachedPlan, cachedDay;
    function today(now = new Date()) {
        const plan = window.WydWhere?.loadPlan();
        if (!plan?.visits?.length) return null;
        const date = dateKey(now);
        const key = dayKey(date);
        const minute = nowMinute(now);
        if (cachedKey === key && cachedPlan === plan) return cachedDay;
        let day = cachedKey === key ? cachedDay : load(date);
        const signature = JSON.stringify(plan);
        if (!day || day.signature !== signature) {
            // Preserve previously visible entries when an existing location plan changes.
            const cutoff = day ? Math.min(day.lastMinute ?? minute, minute - 1) : -1;
            const issued = day?.events.filter(item => !item.sleep && item.minute <= cutoff) || [];
            const shown = day?.timeline.filter(time => time <= cutoff && issued.some(item => item.minute === time)) || [];
            if (!day || minute < day.sleep) {
                day = {...makeDay(plan, key, issued, shown, cutoff), signature, lastMinute: minute};
                try { localStorage.setItem(key, JSON.stringify(day)); } catch {}
            }
        }
        cachedKey = key;
        cachedPlan = plan;
        cachedDay = day;
        return day;
    }

    function current(now = new Date(window.GameQuiet?.phoneTime() ?? Date.now())) {
        const day = today(now);
        if (!day) return null;
        const minute = nowMinute(now);
        const item = day.events.findLast(event => event.minute <= minute);
        if (minute !== day.lastMinute) {
            day.lastMinute = minute;
            try { localStorage.setItem(dayKey(dateKey(now)), JSON.stringify(day)); } catch {}
        }
        if (item) return item;
        const prior = new Date(now);
        prior.setDate(prior.getDate() - 1);
        const overnight = load(dateKey(prior))?.events.findLast(event => event.minute <= minsPerDay + minute);
        return overnight?.sleep || overnight?.minute >= day.wake ? overnight : {label: window.WydWhere.currentLocation()?.label || '家',
            action: '睡觉', mood: '梦中', thought: '晚安', sleep: true};
    }

    function records(isYesterday, now = new Date(window.GameQuiet?.phoneTime() ?? Date.now())) {
        const prior = new Date(now);
        prior.setDate(prior.getDate() - 1);
        const day = isYesterday ? load(dateKey(prior)) : today(now);
        const minute = nowMinute(now) + (isYesterday ? minsPerDay : 0);
        return day?.events.filter(item => item.minute <= minute && day.timeline.includes(item.minute))
            .reverse() || [];
    }

    function renderTimeline(box, isYesterday) {
        const rows = records(isYesterday);
        box.replaceChildren();
        const list = document.createElement(rows.length ? 'ol' : 'p');
        list.className = rows.length ? 'wyd-partner-timeline' : 'wyd-partner-empty';
        list.setAttribute('aria-label', isYesterday ? '他的昨天' : '他的今天');
        if (!rows.length) list.textContent = isYesterday ? '昨天暂无记录' : '今天暂无记录';
        for (const row of rows) {
            const item = document.createElement('li');
            const time = document.createElement('span');
            time.className = 'wyd-partner-time';
            time.textContent = clock(row.minute);
            item.append(time);
            for (const value of [row.place, row.action]) {
                const tag = document.createElement('span');
                tag.className = 'wyd-partner-tag';
                tag.textContent = value;
                item.append(tag);
            }
            const thought = document.createElement('span');
            thought.className = 'wyd-partner-thought';
            thought.textContent = row.sleep ? row.mood : row.thought || row.mood;
            item.append(thought);
            list.append(item);
        }
        box.append(list);
    }

    function mountBackground(frame, options, field, title, blankOnly = false) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.hidden = true;
        frame.after(input);
        let busy = false, selection, tap;
        const choose = scope => {
            selection = scope;
            input.click();
        };
        function sync() {
            const {image, crop} = options.background(field);
            frame.classList.toggle('hs-has-card-background', Boolean(image));
            if (frame.dataset.backgroundSrc !== (image || '')) {
                frame.dataset.backgroundSrc = image || '';
                frame.style.backgroundImage = image ? 'url(' + JSON.stringify(image) + ')' : '';
            }
            window.HomeImageCrop.apply(frame, crop);
        }
        async function edit(scope, file) {
            if (busy || !scope || scope !== options.scope()) return;
            busy = true;
            try {
                const saved = options.background(field);
                const image = file ? await options.compress(file) : saved.image;
                if (!image || scope !== options.scope()) return;
                const crop = await window.HomeImageCrop.edit(image, file ? null : saved.crop, frame, title,
                    file ? undefined : {onReplace: () => choose(scope), allowRemove: true});
                if (!crop || scope !== options.scope()) return;
                await options.saveBackground(field, crop.removed ? '' : image, crop.removed ? null : crop);
                sync();
            } catch (error) {
                options.toast(error.message || '背景保存失败，请重试。');
            } finally {
                busy = false;
            }
        }
        function open() {
            const scope = options.scope();
            if (!scope || busy) return;
            if (options.background(field).image) edit(scope);
            else choose(scope);
        }
        input.onchange = () => {
            const file = input.files[0], scope = selection;
            input.value = '';
            selection = null;
            if (file) setTimeout(() => edit(scope, file), 0);
        };
        frame.addEventListener('dblclick', event => {
            if ((blankOnly && event.target.closest('button,a,input,.hr-row-text')) || event.sourceCapabilities?.firesTouchEvents) return;
            open();
        });
        frame.addEventListener('click', event => {
            if (blankOnly && event.target.closest('button,a,input,.hr-row-text')) return;
            if (event.pointerType !== 'touch' && !event.sourceCapabilities?.firesTouchEvents) return;
            if (tap && event.timeStamp - tap.timeStamp < 350 &&
                Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) < 30) {
                tap = null;
                open();
            } else tap = event;
        });
        frame.addEventListener('keydown', event => {
            if (event.target === frame && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                open();
            }
        });
        new ResizeObserver(sync).observe(frame);
        return sync;
    }

    function mount(page, options) {
        const avatar = page.querySelector('[data-partner-avatar]');
        const clearPanel = mountBackground(page.querySelector('.hs-weather-profile'), options,
            'partnerCardBackground', '调整他的状态卡背景');
        const clearStrip = mountBackground(page.querySelector('.hs-care-strip'), options,
            'careStripBackground', '调整提醒长条背景');
        const values = Object.fromEntries([...page.querySelectorAll('[data-partner-value]')]
            .map(item => [item.dataset.partnerValue, item]));
        const actions = {
            weather: () => window.reopenDailyGreeting(),
            action: () => window.openWYD('timeline'),
            location: () => window.openWYD('where'),
            thought: () => options.toast(current()?.thought || '暂无想法')
        };
        let tapTimer;
        for (const button of page.querySelectorAll('[data-partner-action]')) {
            const action = actions[button.dataset.partnerAction];
            button.onclick = event => {
                if (event.detail === 0) return action();
                if (tapTimer) {
                    clearTimeout(tapTimer);
                    tapTimer = null;
                    return;
                }
                tapTimer = setTimeout(() => {
                    tapTimer = null;
                    action();
                }, 355);
            };
        }
        function refresh() {
            if (!options.scope() || document.hidden) return;
            const state = current();
            const words = {weather: weather(), action: state?.action, location: state?.label, thought: state?.mood};
            for (const [key, item] of Object.entries(values)) {
                const value = words[key] || item.dataset.fallback;
                if (item.textContent !== value) item.textContent = value;
                const button = item.closest('button');
                button.setAttribute('aria-label', item.dataset.fallback + '，' + value);
                button.title = value;
            }
        }
        function sync() {
            options.avatar(avatar, options.profile().partnerAvatar || '');
            clearPanel();
            clearStrip();
            refresh();
        }
        window.addEventListener('partner-weather-changed', refresh);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        setInterval(refresh, 5000);
        return sync;
    }

    window.PartnerDay = {weather, setWeather, weatherEditKey: date => roleKey(weatherKey(date)),
        mount, mountBackground, renderTimeline};
})();
