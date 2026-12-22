(() => {
    'use strict';
    const root = document.documentElement;
    const prototype = window.HTMLDialogElement?.prototype;
    const deferred = new Set();
    let previousShow, callHost, engaged = false;
    const state = () => window.ChatGames?.playState?.() || window.MemoryMatch?.playState?.() || window.WatchRoom?.playState?.();
    let phone;
    const active = () => Boolean(state() || phone);
    const isGamePartner = id => Boolean(id && (state()?.partnerId === id || state()?.partnerIds?.includes(id)));
    const isPartner = id => isGamePartner(id) || Boolean(id && phone?.id === id);
    const phoneTime = (id = window.XavierConversations?.homeId?.()) => phone?.id === id ? phone?.at : undefined;

    function inspectPhone(id, open) {
        if (open && id) phone = {id,at:Date.now()};
        else if (phone?.id === id) phone = null;
        sync();
    }
    const holds = id => isPartner(id || window.XavierConversations?.primaryId?.());
    const observer = new MutationObserver(drain);

    function drain() {
        if (active() || document.querySelector('dialog[open],#memory-match-modal[style*="display: flex"]')) return;
        for (const dialog of deferred) {
            deferred.delete(dialog);
            if (dialog.isConnected && !dialog.open) {
                dialog.showModal();
                break;
            }
        }
        if (!deferred.size) observer.disconnect();
    }

    function holdDialog() {
        if (['watch-room','chat-games','partner-phone'].includes(this.dataset.activityDialog)) return previousShow.call(this);
        deferred.add(this);
    }

    const heldPartners = new Set();
    function sync() {
        const playing = active();
        const next = new Set(state()?.partnerIds || [state()?.partnerId].filter(Boolean));
        if (phone) next.add(phone.id);
        for (const id of next) {
            if (heldPartners.has(id)) continue;
            if (id === window.XavierConversations?.primaryId()) window.cancelPartnerReply?.();
            window.XavierConversations?.cancelRepliesForGame?.(id);
        }
        heldPartners.clear();
        next.forEach(id => heldPartners.add(id));
        if (playing === engaged) {
            window.dispatchEvent(new Event('game-quiet-change'));
            return;
        }
        engaged = playing;
        root.toggleAttribute('data-game-quiet',playing);
        if (playing && prototype?.showModal) {
            previousShow = prototype.showModal;
            prototype.showModal = holdDialog;
        } else if (previousShow && prototype.showModal === holdDialog) {
            prototype.showModal = previousShow;
        }
        window.dispatchEvent(new Event('game-quiet-change'));
        if (!playing && deferred.size) {
            observer.observe(root,{subtree:true,attributes:true,attributeFilter:['open','style']});
            drain();
        }
    }

    function syncCall() {
        const host = document.querySelector('dialog.chat-games-dialog[open]');
        if (host !== callHost) {
            callHost = host;
            const destination = host || document.body;
            for (const id of ['call-window', 'call-mini-pill', 'call-incoming-overlay']) {
                const element = document.getElementById(id);
                if (element && element.parentNode !== destination) destination.append(element);
            }
        }
        const inGame = host || document.querySelector('#memory-match-modal[style*="display: flex"]');
        if (inGame && document.getElementById('call-window')?.classList.contains('visible')) {
            window.callFeature?.minimizeWindow();
        }
    }

    // A modal makes controls outside it inert. Keep the call controls inside
    // the game's own modal without opening a second modal above the board.
    const callObserver = new MutationObserver(records => {
        if (records.some(({target}) => target.matches('.chat-games-dialog,#memory-match-modal,#call-window'))) {
            syncCall();
        }
    });
    callObserver.observe(root, {subtree:true, attributes:true, attributeFilter:['open','style','class']});

    window.GameQuiet = {active,isPartner,isGamePartner,holds,sync,syncCall,inspectPhone,phoneTime};
})();
