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
    const slides = Array.from(pages.children);
    let currentPage = 0;
    const title = $('music-title');
    const subtitle = $('music-subtitle');
    const mode = $('mode-btn');
    const progress = $('music-dialog-progress');
    let opener;
    let compressImage;
    let homeCard;
    let nextTick;

    function selectPage(page) {
        currentPage = Math.max(0, Math.min(page, slides.length - 1));
        pages.dataset.page = currentPage;
        slides.forEach((slide, index) => { slide.inert = currentPage !== index; });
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

    function close() {
        hideModal(modal);
        opener?.focus();
    }

    function invite() {
        window.MusicInvite?.invite();
    }

    function clock(seconds) {
        const whole = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
        return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
    }

    function togetherTime(ms, prefix = '一起听') {
        const minutes = Math.floor(ms / 60_000);
        return prefix + (ms > 3_600_000 ? Math.floor(minutes / 60) + '小时' + minutes % 60 : minutes) + '分钟';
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
        const homeId = conversations?.homeId();
        const homePartner = conversations?.profile(homeId) || { name: settings.partnerName, avatar: settings.partnerAvatar };
        const session = api.stats();
        const home = api.stats(homeId);
        const partnerName = session.partner?.name || 'TA';
        renderPair($('music-pair'), session.partner, session.active);
        setText($('music-session-time'), session.active || session.total > 0
            ? togetherTime(session.total, partnerName + '就在你身边，一起听了')
            : '还没有开启一起听');
        $('music-session-action').hidden = !session.active;
        setText($('music-session-status'), session.active ? '正在和 ' + partnerName + ' 一起听' : '');
        if (homeCard) {
            const listeningAtHome = home.active && (!homeId || home.partner.id === homeId);
            renderPair($('music-home-pair'), homePartner, listeningAtHome);
            setText($('music-home-time'), home.total || listeningAtHome ? togetherTime(home.total) : '邀请一起听');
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

    function setupHome(compress) {
        compressImage = compress;
        homeCard = $('hs-music-card');
        $('hs-music-disc').addEventListener('click', open);
        $('music-home-time').addEventListener('click', open);
        const editHome = setupBackground('home', homeCard);
        homeCard.addEventListener('dblclick', event => {
            if (!event.target.closest('button, input')) editHome();
        });
        const carousel = $('music-home-carousel');
        const pages = Array.from(carousel.children);
        let page = 0;
        let start;
        let lastSwipe = -Infinity;
        let lastTap;
        function go(index) {
            page = Math.max(0, Math.min(1, index));
            carousel.dataset.page = page;
            pages.forEach((item, i) => { item.inert = i !== page; });
            if (page) syncTogether();
        }
        carousel.addEventListener('pointerdown', event => {
            if (event.isPrimary && event.button === 0) start = { id: event.pointerId, x: event.clientX, y: event.clientY, blank: !event.target.closest('button, input') };
        });
        carousel.addEventListener('pointercancel', () => { start = null; });
        carousel.addEventListener('pointerup', event => {
            if (start?.id !== event.pointerId) return;
            const x = event.clientX - start.x;
            const y = event.clientY - start.y;
            const blank = start.blank;
            start = null;
            if (Math.abs(x) > 35 && Math.abs(x) > Math.abs(y)) {
                lastTap = null;
                lastSwipe = performance.now();
                go(page + (x < 0 ? 1 : -1));
            } else if (event.pointerType === 'touch' && blank && Math.hypot(x, y) < 12) {
                const tap = { time: performance.now(), x: event.clientX, y: event.clientY };
                if (lastTap && tap.time - lastTap.time < 350 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 30) {
                    lastTap = null;
                    editHome();
                } else lastTap = tap;
            }
        });
        carousel.addEventListener('click', event => {
            if (event.detail && performance.now() - lastSwipe < 300) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        }, true);
        carousel.addEventListener('keydown', event => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                go(page + (event.key === 'ArrowRight' ? 1 : -1));
                carousel.focus();
            }
            if (event.target === carousel && event.key === 'Enter') editHome();
        });
        window.addEventListener('pageshow', syncTogether);
        syncTogether();
    }

    const editModal = setupBackground('modal', panel);
    $('music-modal-image').addEventListener('click', () => {
        toggleOptions(false);
        editModal();
    });
    $('float-music-open').addEventListener('click', open);
    $('music-dialog-close').addEventListener('click', close);
    $('music-invite-open').addEventListener('click', invite);
    $('music-session-action').addEventListener('click', () => window.MusicInvite?.stopListening());
    optionsButton.addEventListener('click', () => toggleOptions(true));
    optionsBack.addEventListener('click', () => toggleOptions(false));
    floatSetting.addEventListener('change', () => setFloatingMusicPlayer(floatSetting.checked));
    modal.addEventListener('click', event => { if (event.target === modal) close(); });
    modal.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (options.hidden) close();
        else toggleOptions(false);
    });

    let pointerStart;
    let touchStart;
    let suppressClickUntil = 0;

    function finishSwipe(start, point) {
        const x = point.clientX - start.x;
        const y = point.clientY - start.y;
        if (Math.abs(x) < 32 || Math.abs(x) <= Math.abs(y)) return false;
        suppressClickUntil = performance.now() + 300;
        selectPage(currentPage + (x < 0 ? 1 : -1));
        return true;
    }

    pages.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.pointerType === 'touch' || event.button !== 0 || event.target.closest('input')) return;
        pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    pages.addEventListener('pointercancel', () => { pointerStart = null; });
    pages.addEventListener('pointerup', event => {
        if (pointerStart?.id !== event.pointerId) return;
        const start = pointerStart;
        pointerStart = null;
        if (finishSwipe(start, event)) pages.focus({ preventScroll: true });
    });
    pages.addEventListener('touchstart', event => {
        touchStart = null;
        if (event.touches.length !== 1 || event.target.closest('input')) return;
        const touch = event.touches[0];
        touchStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY, axis: null };
    }, { passive: true });
    pages.addEventListener('touchmove', event => {
        if (!touchStart) return;
        const touch = Array.from(event.touches).find(item => item.identifier === touchStart.id);
        if (!touch) return;
        const x = Math.abs(touch.clientX - touchStart.x);
        const y = Math.abs(touch.clientY - touchStart.y);
        if (!touchStart.axis && Math.max(x, y) >= 8) touchStart.axis = x > y ? 'x' : 'y';
        if (touchStart.axis === 'x' && event.cancelable) event.preventDefault();
    }, { passive: false });
    pages.addEventListener('touchcancel', () => { touchStart = null; });
    pages.addEventListener('touchend', event => {
        if (!touchStart) return;
        const start = touchStart;
        const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id);
        if (!touch) return;
        touchStart = null;
        if (start.axis !== 'y' && finishSwipe(start, touch) && event.cancelable) event.preventDefault();
    }, { passive: false });
    pages.addEventListener('click', event => {
        if (!event.detail || performance.now() >= suppressClickUntil) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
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
    window.addEventListener('music-together-change', syncTogether);
    window.MusicPlayer = { open, setupHome, refreshTogether: syncTogether };
})();

