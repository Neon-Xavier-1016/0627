(() => {
    const controllers = new Map();
    const allDays = [0,1,2,3,4,5,6];
    const weekdays = [1,2,3,4,5];
    const dayNames = ['日','一','二','三','四','五','六'];
    const random = (min,max) => min + Math.floor(Math.random() * (max-min+1));
    const pad = value => String(value).padStart(2,'0');
    const clock = value => pad(Math.floor(value/60)) + ':' + pad(value%60);
    const activities = [
        ['开会提醒', [[9,11],[14,16]], 'work'], ['打卡', [[8,9],[17,18]], 'work'],
        ['专注工作', [[9,11],[13,16]], 'work'], ['午休闹钟', [[12,13]], 'work'],
        ['喝水提醒', [[9,11],[14,17]], 'daily'], ['运动闹钟', [[6,8],[18,21]], 'some'],
        ['做饭闹钟', [[11,12],[17,19]], 'daily'], ['做家务', [[9,11],[18,20]], 'some'],
        ['阅读', [[19,22]], 'some'], ['学习', [[18,22]], 'some'],
        ['预约抢票', [[8,20]], 'once'], ['周边', [[8,19]], 'once'],
        ['睡前闹钟', [[21,23]], 'daily'], ['出门', [[7,10],[13,17]], 'some'],
        ['收衣服', [[16,19]], 'some'], ['浇花', [[6,9],[17,19]], 'some']
    ];

    function element(tag, cls, text) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    }

    function button(label, cls, action) {
        const el = element('button',cls,label);
        el.type = 'button';
        el.onclick = action;
        return el;
    }

    function nextOccurrence(alarm, after = Date.now()) {
        const date = new Date(after);
        if (alarm.date) {
            const [year,month,day] = alarm.date.split('-').map(Number);
            const next = new Date(year,month-1,day,Math.floor(alarm.time/60),alarm.time%60);
            return +next > after ? +next : null;
        }
        date.setHours(Math.floor(alarm.time/60),alarm.time%60,0,0);
        for (let offset = 0; offset <= 7; offset++) {
            if (+date > after && (!alarm.days.length || alarm.days.includes(date.getDay()))) return +date;
            date.setDate(date.getDate()+1);
        }
        return null;
    }

    function roleAlarm(person, occupied) {
        const options = activities.filter(([category]) => !occupied.has(category));
        if (!options.length) return null;
        const [category,windows,repeat] = options[random(0,options.length-1)];
        const [min,max] = windows[random(0,windows.length-1)];
        const time = random(min,max)*60 + (category === '周边' ? 55 : random(0,11)*5);
        const label = category === '周边' ? '抢' + person.userName + '的周边' : category;
        const days = repeat === 'work' ? weekdays : repeat === 'daily' ? allDays :
            repeat === 'some' && random(0,1) ? [random(1,3),random(4,6)] : [];
        const alarm = {id:'auto-' + Date.now() + '-' + random(1,1e6), category, label,time,days,
            enabled:random(1,10)>2, source:'role',snooze:true,minutes:9};
        alarm.nextAt = alarm.enabled ? nextOccurrence(alarm) : null;
        return alarm;
    }

    function oneTimeDay(alarm) {
        if (!alarm.enabled || alarm.date || alarm.days.length || !alarm.nextAt) return '';
        const now = new Date();
        const tomorrow = new Date(now);
        tomorrow.setDate(now.getDate() + 1);
        const day = new Date(alarm.nextAt).toDateString();
        if (day === now.toDateString()) return ' · 今天响';
        if (day === tomorrow.toDateString()) return ' · 明天响';
        return '';
    }

    function repeatLabel(alarm) {
        if (alarm.date) return alarm.date;
        if (alarm.days.length === 7) return '每天';
        if (alarm.days.length === 5 && weekdays.every(day => alarm.days.includes(day))) return '工作日';
        return alarm.days.length ? '周' + [...alarm.days].sort().map(day=>dayNames[day]).join('、') : '仅一次';
    }

    function track(person) {
        const base = 'partnerPhoneAlarms:' + (person.id || 'primary');
        const key = typeof getStorageKey === 'function' ? getStorageKey(base) : base;
        if (controllers.has(key)) return controllers.get(key);
        let saved;
        try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
        const model = saved?.alarms && Number.isFinite(saved.nextChange) ? saved :
            {alarms:[], sleep:{id:'sleep',label:'起床闹钟',time:450,days:allDays,enabled:false,snooze:true,minutes:9},
                nextChange:Date.now() + random(6,30)*3600000};
        if (model.nextChange > Date.now() + 30 * 3600000) {
            model.nextChange = Date.now() + random(6,30)*3600000;
        }
        if (!saved && random(1,10) > 4) {
            const first = roleAlarm(person,new Set());
            if (first) model.alarms.push(first);
        }
        let timer;
        const all = () => [model.sleep,...model.alarms];
        const controller = { model, render:null, save, tick };
        controllers.set(key,controller);

        function reschedule() {
            clearTimeout(timer);
            const dates = [model.nextChange,...all().flatMap(alarm =>
                [alarm.enabled ? alarm.nextAt : null,alarm.snoozeAt].filter(Number.isFinite))];
            timer = setTimeout(tick,Math.max(0,Math.min(...dates)-Date.now()));
        }

        function save() {
            try { localStorage.setItem(key, JSON.stringify(model)); } catch {}
            reschedule();
        }

        function notify(alarm) {
            const host = document.querySelector('.partner-phone[open]') || document.body;
            const notice = element('div','partner-alarm-toast');
            notice.setAttribute('role','alert');
            const dismiss = () => notice.remove();
            notice.append(element('strong','',person.name + '的闹钟 · ' + alarm.label),button('停止','',dismiss));
            if (alarm.snooze) notice.append(button('稍后提醒','',() => {
                alarm.snoozeAt = Date.now() + alarm.minutes * 60000;
                save();
                dismiss();
            }));
            host.append(notice);
        }

        function tick() {
            if (window.GameQuiet?.phoneTime(person.id) !== undefined) {
                clearTimeout(timer);
                timer = setTimeout(tick,15000);
                return;
            }
            const now = Date.now();
            if (typeof getStorageKey === 'function' && getStorageKey(base) !== key) {
                clearTimeout(timer);
                controllers.delete(key);
                return;
            }
            let changed = false;
            for (const alarm of all()) {
                const scheduled = alarm.enabled && alarm.nextAt && alarm.nextAt <= now;
                const snoozed = alarm.snoozeAt && alarm.snoozeAt <= now;
                if (!scheduled && !snoozed) continue;
                const due = snoozed ? alarm.snoozeAt : alarm.nextAt;
                if (snoozed) alarm.snoozeAt = null;
                if (scheduled) {
                    alarm.enabled = Boolean(alarm.days.length && !alarm.date);
                    alarm.nextAt = alarm.enabled ? nextOccurrence(alarm,now) : null;
                }
                if (now - due < 10 * 60000) notify(alarm);
                changed = true;
            }
            if (model.nextChange <= now) {
                const generated = model.alarms.filter(alarm=>alarm.source==='role');
                const picked = generated[random(0,Math.max(0,generated.length-1))];
                const chance = Math.random();
                if (chance < .35 && generated.length < 8) {
                    const alarm = roleAlarm(person,new Set(generated.map(item=>item.category)));
                    if (alarm) model.alarms.push(alarm);
                } else if (picked && chance < .52) {
                    picked.enabled = !picked.enabled;
                    picked.nextAt = picked.enabled ? nextOccurrence(picked,now) : null;
                } else if (picked && chance < .63) model.alarms = model.alarms.filter(alarm=>alarm !== picked);
                model.nextChange = now + random(6,30)*3600000;
                changed = true;
            }
            save();
            if (changed) controller.render?.();
        }

        tick();
        return controller;
    }

    function open(container,person,desktop) {
        const controller = track(person);
        const model = controller.model;
        let editing = false;
        let view;
        const goDesktop = () => { controller.render = null; desktop(); };
        function screen(title, back) {
            container.partnerPhoneBack = () => { back(); return true; };
            view = element('div','partner-alarm-page');
            const top = element('header','partner-alarm-top');
            const heading = element('h2','',title);
            top.append(heading);
            view.append(top);
            container.replaceChildren(view);
            return top;
        }

        function toggle(alarm) {
            alarm.enabled = !alarm.enabled;
            alarm.snoozeAt = null;
            alarm.nextAt = alarm.enabled ? nextOccurrence(alarm) : null;
            if (!alarm.nextAt) alarm.enabled = false;
            controller.save();
            list();
        }

        function switchButton(alarm, change) {
            const el = button('','partner-alarm-switch',change);
            el.setAttribute('role','switch');
            el.setAttribute('aria-label',alarm.label);
            el.setAttribute('aria-checked',String(alarm.enabled));
            return el;
        }

        function list() {
            const top = screen('闹钟',goDesktop);
            const tools = element('div','partner-alarm-tools');
            const edit = button(editing ? '完成' : '编辑','',() => { editing = !editing; list(); });
            const add = button('＋','partner-alarm-add',() => editor());
            add.setAttribute('aria-label','添加闹钟');
            tools.append(edit,add);
            top.append(tools);
            const sleep = element('section','partner-alarm-section');
            sleep.append(element('h3','','睡眠 · 起床闹钟'));
            const sleepRow = element('div','partner-alarm-row partner-alarm-sleep');
            sleepRow.append(element('strong','',model.sleep.enabled ? clock(model.sleep.time) : '无闹钟'),
                button('更改','',() => editor(model.sleep,true)));
            sleep.append(sleepRow);
            const others = element('section','partner-alarm-section');
            others.append(element('h3','','其他'));
            for (const alarm of [...model.alarms].sort((a,b)=>a.time-b.time)) {
                const row = element('div','partner-alarm-row');
                row.dataset.enabled = String(alarm.enabled);
                const label = button('','partner-alarm-label',() => editor(alarm));
                label.append(element('strong','',clock(alarm.time)),
                    element('small','',alarm.label + ' · ' + repeatLabel(alarm) + oneTimeDay(alarm)));
                row.append(label);
                if (editing) row.append(button('删除','partner-alarm-delete',() => {
                    model.alarms = model.alarms.filter(item=>item !== alarm);
                    controller.save();
                    list();
                }));
                else row.append(switchButton(alarm,() => toggle(alarm)));
                others.append(row);
            }
            if (!model.alarms.length) others.append(element('p','partner-alarm-empty','暂无闹钟'));
            view.append(sleep,others);
            controller.render = () => { if (view.isConnected) list(); };
        }

        function editor(original, sleep = false) {
            controller.render = null;
            const now = new Date();
            const draft = original ? {...original,days:[...original.days]} :
                {id:'manual-' + Date.now(),label:'',time:now.getHours()*60+now.getMinutes(),days:[],enabled:true,snooze:true,minutes:9};
            const top = screen(sleep ? '更改起床闹钟' : original ? '编辑闹钟' : '添加闹钟',list);
            top.classList.add('partner-alarm-editor-top');
            const fields = element('form','partner-alarm-editor');
            const cancel = button('取消','',list);
            const accept = button('保存','partner-alarm-save',() => fields.requestSubmit());
            top.prepend(cancel);
            top.append(accept);
            const wheel = element('div','partner-alarm-wheel');
            function column(label,count,value) {
                const track = element('div','partner-alarm-wheel-column');
                track.tabIndex = 0;
                track.setAttribute('aria-label',label);
                for(let i=0;i<count;i++) track.append(button(pad(i),'',() => { track.scrollTop = i*37; }));
                wheel.append(track);
                track.scrollTop = value * 37;
                requestAnimationFrame(()=>{ if (track.isConnected) track.scrollTop = value * 37; });
                return () => Math.max(0,Math.min(count-1,Math.round(track.scrollTop/37)));
            }
            const hour = column('小时',24,Math.floor(draft.time/60));
            const minute = column('分钟',60,draft.time%60);
            fields.append(wheel);
            const group = element('div','partner-alarm-group');
            const row = (label, control) => {
                const item = element('label','partner-alarm-field');
                item.append(element('span','',label),control);
                group.append(item);
            };
            let name, date, repeats;
            if (sleep) row('起床闹钟',switchButton(draft,event => {
                draft.enabled = !draft.enabled;
                event.currentTarget.setAttribute('aria-checked',String(draft.enabled));
            }));
            else {
                repeats = element('select');
                for(const [id,text] of [['once','永不'],['daily','每天'],['work','工作日'],['days','指定星期'],['date','指定日期']]){
                    const option = element('option','',text);
                    option.value = id;
                    repeats.append(option);
                }
                repeats.value = draft.date ? 'date' : draft.days.length === 7 ? 'daily' :
                    draft.days.length === 5 && weekdays.every(day=>draft.days.includes(day)) ? 'work' : draft.days.length ? 'days' : 'once';
                row('重复',repeats);
                const choices = element('div','partner-alarm-week');
                allDays.forEach(day=>{
                    const choose = button(dayNames[day],'',()=>{
                        draft.days = draft.days.includes(day) ? draft.days.filter(value=>value!==day) : [...draft.days,day];
                        choose.setAttribute('aria-pressed',String(draft.days.includes(day)));
                    });
                    choose.setAttribute('aria-label','星期' + dayNames[day]);
                    choose.setAttribute('aria-pressed',String(draft.days.includes(day)));
                    choices.append(choose);
                });
                group.append(choices);
                date = element('input');
                date.type = 'date';
                date.value = draft.date || '';
                row('日期',date);
                function repeatFields() {
                    choices.hidden = repeats.value !== 'days';
                    date.parentElement.hidden = repeats.value !== 'date';
                    date.required = repeats.value === 'date';
                }
                repeats.onchange = repeatFields;
                repeatFields();
                name = element('input');
                name.value = draft.label;
                name.placeholder = '闹钟';
                name.maxLength = 45;
                row('标签',name);
            }
            const length = element('input');
            length.type = 'number';
            length.min = 1;
            length.max = 60;
            length.required = true;
            length.value = draft.minutes;
            row('稍后提醒',switchButton({...draft,label:'稍后提醒',enabled:draft.snooze},event=>{
                draft.snooze = !draft.snooze;
                event.currentTarget.setAttribute('aria-checked',String(draft.snooze));
                length.disabled = !draft.snooze;
                length.parentElement.hidden = !draft.snooze;
            }));
            row('稍后提醒时长（分钟）',length);
            length.parentElement.hidden = !draft.snooze;
            length.disabled = !draft.snooze;
            const feedback = element('p','partner-alarm-empty');
            feedback.setAttribute('role','status');
            fields.append(group,feedback);
            fields.onsubmit = event => {
                event.preventDefault();
                draft.time = hour()*60+minute();
                draft.minutes = Number(length.value);
                if (!sleep) {
                    draft.label = name.value.trim() || '闹钟';
                    draft.days = repeats.value === 'daily' ? allDays : repeats.value === 'work' ? weekdays :
                        repeats.value === 'days' ? draft.days : [];
                    if (repeats.value === 'days' && !draft.days.length) {
                        feedback.textContent = '至少选择一天';
                        return;
                    }
                    draft.date = repeats.value === 'date' ? date.value : '';
                    draft.source = 'user';
                }
                draft.snoozeAt = null;
                draft.nextAt = draft.enabled ? nextOccurrence(draft) : null;
                if (draft.date && !nextOccurrence(draft)) {
                    feedback.textContent = '请选择未来的日期和时间';
                    return;
                }
                if (sleep) model.sleep = draft;
                else if (original) model.alarms = model.alarms.map(alarm=>alarm === original ? draft : alarm);
                else model.alarms.push(draft);
                controller.save();
                list();
            };
            view.append(fields);
        }

        list();
    }

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) for (const controller of controllers.values()) controller.tick();
    });
    window.addEventListener('partner-phone-close', () => controllers.forEach(controller => controller.tick()));
    window.PartnerAlarm = {open,track};
})();
