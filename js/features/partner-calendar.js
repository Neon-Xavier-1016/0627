
(() => {
    const DAY = 86400000;
    const weekdays = ['一','二','三','四','五','六','日'];
    const groups = [
        ['#efb7c9',['体检','复诊']],
        ['#f5cea2',['取件','缴费','理发','采购','干洗','修表']],
        ['#aad9b9',['健身','读书']],
        ['#cabbec',['见面','通话','寄礼','赴约','聚会']],
        ['#a9d8ea',['散步','探店','看展','野餐','打卡','逛街','短途','露营']],
        ['#b8c9df',['面试','出差','休假']]
    ];
    const palette = ['浅粉','浅杏','浅绿','浅紫','浅蓝','灰蓝'];
    const defaultColor = '#c7bddc';
    const labels = new Map(groups.flatMap(([color,names]) => names.map(name => [name,color])));
    const monthNames = ['一','二','三','四','五','六','七','八','九','十','十一','十二'];
    const lunarFormat = new Intl.DateTimeFormat('zh-CN-u-ca-chinese',{month:'long',day:'numeric',timeZone:'UTC'});
    const countDay = date => Math.floor(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()) / DAY);
    const utc = day => new Date(day * DAY);
    const iso = day => utc(day).toISOString().slice(0,10);
    const fromISO = value => Date.parse(value + 'T00:00:00Z') / DAY;
    const monday = day => day - (utc(day).getUTCDay() + 6) % 7;
    const monthOf = day => utc(day).getUTCFullYear() * 12 + utc(day).getUTCMonth();
    const startMonth = month => Date.UTC(Math.floor(month / 12),month % 12,1) / DAY;
    const lunarDays = ['','初一','初二','初三','初四','初五','初六','初七','初八','初九','初十','十一','十二','十三','十四','十五','十六','十七','十八','十九','二十','廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十'];

    function lunar(day,full = false) {
        const parts = lunarFormat.formatToParts(utc(day));
        const month = parts.find(part => part.type === 'month')?.value || '';
        const number = Number(parts.find(part => part.type === 'day')?.value);
        const text = lunarDays[number] || '';
        return full ? month + text : number === 1 ? month : text;
    }

    function node(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text != null) element.textContent = text;
        return element;
    }

    function button(text, handler, className = 'modal-btn modal-btn-secondary') {
        const element = node('button',className,text);
        element.type = 'button';
        element.onclick = handler;
        return element;
    }

    function eventColor(item) {
        return groups.some(([color]) => color === item.color) ? item.color : labels.get(item.mark) || defaultColor;
    }

    function randomFor(key) {
        let value = 2166136261;
        for (const char of key) value = Math.imul(value ^ char.charCodeAt(0),16777619);
        return () => ((value = (Math.imul(value,1664525) + 1013904223) >>> 0) / 4294967296);
    }

    function rollWeek(week,key) {
        const random = randomFor(key + ':' + week);
        const offsets = [0,1,2,3,4,5,6];
        const choices = [...labels.keys()];
        const count = 2 + Math.floor(random() * 2);
        const events = [];
        for (let i = 0; i < count; i++) {
            const start = week + offsets.splice(Math.floor(random() * offsets.length),1)[0];
            const howMany = random() < .16 ? 2 : 1;
            for (let j = 0; j < howMany; j++) {
                const title = choices.splice(Math.floor(random() * choices.length),1)[0];
                const long = ['出差','休假','露营'].includes(title) && random() < .55;
                const hour = Math.floor(random() * 10) + 9;
                events.push({id:'auto:' + week + ':' + i + ':' + j,title,mark:title,
                    start,end:start + (long ? 1 + Math.floor(random() * 3) : 0),
                    startTime:String(hour).padStart(2,'0') + ':00',endTime:String(hour+1).padStart(2,'0') + ':00',
                    allDay:long});
            }
        }
        return events;
    }

    let writes = Promise.resolve();
    function update(key,change,today) {
        const request = writes.catch(() => {}).then(async () => {
            const stored = await localforage.getItem(key);
            const state = stored || {events:[],nextWeek:monday(today)};
            const previousWeek = state.nextWeek;
            if (change) change(state);
            if (state.nextWeek <= monday(today)) {
                for (let week = state.nextWeek; week <= today; week += 7) {
                    state.events.push(...rollWeek(week,key));
                }
                state.nextWeek = monday(today) + 7;
            }
            if (!stored || change || state.nextWeek !== previousWeek) await localforage.setItem(key,state);
            return state.events;
        });
        writes = request;
        return request;
    }

    function periodType(period,day,today) {
        const key = iso(day);
        if (period.recorded.some(item => item.start <= key && key <= (item.end || iso(today)))) return 'recorded';
        if (period.predicted && day >= today && period.predicted.start <= key && key <= period.predicted.end) return 'predicted';
        return '';
    }

    function weekdayRow() {
        const row = node('div','partner-calendar-weekdays');
        row.append(...weekdays.map(day => node('span','',day)));
        return row;
    }

    function icon() {
        const tile = node('span','partner-mail-app-icon partner-calendar-icon');
        tile.setAttribute('aria-hidden','true');
        const today = utc(countDay(new Date()));
        tile.append(node('span','','星期' + '日一二三四五六'[today.getUTCDay()]),node('strong','',today.getUTCDate()));
        return tile;
    }

    function widget(shape,photo,open,choose,background) {
        const today = countDay(new Date());
        const month = monthOf(today);
        const first = startMonth(month);
        const card = node('div','partner-calendar-widget hs-frosted-background');
        if (background) {
            card.setAttribute('data-calendar-background','');
            card.style.setProperty('--calendar-wallpaper','url(' + JSON.stringify(background) + ')');
        }
        const mini = button('',open,'partner-calendar-mini');
        mini.setAttribute('aria-label','打开日历');
        const heading = node('div','partner-calendar-mini-heading');
        heading.append(node('strong','',iso(today).slice(0,7).replace('-','/')),node('span','',lunar(today,true)));
        const grid = node('div','partner-calendar-mini-grid');
        for (let start = monday(first); start < startMonth(month+1); start += 7) {
            for (let offset = 0; offset < 7; offset++) {
                const day = start + offset;
                const cell = node('span','',utc(day).getUTCDate());
                cell.dataset.calendarMiniDay = day;
                cell.toggleAttribute('data-today',day === today);
                cell.toggleAttribute('data-other',monthOf(day) !== month);
                grid.append(cell);
            }
        }
        mini.append(heading,weekdayRow(),grid);
        card.append(mini);
        if (shape === 'wide') {
            const frame = button('',choose,'partner-calendar-polaroid');
            frame.setAttribute('aria-label','选择日历照片');
            if (photo) {
                const picture = node('img');
                picture.alt = '';
                picture.src = photo;
                frame.append(picture);
            } else frame.append(node('span','','＋'));
            card.append(frame);
        }
        return card;
    }

    function paintPeriod(widget,period) {
        const today = countDay(new Date());
        for (const cell of widget.querySelectorAll('[data-calendar-mini-day]')) {
            const status = periodType(period,Number(cell.dataset.calendarMiniDay),today);
            if (status) cell.dataset.cycle = status;
            else delete cell.dataset.cycle;
        }
    }

    function open(container,person,desktop,dialog) {
        const key = getStorageKey('partner-calendar:' + person.id);
        const today = countDay(new Date());
        let selected = today;
        let events = [];
        let period = {recorded:[],predicted:null};
        let firstMonth = monthOf(today) - 1;
        let lastMonth = monthOf(today) + 2;
        const phone = container.closest('.partner-phone');
        const listeners = new AbortController();
        const board = node('section','partner-calendar-page');
        board.setAttribute('aria-label','日历');
        const head = node('header','partner-calendar-header');
        const top = node('div','partner-calendar-top');
        const year = button('',jump,'partner-calendar-control');
        const add = button('＋',() => edit(null,add),'partner-calendar-control');
        add.setAttribute('aria-label','新增日程');
        const heading = node('h2');
        top.append(year,add);
        head.append(top,heading,weekdayRow());
        const scroller = node('div','partner-calendar-scroll');
        const now = button('今天',() => {
            selected = countDay(new Date());
            goTo(selected);
        },'partner-calendar-control partner-calendar-today');
        board.append(head,scroller,now);
        container.replaceChildren(board);
        container.partnerPhoneBack = () => {listeners.abort(); desktop(); return true;};
        phone.addEventListener('close',() => listeners.abort(),{once:true,signal:listeners.signal});
        let shownMonth = monthOf(today);

        function setMonth(month) {
            shownMonth = month;
            year.textContent = Math.floor(month/12) + '年';
            year.setAttribute('aria-label',year.textContent + '，跳转月份');
            heading.textContent = monthNames[month % 12] + '月';
        }



        function monthView(month) {
            const section = node('section','partner-calendar-month');
            section.dataset.month = month;
            const first = startMonth(month);
            const last = startMonth(month+1) - 1;
            section.append(node('h3','',month % 12 + 1 + '月'));
            const monthly = events.filter(event => event.start <= last && event.end >= first);
            for (let start = monday(first); start <= last; start += 7) {
                const week = node('div','partner-calendar-week');
                const days = node('div','partner-calendar-days');
                const marks = node('div','partner-calendar-bands');
                const low = Math.max(first,start);
                const high = Math.min(last,start+6);
                const lanes = [];
                for (const event of monthly.filter(item => item.end > item.start && item.start <= high && item.end >= low)
                    .sort((a,b) => a.start - b.start || b.end - a.end)) {
                    const startAt = Math.max(low,event.start);
                    const stopAt = Math.min(high,event.end);
                    let lane = lanes.findIndex(end => end < startAt);
                    if (lane === -1) lane = lanes.length;
                    lanes[lane] = stopAt;
                    const bar = node('span','partner-calendar-band');
                    bar.style.gridColumn = (startAt-start+1) + ' / ' + (stopAt-start+2);
                    bar.style.gridRow = lane + 1;
                    bar.style.backgroundColor = eventColor(event);
                    bar.title = event.title;
                    marks.append(bar);
                }
                for (let day = start; day < start + 7; day++) {
                    if (day < low || day > high) {
                        days.append(node('span'));
                        continue;
                    }
                    const marksToday = monthly.filter(event => event.start === day && event.end === day);
                    const dayButton = button('',() => detail(day,dayButton),'partner-calendar-day');
                    dayButton.dataset.day = day;
                    dayButton.toggleAttribute('data-today',day === today);
                    dayButton.toggleAttribute('data-selected',day === selected);
                    dayButton.setAttribute('aria-label',iso(day) + ' ' + lunar(day,true));
                    const date = node('span','partner-calendar-date');
                    date.append(node('strong','',utc(day).getUTCDate()),node('small','',lunar(day)));
                    dayButton.append(date);
                    const indicators = node('span','partner-calendar-indicators');
                    if (marksToday.length) {
                        const dots = node('span','partner-calendar-dots');
                        for (const event of marksToday) {
                            const dot = node('i');
                            dot.style.backgroundColor = eventColor(event);
                            dots.append(dot);
                        }
                        indicators.append(dots);
                    }
                    const cycle = periodType(period,day,today);
                    if (cycle) {
                        date.dataset.cycle = cycle;
                        date.title = cycle === 'recorded' ? '经期' : '预计经期';
                    }
                    dayButton.append(indicators);
                    days.append(dayButton);
                }
                week.append(days,marks);
                section.append(week);
            }
            return section;
        }

        function draw() {
            scroller.replaceChildren(...Array.from({length:lastMonth-firstMonth+1},(_,i) => monthView(firstMonth+i)));
        }

        function goTo(day, redraw = false) {
            const month = monthOf(day);
            if (month < firstMonth || month > lastMonth) {
                firstMonth = month - 1;
                lastMonth = month + 2;
                redraw = true;
            }
            if (redraw) draw();
            const before = scroller.querySelector('[data-selected]');
            before?.removeAttribute('data-selected');
            scroller.querySelector('[data-day="' + selected + '"]')?.setAttribute('data-selected','');
            const target = scroller.querySelector('[data-month="' + month + '"]');
            scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
            setMonth(month);
        }

        scroller.addEventListener('scroll',() => {
            const top = scroller.getBoundingClientRect().top;
            const section = [...scroller.children].find(child => child.getBoundingClientRect().bottom > top + 24);
            if (section) setMonth(Number(section.dataset.month));
            if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 140) {
                scroller.append(monthView(++lastMonth));
            } else if (scroller.scrollTop < 60) {
                const previous = scroller.scrollHeight;
                scroller.prepend(monthView(--firstMonth));
                scroller.scrollTop += scroller.scrollHeight - previous;
            }
        },{passive:true});

        function jump() {
            const picker = dialog('跳转月份',year);
            if (!picker) return;
            const value = node('input','modal-input');
            value.type = 'month';
            value.value = iso(startMonth(shownMonth)).slice(0,7);
            value.required = true;
            value.setAttribute('aria-label','选择月份');
            const submit = node('button','modal-btn modal-btn-primary','前往');
            submit.type = 'submit';
            picker.body.append(value,button('取消',picker.close),submit);
            picker.body.onsubmit = event => {
                event.preventDefault();
                const date = fromISO(value.value + '-01');
                if (!Number.isFinite(date)) return;
                selected = date;
                picker.close();
                goTo(date);
            };
        }

        function detail(day,opener) {
            selected = day;
            scroller.querySelector('[data-selected]')?.removeAttribute('data-selected');
            opener.setAttribute('data-selected','');
            const picker = dialog(iso(day) + ' · ' + lunar(day),opener);
            if (!picker) return;
            picker.body.classList.add('calendar-day-detail');
            const chips = node('div','calendar-day-chips');
            const matches = events.filter(event => event.start <= day && event.end >= day);
            const cycle = periodType(period,day,today);
            if (cycle) {
                const chip = node('span','calendar-day-chip',cycle === 'recorded' ? '经期' : '预计经期');
                chip.style.setProperty('--calendar-chip','#eb849f');
                chips.append(chip);
            }
            for (const item of matches) {
                const row = button(item.title + ' · ' + (item.allDay ? '全天' : item.startTime + '–' + item.endTime),() => {
                    picker.close();
                    edit(item,opener);
                },'calendar-day-chip');
                row.style.setProperty('--calendar-chip',eventColor(item));
                chips.append(row);
            }
            if (!matches.length && !cycle) chips.append(node('p','hs-hint','这一天暂无日程'));
            const actions = node('div','calendar-day-actions');
            actions.append(button('新增',() => {picker.close(); edit(null,opener);}),button('关闭',picker.close));
            picker.body.append(chips,actions);
        }

        function edit(item,opener) {
            const picker = dialog(item ? '编辑日程' : '新增日程',opener);
            if (!picker) return;
            picker.body.classList.add('partner-calendar-form');
            const input = (type,value,label) => {
                const field = node('input','modal-input');
                field.type = type;
                field.value = value;
                field.setAttribute('aria-label',label);
                return field;
            };
            const title = input('text',item?.title || '','标题');
            title.placeholder = '标题';
            title.required = true;
            title.maxLength = 80;
            const first = input('date',iso(item?.start ?? selected),'开始日期');
            const last = input('date',iso(item?.end ?? selected),'结束日期');
            first.required = last.required = true;
            const startTime = input('time',item?.startTime || '09:00','开始时间');
            const endTime = input('time',item?.endTime || '10:00','结束时间');
            const allDay = input('checkbox','','全天');
            allDay.checked = item?.allDay || false;
            allDay.className = 'partner-calendar-switch';
            allDay.setAttribute('role','switch');
            const marks = node('fieldset','partner-calendar-colors');
            marks.setAttribute('aria-label','标记颜色');
            const selectedColor = item ? eventColor(item) : defaultColor;
            for (const [index,color] of [defaultColor,...groups.map(([value]) => value)].entries()) {
                const choice = node('label','partner-calendar-color');
                const name = index ? palette[index-1] : '默认颜色';
                choice.style.setProperty('--calendar-swatch',color);
                choice.title = name;
                const radio = input('radio',color,name);
                radio.name = 'color';
                radio.checked = color === selectedColor;
                choice.append(radio,node('span'));
                marks.append(choice);
            }
            const fields = node('div','partner-calendar-fields');
            for (const [label,...controls] of [['开始',first,startTime],['结束',last,endTime],['全天',allDay],['标记',marks]]) {
                const row = node('div','partner-calendar-field');
                row.append(node('span','',label),...controls);
                fields.append(row);
            }
            const refresh = () => {
                startTime.hidden = endTime.hidden = allDay.checked;
                startTime.required = endTime.required = !allDay.checked;
            };
            refresh();
            allDay.onchange = refresh;
            first.onchange = () => {
                if (last.value < first.value) last.value = first.value;
            };
            const actions = node('div','partner-calendar-actions');
            const save = node('button','modal-btn modal-btn-primary','保存');
            save.type = 'submit';
            const status = node('p','hs-hint');
            status.setAttribute('role','status');
            const commit = async change => {
                for (const control of actions.querySelectorAll('button')) control.disabled = true;
                try {
                    events = await update(key,change,today);
                    picker.close();
                    goTo(selected,true);
                } catch {
                    status.textContent = '无法保存日程，请重试。';
                    for (const control of actions.querySelectorAll('button')) control.disabled = false;
                }
            };
            actions.append(button('取消',picker.close));
            if (item) actions.append(button('删除',() => {
                if (window.confirm('删除这项日程？')) commit(state => {
                    state.events = state.events.filter(event => event.id !== item.id);
                });
            }));
            actions.append(save);
            picker.body.append(title,fields,status,actions);
            picker.body.onsubmit = event => {
                event.preventDefault();
                const start = fromISO(first.value);
                const end = fromISO(last.value);
                const name = title.value.trim();
                if (!name || end < start || (!allDay.checked && end === start && endTime.value <= startTime.value)) {
                    status.textContent = '请填写标题，并确认结束时间晚于开始时间。';
                    return;
                }
                selected = start;
                const entry = {id:item?.id || crypto.randomUUID?.() || Date.now().toString(),title:name,color:marks.querySelector(':checked')?.value || defaultColor,start,end,
                    startTime:startTime.value,endTime:endTime.value,allDay:allDay.checked};
                commit(state => {state.events = state.events.filter(event => event.id !== entry.id).concat(entry);});
            };
            title.focus();
        }

        draw();
        goTo(today);
        update(key,null,today).then(value => {
            if (!board.isConnected) return;
            events = value;
            goTo(Math.max(startMonth(shownMonth),selected),true);
        }).catch(() => { if (board.isConnected) board.append(node('p','partner-calendar-load-error','无法读取日程。')); });
        function refreshPeriod() {
            window.PeriodPhone?.calendar().then(value => {
                if (!board.isConnected) return;
                period = value;
                const position = scroller.scrollTop;
                draw();
                scroller.scrollTop = position;
            }).catch(console.warn);
        }
        refreshPeriod();
        window.addEventListener('period-records-changed',refreshPeriod,{signal:listeners.signal});
    }

    window.PartnerCalendar = {open,icon,widget,paintPeriod,lunarForDate:date => lunar(fromISO(date))};
})();
