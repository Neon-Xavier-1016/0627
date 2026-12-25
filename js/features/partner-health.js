(() => {
    const minutesPerDay = 1440;
    const number = new Intl.NumberFormat('zh-CN');
    const shortDate = new Intl.DateTimeFormat('zh-CN', {month: 'long', day: 'numeric'});
    const stageNames = ['清醒', '快速眼动', '核心睡眠', '深度睡眠'];
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const overlap = (start, end, until) => Math.max(0, Math.min(end, until) - start);
    const clock = minute => {
        const local = (minute % minutesPerDay + minutesPerDay) % minutesPerDay;
        return [Math.floor(local / 60), local % 60].map(value => String(value).padStart(2, '0')).join(':');
    };

    function randomFor(key) {
        let state = 2166136261;
        for (const char of key) state = Math.imul(state ^ char.codePointAt(0), 16777619);
        return () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 4294967296;
        };
    }

    function schedule(plan) {
        const visits = (plan?.visits || [])
            .map(visit => ({...visit, start: clamp(visit.start, 0, minutesPerDay), end: clamp(visit.end, 0, minutesPerDay)}))
            .filter(visit => visit.start < visit.end);
        // Older stay-at-home plans only recorded the evening bedtime in sleepMin.
        const bedtime = plan?.sleepMin;
        if (!plan?.sleepScheduleVersion && plan?.goOut === false && bedtime > plan.wakeMin && bedtime < minutesPerDay &&
            !visits.some(visit => visit.phase === 'sleep' && visit.start >= bedtime)) {
            return visits.map(visit => ({...visit, end: Math.min(visit.end, bedtime)}))
                .filter(visit => visit.start < visit.end)
                .concat({start: bedtime, end: minutesPerDay, phase: 'sleep'});
        }
        return visits;
    }

    function sleepStages(start, end, key, until) {
        const random = randomFor(key + '|sleep|' + clock(start));
        const between = (min,max) => Math.round(min + random() * (max - min));
        const length = end - start;
        const cycles = clamp(Math.round(length / between(79,111)),2,7);
        const samples = Array.from({length:cycles},(_,index) => ({
            light: between(60,112),
            deep: (cycles - index) ** 1.5 * between(6,22),
            rem: (index + 1) * between(7,19),
            awake: index && random() < .38 ? between(1,3) : 0
        }));
        const awake = samples.reduce((sum,part) => sum + part.awake,0);
        const [light,deep,rem] = [between(300,360),between(60,90),between(90,120)];
        const scale = (length - awake) / (light + deep + rem);
        const budget = {deep:Math.round(deep * scale),rem:Math.round(rem * scale)};
        budget.light = length - awake - budget.deep - budget.rem;
        const share = key => {
            const sum = samples.reduce((total,part) => total + part[key],0);
            let allocated = 0;
            let weight = 0;
            return samples.map(part => {
                weight += part[key];
                const next = Math.round(weight * budget[key] / sum);
                const value = next - allocated;
                allocated = next;
                return value;
            });
        };
        const lights = share('light'), deeps = share('deep'), rems = share('rem');
        const segments = [];
        let cursor = start;
        const add = (stage,duration) => {
            const next = Math.min(end,cursor + duration);
            const stop = Math.min(next,until);
            if (stop > cursor) {
                const previous = segments.at(-1);
                if (previous?.stage === stage && previous.end === cursor) previous.end = stop;
                else segments.push({stage,start:cursor,end:stop});
            }
            cursor = next;
        };
        samples.forEach((part,index) => {
            const before = Math.round(lights[index] * between(28,70) / 100);
            add(2,before);
            add(3,deeps[index]);
            add(2,lights[index] - before);
            add(1,rems[index]);
            add(0,part.awake);
        });
        return segments;
    }

    function nightSleep(today, yesterday, plan, previousPlan, minute, roleId) {
        const intervals = yesterday.filter(visit => visit.phase === 'sleep')
            .map(visit => ({start: visit.start - minutesPerDay, end: visit.end - minutesPerDay}));
        for (const visit of today.filter(item => item.phase === 'sleep')) {
            const last = intervals.at(-1);
            if (last?.end === visit.start) last.end = visit.end;
            else {
                const start = visit.start === 0 && !previousPlan
                    ? (plan.sleepStartedAt ?? (plan.sleepMin > plan.wakeMin ? plan.sleepMin - minutesPerDay : 0))
                    : visit.start;
                intervals.push({start, end: visit.end});
            }
        }
        const night = intervals.findLast(item => item.start <= minute);
        if (!night) return null;
        const end = Math.min(night.end, minute);
        const ongoing = minute < night.end;
        const date = night.start < 0 ? previousPlan?.date || plan.date : plan.date;
        const stages = sleepStages(night.start, night.end, (roleId || '') + '|' + date, end);
        const asleep = stages.reduce((total, segment) => total + (segment.stage === 0 ? 0 : segment.end - segment.start), 0);
        return {start: night.start, end, ongoing, stages, asleep};
    }

    function activityTotals(visits, places, minute, random) {
        const active = visits.filter(visit => visit.phase !== 'sleep');
        const duration = active.reduce((sum, visit) => sum + visit.end - visit.start, 0);
        const awake = active.reduce((sum, visit) => sum + overlap(visit.start, visit.end, minute), 0);
        const baseline = 5000 + Math.floor(random() * 1201);
        let extra = 0, elapsedExtra = 0, outdoor = 0, elapsedOutdoor = 0;
        const countedPlaces = new Set();

        for (const visit of active) {
            const length = visit.end - visit.start;
            const elapsed = overlap(visit.start, visit.end, minute);
            const pace = visit.phase === 'commute' ? 22 : visit.phase === 'out' ? 8 : 0;
            const newPlace = visit.phase === 'out' && visit.placeId && !countedPlaces.has(visit.placeId);
            if (newPlace) countedPlaces.add(visit.placeId);
            const gain = length * pace + (newPlace ? 520 : 0);
            extra += gain;
            elapsedExtra += gain * elapsed / length;

            for (const segment of visit.segments?.length ? visit.segments : [visit]) {
                if (!/散步|走路|步行|徒步|跑步|运动|健身|骑行/.test(segment.category || '')) continue;
                const start = Math.max(visit.start, segment.start);
                const end = Math.min(visit.end, segment.end);
                extra += overlap(start, end, minutesPerDay) * 16;
                elapsedExtra += overlap(start, end, minute) * 16;
            }

            const place = places.get(visit.placeId);
            if (visit.phase === 'out' && /公园|游乐园|游乐场|主题乐园/.test(place?.name || '')) {
                outdoor += length;
                elapsedOutdoor += elapsed;
            }
        }

        const scale = extra ? Math.min(1, (13000 - baseline) / extra) : 1;
        const ordinary = duration ? baseline * awake / duration + elapsedExtra * scale : 0;
        const parkTarget = 13000 + Math.floor(random() * 2001);
        const parkGain = outdoor ? (parkTarget - (baseline + extra * scale)) * elapsedOutdoor / outdoor : 0;
        const cups = 6 + Math.floor(random() * 4);
        const water = Array.from({length: cups}, (_, index) =>
            duration * (index + .18 + random() * .36) / cups).filter(time => time <= awake).length;
        return {steps: Math.round(ordinary + parkGain), water: duration ? water : 0};
    }

    function snapshot(plan, previousPlan, places, minute, roleId) {
        const visits = schedule(plan);
        const sleep = nightSleep(visits, schedule(previousPlan), plan, previousPlan, minute, roleId);
        const random = randomFor((roleId || '') + '|' + plan.date);
        const {steps, water} = activityTotals(visits, new Map(places.map(place => [place.id, place])), minute, random);
        const score = Math.round(40 * Math.min(1, (sleep?.asleep || 0) / 480) +
            35 * Math.min(1, steps / 10000) + 25 * Math.min(1, water / 8));
        return {sleep, steps, water, score:75 + Math.round(score / 4)};
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function sleepChart(sleep) {
        const chart = element('div', 'partner-health-chart');
        chart.setAttribute('role', 'img');
        chart.setAttribute('aria-label', '模拟睡眠阶段，' + clock(sleep.start) + '至' + clock(sleep.end));
        const labels = element('div', 'partner-health-chart-labels');
        for (const name of stageNames) labels.append(element('span', '', name));
        const plot = element('div', 'partner-health-plot');
        const left = Math.floor(sleep.start / 60) * 60;
        const right = Math.max(left + 60, Math.ceil(sleep.end / 60) * 60);
        const width = right - left;
        const colors = ['awake','rem','light','deep'];
        let previous = null;
        for (const segment of sleep.stages) {
            const block = element('span', 'partner-health-stage');
            block.dataset.stage = segment.stage;
            block.style.left = ((segment.start - left) / width * 100) + '%';
            block.style.width = ((segment.end - segment.start) / width * 100) + '%';
            if (previous && previous.stage !== segment.stage) {
                const connector = element('span', 'partner-health-connector');
                connector.style.left = block.style.left;
                connector.style.top = ((Math.min(previous.stage, segment.stage) + .5) * 25) + '%';
                connector.style.height = (Math.abs(previous.stage - segment.stage) * 25) + '%';
                const upper = colors[Math.min(previous.stage,segment.stage)];
                const lower = colors[Math.max(previous.stage,segment.stage)];
                connector.style.setProperty('--health-connector-top','var(--health-' + upper + ')');
                connector.style.setProperty('--health-connector-bottom','var(--health-' + lower + ')');
                plot.append(connector);
            }
            plot.append(block);
            previous = segment;
        }
        const axis = element('div', 'partner-health-axis');
        axis.append(element('span', '', clock(left)), element('span', '', clock(right)));
        chart.append(labels, plot, axis);
        return chart;
    }

    function sleepCard(sleep) {
        const card = element('section', 'partner-health-sleep');
        const summary = element('div', 'partner-health-sleep-summary');
        const totals = element('div');
        const period = element('div');
        const hours = sleep ? Math.floor(sleep.asleep / 60) : 0;
        const minutes = sleep ? sleep.asleep % 60 : 0;
        totals.append(element('span', 'partner-health-label', '睡眠总时长'),
            element('strong', '', sleep ? hours + ' 小时 ' + minutes + ' 分钟' : '—'));
        period.append(element('span', 'partner-health-label', '夜间睡眠'),
            element('strong', '', sleep ? clock(sleep.start) + (sleep.ongoing ? ' 起' : ' – ' + clock(sleep.end)) : '—'));
        summary.append(totals, period);
        card.append(summary);
        const title = element('h3', '', '模拟睡眠阶段');
        if (sleep?.ongoing) title.append(element('span', 'partner-health-live', '睡眠中'));
        card.append(title, sleep?.stages.length ? sleepChart(sleep) :
            element('p', 'partner-health-empty', sleep?.ongoing ? '睡眠记录刚开始' : '暂无睡眠记录'));
        return card;
    }

    const careTips = {
        before:[
            'NAME 的经期还有三天就到啦，记得提醒她备好卫生巾，多吃点肉，把身体养得好好的。',
            'NAME 的生理期快要来咯，记得提醒她少喝冰饮，注意保暖，提前准备好日用品。',
            '距离 NAME 的经期还有三天，记得提醒她好好吃饭，多吃瘦肉和鸡蛋，别让她委屈自己。',
            'NAME 的生理期快到啦，记得提醒她早点休息，这几天尽量别熬夜，情绪不好就多哄哄她。',
            'NAME 的经期临近，记得多留意她的小情绪，提醒她补充蛋白质，好好照顾自己。'
        ],
        during:[
            'NAME 正在经期，记得提醒她多喝温水，疼的时候帮她热敷小腹，别让她一个人硬扛。',
            'NAME 现在处于生理期，记得提醒她备好卫生巾，注意保暖，累了就好好休息。',
            '经期进行中，记得让 NAME 多吃肉、多吃含铁的食物，不要剧烈运动，也别太逞强。',
            'NAME 现在身体比较虚弱，记得提醒她少碰冷水，好好吃饭，不舒服就及时告诉你。',
            '经期期间，记得多抱抱 NAME、多陪陪她，提醒她按时吃饭，不要太累。'
        ],
        after:[
            'NAME 的经期快要结束啦，记得提醒她继续补充营养，多吃点肉和蔬菜，把体力补回来。',
            '生理期进入尾声，记得提醒 NAME 不要马上剧烈运动，慢慢恢复作息，别着急忙起来。',
            '经期后三天，记得提醒 NAME 好好休息，适当吃些补铁的食物，继续好好照顾自己。',
            'NAME 的生理期快结束了，记得提醒她保持规律饮食，别一下子吃太多冰的。',
            '经期结束后，记得提醒 NAME 继续保暖、好好吃饭，把流失的力气一点点补回来。'
        ]
    };
    const localDateKey = date => [date.getFullYear(),date.getMonth() + 1,date.getDate()]
        .map(value => String(value).padStart(2,'0')).join('-');
    const asLocalDate = key => new Date(key + 'T00:00:00');
    const dateDistance = (from,to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

    async function userPeriod(today = new Date()) {
        const {recorded,predicted} = await window.PeriodPhone.calendar();
        const key = localDateKey(today);
        const active = recorded.find(item => item.start <= key && (!item.end || item.end >= key));
        const ended = recorded.find(item => item.end && item.end < key);
        const remaining = predicted ? dateDistance(key,predicted.start) : null;
        const day = active ? dateDistance(active.start,key) + 1 : null;
        const after = ended ? dateDistance(ended.end,key) : null;
        const phase = active ? 'during' : remaining >= 1 && remaining <= 3 ? 'before'
            : after >= 1 && after <= 3 ? 'after' : null;
        function mark(date) {
            if (recorded.some(item => item.start <= date && (item.end || key) >= date)) return 'recorded';
            if (predicted && date >= key && date >= predicted.start && date <= predicted.end) return 'estimate';
            return 'none';
        }
        return {today,key,predicted,active,remaining,day,phase,mark};
    }

    function periodReading(state,mini) {
        const line = element('span','partner-period-reading');
        if (state.day !== null) {
            line.append(element('span','',mini ? '经期第' : '经期的第'),element('strong','',state.day),element('span','','天'));
        } else if (state.remaining !== null && state.remaining >= 0) {
            line.append(element('span','',mini ? '预计还有' : ''),element('strong','',state.remaining),element('span','','天'));
        } else {
            line.append(element('span','',state.predicted ? '等待更新经期记录' : '暂无经期记录'));
        }
        return line;
    }

    function periodCalendar(state) {
        const focus = state.predicted && !state.active && state.remaining >= 0 ? asLocalDate(state.predicted.start) : state.today;
        const now = new Date(focus.getFullYear(),focus.getMonth(),1);
        const last = new Date(focus.getFullYear(),focus.getMonth()+1,0).getDate();
        const calendar = element('div','partner-period-calendar');
        calendar.append(element('strong','','' + now.getFullYear() + '年' + (now.getMonth()+1) + '月'));
        const grid = element('div','partner-period-calendar-grid');
        for (const weekday of '日一二三四五六') grid.append(element('span','',weekday));
        for (let i = 0; i < now.getDay(); i++) grid.append(element('span'));
        for (let date = 1; date <= last; date++) {
            const key = localDateKey(new Date(now.getFullYear(),now.getMonth(),date));
            const cell = element('span','',date);
            cell.dataset.periodMark = state.mark(key);
            cell.toggleAttribute('data-today',key === state.key);
            grid.append(cell);
        }
        calendar.append(grid);
        return calendar;
    }

    function periodCard(state,person) {
        const card = element('section','partner-period-card');
        card.append(element('h3','','她的经期'));
        const group = element('div','partner-period-card-grid');
        const summary = element('div','partner-period-summary');
        const start = state.active?.start || (state.remaining >= 0 && state.predicted?.start);
        if (start) {
            summary.append(element('span','partner-period-caption',state.active ? '经期的第' : '距离下次生理期还有'));
            const stats = element('div','partner-period-stats');
            const reading = element('span','partner-period-reading');
            reading.append(element('strong','',state.day ?? state.remaining),element('span','','天'));
            const date = element('div','partner-period-estimate');
            date.append(element('span','',state.active ? '开始日期' : '预计开始'),
                element('strong','',shortDate.format(asLocalDate(start))));
            stats.append(reading,date);
            summary.append(stats);
        } else {
            summary.append(periodReading(state,false));
        }
        group.append(summary,periodCalendar(state));
        card.append(group);
        let tip = '记录经期开始日期后，这里会显示经期进度。';
        if (state.phase) {
            const tips = careTips[state.phase];
            const index = Math.floor(randomFor(person.id + '|' + state.key + '|period')() * tips.length);
            tip = tips[index].replace('NAME',() => person.userName || '她');
            if (state.phase === 'before' && state.remaining < 3) {
                tip = tip.replace('还有三天',state.remaining === 1 ? '还有一天' : '还有两天');
            }
        } else if (state.predicted) {
            tip = '记得按自己的感受记录，经期开始和结束的日期都可以补记。';
        }
        card.append(element('p','partner-period-tip','小tips：' + tip));
        return card;
    }

    async function fillPeriodWidget(widget) {
        const heading = element('span','partner-period-widget-title');
        heading.append(element('span','','经期'),element('span','partner-period-flower','✿'));
        widget.replaceChildren(heading);
        try {
            const state = await userPeriod();
            const dots = element('span','partner-period-dots');
            dots.setAttribute('aria-hidden','true');
            const start = new Date(state.today);
            start.setDate(start.getDate() - start.getDay());
            for (let i=0; i<21; i++) {
                const key = localDateKey(start);
                const dot = element('span');
                dot.dataset.periodMark = state.mark(key);
                dot.toggleAttribute('data-today',key === state.key);
                dots.append(dot);
                start.setDate(start.getDate()+1);
            }
            if (widget.isConnected) widget.append(dots,periodReading(state,true));
        } catch {
            if (widget.isConnected) widget.append(element('span','','经期记录暂时无法读取'));
        }
    }

    function metric(type, label, value, unit) {
        const card = element('div', 'partner-health-metric');
        const icon = element('span', 'partner-health-icon');
        icon.dataset.icon = type;
        icon.setAttribute('aria-hidden', 'true');
        const reading = element('div', 'partner-health-value');
        reading.append(element('strong', '', value), element('span', '', unit));
        card.append(icon, element('span', 'partner-health-label', label), reading);
        return card;
    }

    function open(container, person, desktop) {
        const root = element('section', 'partner-health');
        const header = element('header', 'partner-health-header');
        const today = element('time');
        header.append(element('h2', '', '健康'), today);
        const content = element('div', 'partner-health-content');
        root.append(header, content);
        container.replaceChildren(root);
        const phone = root.closest('dialog');
        let timer;
        let periodRequest = 0;

        function refreshPeriod() {
            const request = ++periodRequest;
            userPeriod().then(state => {
                if (!root.isConnected || request !== periodRequest) return;
                const card = periodCard(state,person);
                const current = content.querySelector('.partner-period-card');
                if (current) current.replaceWith(card);
                else content.prepend(card);
            }).catch(console.warn);
        }

        function cleanup() {
            clearTimeout(timer);
            window.removeEventListener('focus', refresh);
            window.removeEventListener('period-records-changed',refreshPeriod);
            document.removeEventListener('visibilitychange', refresh);
            phone?.removeEventListener('close', cleanup);
        }

        function goBack() {
            cleanup();
            desktop();
            return true;
        }
        container.partnerPhoneBack = goBack;
        phone?.addEventListener('close', cleanup, {once: true});
        window.addEventListener('focus', refresh);
        window.addEventListener('period-records-changed',refreshPeriod);
        document.addEventListener('visibilitychange', refresh);

        function refresh() {
            clearTimeout(timer);
            if (!root.isConnected || (phone && !phone.open)) return cleanup();
            const now = new Date(window.GameQuiet?.phoneTime(person.id) ?? Date.now());
            const where = window.WydWhere;
            const plan = where?.loadPlan(person.id);
            today.textContent = shortDate.format(now);
            const period = content.querySelector('.partner-period-card');
            if (plan?.visits?.length) {
                const minute = now.getHours() * 60 + now.getMinutes();
                const result = snapshot(plan, where.loadYesterdayPlan(person.id), where.PLACES, minute, person.id);
                const metrics = element('div', 'partner-health-metrics');
                metrics.append(metric('steps', '步数', number.format(result.steps), '步'),
                    metric('sleep', '睡眠', result.sleep ? (result.sleep.asleep / 60).toFixed(1) : '—', '小时'),
                    metric('water', '喝水', result.water, '杯'),
                    metric('score', '健康评分', result.score, '%'));
                content.replaceChildren(...(period ? [period] : []),sleepCard(result.sleep),metrics);
            } else {
                content.replaceChildren(...(period ? [period] : []),element('p','partner-health-empty','暂无活动记录'));
            }
            refreshPeriod();
            timer = setTimeout(refresh, 60000 - (Date.now() % 60000) + 50);
        }
        refresh();
    }

    window.PartnerHealth = {open,fillPeriodWidget};
})();
