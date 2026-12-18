(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const modal = $('music-player-modal');
    const panel = modal.querySelector('.music-dialog');
    const audio = $('audio');
    const options = $('music-options');
    const main = $('music-main');
    const optionsBack = $('music-options-back');
    const pages = $('music-dialog-pages');
    const optionsButton = $('music-options-open');
    const floatSetting = $('music-float-enabled');
    const history = window.MusicHistory?.mount(pages);
    pages.classList.toggle('has-music-history', Boolean(history));
    if (history) pages.setAttribute('aria-label', '左右滑动切换一起听、听歌记录和歌曲');
    const slides = Array.from(pages.children);
    let currentPage = 0;
    const title = $('music-title');
    const subtitle = $('music-subtitle');
    const mode = $('mode-btn');
    const progress = $('music-dialog-progress');
    const sessionTime = $('music-session-time');
    let showTotalMinutes = false;
    let opener;
    let compressImage;
    let homeCard;
    let nextTick;
    let chatInviteTarget;
    let choosingPartner = false;

    function refreshHistory() {
        if (history && currentPage === 1 && !document.hidden && modal.style.display === 'flex') {
            return history.refresh(window.MusicInvite?.stats()).catch(error => console.warn('听歌记录加载失败', error));
        }
    }

    function selectPage(page) {
        currentPage = Math.max(0, Math.min(page, slides.length - 1));
        pages.dataset.page = currentPage;
        slides.forEach((slide, index) => { slide.inert = currentPage !== index; });
        return refreshHistory();
    }

    function toggleOptions(show, focus = true) {
        options.hidden = !show;
        main.hidden = show;
        if (focus) (show ? optionsBack : optionsButton).focus();
    }

    function open() {
        if (modal.style.display !== 'flex') opener = document.activeElement;
        floatSetting.checked = Boolean(settings.musicPlayerEnabled);
        selectPage(0);
        toggleOptions(false, false);
        syncPlayer();
        syncTogether();
        showModal(modal, pages);
    }

    function openHistory() {
        if (modal.style.display !== 'flex') open();
        else toggleOptions(false, false);
        const refreshed = selectPage(1);
        pages.focus();
        return refreshed;
    }

    function close() {
        hideModal(modal);
        opener?.focus();
    }

    function invite() {
        window.MusicInvite?.invite();
    }

    function currentChat() {
        const conversations = window.XavierConversations;
        return conversations?.openConversationId() || conversations?.primaryId();
    }

    function useChatInviteTarget() {
        chatInviteTarget = currentChat();
        syncFloatInviteLabel();
    }

    function syncFloatInviteLabel() {
        const button = $('float-music-invite');
        const isChatInvite = chatInviteTarget && window.HomeShell?.isChat() && currentChat() === chatInviteTarget;
        if (!button) return;
        button.title = isChatInvite ? '邀请当前聊天的梦角' : '邀请梦角一起听';
        button.setAttribute('aria-label', button.title);
    }

    async function inviteFromFloat() {
        if (!chatInviteTarget || !window.HomeShell?.isChat() || currentChat() !== chatInviteTarget) {
            chatInviteTarget = null;
            syncFloatInviteLabel();
            invite();
            return;
        }
        const conversations = window.XavierConversations;
        syncFloatInviteLabel();
        const target = chatInviteTarget;
        if (choosingPartner) return;
        choosingPartner = true;
        try {
            const person = conversations?.profile(target) || await conversations?.choose('选择邀请一起听的梦角');
            if (person && window.HomeShell?.isChat() && currentChat() === target) {
                window.MusicInvite?.invite({ roleId: person.id });
            }
        } finally {
            choosingPartner = false;
        }
    }

    async function switchPartner() {
        if (choosingPartner || window.MusicInvite?.isListening()) return;
        choosingPartner = true;
        try {
            const person = await window.XavierConversations?.choose('查看谁的一起听记录');
            if (person) window.MusicInvite?.setDisplayPartner(person.id);
        } finally {
            choosingPartner = false;
        }
    }

    function clock(seconds) {
        const whole = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
        return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
    }

    function togetherTime(ms, prefix = '一起听', totalMinutes = false) {
        const minutes = Math.floor(ms / 60_000);
        return prefix + (!totalMinutes && minutes >= 60 ? Math.floor(minutes / 60) + '小时' + minutes % 60 : minutes) + '分钟';
    }

    function renderPair(target, partner, active) {
        const people = [
            { name: partner?.name || 'TA', avatar: partner?.avatar },
            { name: settings.myName || '我', avatar: settings.myAvatar }
        ];
        const key = JSON.stringify(people);
        target.classList.toggle('is-listening', active);
        if (target.dataset.people === key) return;
        target.dataset.people = key;
        const overlap = target.classList.contains('music-pair-overlap');
        const cards = people.map(person => {
            const card = document.createElement('div');
            const avatar = document.createElement('span');
            avatar.className = 'music-avatar';
            if (person.avatar) {
                const image = document.createElement('img');
                image.alt = '';
                image.src = person.avatar;
                avatar.append(image);
            } else {
                avatar.textContent = Array.from(person.name)[0];
            }
            card.append(avatar);
            if (overlap) avatar.setAttribute('aria-label', person.name);
            else {
                const name = document.createElement('span');
                name.textContent = person.name;
                card.append(name);
            }
            return card;
        });
        if (overlap) {
            target.replaceChildren(...cards);
            return;
        }
        const pulse = document.createElement('span');
        pulse.className = 'music-pulse';
        pulse.setAttribute('aria-hidden', 'true');
        pulse.innerHTML = '<svg viewBox="0 0 100 36"><path d="M1 20h22l4 10 8-24 7 28 7-14h9l6-13 6 23 5-10h24"/></svg>';
        target.replaceChildren(cards[0], pulse, cards[1]);
    }

    function setText(element, value) {
        if (element.textContent !== value) element.textContent = value;
    }

    function syncTogether() {
        const api = window.MusicInvite;
        if (!api?.stats || typeof settings === 'undefined') return;
        const conversations = window.XavierConversations;
        syncFloatInviteLabel();
        const session = api.stats();
        const partnerName = session.partner?.name || 'TA';
        renderPair($('music-pair'), session.partner, session.active);
        const timePrefix = session.active ? partnerName + '就在你身边，一起听了' : '和' + partnerName + '一起听了';
        setText(sessionTime, session.active || session.total > 0
            ? togetherTime(session.total, timePrefix, showTotalMinutes)
            : '还没有和' + partnerName + '一起听');
        sessionTime.disabled = session.total < 3_600_000;
        sessionTime.title = sessionTime.disabled ? '' : (showTotalMinutes ? '切换为小时和分钟' : '切换为总分钟');
        $('music-session-action').hidden = !session.active;
        setText($('music-session-status'), session.active ? '正在和 ' + partnerName + ' 一起听' : '');
        if (homeCard) {
            renderPair($('music-home-pair'), session.partner, session.active);
            setText($('music-home-time'), session.total || session.active ? togetherTime(session.total) : '邀请一起听');
        }
        for (const id of ['music-partner-switch', 'float-music-partner-switch']) {
            const button = $(id);
            if (!button) continue;
            button.hidden = (conversations?.profiles().length || 0) < 2;
            button.style.display = button.hidden ? 'none' : '';
            button.disabled = session.active;
            button.title = session.active ? '正在和' + partnerName + '一起听' : '切换梦角 · ' + partnerName;
            button.setAttribute('aria-label', button.title);
        }
        clearTimeout(nextTick);
        if (session.active) nextTick = setTimeout(syncTogether, 1000);
    }

    function syncPlayer() {
        const hasTrack = Boolean(audio.getAttribute('src'));
        const playing = hasTrack && !audio.paused && !audio.ended;
        const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        setText($('music-dialog-track'), hasTrack ? title.textContent : '暂无歌曲');
        setText($('music-dialog-subtitle'), hasTrack ? subtitle.textContent : '');
        setText($('music-song-current'), clock(audio.currentTime));
        setText($('music-song-duration'), clock(duration));
        const fraction = duration ? Math.min(1, Math.max(0, audio.currentTime / duration)) : 0;
        progress.disabled = !duration;
        progress.value = Math.round(fraction * 1000);
        progress.style.setProperty('--music-progress', fraction * 100 + '%');
        const play = $('music-dialog-play');
        play.querySelector('i').className = playing ? 'fas fa-pause' : 'fas fa-play';
        play.setAttribute('aria-label', playing ? '暂停' : '播放');
        for (const id of ['music-dialog-play', 'music-dialog-prev', 'music-dialog-next']) $(id).disabled = !hasTrack;
        const modeCopy = $('music-dialog-mode');
        if (modeCopy.dataset.mode !== mode.dataset.mode) {
            modeCopy.dataset.mode = mode.dataset.mode;
            modeCopy.replaceChildren(mode.querySelector('svg[style*="block"]')?.cloneNode(true) || mode.firstElementChild.cloneNode(true));
            modeCopy.firstElementChild.removeAttribute('id');
            modeCopy.firstElementChild.style.removeProperty('display');
            modeCopy.title = mode.title;
            modeCopy.setAttribute('aria-label', mode.getAttribute('aria-label') || mode.title);
        }
    }

    function setupBackground(kind, target) {
        const key = APP_PREFIX + 'musicBackground:' + kind;
        let background;
        let busy = false;
        const apply = () => {
            target.classList.toggle('music-custom-background', Boolean(background));
            if (background) target.style.setProperty('--music-background', 'url("' + background.source + '")');
            else target.style.removeProperty('--music-background');
            window.HomeImageCrop.apply(target, background?.crop);
        };
        const ready = localforage.getItem(key).then(value => { background = value; apply(); })
            .catch(error => console.warn('读取音乐背景失败', error));
        new ResizeObserver(apply).observe(target);

        return async function editBackground() {
            await ready;
            if (busy) return;
            busy = true;
            const dialog = document.createElement('dialog');
            dialog.className = 'hs-image-crop music-background-dialog';
            dialog.innerHTML = `
                <form method="dialog">
                    <h2>播放器背景</h2>
                    <input type="file" accept="image/*" aria-label="选择背景图">
                    <div class="hs-crop-actions">
                        <button value="cancel">取消</button>
                        <button value="reset" ${background ? '' : 'disabled'}>恢复默认</button>
                        <button value="adjust" class="hs-crop-save" ${background ? '' : 'disabled'}>调整当前图片</button>
                    </div>
                </form>`;
            try {
                const fileInput = dialog.querySelector('input');
                fileInput.addEventListener('change', () => { if (fileInput.files.length) dialog.close('file'); });
                const intent = await new Promise(resolve => {
                    dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
                    document.body.append(dialog);
                    dialog.showModal();
                });
                dialog.remove();
                if (intent === 'reset') {
                    await localforage.removeItem(key);
                    background = null;
                } else if (intent === 'file' || intent === 'adjust') {
                    const source = intent === 'file' ? await compressImage(fileInput.files[0]) : background.source;
                    const crop = await window.HomeImageCrop.edit(source, intent === 'file' ? null : background.crop,
                        target, kind === 'home' ? '调整首页播放器背景' : '调整弹窗背景', { allowRotation: kind === 'modal' });
                    if (!crop) return;
                    const { rotatedSource, ...position } = crop;
                    const updated = { source: rotatedSource || source, crop: position };
                    await localforage.setItem(key, updated);
                    background = updated;
                }
                apply();
            } catch (error) {
                showNotification(error.message || '背景保存失败', 'error');
            } finally {
                dialog.remove();
                busy = false;
            }
        };
    }

    function bindSwipe(surface, onSwipe) {
        let pointerStart;
        let touchStart;
        let suppressClickUntil = 0;

        function finishSwipe(start, point) {
            const x = point.clientX - start.x;
            const y = point.clientY - start.y;
            if (Math.abs(x) < 32 || Math.abs(x) <= Math.abs(y)) return false;
            suppressClickUntil = performance.now() + 300;
            onSwipe(x < 0 ? 1 : -1);
            return true;
        }

        surface.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.pointerType === 'touch' || event.button !== 0 || event.target.closest('input')) return;
            pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
        });
        surface.addEventListener('pointercancel', () => { pointerStart = null; });
        surface.addEventListener('pointerup', event => {
            if (pointerStart?.id !== event.pointerId) return;
            const start = pointerStart;
            pointerStart = null;
            if (finishSwipe(start, event)) surface.focus({ preventScroll: true });
        });
        surface.addEventListener('touchstart', event => {
            touchStart = null;
            if (event.touches.length !== 1 || event.target.closest('input')) return;
            const touch = event.touches[0];
            touchStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY, axis: null };
        }, { passive: true });
        surface.addEventListener('touchmove', event => {
            if (!touchStart) return;
            const touch = Array.from(event.touches).find(item => item.identifier === touchStart.id);
            if (!touch) return;
            const x = Math.abs(touch.clientX - touchStart.x);
            const y = Math.abs(touch.clientY - touchStart.y);
            if (!touchStart.axis && Math.max(x, y) >= 8) touchStart.axis = x > y ? 'x' : 'y';
            if (touchStart.axis === 'x' && event.cancelable) event.preventDefault();
        }, { passive: false });
        surface.addEventListener('touchcancel', () => { touchStart = null; });
        surface.addEventListener('touchend', event => {
            if (!touchStart) return;
            const start = touchStart;
            const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id);
            if (!touch) return;
            touchStart = null;
            if (start.axis === 'y') return;
            if (finishSwipe(start, touch)) {
                if (event.cancelable) event.preventDefault();
            }
        }, { passive: false });
        surface.addEventListener('click', event => {
            if (!event.detail || performance.now() >= suppressClickUntil) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
    }

    function setupHome(compress) {
        compressImage = compress;
        homeCard = $('hs-music-card');
        $('hs-music-disc').addEventListener('click', open);
        $('music-home-time').addEventListener('click', open);
        const editHome = setupBackground('home', homeCard);
        const carousel = $('music-home-carousel');
        window.HomeImageCrop.bindEditGesture(carousel, editHome, event => !event.target.closest('button, input'));
        const pages = Array.from(carousel.children);
        let page = 0;
        function go(index) {
            page = Math.max(0, Math.min(1, index));
            carousel.dataset.page = page;
            pages.forEach((item, i) => { item.inert = i !== page; });
            if (page) syncTogether();
        }
        bindSwipe(carousel, direction => go(page + direction));
        carousel.addEventListener('keydown', event => {
            if (!event.target.closest('input') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                event.preventDefault();
                go(page + (event.key === 'ArrowRight' ? 1 : -1));
                carousel.focus();
            }
        });
        window.addEventListener('pageshow', syncTogether);
        syncTogether();
    }

    const editModal = setupBackground('modal', panel);
    $('music-modal-image').addEventListener('click', () => {
        toggleOptions(false);
        editModal();
    });
    $('float-music-invite').addEventListener('click', () => inviteFromFloat().catch(error => console.warn('邀请未发出', error)));
    $('float-music-partner-switch')?.addEventListener('click', switchPartner);
    $('float-music-camera').addEventListener('click', () => $('cover-input').click());
    $('music-dialog-close').addEventListener('click', close);
    $('music-invite-open').addEventListener('click', invite);
    $('music-partner-switch')?.addEventListener('click', switchPartner);
    $('music-session-action').addEventListener('click', () => window.MusicInvite?.stopListening());
    optionsButton.addEventListener('click', () => toggleOptions(true));
    optionsBack.addEventListener('click', () => toggleOptions(false));
    if (history) {
        const historyButton = document.createElement('button');
        historyButton.type = 'button';
        historyButton.textContent = '听歌记录';
        historyButton.addEventListener('click', openHistory);
        $('music-recover-duration').before(historyButton);
        const start = setInterval(() => {
            if (typeof SESSION_ID === 'undefined' || !SESSION_ID) return;
            window.MusicHistory.start().then(() => clearInterval(start))
                .catch(error => console.warn('听歌记录未初始化', error));
        }, 1000);
        setInterval(refreshHistory, 60_000);
        document.addEventListener('visibilitychange', refreshHistory);
        window.addEventListener('music-together-change', refreshHistory);
    }
    $('music-recover-duration').addEventListener('click', () => {
        const api = window.MusicInvite;
        const record = api?.stats();
        if (!record?.partner.id) return;
        const input = window.prompt('为「' + record.partner.name + '」补记一起听时长（分钟）。目前累计 ' + togetherTime(record.total) + '。', '');
        if (input === null) return;
        const minutes = Number(input.trim());
        if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(minutes) || minutes <= 0 || !Number.isSafeInteger(minutes * 60_000)) {
            showNotification('请输入大于 0 的整数分钟数', 'info');
            return;
        }
        if (api.addListeningMinutes(record.partner.id, minutes)) showNotification('已补记 ' + minutes + ' 分钟', 'success');
        else showNotification('补记时长保存失败，请重试', 'error');
    });
    floatSetting.addEventListener('change', () => setFloatingMusicPlayer(floatSetting.checked));
    modal.addEventListener('click', event => { if (event.target === modal) close(); });
    modal.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (options.hidden) close();
        else toggleOptions(false);
    });

    bindSwipe(pages, direction => selectPage(currentPage + direction));
    pages.addEventListener('keydown', event => {
        if (event.target !== pages || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        selectPage(currentPage + (event.key === 'ArrowRight' ? 1 : -1));
    });
    for (const id of ['mode', 'prev', 'play', 'next']) {
        $('music-dialog-' + id).addEventListener('click', () => $(id + '-btn').click());
    }
    progress.addEventListener('input', () => { audio.currentTime = Number(progress.value) / 1000 * audio.duration; });

    const observer = new MutationObserver(syncPlayer);
    for (const label of [title, subtitle]) observer.observe(label, { childList: true, characterData: true, subtree: true });
    observer.observe(mode, { attributes: true, attributeFilter: ['data-mode'] });
    observer.observe(audio, { attributes: true, attributeFilter: ['src'] });
    for (const event of ['timeupdate', 'durationchange', 'loadedmetadata', 'play', 'pause', 'ended', 'emptied', 'error']) {
        audio.addEventListener(event, syncPlayer);
    }
    sessionTime.addEventListener('click', () => {
        if (sessionTime.disabled) return;
        showTotalMinutes = !showTotalMinutes;
        syncTogether();
    });
    window.addEventListener('music-together-change', syncTogether);
    window.MusicPlayer = { open, setupHome, refreshTogether: syncTogether, useChatInviteTarget,
        previewHistory(enabled = true) {
            if (!history) return;
            history.setPreview(enabled);
            return openHistory();
        }
    };
})();

