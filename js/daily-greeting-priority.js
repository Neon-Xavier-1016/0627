(() => {
    'use strict';
    const root = document.documentElement;
    const key = 'dailyGreetingShown';
    let locked = true;
    /* Keep startup locked even when today’s announcement was already read. */
    const callbacks = [];
    const waitingDialogs = new Set();
    const prototype = window.HTMLDialogElement?.prototype;
    const nativeShow = prototype?.showModal;
    const dialogObserver = new MutationObserver(onDialogClose);

    function after(callback) {
        if (locked) callbacks.push(callback);
        else callback();
    }

    function drainDialogs() {
        if (locked || document.querySelector('dialog[open]')) return;
        for (const dialog of waitingDialogs) {
            waitingDialogs.delete(dialog);
            if (!dialog.isConnected || dialog.open) continue;
            try { nativeShow.call(dialog); } catch (error) {
                console.warn('延后显示弹窗失败', error);
                continue;
            }
            break;
        }
    }

    function release() {
        if (!locked) return;
        locked = false;
        root.removeAttribute('data-daily-greeting-priority');
        if (nativeShow && prototype.showModal === deferDialog) prototype.showModal = nativeShow;
        for (const callback of callbacks.splice(0)) {
            try { callback(); } catch (error) { console.warn('公告后的任务执行失败', error); }
        }
        drainDialogs();
        if (waitingDialogs.size) dialogObserver.observe(root, {subtree:true, attributes:true, attributeFilter:['open']});
    }

    function deferDialog() {
        if (this.id === 'transmission-guide') return nativeShow.call(this);
        waitingDialogs.add(this);
    }

    function onDialogClose() {
        drainDialogs();
        if (!waitingDialogs.size) dialogObserver.disconnect();
    }

    function ready() {
        if (!locked) return;
        const modal = document.getElementById('daily-greeting-modal');
        if (!modal) return release();
        try {
            if (localStorage.getItem(key) === new Date().toDateString() && modal.classList.contains('hidden')) return release();
        } catch {}
        try { window.checkPartnerDailyMood?.(); } catch (error) { console.warn('公告心情准备失败', error); }
        try { window._buildDailyGreeting?.(); } catch (error) { console.warn('每日公告内容准备失败', error); }
        modal.classList.remove('hidden');
        try { localStorage.setItem(key, new Date().toDateString()); } catch {}
        const observer = new MutationObserver(() => {
            if (!modal.classList.contains('hidden') && modal.isConnected) return;
            observer.disconnect();
            release();
        });
        observer.observe(modal, {attributes:true, attributeFilter:['class']});
    }

    if (locked) {
        root.setAttribute('data-daily-greeting-priority', '');
        if (nativeShow) prototype.showModal = deferDialog;
    }
    window.DailyGreetingPriority = {ready, after, get locked() { return locked; }};
})();
