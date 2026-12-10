(() => {
    'use strict';
    const root = document.documentElement;
    const prototype = window.HTMLDialogElement?.prototype;
    const deferred = new Set();
    let previousShow, callLayer, engaged = false;
    const state = () => window.ChatGames?.playState?.() || window.MemoryMatch?.playState?.();
    const active = () => Boolean(state());
    const isPartner = id => Boolean(id && state()?.partnerId === id);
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
        if (this.id === 'game-call-layer') return previousShow.call(this);
        deferred.add(this);
    }

    function sync() {
        const playing = active();
        if (playing === engaged) return;
        engaged = playing;
        root.toggleAttribute('data-game-quiet',playing);
        if (playing && state()?.partnerId) {
            const id = state().partnerId;
            if (holds()) window.cancelPartnerReply?.();
            window.XavierConversations?.cancelRepliesForGame?.(id);
        }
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

    function syncCall(occupied) {
        if (!active() || !occupied) {
            if (!callLayer?.open) return;
            for (const child of [...callLayer.children]) document.body.append(child);
            callLayer.close();
            return;
        }
        if (!callLayer) {
            callLayer = document.createElement('dialog');
            callLayer.id = 'game-call-layer';
            callLayer.setAttribute('aria-label','电话');
            callLayer.addEventListener('cancel',event=>event.preventDefault());
            document.body.append(callLayer);
        }
        if (!callLayer.open) {
            for (const id of ['call-window','call-mini-pill','call-incoming-overlay']) {
                const item = document.getElementById(id);
                if (item) callLayer.append(item);
            }
            callLayer.showModal();
        }
    }

    window.GameQuiet = {active,isPartner,holds,sync,syncCall};
})();
