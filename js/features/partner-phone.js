(() => {
    let entry;

    const defaultPasscode = '0000';
    const day = 86400000;
    let passcode = defaultPasscode;
    let passcodeReady;
    let editingPasscode;
    let wallpapers;
    let wallpaperCheckAt;
    let wallpaperRequest = 0;
    const passcodeKey = id => getStorageKey('partnerPhonePasscode:' + (id || 'primary'));
    const nextPasscode = () => Date.now() + (1 + Math.floor(Math.random() * 30)) * day;
    const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
    let dialog;
    let entered = '';
    let clockTimer;
    let faceTimer;
    let exitTimer;
    let person;
    const floatStorage = 'partner-phone-float-position';
    let floatPosition;
    try { floatPosition = JSON.parse(localStorage.getItem(floatStorage)); } catch {}

    async function refreshPasscode(profile) {
        const key = passcodeKey(profile.id);
        const read = () => {
            const saved = JSON.parse(localStorage.getItem(key) || '{}');
            return /^[0-9]{4}([0-9]{2})?$/.test(saved.value) ? saved : {value:defaultPasscode};
        };
        passcode = read().value;
        if (read().nextAt > Date.now()) return;

        const importantDays = await window.loadPhoneImportantDays();
        if (profile !== person || !isOpen() || key !== passcodeKey(profile.id)) return;
        const current = read();
        passcode = current.value;
        if (current.nextAt > Date.now()) return;
        const candidates = new Set();
        for (const item of importantDays) {
            if (item.type && !['anniversary','birthday'].includes(item.type)) continue;
            const date = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(item.date);
            if (!date) continue;
            const [,year,month,dayOfMonth] = date;
            const monthDay = month.padStart(2,'0') + dayOfMonth.padStart(2,'0');
            candidates.add(item.type === 'birthday' ? year.slice(-2) + monthDay : monthDay);
        }
        const alternatives = [...candidates].filter(value => value !== current.value);
        if (!candidates.size) return;
        const value = alternatives[Math.floor(Math.random() * alternatives.length)] || current.value;
        localStorage.setItem(key,JSON.stringify({value,nextAt:nextPasscode()}));
        passcode = value;
    }

    function applyWallpaper() {
        const screen = dialog.dataset.screen === 'home' ? 'home' : 'locked';
        const selected = wallpapers?.[screen];
        const source = selected || (screen === 'locked' ? person?.avatar : '');
        const image = dialog.querySelector('.partner-phone-wallpaper');
        const cropLayer = dialog.querySelector('.partner-phone-wallpaper-crop');
        cropLayer.hidden = screen !== 'home' || !selected;
        if (!cropLayer.hidden) {
            image.hidden = true;
            cropLayer.style.setProperty('--phone-wallpaper-image','url(' + JSON.stringify(selected) + ')');
            window.HomeImageCrop?.apply(cropLayer,wallpapers.homeCrop);
            return;
        }
        image.classList.toggle('partner-phone-wallpaper-full',Boolean(selected));
        if (source && image.getAttribute('src') === source && !image.hidden) return;
        image.hidden = !source;
        if (source) image.src = source;
        else image.removeAttribute('src');
    }

    function refreshWallpapers(profile) {
        if (wallpaperCheckAt > Date.now()) return;
        wallpaperCheckAt = Infinity;
        const request = ++wallpaperRequest;
        window.PartnerPhotos.phoneWallpapers(profile.id).then(sources => {
            if (person !== profile || !isOpen() || request !== wallpaperRequest) return;
            wallpapers = sources;
            wallpaperCheckAt = Math.max(Date.now() + 60000, sources.nextAt || 0);
            applyWallpaper();
        }).catch(error => {
            if (person === profile && request === wallpaperRequest) wallpaperCheckAt = Date.now() + 60000;
            console.warn('读取手机壁纸失败',error);
        });
    }

    function state(next) {
        if (next === 'locked') {
            clearTimeout(faceTimer);
            dialog.querySelector('[data-phone-face]').disabled = false;
        }
        dialog.dataset.screen = next;
        applyWallpaper();
        for (const panel of dialog.querySelectorAll('[data-phone-panel]')) {
            panel.hidden = panel.dataset.phonePanel !== next;
        }
        if (next === 'pin') dialog.querySelector('[data-digit="1"]').focus({ preventScroll: true });
        if (next === 'locked') dialog.querySelector('[data-phone-swipe]').focus({ preventScroll: true });
        if (next === 'home') dialog.querySelector('[data-phone-home-title]').focus({ preventScroll: true });
    }

    function refreshTime() {
        const now = new Date();
        dialog.querySelector('[data-phone-date]').textContent = dateFormat.format(now);
        dialog.querySelector('[data-phone-time]').textContent = timeFormat.format(now);
    }

    function renderPasscode(message = '') {
        const length = editingPasscode?.length || passcode.length;
        const panel = dialog.querySelector('[data-phone-panel="pin"]');
        panel.toggleAttribute('data-edit-passcode',Boolean(editingPasscode));
        panel.querySelector('h2').textContent = editingPasscode
            ? (editingPasscode.first ? '确认新密码' : '输入新密码')
            : '输入密码';
        panel.querySelector('[data-phone-switch]').textContent = '切换' + (length === 6 ? 4 : 6) + '位密码';
        panel.querySelector('[data-phone-message]').textContent = message;
        const dots = panel.querySelector('.partner-phone-dots');
        if (dots.childElementCount !== length) {
            dots.innerHTML = '<span class="partner-phone-dot"></span>'.repeat(length);
        }
        for (const [index, dot] of [...dots.children].entries()) {
            dot.toggleAttribute('data-filled', index < entered.length);
        }
    }

    function unlock() {
        clearTimeout(faceTimer);
        dialog.querySelector('[data-phone-face]').disabled = false;
        entered = '';
        state('home');
        window.PartnerMailbox.mount(dialog.querySelector('[data-phone-desktop]'), person);
    }

    function enterDigit(digit) {
        if (dialog.dataset.screen !== 'pin') return;
        entered += digit;
        if (editingPasscode) {
            if (entered.length < editingPasscode.length) return renderPasscode();
            const value = entered;
            entered = '';
            if (!editingPasscode.first) {
                editingPasscode.first = value;
                return renderPasscode();
            }
            if (editingPasscode.first !== value) {
                editingPasscode.first = '';
                return renderPasscode('两次密码不一致，请重新输入');
            }
            try {
                localStorage.setItem(passcodeKey(person.id),JSON.stringify({value,nextAt:nextPasscode()}));
                passcode = value;
                return finishPasscodeSettings(true);
            } catch (error) {
                console.warn('保存手机密码失败',error);
                return renderPasscode('保存失败，请重新确认');
            }
        }
        if (entered === passcode) return unlock();
        if (entered.length === passcode.length) {
            entered = '';
            renderPasscode('密码不正确，请重试');
        } else renderPasscode();
    }

    async function showPasscode() {
        const profile = person;
        await passcodeReady;
        if (person !== profile || !isOpen() || dialog.dataset.screen !== 'locked') return;
        entered = '';
        renderPasscode();
        state('pin');
    }

    function openPasscodeSettings(event) {
        editingPasscode = {length:6,first:'',button:event.currentTarget};
        entered = '';
        renderPasscode();
        state('pin');
    }

    function finishPasscodeSettings(saved = false) {
        const button = editingPasscode.button;
        editingPasscode = null;
        entered = '';
        state('home');
        button.focus({preventScroll:true});
        if (saved) button.parentNode.querySelector('[role="status"]').textContent = '密码已修改';
    }

    function bindExit(button) {
        let origin;
        function place(position = floatPosition) {
            if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return;
            const width = Math.max(0, dialog.clientWidth - button.offsetWidth);
            const height = Math.max(0, dialog.clientHeight - button.offsetHeight);
            button.style.left = Math.max(0, Math.min(1, position.x)) * width + 'px';
            button.style.top = Math.max(0, Math.min(1, position.y)) * height + 'px';
        }
        function goBack() {
            if (editingPasscode) {
                finishPasscodeSettings();
                return true;
            }
            if (dialog.dataset.screen !== 'home') return false;
            return dialog.querySelector('[data-phone-desktop]').partnerPhoneBack?.() === true;
        }
        const cancel = () => {
            clearTimeout(exitTimer);
            button.removeAttribute('data-holding');
            origin = null;
        };
        button.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.button !== 0) return;
            origin = { x: event.clientX, y: event.clientY, left: button.offsetLeft, top: button.offsetTop, dragging: false };
            if (button.setPointerCapture) button.setPointerCapture(event.pointerId);
            button.setAttribute('data-holding', '');
            exitTimer = setTimeout(() => {
                cancel();
                closePhone();
            }, 550);
        });
        button.addEventListener('pointermove', event => {
            if (!origin) return;
            const x = event.clientX - origin.x;
            const y = event.clientY - origin.y;
            if (!origin.dragging && Math.hypot(x, y) < 8) return;
            if (!origin.dragging) {
                origin.dragging = true;
                clearTimeout(exitTimer);
                button.removeAttribute('data-holding');
            }
            floatPosition = {
                x: Math.max(0, Math.min(1, (origin.left + x) / Math.max(1, dialog.clientWidth - button.offsetWidth))),
                y: Math.max(0, Math.min(1, (origin.top + y) / Math.max(1, dialog.clientHeight - button.offsetHeight)))
            };
            place();
        });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => {
            if (origin?.dragging) {
                try { localStorage.setItem(floatStorage, JSON.stringify(floatPosition)); } catch {}
            }
            const tap = type === 'pointerup' && origin && !origin.dragging;
            cancel();
            if (tap && isOpen()) goBack();
        });
        window.addEventListener('resize', () => { if (isOpen()) place(); });
        dialog.addEventListener('partner-phone-open', () => place());
        button.addEventListener('contextmenu', event => event.preventDefault());
        button.addEventListener('click', event => {
            if (event.detail === 0 && isOpen() && !goBack()) closePhone();
        });
        dialog.addEventListener('close', cancel);
    }

    function mount() {
        dialog = document.createElement('dialog');
        dialog.className = 'partner-phone';
        dialog.dataset.activityDialog = 'partner-phone';
        dialog.setAttribute('aria-modal','true');
        dialog.setAttribute('aria-label', '他的手机');
        dialog.innerHTML = `
            <div class="partner-phone-wallpaper-crop" hidden></div>
            <img class="partner-phone-wallpaper" alt="" hidden>
            <button type="button" class="partner-phone-exit" data-phone-close aria-label="轻点返回，长按退出手机" title="轻点返回，长按退出手机"></button>
            <section class="partner-phone-lock" data-phone-panel="locked">
                <div class="partner-phone-clock">
                    <div data-phone-date></div>
                    <time data-phone-time></time>
                </div>
                <button type="button" class="partner-phone-visually-hidden" data-phone-swipe aria-label="打开密码键盘"></button>
            </section>
            <section class="partner-phone-passcode" data-phone-panel="pin" hidden>
                <button type="button" class="partner-phone-settings-close" data-phone-edit-close aria-label="关闭">×</button>
                <div class="partner-phone-pin-heading">
                    <i class="fas fa-lock partner-phone-settings-lock" aria-hidden="true"></i>
                    <h2>输入密码</h2>
                    <div class="partner-phone-dots" aria-hidden="true"></div>
                    <p class="partner-phone-feedback" data-phone-message role="status"></p>
                </div>
                <div class="partner-phone-keypad" aria-label="数字键盘">
                    ${'1234567890'.split('').map(digit => `<button type="button" data-digit="${digit}">${digit}</button>`).join('')}
                    <button type="button" class="partner-phone-face" data-phone-face aria-label="面容解锁">
                        <span class="partner-phone-face-mark" aria-hidden="true"></span>
                    </button>
                </div>
                <div class="partner-phone-keypad-actions">
                    <button type="button" data-phone-cancel>取消</button>
                    <button type="button" data-phone-switch></button>
                    <button type="button" data-phone-delete>删除</button>
                </div>
            </section>
            <section class="partner-phone-home" data-phone-panel="home" hidden>
                <h2 class="partner-phone-visually-hidden" data-phone-home-title tabindex="-1">他的手机</h2>
                <div data-phone-desktop></div>
            </section>`;
        bindExit(dialog.querySelector('[data-phone-close]'));
        dialog.addEventListener('partner-wallpaper-change',() => {
            wallpaperCheckAt = 0;
            if (isOpen()) refreshWallpapers(person);
        });
        window.addEventListener('resize',() => { if (isOpen()) applyWallpaper(); });
        dialog.querySelector('.partner-phone-wallpaper').onerror = event => { event.target.hidden = true; };
        let swipe;
        const lock = dialog.querySelector('.partner-phone-lock');
        lock.addEventListener('pointerdown',event => {
            if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
            swipe = {id:event.pointerId,x:event.clientX,y:event.clientY};
            lock.setPointerCapture(event.pointerId);
        });
        lock.addEventListener('pointerup',event => {
            if (swipe?.id !== event.pointerId) return;
            const from = swipe;
            swipe = null;
            const up = from.y - event.clientY;
            if (up >= 40 && up > Math.abs(from.x - event.clientX) && dialog.dataset.screen === 'locked') {
                showPasscode();
            }
        });
        lock.addEventListener('lostpointercapture',() => { swipe = null; });
        dialog.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            if (button.hasAttribute('data-phone-swipe')) showPasscode();
            if (button.hasAttribute('data-phone-cancel')) state('locked');
            if (button.hasAttribute('data-phone-edit-close')) finishPasscodeSettings();
            if (editingPasscode && button.hasAttribute('data-phone-switch')) {
                editingPasscode.length = editingPasscode.length === 6 ? 4 : 6;
                editingPasscode.first = '';
                entered = '';
                renderPasscode();
            }
            if (button.hasAttribute('data-phone-delete')) {
                entered = entered.slice(0, -1);
                renderPasscode();
            }
            if (button.dataset.digit !== undefined) enterDigit(button.dataset.digit);
            if (button.hasAttribute('data-phone-face')) {
                button.disabled = true;
                renderPasscode('正在解锁…');
                faceTimer = setTimeout(unlock, 320);
            }
        });
        dialog.addEventListener('keydown', event => {
            if (dialog.dataset.screen !== 'pin') return;
            if (/^[0-9]$/.test(event.key)) {
                event.preventDefault();
                enterDigit(event.key);
            }
            if (event.key === 'Backspace') {
                event.preventDefault();
                entered = entered.slice(0, -1);
                renderPasscode();
            }
        });
        dialog.addEventListener('cancel', event => {
            if (!editingPasscode) return;
            event.preventDefault();
            finishPasscodeSettings();
        });
        dialog.addEventListener('close', () => {
            editingPasscode = null;
            clearInterval(clockTimer);
            clearTimeout(faceTimer);
            window.GameQuiet?.inspectPhone(person?.id,false);
            window.dispatchEvent(new CustomEvent('partner-phone-close',{detail:person?.id}));
            if (entry?.isConnected) entry.focus({ preventScroll: true });
        });
        document.body.append(dialog);
    }

    function isOpen() {
        return dialog?.hasAttribute('open');
    }

    function closePhone() {
        if (!isOpen()) return;
        if (!dialog.hasAttribute('data-phone-fallback')) dialog.close();
        else {
            dialog.removeAttribute('open');
            dialog.removeAttribute('data-phone-fallback');
            dialog.dispatchEvent(new Event('close'));
        }
    }

    function openFromLauncher(event) {
        const launcher = event.currentTarget === document
            ? event.target.closest?.('#partner-phone-function, [data-partner-phone-launch]')
            : event.currentTarget;
        if (!launcher || isOpen()) return;
        event.preventDefault();
        entry = launcher;
        if (!dialog) mount();
        const conversations = window.XavierConversations;
        const id = conversations?.activeId() || conversations?.homeId() || conversations?.primaryId();
        const profile = conversations?.profile(id);
        const config = typeof settings === 'undefined' ? {} : settings;
        person = { id, primaryId: conversations?.primaryId(), name: profile?.name || config.partnerName || '梦角',
            avatar: profile?.avatar || config.partnerAvatar || '', userName: config.myName || '我', userAvatar: config.myAvatar || '',
            profiles: conversations?.profiles?.() || [],openPasscodeSettings };
        const openedPerson = person;
        window.PartnerPhoneHome.applyClockStyle(dialog,null);
        window.PartnerPhoneHome.readAppearance(openedPerson.id).then(appearance => {
            if (person === openedPerson && isOpen() && dialog.dataset.screen !== 'home') {
                window.PartnerPhoneHome.applyClockStyle(dialog,appearance);
            }
        }).catch(error => console.warn('读取锁屏文字样式失败',error));
        passcode = defaultPasscode;
        wallpapers = null;
        wallpaperCheckAt = 0;
        refreshTime();
        try { dialog.showModal?.(); } catch (error) {
            console.warn('原生手机弹窗不可用，切换整页模式',error);
        }
        if (!isOpen()) {
            dialog.setAttribute('data-phone-fallback','');
            if (!('open' in dialog)) Object.defineProperty(dialog,'open',{get:isOpen});
            dialog.setAttribute('open','');
        }
        window.GameQuiet?.inspectPhone(openedPerson.id,true);
        state('locked');
        dialog.dispatchEvent(new Event('partner-phone-open'));
        passcodeReady = refreshPasscode(openedPerson).catch(error => console.warn('读取手机密码失败',error));
        refreshWallpapers(openedPerson);
        clockTimer = setInterval(() => {
            refreshTime();
            refreshWallpapers(openedPerson);
        },1000);
    }

    document.getElementById('partner-phone-function')?.addEventListener('click',openFromLauncher);
    document.addEventListener('click',openFromLauncher,true);
})();
