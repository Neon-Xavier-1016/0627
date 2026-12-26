(() => {
    const cacheKey = 'home-weather-v1:' + new URL('.', location.href).pathname;
    const freshness = 30 * 60 * 1000;
    const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });

    const cloud = '<path d="M9 19h8a5 5 0 1 0-1.3-9.8A7.1 7.1 0 1 0 9 19Z"/>';
    const moon = '<path d="M20.5 15.2A8.8 8.8 0 0 1 9 3.5 9 9 0 1 0 20.5 15.2Z"/>';
    const sun = '<circle cx="12" cy="12" r="4.6"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>';
    const lowCloud = '<path d="M7 14h11a4 4 0 1 0-1.5-7.7A5.9 5.9 0 0 0 5.1 8.1 3.1 3.1 0 0 0 7 14Z"/>';
    const icons = {
        cloud, moon, sun,
        'cloud-sun': '<path d="M4 9a4 4 0 1 1 7.6-1.8M5 2l1 2M1 6l2 1m11-5-1 2"/>' +
            '<path d="M8 20h9a4.5 4.5 0 1 0-1.2-8.8A5.7 5.7 0 0 0 5.2 14 3.1 3.1 0 0 0 8 20Z"/>',
        'cloud-moon': '<path d="M7 11A5.5 5.5 0 0 1 6 2a5.8 5.8 0 0 0 6 5.5"/>' +
            '<path d="M8 20h9a4.5 4.5 0 1 0-1.2-8.8A5.7 5.7 0 0 0 5.2 14 3.1 3.1 0 0 0 8 20Z"/>',
        fog: lowCloud + '<path d="M5 18h14M7 21h10"/>',
        drizzle: lowCloud + '<path d="m9 17-1 2m5-2-1 2m5-2-1 2"/>',
        rain: lowCloud + '<path d="m8 17-2 4m7-4-2 4m7-4-2 4"/>',
        snow: lowCloud + '<circle cx="8" cy="18" r=".65"/><circle cx="12" cy="21" r=".65"/><circle cx="16" cy="18" r=".65"/>',
        storm: lowCloud + '<path d="m12 14-3 5h5l-2 4"/>',
        hail: lowCloud + '<path d="m12 14-3 5h5l-2 4"/><circle cx="6.5" cy="19" r=".7"/><circle cx="18" cy="20" r=".7"/>'
    };

    function describe(code, day) {
        if (code === 0) return day ? ['Sunny', 'sunny', 'sun'] : ['Clear Night', 'clear-night', 'moon'];
        if (code === 1 || code === 2) return [
            code === 1 ? 'Mostly Clear' : 'Partly Cloudy', day ? 'cloudy' : 'clear-night', day ? 'cloud-sun' : 'cloud-moon'
        ];
        if (code === 3) return ['Overcast', 'cloudy', 'cloud'];
        if (code === 45 || code === 48) return ['Fog', 'fog', 'fog'];
        if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['Snow', 'snow', 'snow'];
        if (code === 96 || code === 99) return ['Thunder & Hail', 'storm', 'hail'];
        if (code === 95) return ['Thunderstorm', 'storm', 'storm'];
        if (code >= 51 && code <= 57) return ['Drizzle', 'rain', 'drizzle'];
        if (code >= 61 && code <= 82) return ['Rain', 'rain', 'rain'];
        return ['Unknown', 'cloudy', 'cloud'];
    }

    function readCache() {
        try {
            const item = JSON.parse(localStorage.getItem(cacheKey));
            if (item && Number.isFinite(item.temperature) && Number.isFinite(item.code) &&
                Number.isFinite(item.updated) && item.updated <= Date.now()) return item;
        } catch {}
        return null;
    }

    function decorateCard(card) {
        const layers = ['scene','sky','shine'].map(name => {
            const layer = document.createElement('span');
            layer.className = 'hs-weather-' + name;
            layer.setAttribute('aria-hidden','true');
            return layer;
        });
        card.prepend(...layers);
    }

    const wallpaperSamples = new WeakMap();
    function setCardBackground(card,show,wallpaper) {
        card.toggleAttribute('data-weather-transparent',!show);
        if (wallpaperSamples.get(card) === wallpaper) return;
        wallpaperSamples.set(card,wallpaper);
        card.removeAttribute('data-weather-dark-wallpaper');
        if (!wallpaper) return;
        const image = new Image();
        image.onload = () => {
            if (wallpaperSamples.get(card) !== wallpaper) return;
            try {
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 12;
                const context = canvas.getContext('2d');
                context.drawImage(image,0,0,12,12);
                const pixels = context.getImageData(0,0,12,12).data;
                let sum = 0;
                let weight = 0;
                for (let at = 0; at < pixels.length; at += 4) {
                    const alpha = pixels[at + 3] / 255;
                    sum += alpha * (.2126 * pixels[at] + .7152 * pixels[at + 1] + .0722 * pixels[at + 2]);
                    weight += alpha;
                }
                card.toggleAttribute('data-weather-dark-wallpaper',weight > 0 && sum / weight < 142);
            } catch {}
        };
        image.src = wallpaper;
    }

    function wallpaperSource(element,property) {
        const value = element?.style.getPropertyValue(property).trim();
        if (!value?.startsWith('url(')) return '';
        try { return JSON.parse(value.slice(4,-1)); }
        catch { return ''; }
    }

    function chooseCardBackground(card,show,save) {
        const dialog = document.createElement('dialog');
        dialog.className = 'hs-weather-details hs-weather-background-options';
        const phone = card.closest('dialog.partner-phone');
        if (phone) dialog.dataset.activityDialog = 'partner-phone';
        dialog.setAttribute('aria-label','天气组件背景');
        const title = document.createElement('h2');
        title.textContent = '天气组件背景';
        const choices = document.createElement('div');
        choices.className = 'hs-weather-background-choices';
        const status = document.createElement('p');
        status.className = 'hs-weather-background-status';
        status.setAttribute('role','status');
        for (const [label,value] of [['有背景',true],['无背景',false]]) {
            const control = document.createElement('button');
            control.type = 'button';
            control.className = 'partner-image-choice';
            control.textContent = label;
            control.setAttribute('aria-pressed',String(value === show));
            control.onclick = async () => {
                const buttons = dialog.querySelectorAll('button');
                buttons.forEach(button => { button.disabled = true; });
                status.textContent = '';
                try {
                    await save(value);
                    dialog.close();
                } catch {
                    status.textContent = '保存失败，请重试';
                    buttons.forEach(button => { button.disabled = false; });
                }
            };
            choices.append(control);
        }
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'partner-image-neutral hs-weather-background-cancel';
        cancel.textContent = '取消';
        cancel.onclick = () => dialog.close();
        dialog.append(title,choices,status,cancel);
        const closeWithPhone = () => { if (dialog.open) dialog.close(); };
        phone?.addEventListener('close',closeWithPhone,{once:true});
        dialog.addEventListener('close',() => {
            phone?.removeEventListener('close',closeWithPhone);
            dialog.remove();
            if (card.isConnected && (!phone || phone.open)) card.focus({preventScroll:true});
        },{once:true});
        document.body.append(dialog);
        dialog.showModal();
    }

    function drawIcon(icon,symbol) {
        icon.innerHTML = icons[symbol] || icons.cloud;
    }

    function locate() {
        if (!navigator.geolocation) return Promise.reject(new Error('此浏览器无法定位'));
        return new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(({coords}) => resolve(coords), error => {
                reject(new Error(error.code === 1 ? '请在浏览器中允许定位' : '暂时无法获取位置'));
            }, { enableHighAccuracy: false, maximumAge: freshness, timeout: 10000 });
        });
    }

    function bindCardBackgrounds(page, options) {
        let busy = false;
        const cards = [
            ['.hs-weather-profile', 'weatherProfileBackground', '实时状态'],
            ['.hs-care-strip', 'weatherCareBackground', '给你的话'],
            ['.hr-card', 'weatherRemindersBackground', '每日提醒']
        ].map(([selector, field, label]) => ({target: page.querySelector(selector), field, label}));
        const {apply, edit, bindEditGesture} = window.HomeImageCrop;

        function syncCard({target, field}) {
            const {image, crop} = options.background(field);
            target.style.backgroundImage = image ? 'url(' + JSON.stringify(image) + ')' : '';
            target.classList.toggle('hs-has-card-background', Boolean(image));
            apply(target, crop);
        }
        async function choose(card, scope) {
            if (scope !== options.scope() || busy) return;
            busy = true;
            let selected;
            try {
                selected = await window.PartnerPhotos.chooseImage(options.profile()?.id,{
                    title:'选择' + card.label + '背景',album:'backgrounds'
                });
            } catch (error) {
                options.toast(error.message || '相册读取失败');
            } finally {
                busy = false;
            }
            if (selected) editCard(card,scope,selected.src);
        }
        async function editCard(card, scope, source) {
            if (!scope || scope !== options.scope() || busy) return;
            busy = true;
            try {
                const saved = options.background(card.field);
                const image = source || saved.image;
                if (!image || scope !== options.scope()) return;
                const crop = await edit(image, source ? null : saved.crop, card.target,
                    '调整' + card.label + '背景', {allowRemove: true, onReplace: () => setTimeout(() => choose(card,scope),0)});
                if (!crop || scope !== options.scope()) return;
                await options.saveBackground(card.field, crop.removed ? '' : image, crop.removed ? null : crop);
                syncCard(card);
            } catch (error) {
                options.toast(error.message || '背景保存失败，请重试。');
            } finally {
                busy = false;
            }
        }

        for (const card of cards) {
            bindEditGesture(card.target, () => {
                const scope = options.scope();
                if (!scope || busy) return;
                if (options.background(card.field).image) editCard(card, scope);
                else choose(card, scope);
            }, event => !event.target.closest('button, input, a, label'));
            new ResizeObserver(() => syncCard(card)).observe(card.target);
        }
        return () => cards.forEach(syncCard);
    }

    function createPage(careOptions) {
        const page = document.createElement('div');
        page.className = 'hs-content hs-weather-page';
        page.innerHTML = `
            <section class="hs-weather-profile hs-frosted-background" tabindex="0" aria-label="他的实时状态，双击更换背景" title="双击更换背景">
                <button type="button" class="hs-partner-pill" data-partner-action="weather"><span aria-hidden="true">☁️</span><span data-partner-value="weather" data-fallback="天气">天气</span></button>
                <button type="button" class="hs-partner-pill" data-partner-action="thought"><span aria-hidden="true">💭</span><span data-partner-value="thought" data-fallback="想法">想法</span></button>
                <span class="hs-avatar hs-partner-avatar" data-partner-avatar role="img" aria-label="他的头像"></span>
                <button type="button" class="hs-partner-pill" data-partner-action="action"><span aria-hidden="true">🎧</span><span data-partner-value="action" data-fallback="在做什么">在做什么</span></button>
                <button type="button" class="hs-partner-pill" data-partner-action="location"><span aria-hidden="true">📍</span><span data-partner-value="location" data-fallback="定位">定位</span></button>
            </section>
            <section class="hs-care-strip hs-frosted-background" tabindex="0" aria-label="给你的话，双击更换背景" title="双击更换背景">
                <span class="hs-avatar" data-care-avatar="partner" aria-hidden="true"></span>
                <p class="hs-care-copy" aria-live="polite"></p>
                <span class="hs-avatar" data-care-avatar="user" aria-hidden="true"></span>
            </section>
            <div class="hs-weather-tiles" role="group" aria-label="第二页小应用和图片">
                <button type="button" data-hs-weather-shortcut></button>
                <button type="button" data-hs-weather-shortcut></button>
                <button type="button" class="hs-widget-card hs-care-photo" aria-label="双击添加或调整图片"
                    title="双击添加或调整图片"><span class="hs-photo-add" aria-hidden="true">+</span></button>
            </div>
            <div class="hs-weather-slot">
                <button type="button" class="hs-weather-card" data-tone="cloudy" aria-label="定位看天气">
                    <span class="hs-weather-reading">
                        <svg class="hs-weather-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg>
                        <span class="hs-weather-condition" aria-live="polite">本地天气</span>
                        <strong class="hs-weather-temp" hidden><span></span><small>°</small></strong>
                        <span class="hs-weather-start">定位看天气</span>
                    </span>
                </button>
                <a class="hs-weather-credit" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" hidden>Open-Meteo</a>
            </div>
            `;
        const reminders = window.HomeReminders.createCard();
        reminders.tabIndex = 0;
        reminders.setAttribute('aria-label','每日提醒，双击空白处更换背景');
        reminders.title = '双击空白处更换背景';
        page.append(reminders);

        const syncBackgrounds = bindCardBackgrounds(page, careOptions);
        const care = window.HomeCare.create(page, careOptions);
        const syncPartner = window.PartnerDay.mount(page, careOptions);
        const card = page.querySelector('.hs-weather-card');
        decorateCard(card);
        card.title = '单击查看天气，双击设置背景';
        const backgroundKey = () => (careOptions.scope() || getStorageKey('homeShellData')) + ':weather-card-transparent';
        function syncWeatherBackground() {
            let show = true;
            try { show = localStorage.getItem(backgroundKey()) !== 'true'; } catch {}
            setCardBackground(card,show,wallpaperSource(document.getElementById('hs-home'),'--hs-wallpaper'));
        }
        const home = document.getElementById('hs-home');
        if (home) new MutationObserver(syncWeatherBackground).observe(home,{attributes:true,attributeFilter:['style']});
        syncWeatherBackground();
        const condition = page.querySelector('.hs-weather-condition');
        const icon = page.querySelector('.hs-weather-icon');
        const temperature = page.querySelector('.hs-weather-temp');
        const temperatureValue = temperature.querySelector('span');
        const start = page.querySelector('.hs-weather-start');
        const credit = page.querySelector('.hs-weather-credit');
        const dialog = document.createElement('dialog');
        dialog.className = 'hs-weather-details';
        dialog.setAttribute('aria-labelledby', 'hs-weather-details-title');
        dialog.innerHTML = `<h2 id="hs-weather-details-title">本地天气</h2>
            <p class="hs-weather-detail-current"></p>
            <p class="hs-weather-detail-time" aria-live="polite"></p>
            <p class="hs-weather-detail-source">数据来源 <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>
                <a href="https://open-meteo.com/en/licence" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></p>
            <div class="hs-weather-detail-actions">
                <button type="button" class="modal-btn modal-btn-secondary" data-weather-close>关闭</button>
                <button type="button" class="modal-btn modal-btn-primary" data-weather-refresh>更新天气</button>
            </div>`;
        document.body.append(dialog);
        const detailTime = dialog.querySelector('.hs-weather-detail-time');
        const detailCurrent = dialog.querySelector('.hs-weather-detail-current');
        const detailRefresh = dialog.querySelector('[data-weather-refresh]');
        dialog.querySelector('[data-weather-close]').addEventListener('click', () => dialog.close());
        detailRefresh.addEventListener('click', () => refresh(true));

        let data = readCache();
        let busy = false;
        let retryAfter = 0, automatic;
        let automaticMessage = '';
        const today = () => !data || new Date(data.updated).toDateString() === new Date().toDateString();
        const oneHour = 60 * 60 * 1000;
        const awayKey = 'home-weather-away:' + location.pathname.replace(/index\.html$/i, '');
        let awayAt = 0, returnRefreshPending = false;
        try { awayAt = Number(sessionStorage.getItem(awayKey)) || 0; } catch {}
        const fresh = () => data && Date.now() - data.updated < freshness;

        function careWeather(time) {
            if (!data || !today()) return null;
            const timestamp = time.getTime();
            const frames = data.hours || [];
            const forecast = frames.find(frame => frame.time <= timestamp && timestamp - frame.time < 3600000);
            const current = Math.abs(timestamp - data.updated) < freshness ? data : forecast;
            if (!current || Date.now() - data.updated > 3 * 60 * 60 * 1000) return null;
            const rainSoon = frames.some(frame => frame.time > timestamp &&
                frame.time - timestamp <= 4 * 60 * 60 * 1000 && frame.rainChance >= 60 &&
                describe(frame.code, frame.day)[1] !== 'snow');
            return { ...current, rainSoon, tone: describe(current.code, current.day)[1] };
        }

        function render(message) {
            const [label, tone, symbol] = data ? describe(data.code, data.day) : ['本地天气', 'cloudy', 'cloud'];
            const value = data ? String(Math.round(data.temperature)) : '';
            card.dataset.tone = tone;
            drawIcon(icon,symbol);
            temperature.hidden = !data;
            temperatureValue.textContent = value;
            start.hidden = Boolean(data);
            credit.hidden = !data;
            condition.textContent = !today() ? (busy ? '正在更新…' : '上次天气') : message && !data ? message : label;
            condition.lang = data ? 'en' : 'zh-CN';
            start.textContent = busy ? '查询中…' : '定位看天气';
            card.setAttribute('aria-label', data ? label + '，' + value + ' 摄氏度，查看天气详情' : '定位看天气');
            card.disabled = busy && !data;
            detailRefresh.disabled = busy;
            detailCurrent.textContent = data ? label + ' · ' + value + '°C' : '';
            const updated = data && new Date(data.updated);
            const timestamp = updated && (today() ? '' : (updated.getMonth() + 1) + '月' + updated.getDate() + '日 ') +
                (updated ? timeFormat.format(updated) : '');
            detailTime.textContent = [message, updated && '更新于 ' + timestamp].filter(Boolean).join(' · ');
        }

        async function refresh(force = false, silent = false, location = null) {
            if (busy || (!force && fresh())) return;
            if (force && data && today() && Date.now() - data.updated < 60000) {
                render('刚刚更新过');
                return;
            }
            if (Date.now() < retryAfter) {
                if (!silent) render('暂时无法更新');
                return;
            }
            busy = true;
            automaticMessage = '';
            if (!silent) render('正在定位…');
            let errorText = '';
            let abortTimer;
            try {
                const {latitude, longitude} = location || await locate();
                const coordinates = {latitude: Number(latitude.toFixed(2)), longitude: Number(longitude.toFixed(2))};
                const endpoint = new URL('https://api.open-meteo.com/v1/forecast');
                endpoint.search = new URLSearchParams({
                    latitude: latitude.toFixed(2), longitude: longitude.toFixed(2),
                    current: 'temperature_2m,apparent_temperature,weather_code,is_day',
                    hourly: 'temperature_2m,apparent_temperature,weather_code,is_day,precipitation_probability',
                    timeformat: 'unixtime', past_hours: 24, forecast_hours: 29
                });
                const request = new AbortController();
                abortTimer = setTimeout(() => request.abort(), 10000);
                const response = await fetch(endpoint, { signal: request.signal, credentials: 'omit' });
                if (response.status === 429) retryAfter = Date.now() + freshness;
                if (!response.ok) throw new Error('天气暂时不可用');
                const {current, hourly} = await response.json();
                if (!Number.isFinite(current?.temperature_2m) || !Number.isFinite(current?.weather_code)) {
                    throw new Error('天气暂时不可用');
                }
                const hours = (hourly?.time || []).map((time, index) => ({
                    time: time * 1000,
                    temperature: hourly.temperature_2m?.[index],
                    feelsLike: hourly.apparent_temperature?.[index],
                    code: hourly.weather_code?.[index],
                    day: hourly.is_day?.[index] === 1,
                    rainChance: hourly.precipitation_probability?.[index]
                })).filter(frame => Number.isFinite(frame.temperature) && Number.isFinite(frame.code));
                data = {temperature: current.temperature_2m, code: current.weather_code,
                    feelsLike: current.apparent_temperature, day: current.is_day !== 0, hours, coordinates, updated: Date.now()};
                care.sync();
                try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch {}
            } catch (error) {
                retryAfter = Math.max(retryAfter, Date.now() + 5 * 60 * 1000);
                errorText = error.message === '请在浏览器中允许定位' ? error.message :
                    data ? '暂时无法更新' : '暂时无法获取天气';
            } finally {
                clearTimeout(abortTimer);
                busy = false;
                if (silent && errorText) automaticMessage = errorText;
                if (!silent || !errorText || dialog.open) render(errorText);
            }
        }

        let pendingTap;
        card.addEventListener('click', event => {
            if (event.detail === 0) { if (data) openDetails(); else refresh(); return; }
            if (pendingTap) {
                clearTimeout(pendingTap);
                pendingTap = undefined;
                const key = backgroundKey();
                chooseCardBackground(card,!card.hasAttribute('data-weather-transparent'),show => {
                    localStorage.setItem(key,String(!show));
                    syncWeatherBackground();
                });
                return;
            }
            pendingTap = setTimeout(() => {
                pendingTap = undefined;
                if (card.isConnected && !card.closest('[inert]') && !dialog.open) {
                    if (data) openDetails();
                    else refresh();
                }
            }, 300);
        });
        function openDetails() {
            render(automaticMessage);
            dialog.showModal();
            activate();
        }

        function activate() {
            if (automatic) return automatic;
            if (!returnRefreshPending) return;
            if (!careOptions.scope() || !data || busy || document.hidden || Date.now() < retryAfter) return;
            returnRefreshPending = false;
            automatic = (async () => {
                let permission;
                try { permission = await navigator.permissions?.query({name: 'geolocation'}); } catch {}
                if (document.hidden || !careOptions.scope()) return;
                const saved = data.coordinates;
                const coordinates = Number.isFinite(saved?.latitude) && Number.isFinite(saved?.longitude) ? saved : null;
                if (permission?.state === 'denied') {
                    automaticMessage = '定位权限已关闭，请在浏览器中允许定位';
                } else if (!coordinates && permission?.state !== 'granted') {
                    automaticMessage = '点一次「更新天气」保存位置，之后会自动刷新';
                } else {
                    await refresh(false, true, coordinates);
                    return;
                }
                if (dialog.open) render(automaticMessage);
            })().finally(() => { automatic = null; });
            return automatic;
        }

        function markAway() {
            if (awayAt) return;
            awayAt = Date.now();
            try { sessionStorage.setItem(awayKey, String(awayAt)); } catch {}
        }

        function onReturn() {
            if (document.hidden || !awayAt) return;
            returnRefreshPending = Date.now() - awayAt >= oneHour;
            awayAt = 0;
            try { sessionStorage.removeItem(awayKey); } catch {}
            activate();
        }

        render();
        care.setWeather(careWeather, activate);
        document.addEventListener('visibilitychange', () => document.hidden ? markAway() : onReturn());
        window.addEventListener('blur', markAway);
        window.addEventListener('pagehide', markAway);
        window.addEventListener('focus', onReturn);
        window.addEventListener('pageshow', onReturn);
        onReturn();
        return { page, activate, syncCare() { activate(); care.sync(); syncPartner(); syncBackgrounds(); syncWeatherBackground(); } };
    }

    window.HomeWeather = { createPage,decorateCard,drawIcon,setCardBackground,chooseCardBackground,wallpaperSource };
})();
