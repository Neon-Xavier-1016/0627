(() => {
    const minutesPerDay = 1440;
    const number = new Intl.NumberFormat('zh-CN');
    const shortDate = new Intl.DateTimeFormat('zh-CN', {month: 'long', day: 'numeric'});
    const stageNames = ['清醒', '快速眼动', '浅睡', '深睡'];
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
        if (plan?.goOut === false && bedtime > plan.wakeMin && bedtime < minutesPerDay &&
            !visits.some(visit => visit.phase === 'sleep' && visit.start >= bedtime)) {
            return visits.map(visit => ({...visit, end: Math.min(visit.end, bedtime)}))
                .filter(visit => visit.start < visit.end)
                .concat({start: bedtime, end: minutesPerDay, phase: 'sleep'});
        }
        return visits;
    }

    function sleepStages(start, end, key, until) {
        const random = randomFor(key + '|sleep|' + clock(start));
        const segments = [];
        let cursor = start;
        // Use longer deep-sleep blocks early and longer REM blocks later in the night.
        for (let cycle = 0; cursor < end; cycle++) {
            const stages = [[2, 15 + random() * 16],
                [cycle > 2 ? 2 : 3, cycle > 2 ? 23 + random() * 16 : 25 + random() * 18],
                [2, 12 + random() * 14], [1, 10 + cycle * 3 + random() * 8]];
            if (cycle > 0 && random() < .78) stages.push([0, 2 + random() * 5]);
            for (const [stage, length] of stages) {
                const next = Math.min(end, cursor + Math.round(length));
                if (next > cursor && until > cursor) segments.push({stage, start: cursor, end: Math.min(next, until)});
                cursor = next;
            }
        }
        return segments;
    }

    function nightSleep(today, yesterday, plan, previousPlan, minute, roleId) {
        const intervals = yesterday.filter(visit => visit.phase === 'sleep')
            .map(visit => ({start: visit.start - minutesPerDay, end: visit.end - minutesPerDay}));
        for (const visit of today.filter(item => item.phase === 'sleep')) {
            const last = intervals.at(-1);
            if (last?.end === visit.start) last.end = visit.end;
            else {
                const start = visit.start === 0 && !previousPlan && plan.sleepMin > plan.wakeMin
                    ? plan.sleepMin - minutesPerDay : visit.start;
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

        function cleanup() {
            clearTimeout(timer);
            window.removeEventListener('focus', refresh);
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
        document.addEventListener('visibilitychange', refresh);

        function refresh() {
            clearTimeout(timer);
            if (!root.isConnected || (phone && !phone.open)) return cleanup();
            const now = new Date(window.GameQuiet?.phoneTime(person.id) ?? Date.now());
            const where = window.WydWhere;
            const plan = where?.loadPlan(person.id);
            today.textContent = shortDate.format(now);
            if (plan?.visits?.length) {
                const minute = now.getHours() * 60 + now.getMinutes();
                const result = snapshot(plan, where.loadYesterdayPlan(person.id), where.PLACES, minute, person.id);
                const metrics = element('div', 'partner-health-metrics');
                metrics.append(metric('steps', '步数', number.format(result.steps), '步'),
                    metric('sleep', '睡眠', result.sleep ? (result.sleep.asleep / 60).toFixed(1) : '—', '小时'),
                    metric('water', '喝水', result.water, '杯'),
                    metric('score', '健康评分', result.score, '%'));
                content.replaceChildren(sleepCard(result.sleep), metrics);
            } else {
                content.replaceChildren(element('p', 'partner-health-empty', '暂无活动记录'));
            }
            timer = setTimeout(refresh, 60000 - (Date.now() % 60000) + 50);
        }
        refresh();
    }

    window.PartnerHealth = {open};
})();
