(function () {
    'use strict';

    const slots = [0, 8, 12, 16, 20];
    const reminders = [1, 2, 4];
    const copy = {
        sunny: [
            '出门记得防晒，今天太阳有点凶！',
            '天这么晴，要不要找个草坪躺一下？',
            '云都躲起来了，是不是怕你心情太好，太刺眼',
            '今天天气这么好要不要出门走走？(带上我)',
            '最近有没有呆在家里发霉？出门晒晒太阳如何？'
        ],
        'clear-night': [
            '今晚的星星格外的亮，今晚的我格外的想你',
            '吃完饭要不要出门散散步？今晚的风很舒服'
        ],
        cloudy: ['这种灰色天，适合慢慢想你'],
        cloudyCool: ['今天天气不好，记得多穿一点'],
        cloudyRain: ['今天看着貌似会下雨，晒在外面的衣服还是收进来吧'],
        fog: [
            '今天能见度低，出门要小心',
            '出门记得戴个口罩，潮气重',
            '拍张雾里的路给我看吧，我看看有没有通向你的捷径',
            '今天雾蒙蒙，见不到你我也雾蒙蒙'
        ],
        rain: [
            '外面要是下大了，就找个屋檐等一会儿，我陪你聊聊天。',
            '雨天路滑，走慢一点，到家了跟我说一声。',
            '今天的雨要是下得好听，就录一小段给我吧。'
        ],
        umbrella: [
            '天气预报说要下雨，出门记得带伞',
            '出门顺手带把伞，回来记得撑开晾一晾。'
        ],
        coldRain: ['今天要下雨，别又穿得那么少，记得带伞宝宝！'],
        hotRain: [
            '今天又闷又有雨，穿轻便一点，伞也别落下。',
            '要是鞋袜淋湿了，回家先换一双，别湿着脚走来走去。',
            '下雨也还是热，出门带水，到家再慢慢凉快下来。'
        ],
        snow: [
            '今天下雪了，外面一片白茫茫～',
            '下雪要不要出门堆雪人，我准备堆一个{用户名字}陪着我'
        ],
        coldSnow: [
            '今天下雪了穿厚一点哦！',
            '下雪路滑小心一点走，穿防滑一点的鞋子，衣服也要穿厚点，不要感冒了',
            '下雪记得带口罩出门，外面的风冷冷的，你生病的话我的心也会冷冷的'
        ],
        cool: [
            '记得多穿一点，别一出门就被风吹得缩脖子。',
            '出门带件薄外套吧，风起来的时候刚好能穿。'
        ],
        cold: [
            '今天天冷，记得吃点热乎的',
            '你的手冷不冷，我来给你暖暖',
            '外面冷就把拉链拉好，别为了好看冻着自己',
            '天气冷了记得加衣服，别等感冒了才想起来',
            '手凉的话，就买杯热的捧一会儿，顺便替我暖暖你。',
            '到家先暖暖手，等手暖了再慢慢回我。'
        ],
        winter: ['今天出门把围巾带上吧，风一吹，脖子最先知道。'],
        general: [
            '别总喝冰的，胃不舒服又要难受半天',
            '出门记得带钥匙，别又把自己锁外面了',
            '到家先换衣服，别穿着外面的衣服往床上躺',
            '今天早点睡，别又抱着手机刷到凌晨',
            '吃饭别只挑自己喜欢的吃，多少吃点蔬菜',
            '走路看着点路，别边走边低头玩手机',
            '不开心就说出来，别一个人憋着',
            '记得给手机充电，别每次都等到要关机',
            '别总坐着不动，起来走两步，活动活动',
            '眼睛累了就歇一会儿，手机先放下',
            '买东西别光顾着便宜，自己用着舒服最重要',
            '今天已经很辛苦了，剩下的事情明天再做也行',
            '下班就回家吧，别又给自己安排一堆事情',
            '头发吹干再睡觉，别湿着头发躺下',
            '别因为赶时间就不吃早饭',
            '出门前检查一下，别落下东西',
            '别老说自己胖，想吃就好好吃饭',
            '累了就休息，不用什么事情都做到最好'
        ]
    };
    const rainCode = code => (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
    const dateKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
    const pick = values => values[Math.floor(Math.random() * values.length)];

    function weatherCopy(weather) {
        if (!weather) return [];
        const { code, tone, temperature, feelsLike, rainSoon } = weather;
        const rainy = rainCode(code);
        const wet = rainy || rainSoon;
        const apparent = Number.isFinite(feelsLike) ? feelsLike : temperature;
        const cold = Math.max(temperature, apparent) <= 13;
        const cool = Math.max(temperature, apparent) <= 18;
        return [
            ...(code <= 3 || ['fog', 'snow'].includes(tone) ? copy[tone] || [] : []),
            ...(tone === 'cloudy' && rainSoon ? copy.cloudyRain : []),
            ...(tone === 'cloudy' && cool ? copy.cloudyCool : []),
            ...(rainy ? copy.rain : []),
            ...(wet ? copy.umbrella : []),
            ...(wet && cold ? copy.coldRain : []),
            ...(rainy && apparent >= 27 ? copy.hotRain : []),
            ...(tone === 'snow' && cold ? copy.coldSnow : []),
            ...(cold ? copy.cold : cool ? copy.cool : []),
            ...(Math.max(temperature, apparent) <= 7 ? copy.winter : [])
        ];
    }

    function create(page, options) {
        const caption = page.querySelector('.hs-care-copy');
        const partner = page.querySelector('[data-care-avatar="partner"]');
        const user = page.querySelector('[data-care-avatar="user"]');
        const photo = page.querySelector('.hs-care-photo');
        const input = page.querySelector('.hs-care-input');
        const dialog = document.createElement('dialog');
        dialog.className = 'hs-weather-details hs-care-dialog';
        dialog.setAttribute('aria-labelledby', 'hs-care-title');
        dialog.innerHTML = `<h2 id="hs-care-title">给你的提醒</h2>
            <div class="hs-care-messages"></div>
            <form method="dialog" class="hs-weather-detail-actions">
                <button class="modal-btn modal-btn-primary">知道了</button>
            </form>`;
        document.body.append(dialog);
        let weatherAt = () => null, prepareWeather, preparing;
        let key, plan, busy = false, lastTap;
        const storageKey = () => {
            const scope = options.scope();
            return scope && 'homeCare.v1:' + location.pathname.replace(/index\.html$/i, '') + ':' + scope;
        };
        const format = value => value.replace('{用户名字}', () => options.profile().myName?.trim() || '雪人');
        function persist() {
            try { localStorage.setItem(key, JSON.stringify(plan)); } catch {}
        }
        function restore(today) {
            try {
                const saved = JSON.parse(localStorage.getItem(key));
                if (saved?.date === today && Array.isArray(saved.lines) && Array.isArray(saved.seen)) return saved;
            } catch {}
            return { date: today, lines: [], seen: [] };
        }
        function refresh(weatherPrepared = false) {
            if (document.hidden) return;
            const scope = storageKey();
            if (!scope) return;
            const now = new Date();
            const today = dateKey(now);
            if (key !== scope || plan?.date !== today) {
                if (dialog.open) {
                    dialog.close();
                    return;
                }
                key = scope;
                plan = restore(today);
            }
            const current = slots.findLastIndex(hour => now.getHours() >= hour);
            let changed = false;
            for (const [index, hour] of slots.entries()) {
                const start = new Date(now);
                start.setHours(hour, 0, 0, 0);
                const time = index === current ? now : start;
                const local = weatherCopy(weatherAt(time));
                const previous = plan.lines[index];
                if (previous && (index < current || plan.seen.includes(index))) continue;
                const used = new Set(plan.lines.filter((_, position) => index !== position));
                const available = values => values.filter(value => !used.has(value));
                const preferred = index % 2 === 0 && available(local).length ? local : copy.general;
                if (previous && preferred.includes(previous)) continue;
                plan.lines[index] = pick(available(preferred));
                changed = true;
            }
            if (changed) persist();
            caption.textContent = format(plan.lines[current]);
            const due = reminders.filter(index => index <= current && !plan.seen.includes(index));
            if (!due.length || dialog.open || options.modalOpen() || !document.hasFocus()) return;
            if (due.length >= 2 && prepareWeather && weatherPrepared !== true) {
                if (!preparing) preparing = Promise.resolve().then(prepareWeather).finally(() => {
                    preparing = null;
                    refresh(true);
                });
                return;
            }
            let line = plan.lines[due.at(-1)];
            if (due.length >= 2) {
                const local = weatherCopy(weatherAt(now));
                const planned = due.slice().reverse().map(index => plan.lines[index]).find(value => local.includes(value));
                const unused = local.filter(value => !plan.lines.includes(value));
                line = planned || pick(unused) || pick(local) || line;
            }
            const message = document.createElement('p');
            message.textContent = format(line);
            dialog.querySelector('.hs-care-messages').replaceChildren(message);
            dialog.showModal();
            plan.seen.push(...due);
            persist();
        }
        dialog.addEventListener('close', refresh);
        function syncPhoto() {
            const { image, crop } = options.photo();
            photo.classList.toggle('has-image', Boolean(image));
            if (photo.dataset.src !== (image || '')) {
                photo.dataset.src = image || '';
                photo.style.backgroundImage = image ? 'url(' + JSON.stringify(image) + ')' : '';
            }
            window.HomeImageCrop.apply(photo, crop);
        }
        let fileScope;
        function choose(scope) {
            fileScope = scope;
            input.click();
        }
        async function editPhoto(scope, file) {
            if (!scope || scope !== options.scope() || busy) return;
            busy = true;
            try {
                const saved = options.photo();
                const image = file ? await options.compress(file) : saved.image;
                if (!image || scope !== options.scope()) return;
                const crop = await window.HomeImageCrop.edit(image, file ? null : saved.crop, photo,
                    '调整图片取景', file ? undefined : { onReplace: () => choose(scope), allowRemove: true });
                if (!crop || scope !== options.scope()) return;
                await options.savePhoto(crop.removed ? '' : image, crop.removed ? null : crop);
                syncPhoto();
            } catch (error) {
                options.toast(error.message || '图片保存失败，请重试。');
            } finally {
                busy = false;
            }
        }
        function openPhoto() {
            if (busy || !options.scope()) return;
            if (options.photo().image) editPhoto(options.scope());
            else choose(options.scope());
        }
        photo.ondblclick = openPhoto;
        photo.onclick = event => {
            if (event.detail === 0) return openPhoto();
            if (event.pointerType !== 'touch' && !event.sourceCapabilities?.firesTouchEvents) return;
            if (lastTap && event.timeStamp - lastTap.timeStamp < 350 &&
                Math.hypot(event.clientX - lastTap.clientX, event.clientY - lastTap.clientY) < 30) {
                lastTap = null;
                openPhoto();
            } else lastTap = event;
        };
        input.onchange = () => {
            const file = input.files[0];
            input.value = '';
            if (file) {
                const scope = fileScope;
                setTimeout(() => editPhoto(scope, file), 0);
            }
            fileScope = null;
        };
        new ResizeObserver(syncPhoto).observe(photo);
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        window.addEventListener('pageshow', refresh);
        setInterval(refresh, 5000);
        return {
            setWeather(source, prepare) { weatherAt = source; prepareWeather = prepare; refresh(); },
            sync() {
                const profile = options.profile();
                options.avatar(partner, profile.partnerAvatar || '');
                options.avatar(user, profile.myAvatar || '');
                syncPhoto();
                refresh();
            }
        };
    }
    window.HomeCare = { create };
})();
