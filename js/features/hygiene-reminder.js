/* 经期进行中，每个时段首次打开网页时提醒一次。 */
(function () {
    'use strict';

    const messages = [
        "记得及时换卫生巾，保持干爽舒服⌯'ᵕ'⌯",
        '别忘记定时更换卫生巾，减少闷感呀>֊<',
        "记得勤换卫生巾，清清爽爽一整天⌯'ㅅ'⌯"
    ];
    const bedtime = '睡前记得换夜用卫生巾或者安睡裤哦⑉･ᴗ･⑉';
    const slots = [[480, 600], [630, 720], [750, 840], [870, 960], [990, 1080], [1110, 1200], [1230, 1320]];
    const storageKey = 'hygieneReminderVisitSlots';
    let remembered = { date: '', slots: [] };
    let pending;

    const dateKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');

    function readVisited(date) {
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey));
            if (saved?.date === date && Array.isArray(saved.slots)) return new Set(saved.slots);
        } catch (error) {
            console.warn('读取卫生巾提醒状态失败:', error);
        }
        return new Set();
    }

    function notifySystem(message) {
        if (window.DailyGreetingPriority?.locked) {
            window.DailyGreetingPriority.after(() => notifySystem(message));
            return;
        }
        if (window.Notification?.permission !== 'granted') return;
        try {
            new Notification('卫生巾更换提醒', { body: message, tag: 'hygiene-reminder' });
        } catch (error) {
            console.warn('系统通知不可用:', error);
        }
    }

    function flush() {
        const ui = window.PeriodReminderUI;
        if (!pending || !ui || ui.isBusy() || document.hidden) return;
        const { date, index } = pending;
        pending = null;
        if (!ui.hasActivePeriod() || date !== dateKey(new Date())) return;

        const visited = readVisited(date);
        if (remembered.date === date) remembered.slots.forEach(slot => visited.add(slot));
        if (visited.has(index)) return;

        const message = index === slots.length - 1 ? bedtime : messages[index % messages.length];
        ui.showHygiene(message);
        visited.add(index);
        remembered = { date, slots: [...visited] };
        try {
            localStorage.setItem(storageKey, JSON.stringify(remembered));
        } catch (error) {
            console.warn('保存卫生巾提醒状态失败:', error);
        }
        notifySystem(message);
    }

    window.HygieneReminder = {
        visit(now) {
            const minutes = now.getHours() * 60 + now.getMinutes();
            const index = slots.findIndex(([start, end]) => minutes >= start && minutes <= end);
            const date = dateKey(now);
            if (index < 0) return;
            pending = { date, index };
            flush();
        }
    };

    window.addEventListener('period-popup-closed', flush);
    window.addEventListener('period-records-changed', flush);
    window._testHygieneReminder = () => {
        const ui = window.PeriodReminderUI;
        if (!ui || ui.isBusy()) return;
        ui.showHygiene(messages[0]);
        notifySystem(messages[0]);
    };
})();
