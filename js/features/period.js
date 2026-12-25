/**
 * features/period.js - 经期追踪系统（完整版 + 方框弹窗交互）
 * 功能：记录经期、预测下次日期、关怀提醒、历史管理、每日弹窗
 * 依赖：localforage, showNotification, showModal, hideModal, periodCareMessages, settings
 */

(function() {
    // ==================== 私有状态 ====================
    const INITIAL_CYCLE_LENGTH = 28;
    let records = [];                // 经期追踪 { id, startDate, endDate, createdAt }
    let settings = {
        partnerName: '梦角',
        dailyEntries: {},
        customSymptoms: []
    };
    let lastReminderCheckDate = null;
    let reminderReady = false;
    let reminderChecking = false;
    let saving = false;
    let startingPeriod = false;
    let settingsWrites = Promise.resolve();
    let lastVisit = new Date();
    let undoRecords = null;

    // DOM 元素缓存
    const elements = {};

    // 存储键名
    const STORAGE_KEYS = {
        records: 'periodRecords',
        settings: 'periodSettings',
        lastReminderCheck: 'lastPeriodReminderCheck',
        suppressDate: 'periodRemindSuppressDate'
    };

    // ==================== 工具函数 ====================
    function updatePeriodSettings(change) {
        const write = settingsWrites.then(async () => {
            const next = change(settings);
            await localforage.setItem(getStorageKey('settings'), next);
            settings = next;
        });
        settingsWrites = write.catch(() => {});
        return write;
    }

    function getStorageKey(key) {
        return STORAGE_KEYS[key];
    }

    function normalizeDate(value) {
        const dateOnly = typeof value === 'string' && /^(\d{4,})-(\d{2})-(\d{2})$/.exec(value);
        const date = dateOnly
            ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
            : new Date(value);
        date.setHours(0, 0, 0, 0);
        return date;
    }

    function formatDate(date) {
        const d = normalizeDate(date);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    function differenceInDays(start, end) {
        const day = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
        return (day(end) - day(start)) / 86400000;
    }

    function calculateDuration(record, end = record.endDate) {
        return differenceInDays(record.startDate, end) + 1;
    }

    function sortedRecords() {
        return [...records].sort((a, b) => b.startDate - a.startDate);
    }

    function averageCycleLength(sorted) {
        const starts = [...new Set(sorted.map(record => +record.startDate))].slice(0, 5);
        if (starts.length < 2) return null;
        return Math.round(differenceInDays(new Date(starts.at(-1)), new Date(starts[0])) / (starts.length - 1));
    }

    function nextCycleStart(latestStart, average) {
        const date = new Date(latestStart);
        date.setDate(date.getDate() + (average ?? INITIAL_CYCLE_LENGTH));
        return date;
    }

    function normalizePeriodRecords(saved) {
        if (!Array.isArray(saved)) return [];
        return saved.filter(record => record?.startDate).map(record => ({
            ...record,
            startDate: normalizeDate(record.startDate),
            endDate: record.endDate ? normalizeDate(record.endDate) : null
        })).filter(record => Number.isFinite(+record.startDate) &&
            (!record.endDate || (Number.isFinite(+record.endDate) && record.endDate >= record.startDate)));
    }

    function getPeriodCalendarData(saved) {
        const sorted = normalizePeriodRecords(saved).sort((a, b) => b.startDate - a.startDate);
        const recorded = sorted.map(record => ({
            start: formatDate(record.startDate),
            end: record.endDate ? formatDate(record.endDate) : null
        }));
        if (!sorted.length) return { recorded, predicted: null };

        const start = nextCycleStart(sorted[0].startDate, averageCycleLength(sorted));
        const complete = sorted.filter(record => record.endDate).slice(0, 5);
        const days = complete.length
            ? Math.round(complete.reduce((sum, record) => sum + calculateDuration(record), 0) / complete.length)
            : 1;
        const end = new Date(start);
        end.setDate(end.getDate() + days - 1);
        return { recorded, predicted: { start: formatDate(start), end: formatDate(end) } };
    }

    function getCurrentCycleStatus() {
        if (!records.length) return { status: 'no_record', average: null };

        const sorted = sortedRecords();
        const active = sorted.find(record => !record.endDate);
        const latest = active || sorted[0];
        const today = normalizeDate(new Date());
        const average = averageCycleLength(sorted);
        if (active) {
            return { status: 'during', daysIntoCycle: Math.max(1, calculateDuration(active, today)), record: active, average };
        }

        const nextDate = nextCycleStart(latest.startDate, average);
        const daysUntilNext = differenceInDays(today, nextDate);
        return {
            status: 'after',
            daysSinceEnd: differenceInDays(latest.endDate, today),
            daysUntilNext,
            nextDate,
            isDelayed: daysUntilNext !== null && daysUntilNext < 0,
            record: latest,
            average
        };
    }

    // ==================== 关怀消息（用于卡片内） ====================
    const defaultCareQuotes = [
        '不舒服就先歇会儿吧，别的事可以等等。',
        '今天想做点什么都行，什么也不做也行。',
        '要是累了，就把今天过得轻松一点。我陪你。'
    ];
    const companionQuote = '我会一直在这里陪着你';
    const pendingCareQuotes = new Map();

    function dailyCareQuote(day) {
        const saved = settings.dailyCareQuotes?.[day] || pendingCareQuotes.get(day);
        if (saved) return saved;

        const custom = window.periodCareMessages?.during;
        const quotes = custom?.length ? custom : defaultCareQuotes;
        const quote = quotes[Math.floor(Math.random() * quotes.length)];
        pendingCareQuotes.set(day, quote);
        updatePeriodSettings(current => ({
            ...current,
            dailyCareQuotes: { ...current.dailyCareQuotes, [day]: quote }
        })).catch(error => console.error('保存每日关心语录失败:', error))
            .finally(() => pendingCareQuotes.delete(day));
        return quote;
    }

    // ==================== 数据持久化 ====================
    async function loadData() {
        try {
            const savedRecords = await localforage.getItem(getStorageKey('records'));
            records = normalizePeriodRecords(savedRecords).map(record => ({
                ...record,
                id: record.id || (Date.now() + Math.random())
            }));

            const savedSettings = await localforage.getItem(getStorageKey('settings'));
            if (savedSettings) {
                settings = { ...settings, ...savedSettings };
            }

            const savedCheck = await localforage.getItem(getStorageKey('lastReminderCheck'));
            if (savedCheck) {
                lastReminderCheckDate = savedCheck;
            }
        } catch (e) {
            console.error('加载月经数据失败:', e);
        }
    }

    async function commitRecords(next, message, undo = null) {
        if (saving) return false;
        saving = true;
        updateRecordActions();
        try {
            await localforage.setItem(getStorageKey('records'), next.map(record => ({
                ...record,
                startDate: formatDate(record.startDate),
                endDate: record.endDate ? formatDate(record.endDate) : null
            })));
        } catch (error) {
            console.error('保存月经数据失败:', error);
            const feedback = document.getElementById('period-record-feedback-text');
            if (feedback) feedback.textContent = '保存失败，请重试';
            if (typeof showNotification === 'function') showNotification('经期追踪保存失败，请重试', 'error');
            return false;
        } finally {
            saving = false;
            updateRecordActions();
        }
        records = next;
        undoRecords = undo;
        closeRecordForm();
        fullRefreshUI();
        document.getElementById('period-record-feedback-text').textContent = message;
        window.dispatchEvent(new Event('period-records-changed'));
        return true;
    }

    // ==================== UI 更新 ====================
    function cacheElements() {
        const ids = [
            'period-current-status', 'period-duration', 'period-cycle-length', 'period-cycle-length-label',
            'period-days-until-next', 'period-history-list', 'period-random-message',
            'period-start-date', 'period-end-date', 'period-modal'
        ];
        ids.forEach(id => {
            elements[id] = document.getElementById(id);
        });
    }

    function updateStatistics(cycle) {
        const average = elements['period-cycle-length'];
        const next = elements['period-days-until-next'];
        const duration = elements['period-duration'];
        const predicted = cycle.record ? nextCycleStart(cycle.record.startDate, cycle.average) : null;
        average.textContent = cycle.record ? `${cycle.average ?? INITIAL_CYCLE_LENGTH}天` : '—';
        elements['period-cycle-length-label'].textContent = cycle.record && cycle.average === null ? '周期长度（暂估）' : '平均周期长度';
        next.textContent = predicted ? `${predicted.getFullYear()}年${predicted.getMonth() + 1}月${predicted.getDate()}日` : '—';
        duration.textContent = cycle.status === 'during' ? `${cycle.daysIntoCycle}天` :
            cycle.record ? `${calculateDuration(cycle.record)}天` : '—';
    }

    function historyDateLabel(date, includeYear = false) {
        const monthDay = (date.getMonth() + 1) + '月' + date.getDate() + '日';
        return includeYear ? date.getFullYear() + '年' + monthDay : monthDay;
    }

    function updateHistoryList() {
        const container = elements['period-history-list'];
        if (!container) return;

        container.hidden = records.length === 0;
        const collapsedYears = new Set(Array.from(
            container.querySelectorAll('details[data-year]:not([open])'), group => group.dataset.year
        ));
        const groups = new Map();
        for (const record of sortedRecords()) {
            const year = record.startDate.getFullYear();
            if (!groups.has(year)) groups.set(year, []);
            groups.get(year).push(record);
        }

        const active = getCurrentCycleStatus();
        const trash = '<svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true"><line x1="2" y1="3" x2="11" y2="3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><path d="M3.5 3.5l.5 7h5l.5-7" stroke="currentColor" stroke-width="1.2"/></svg>';
        container.innerHTML = Array.from(groups, ([year, entries]) => {
            const rows = entries.map(record => {
                const { startDate, endDate, id } = record;
                const end = endDate ? historyDateLabel(endDate, endDate.getFullYear() !== year) : '进行中';
                const duration = endDate ? calculateDuration(record) + ' 天' :
                    active.status === 'during' && active.record === record ? '第 ' + active.daysIntoCycle + ' 天' : '—';
                return '<div class="period-history-item">' +
                    '<span class="period-history-range">' + historyDateLabel(startDate) + ' — ' + end + '</span>' +
                    '<span class="period-history-duration">' + duration + '</span>' +
                    '<button type="button" class="period-history-delete" title="删除记录" aria-label="删除 ' +
                    formatDate(startDate) + ' 的记录" data-id="' + escapeHtml(id) + '">' + trash + '</button></div>';
            }).join('');
            const open = collapsedYears.has(String(year)) ? '' : ' open';
            return '<details class="period-history-year" data-year="' + year + '"' + open + '>' +
                '<summary>' + year + '</summary><div>' + rows + '</div></details>';
        }).join('');

        container.querySelectorAll('.period-history-delete').forEach(button => {
            button.addEventListener('click', handleDeleteClick);
        });
    }

    function handleDeleteClick(e) {
        e.stopPropagation();
        const id = e.currentTarget.getAttribute('data-id');
        if (id && confirm('确定要删除这条记录吗？')) {
            deleteRecordById(id);
        }
    }

    function deleteRecordById(id) {
        const next = records.filter(record => String(record.id) !== String(id));
        if (next.length !== records.length) commitRecords(next, '记录已删除');
    }

    function partnerName() {
        return window.XavierConversations?.homeProfile?.()?.partnerName || window.settings?.partnerName || settings.partnerName || '梦角';
    }

    function updateCareMessage() {
        const card = elements['period-random-message'];
        if (!card) return;
        const today = formatDate(new Date());
        const quote = selectedDay <= today && calendarRecord(selectedDay, today)
            ? dailyCareQuote(selectedDay) : companionQuote;
        card.textContent = `${partnerName()}：${quote}`;
    }

    function fullRefreshUI() {
        updateStatistics(getCurrentCycleStatus());
        updateRecordActions();
        updateHistoryList();
        renderCalendar();
        renderDailySummary();
    }

    // ==================== 日历与每日记录 ====================
    const defaultSymptoms = ['小腹绞痛', '疲劳', '便秘', '腰酸', '乳房胀痛', '头疼', '水肿', '情绪烦躁', '长痘', '肠胃不适'];
    const flowLabels = { light: '量少', medium: '中等', heavy: '量多' };
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
    let selectedDay = formatDate(new Date());
    let calendarMonth = normalizeDate(selectedDay.slice(0, 7) + '-01');
    let entryDialog;
    let historyStartDay = null;

    function resetCalendar() {
        if (historyStartDay) cancelHistoryStart();
        selectedDay = formatDate(new Date());
        calendarMonth = normalizeDate(selectedDay.slice(0, 7) + '-01');
    }

    function calendarRecord(key, today) {
        return records.some(record => key >= formatDate(record.startDate) &&
            key <= (record.endDate ? formatDate(record.endDate) : today));
    }

    function renderCalendar() {
        const calendar = document.getElementById('period-calendar');
        const today = formatDate(new Date());
        const year = calendarMonth.getFullYear();
        const month = calendarMonth.getMonth();
        const offset = new Date(year, month, 1).getDay();
        const length = new Date(year, month + 1, 0).getDate();
        const count = Math.max(35, Math.ceil((offset + length) / 7) * 7);
        const { predicted } = getPeriodCalendarData(records);
        const important = [...(window.anniversaries || []), ...(typeof anniversaries !== 'undefined' ? anniversaries : [])];
        const cells = Array.from({ length: count }, (_, index) => {
            const date = new Date(year, month, index - offset + 1);
            const key = formatDate(date);
            const recorded = calendarRecord(key, today);
            const flow = recorded ? settings.dailyEntries?.[key]?.flow : '';
            const estimated = !recorded && predicted && key >= predicted.start && key <= predicted.end;
            const marked = important.some(item => item.date && key >= item.date &&
                item.type === 'anniversary' && item.date.slice(5) === key.slice(5));
            const info = [key, recorded && '经期', estimated && '预计经期', flowLabels[flow]].filter(Boolean).join('，');
            return `<button type="button" class="period-calendar-day" data-period-date="${key}"
                aria-label="${info}" aria-pressed="${key === selectedDay}" ${key === today ? 'aria-current="date"' : ''}
                ${date.getMonth() !== month ? 'data-outside' : ''}>
                <span class="period-calendar-number" ${recorded ? `data-period-fill="${Object.hasOwn(flowLabels, flow) ? flow : 'recorded'}"` : ''}
                    ${estimated ? 'data-estimated' : ''}>${date.getDate()}</span>
                ${marked ? '<span class="period-calendar-heart" aria-label="纪念日">♥</span>' : ''}
            </button>`;
        }).join('');
        calendar.innerHTML = `<div class="period-calendar-header"><strong>${year}年${month + 1}月</strong>
            <div><button type="button" class="period-icon-button" data-period-month="-1" aria-label="上个月">‹</button>
            <button type="button" class="period-icon-button" data-period-month="1" aria-label="下个月">›</button></div></div>
            <div class="period-calendar-grid">${Array.from('日一二三四五六', day => `<span class="period-weekday">${day}</span>`).join('')}${cells}</div>`;
    }

    function setRecordValue(id, value) {
        const label = document.getElementById(id);
        label.textContent = value;
        label.classList.toggle('period-record-add-mark', value === '＋');
    }

    function renderDailySummary() {
        const today = formatDate(new Date());
        const daily = settings.dailyEntries?.[selectedDay];
        const symptoms = daily?.symptoms || [];
        const first = symptoms[0] === '小腹绞痛' ? '腹部绞痛' : symptoms[0];
        const label = document.getElementById('period-selected-label');
        label.hidden = selectedDay === today;
        label.textContent = selectedDay;
        setRecordValue('period-symptoms-value', symptoms.length > 1 ? `${first}等${symptoms.length}个症状` : first || '＋');
        setRecordValue('period-flow-value', flowLabels[daily?.flow] || '＋');
        updateCareMessage();
        for (const id of ['period-symptoms', 'period-flow']) {
            document.getElementById(id).disabled = selectedDay > today;
        }
    }

    function openDailyEntry(day) {
        if (entryDialog?.open || day > formatDate(new Date())) return false;
        const saved = settings.dailyEntries?.[day];
        const symptoms = new Set(saved?.symptoms || []);
        const custom = new Set(settings.customSymptoms || []);
        let flow = flowLabels[saved?.flow] ? saved.flow : '';
        let page = 1;
        let savingEntry = false;
        let revealed = '';
        let touch;
        const trigger = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.className = 'period-entry-dialog';
        const pageHeight = document.querySelector('#period-modal .period-page')?.offsetHeight;
        if (pageHeight) dialog.style.setProperty('--period-entry-height', `${pageHeight}px`);
        dialog.setAttribute('aria-labelledby', 'period-entry-title');
        dialog.innerHTML = `<header class="period-entry-header">
            <button type="button" data-entry-action="back" aria-label="退出记录">‹</button>
            <h2 id="period-entry-title"></h2></header>
            <div class="period-entry-content"></div>
            <footer class="period-entry-footer">
                <div class="period-entry-pagination">
                    <button type="button" data-entry-action="previous" aria-label="上一页">‹</button>
                    <span aria-live="polite"></span>
                    <button type="button" data-entry-action="next" aria-label="下一页">›</button>
                </div>
                <p class="period-entry-error" role="status"></p>
                <button type="button" class="period-entry-complete"></button>
            </footer>`;
        document.body.append(dialog);
        entryDialog = dialog;
        const content = dialog.querySelector('.period-entry-content');
        const complete = dialog.querySelector('.period-entry-complete');

        function renderContent() {
            const scroll = content.scrollTop;
            if (page === 1) {
                const options = [...new Set([...defaultSymptoms, ...custom, ...symptoms])];
                content.innerHTML = `<div class="period-symptom-grid">${options.map(option => `
                    <div class="period-symptom-card">
                        <button type="button" data-symptom="${escapeHtml(option)}" aria-pressed="${symptoms.has(option)}">${escapeHtml(option)}</button>
                        ${custom.has(option) && revealed === option ? `<button type="button" class="period-symptom-remove"
                            data-remove-symptom="${escapeHtml(option)}" aria-label="删除${escapeHtml(option)}">×</button>` : ''}
                    </div>`).join('')}
                    <div class="period-symptom-card"><button type="button" data-entry-action="add" aria-label="新增症状">…</button></div>
                </div>
                <form class="period-custom-form" hidden><label>新增症状 <input type="text" maxlength="20" required></label>
                    <button type="submit">添加</button><button type="button" data-entry-action="cancel-add">取消</button></form>`;
            } else {
                content.innerHTML = `<div class="period-flow-list">${Object.entries(flowLabels).map(([key, title]) =>
                    `<button type="button" data-flow="${key}" aria-pressed="${flow === key}">${title}<span aria-hidden="true"></span></button>`).join('')}</div>`;
            }
            content.scrollTop = scroll;
        }

        function showPage(next) {
            page = next;
            renderContent();
            content.scrollTop = 0;
            dialog.querySelector('h2').textContent = page === 1 ? '症状' : '血量';
            dialog.querySelector('.period-entry-pagination span').textContent = `${page}/2`;
            dialog.querySelector('[data-entry-action="previous"]').disabled = page === 1;
            dialog.querySelector('[data-entry-action="next"]').disabled = page === 2;
            complete.textContent = page === 1 ? '下一步' : '保存';
        }

        async function save() {
            savingEntry = true;
            complete.disabled = true;
            const error = dialog.querySelector('.period-entry-error');
            error.textContent = '';
            try {
                await updatePeriodSettings(current => ({ ...current, customSymptoms: [...custom], dailyEntries: {
                    ...current.dailyEntries, [day]: { symptoms: [...symptoms], flow }
                } }));
                renderCalendar();
                renderDailySummary();
                window.dispatchEvent(new Event('period-records-changed'));
                closeEntry();
            } catch (cause) {
                console.error('保存每日经期记录失败:', cause);
                error.textContent = '保存失败，请重试';
            } finally {
                savingEntry = false;
                complete.disabled = false;
            }
        }

        dialog.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button || savingEntry) return;
            const { entryAction, symptom, removeSymptom, flow: chosenFlow } = button.dataset;
            if (entryAction === 'back') closeEntry();
            if (entryAction === 'previous') showPage(1);
            if (entryAction === 'next') showPage(2);
            if (entryAction === 'add' || entryAction === 'cancel-add') {
                const form = content.querySelector('form');
                form.hidden = entryAction === 'cancel-add';
                if (!form.hidden) form.querySelector('input').focus();
            }
            if (symptom !== undefined) {
                if (symptoms.has(symptom)) symptoms.delete(symptom);
                else symptoms.add(symptom);
                button.setAttribute('aria-pressed', String(symptoms.has(symptom)));
            }
            if (removeSymptom !== undefined) {
                custom.delete(removeSymptom);
                symptoms.delete(removeSymptom);
                revealed = '';
                renderContent();
            }
            if (chosenFlow !== undefined) {
                flow = flow === chosenFlow ? '' : chosenFlow;
                for (const option of content.querySelectorAll('[data-flow]')) {
                    option.setAttribute('aria-pressed', String(option.dataset.flow === flow));
                }
            }
        });
        dialog.addEventListener('dblclick', event => {
            const button = event.target.closest('[data-symptom]');
            if (!custom.has(button?.dataset.symptom) || savingEntry) return;
            revealed = button.dataset.symptom;
            renderContent();
        });
        dialog.addEventListener('submit', event => {
            event.preventDefault();
            const field = event.target.querySelector('input');
            const value = field.value.trim();
            if (!value) return;
            if (!defaultSymptoms.includes(value)) custom.add(value);
            symptoms.add(value);
            renderContent();
            const selected = [...content.querySelectorAll('[data-symptom]')].find(button => button.dataset.symptom === value);
            selected?.focus();
        });

        dialog.addEventListener('touchstart', event => {
            if (event.touches.length !== 1 || event.target.closest('input, form')) { touch = null; return; }
            const { clientX, clientY } = event.touches[0];
            touch = { x: clientX, y: clientY };
        }, { passive: true });
        dialog.addEventListener('touchend', event => {
            if (!touch || savingEntry) return;
            const finger = event.changedTouches[0];
            const x = finger.clientX - touch.x;
            const y = finger.clientY - touch.y;
            touch = null;
            if (Math.abs(x) < 48 || Math.abs(x) < Math.abs(y) * 1.3) return;
            const next = x < 0 ? 2 : 1;
            if (next !== page) showPage(next);
        }, { passive: true });
        dialog.addEventListener('touchcancel', () => { touch = null; });
        function closeEntry() {
            if (!dialog.open) return;
            dialog.close();
            dialog.remove();
            entryDialog = null;
            if (trigger?.isConnected) trigger.focus({ preventScroll: true });
            window.dispatchEvent(new Event('period-popup-closed'));
        }
        dialog.addEventListener('cancel', event => {
            event.preventDefault();
            if (!savingEntry) closeEntry();
        });
        complete.onclick = () => { if (page === 1) showPage(2); else if (!savingEntry) save(); };
        showPage(1);
        dialog.showModal();
        return true;
    }


    // ==================== 用户操作 ====================
    function getActiveRecord() {
        return sortedRecords().find(record => !record.endDate);
    }

    function updateRecordActions() {
        const active = getActiveRecord();
        const quick = document.getElementById('period-quick-record');
        const backfill = document.getElementById('period-pick-dates');
        const end = document.getElementById('period-pick-end');
        const undo = document.getElementById('period-undo');
        if (!quick || !backfill || !end || !undo) return;
        const today = formatDate(new Date());
        const marked = calendarRecord(selectedDay, today);
        const canEnd = historyStartDay ? selectedDay >= historyStartDay && !marked
            : active && selectedDay >= formatDate(active.startDate);
        setRecordValue('period-current-status', canEnd ? '结束' : marked ? '已记录' : '＋');
        quick.disabled = saving || selectedDay > today || Boolean(!canEnd && (marked || historyStartDay));
        end.hidden = !active;
        backfill.disabled = end.disabled = undo.disabled = saving;
        undo.textContent = historyStartDay ? '取消补记' : '撤销';
        undo.hidden = !historyStartDay && !undoRecords;
        document.getElementById('period-save-dates').disabled = saving;
    }

    function closeRecordForm() {
        const form = document.getElementById('period-record-form');
        if (!form) return;
        form.hidden = true;
        delete form.dataset.mode;
        document.getElementById('period-pick-dates').setAttribute('aria-expanded', 'false');
        document.getElementById('period-pick-end').setAttribute('aria-expanded', 'false');
    }

    function openRecordForm(mode) {
        const form = document.getElementById('period-record-form');
        if (!form.hidden && form.dataset.mode === mode) {
            closeRecordForm();
            return;
        }
        const active = mode === 'end' ? getActiveRecord() : null;
        if (mode === 'end' && !active) return;
        closeRecordForm();
        form.dataset.mode = mode;
        const start = elements['period-start-date'];
        const end = elements['period-end-date'];
        const today = formatDate(new Date());
        start.parentElement.hidden = Boolean(active);
        start.disabled = Boolean(active);
        start.max = end.max = today;
        const backfillDay = !active && selectedDay < today ? selectedDay : '';
        start.value = backfillDay;
        end.value = backfillDay;
        end.min = active ? formatDate(active.startDate) : backfillDay;
        form.hidden = false;
        document.getElementById(active ? 'period-pick-end' : 'period-pick-dates').setAttribute('aria-expanded', 'true');
        (active ? end : start).focus();
    }

    function recordPeriod(start, end, active = null) {
        if (saving) return false;
        const today = normalizeDate(new Date());
        let error;
        if (!Number.isFinite(+start) || (end && !Number.isFinite(+end))) error = '请选择有效日期';
        else if (start > today || end > today) error = '记录日期不能晚于今天';
        else if (end && end < start) error = '结束日期不能早于开始日期';
        else if (records.some(record => record !== active &&
            start <= (record.endDate || today) && (end || today) >= record.startDate)) {
            error = '这段日期与已有经期重叠';
        }
        if (error) {
            document.getElementById('period-record-feedback-text').textContent = error;
            if (typeof showNotification === 'function') showNotification(error, 'warning');
            return false;
        }

        const next = active
            ? records.map(record => record === active ? { ...active, startDate: start, endDate: end } : record)
            : [...records, { id: Date.now(), startDate: start, endDate: end, createdAt: new Date() }];
        const message = active && !end ? '已更新经期开始日期，记录至今天'
            : active ? '已记录结束' : end ? '已补记这段经期' : '已记录开始';
        return commitRecords(next, message, records);
    }

    async function startPeriod(day, showDetails = true) {
        if (startingPeriod || getActiveRecord()) return;
        startingPeriod = true;
        try {
            if (await recordPeriod(day, null) && showDetails) openDailyEntry(formatDate(day));
        } finally {
            startingPeriod = false;
            window.dispatchEvent(new Event('period-popup-closed'));
        }
    }

    function cancelHistoryStart() {
        historyStartDay = null;
        document.getElementById('period-record-feedback-text').textContent = '';
        updateRecordActions();
    }

    async function quickRecord() {
        const today = formatDate(new Date());
        if (saving || selectedDay > today) return;
        const day = normalizeDate(selectedDay);
        if (historyStartDay) {
            if (selectedDay < historyStartDay || calendarRecord(selectedDay, today)) return;
            if (await recordPeriod(normalizeDate(historyStartDay), day)) {
                historyStartDay = null;
                updateRecordActions();
            }
            return;
        }
        const active = getActiveRecord();
        if (!active || day < active.startDate) {
            if (calendarRecord(selectedDay, today)) return;
            const laterRecords = records.filter(record => record.startDate > day);
            if (laterRecords.length === 1 && differenceInDays(day, normalizeDate(today)) < 7) {
                return recordPeriod(day, null, laterRecords[0]);
            }
            if (laterRecords.length) {
                historyStartDay = selectedDay;
                document.getElementById('period-record-feedback-text').textContent =
                    '开始日期：' + selectedDay + '，请选择结束日期，再点「结束」。';
                updateRecordActions();
                return;
            }
            return startPeriod(day, selectedDay === today);
        }
        if (selectedDay !== today || +active.startDate !== +day) return recordPeriod(active.startDate, day, active);
        showPeriodDialog({
            title: '经期追踪', content: '是否今天就结束月经？',
            btnLeft: '没来月经', btnRight: '已经结束',
            onLeft: () => commitRecords(records.filter(record => record !== active), '已取消本次经期', records),
            onRight: () => recordPeriod(active.startDate, day, active)
        });
    }

    function setHistoryView(open) {
        closeRecordForm();
        const main = document.getElementById('period-main-view');
        const history = document.getElementById('period-history-view');
        main.hidden = open;
        history.hidden = !open;
        main.parentElement.scrollTop = 0;
        document.getElementById(open ? 'period-history-back' : 'period-history-open').focus({ preventScroll: true });
    }

    function submitRecordForm(event) {
        event.preventDefault();
        const mode = event.currentTarget.dataset.mode;
        const active = mode === 'end' ? getActiveRecord() : null;
        if (!mode || (mode === 'end' && !active)) return;
        const start = active?.startDate || normalizeDate(elements['period-start-date'].value);
        const end = normalizeDate(elements['period-end-date'].value);
        recordPeriod(start, end, active);
    }

    function openModal() {
        const advModal = document.getElementById('advanced-modal');
        if (advModal && typeof hideModal === 'function') hideModal(advModal);

        const periodModal = elements['period-modal'];
        if (!periodModal) return;

        const history = document.getElementById('period-history-view');
        history.hidden = true;
        history.previousElementSibling.hidden = false;
        closeRecordForm();
        resetCalendar();
        fullRefreshUI();
        if (typeof showModal === 'function') showModal(periodModal);
        else periodModal.style.display = 'flex';
    }

    // ==================== 弹窗样式注入 ====================
    function injectPeriodDialogStyle() {
        if (document.getElementById('period-dialog-style')) return;
        const style = document.createElement('style');
        style.id = 'period-dialog-style';
        style.textContent = `
            .pd-overlay {
                position: fixed; inset: 0; background: rgba(0,0,0,0.45);
                display: flex; align-items: center; justify-content: center;
                z-index: 999999; opacity: 0; transition: opacity 0.25s;
            }
            .pd-overlay.show { opacity: 1; }
            .pd-box {
                background: #fff; width: 88%; max-width: 340px; border-radius: 20px;
                box-shadow: 0 12px 40px rgba(0,0,0,0.15); overflow: hidden;
                transform: scale(0.9); transition: transform 0.25s cubic-bezier(0.175, 0.885, 0.32, 1.275);
                display: flex; flex-direction: column;
                font-family: var(--font-family, system-ui, sans-serif);
                color: #1a1a1a;
            }
            .pd-overlay.show .pd-box { transform: scale(1); }
            .pd-header {
                display: flex; align-items: center; padding: 16px 18px 0 18px;
                position: relative;
            }
            .pd-avatar {
                width: 38px; height: 38px; border-radius: 50%; background: #f0f0f0;
                display: flex; align-items: center; justify-content: center;
                overflow: hidden; flex-shrink: 0;
            }
            .pd-avatar img { width: 100%; height: 100%; object-fit: cover; }
            .pd-name {
                font-size: 15px; font-weight: 600; margin-left: 10px; color: #1a1a1a;
            }
            .pd-close {
                position: absolute; right: 18px; top: 16px;
                background: none; border: none; font-size: 18px; color: #999;
                cursor: pointer; padding: 4px; line-height: 1;
            }
            .pd-tag {
                display: inline-block; background: #e8f5e9; color: #4caf50;
                font-size: 11px; padding: 3px 10px; border-radius: 6px;
                margin: 14px 18px 6px 18px; font-weight: 500;
                align-self: flex-start;
            }
            .pd-content {
                padding: 6px 18px 24px 18px;
                font-size: 16px; line-height: 1.6; color: #333;
                font-weight: 500; word-break: break-word;
                transition: opacity 0.3s ease;
            }
            .pd-content.fade-out { opacity: 0; }
            .pd-content.fade-in { opacity: 1; }
            .pd-footer {
                display: flex; border-top: 1px solid #f0f0f0;
            }
            .pd-btn {
                flex: 1; padding: 14px 0; border: none; background: #fff;
                font-size: 15px; cursor: pointer; font-family: inherit;
                transition: background 0.15s; font-weight: 500;
            }
            .pd-btn:first-child { border-right: 1px solid #f0f0f0; color: #888; }
            .pd-btn:last-child { color: #d4a373; font-weight: 600; }
            .pd-btn:hover { background: #fafafa; }
            .pd-btn:active { background: #f0f0f0; }
        `;
        document.head.appendChild(style);
    }

    // ==================== 弹窗核心逻辑 ====================
    let currentPeriodDialog = null;

    function showPeriodDialog({ title, content, btnLeft, btnRight, onlyKnow, onLeft, onRight }) {
        if (currentPeriodDialog) {
            currentPeriodDialog.remove();
            currentPeriodDialog = null;
        }

        const overlay = document.createElement('div');
        overlay.className = 'pd-overlay';

        const name = partnerName();
        let partnerAvatar = window.settings?.partnerAvatar || '';
        if (!partnerAvatar) {
            const avatarImg = document.querySelector('#partner-avatar img');
            if (avatarImg) partnerAvatar = avatarImg.src;
        }
        if (!partnerAvatar) partnerAvatar = 'image/Xavier.png';

        let footerHtml = '';
        if (onlyKnow) {
            footerHtml = `<button class="pd-btn pd-right" style="flex:1;">${btnRight || '知道啦'}</button>`;
        } else {
            footerHtml = `
                <button class="pd-btn pd-left">${btnLeft || '不再提醒'}</button>
                <button class="pd-btn pd-right">${btnRight || '知道啦'}</button>
            `;
        }

        overlay.innerHTML = `
            <div class="pd-box">
                <div class="pd-header">
                    <div class="pd-avatar">
                        <img src="${escapeHtml(partnerAvatar)}" onerror="this.style.display='none'; this.parentNode.innerHTML='<i class=\\'fas fa-user\\' style=\\'color:#ccc;font-size:18px\\'></i>';" alt="">
                    </div>
                    <div class="pd-name">${escapeHtml(name)}</div>
                    <button class="pd-close">✕</button>
                </div>
                <div class="pd-tag">${title || '月经提醒'}</div>
                <div class="pd-content">${escapeHtml(content)}</div>
                <div class="pd-footer">
                    ${footerHtml}
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        requestAnimationFrame(() => overlay.classList.add('show'));
        currentPeriodDialog = overlay;

        const close = () => {
            overlay.classList.remove('show');
            setTimeout(() => {
                overlay.remove();
                if (currentPeriodDialog === overlay) {
                    currentPeriodDialog = null;
                    window.dispatchEvent(new Event('period-popup-closed'));
                }
            }, 250);
        };

        overlay.querySelector('.pd-close').onclick = close;

        if (onlyKnow) {
            overlay.querySelector('.pd-right').onclick = () => {
                if (onRight) onRight();
                close();
            };
        } else {
            overlay.querySelector('.pd-left').onclick = () => {
                if (onLeft) onLeft();
                close();
            };
            overlay.querySelector('.pd-right').onclick = () => {
                if (onRight) onRight();
                close();
            };
        }

    }

    async function setSuppressToday() {
        try {
            await localforage.setItem(getStorageKey('suppressDate'), formatDate(new Date()));
            if (typeof showNotification === 'function') showNotification('今天将不再提醒', 'info', 2000);
        } catch (error) {
            console.error('保存经期提醒设置失败:', error);
        }
    }

    // ==================== 每日提醒 ====================
    async function checkDailyReminder(now) {
        if (!reminderReady || reminderChecking || document.hidden || currentPeriodDialog || entryDialog?.open) return;
        reminderChecking = true;
        const today = formatDate(now);
        try {
            const cycle = getCurrentCycleStatus();
            if (cycle.status === 'during') {
                if (calendarRecord(today, today)) dailyCareQuote(today);
                if (formatDate(cycle.record.startDate) < today && now.getHours() >= 12 &&
                    !settings.dailyEntries?.[today] && settings.lastDailyPrompt !== today) {
                    await updatePeriodSettings(current => ({ ...current, lastDailyPrompt: today }));
                    if (!document.hidden && getActiveRecord() && !settings.dailyEntries?.[today]) openDailyEntry(today);
                }
                return;
            }
            const daysUntil = cycle.daysUntilNext;
            if (daysUntil == null || daysUntil > 3 || lastReminderCheckDate === today) return;
            if (await localforage.getItem(getStorageKey('suppressDate')) === today) return;
            lastReminderCheckDate = today;
            try {
                await localforage.setItem(getStorageKey('lastReminderCheck'), today);
            } catch (error) {
                console.error('保存经期提醒日期失败:', error);
            }
            if (document.hidden) return;
            if (daysUntil > 0) {
                showPeriodDialog({
                    title: '月经提醒', content: `${partnerName()}：${companionQuote}`,
                    btnLeft: '今天不再提醒', btnRight: '知道啦', onLeft: setSuppressToday
                });
            } else {
                showPeriodDialog({
                    title: '月经提醒', content: '预计日期到了，今天来了吗？',
                    btnLeft: '今天还没来', btnRight: '已经开始', onLeft: setSuppressToday,
                    onRight: () => startPeriod(normalizeDate(now))
                });
            }
        } catch (error) {
            console.error('读取经期提醒设置失败:', error);
        } finally {
            reminderChecking = false;
        }
    }

    async function checkVisit(now = new Date()) {
        if (!reminderReady || document.hidden || reminderChecking) return;
        await checkDailyReminder(now);
        window.HygieneReminder?.visit(now);
    }

    // ==================== 事件绑定 ====================
    function bindEvents() {
        cacheElements();
        const periodBtn = document.getElementById('period-function');
        if (periodBtn && !periodBtn.dataset.periodBound) {
            periodBtn.dataset.periodBound = 'true';
            periodBtn.addEventListener('click', openModal);
        }

        const closeBtn = document.getElementById('close-period');
        if (closeBtn && !closeBtn.dataset.periodBound) {
            closeBtn.dataset.periodBound = 'true';
            closeBtn.addEventListener('click', () => {
                const modal = elements['period-modal'];
                if (modal && typeof hideModal === 'function') hideModal(modal);
                else if (modal) modal.style.display = 'none';
            });
        }

        const quick = document.getElementById('period-quick-record');
        const startDateInput = elements['period-start-date'];
        const endDateInput = elements['period-end-date'];
        if (!quick || quick.dataset.periodBound || !startDateInput || !endDateInput) return;
        quick.addEventListener('click', quickRecord);
        document.getElementById('period-history-open').onclick = () => setHistoryView(true);
        document.getElementById('period-history-back').onclick = () => setHistoryView(false);
        for (const id of ['period-symptoms', 'period-flow']) {
            document.getElementById(id).onclick = () => openDailyEntry(selectedDay);
        }
        document.getElementById('period-calendar').addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            if (button.dataset.periodMonth) {
                calendarMonth.setMonth(calendarMonth.getMonth() + Number(button.dataset.periodMonth));
                renderCalendar();
                document.querySelector(`[data-period-month="${button.dataset.periodMonth}"]`)?.focus();
                return;
            }
            if (!button.dataset.periodDate) return;
            selectedDay = button.dataset.periodDate;
            calendarMonth = normalizeDate(selectedDay.slice(0, 7) + '-01');
            renderCalendar();
            updateRecordActions();
            renderDailySummary();
            document.querySelector(`[data-period-date="${selectedDay}"]`)?.focus();
        });
        document.getElementById('period-pick-dates').addEventListener('click', () => openRecordForm('backfill'));
        document.getElementById('period-pick-end').addEventListener('click', () => openRecordForm('end'));
        const syncBackfillEndDate = () => {
            if (startDateInput.form.dataset.mode !== 'backfill' || !startDateInput.validity.valid) return;
            const start = startDateInput.value;
            if (!endDateInput.value || endDateInput.value === endDateInput.min || endDateInput.value < start) {
                endDateInput.value = start;
            }
            endDateInput.min = start;
        };
        for (const event of ['input', 'change', 'blur']) {
            startDateInput.addEventListener(event, syncBackfillEndDate);
        }
        endDateInput.addEventListener('focus', syncBackfillEndDate);
        document.getElementById('period-cancel-dates').addEventListener('click', closeRecordForm);
        document.getElementById('period-record-form').addEventListener('submit', submitRecordForm);
        document.getElementById('period-undo').addEventListener('click', () => {
            if (historyStartDay) cancelHistoryStart();
            else if (undoRecords) commitRecords(undoRecords, '已撤销上次记录');
        });
        quick.dataset.periodBound = 'true';
    }

    // ==================== 对外暴露的初始化方法 ====================
    window.initPeriodData = async function() {
        injectPeriodDialogStyle();
        bindEvents();
        await loadData();
        fullRefreshUI();
        reminderReady = true;
        setTimeout(() => checkVisit(lastVisit), 6000);
    };

    function onVisit() {
        if (document.hidden) return;
        lastVisit = new Date();
        checkVisit(lastVisit);
    }

    document.addEventListener('visibilitychange', onVisit);
    window.addEventListener('pageshow', event => { if (event.persisted) onVisit(); });

    window.triggerPeriodReminder = () => checkVisit(lastVisit);
    window.PeriodReminderUI = {
        hasActivePeriod: () => Boolean(getActiveRecord()),
        isBusy: () => Boolean(entryDialog?.open || currentPeriodDialog || saving || startingPeriod || reminderChecking),
        showHygiene: content => showPeriodDialog({ title: '贴心提醒', content, onlyKnow: true, btnRight: '知道了' })
    };
    window.getPeriodCalendarData = getPeriodCalendarData;
    window.PeriodPhone = {
        async calendar() {
            const stored = await localforage.getItem(getStorageKey('records'));
            return getPeriodCalendarData(stored ?? records);
        }
    };

    window.initPeriodListeners = function() {
        bindEvents();
    };

    window.deletePeriodRecord = function(id) {
        deleteRecordById(id);
    };
})();
