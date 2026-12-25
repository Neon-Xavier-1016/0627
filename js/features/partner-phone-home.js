(() => {
    const day = 86400000;
    const dayTypes = {anniversary:'纪念日', countdown:'倒数日', birthday:'生日'};
    const widgetTypes = {photo:'图片', weather:'天气', important:'重要日', music:'音乐', period:'经期提醒',reminders:'提醒事项',calendar:'日历'};
    const desktopRows = 7;
    const desktopCells = Array.from({length:desktopRows * 4}, (_, index) => index);
    const delegatedNextReview = () => Date.now() + (7 + Math.floor(Math.random() * 6)) * day;
    const coinFlip = () => Math.random() < .5;
    const pick = items => items[Math.floor(Math.random() * items.length)];

    function shuffled(items) {
        const result = [...items];
        for (let index = result.length - 1; index > 0; index--) {
            const other = Math.floor(Math.random() * (index + 1));
            [result[index],result[other]] = [result[other],result[index]];
        }
        return result;
    }
    const slotsFor = shape => desktopCells
        .filter(index => index >= 8 || (shape === 'square' && index % 4 >= 2));
    const secondPageShapes = {
        app:{width:1,height:1,label:'小方块（应用）'},
        strip:{width:2,height:1,label:'两格图片'},
        square:{width:2,height:2,label:'大方块'},
        wide:{width:4,height:2,label:'横长块'}
    };
    const secondPagePresets = [
        [[0,'wide','important'],[8,'square','calendar'],[10,'square','photo']],
        [[0,'square','calendar'],[2,'app','wechat'],[3,'app','photos'],[6,'strip','photo'],
            [8,'app','mail'],[9,'app','alarm'],[10,'square','important']],
        [[0,'wide','important'],[8,'app','wechat'],[9,'app','photos'],[10,'app','mail'],[11,'app','alarm']],
        [[0,'wide','important'],[8,'square','calendar'],[10,'app','wechat'],[11,'app','photos'],
            [14,'app','mail'],[15,'app','alarm']],
        [[0,'wide','important'],[10,'square','calendar'],[8,'app','wechat'],[9,'app','photos'],
            [12,'app','mail'],[13,'app','alarm']]
    ].map(preset => preset.map(([index,shape,content]) => ({index,shape,content})));

    function secondPageCells(tile) {
        const {width,height} = secondPageShapes[tile.shape];
        return Array.from({length:width * height}, (_, offset) =>
            tile.index + Math.floor(offset / width) * 4 + offset % width);
    }

    function secondPageFits(index,shape,tiles) {
        const {width,height} = secondPageShapes[shape];
        if (index % 4 + width > 4 || Math.floor(index / 4) + height > desktopRows) return false;
        const cells = secondPageCells({index,shape});
        return !tiles.some(tile => secondPageCells(tile).some(cell => cells.includes(cell)));
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function button(text, action, className = 'modal-btn modal-btn-secondary') {
        const node = el('button',className,text);
        node.type = 'button';
        node.onclick = action;
        return node;
    }

    function picture(source, className = '') {
        const node = el('img',className);
        node.alt = '';
        node.src = source;
        return node;
    }

    function filePicker(action) {
        const input = el('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.hidden = true;
        input.onchange = async () => {
            const file = input.files[0];
            input.value = '';
            if (file && file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
                await action(file);
            }
        };
        return input;
    }

    function daysInfo(record) {
        const now = new Date();
        const [year,month,date] = record.date.split('-').map(Number);
        const difference = Math.round((Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()) -
            Date.UTC(year,month - 1,date)) / day);
        if (record.type === 'birthday') {
            const earlier = now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < date);
            return {number:Math.max(0,now.getFullYear() - year - Number(earlier)),unit:'岁'};
        }
        if (record.type === 'countdown') {
            return {number:Math.abs(difference),unit:difference > 0 ? '天 · 已过' : difference < 0 ? '天后' : '天 · 就是今天'};
        }
        return {number:Math.max(0,difference),unit:'天'};
    }

    function clonePanel(id) {
        const template = document.getElementById(id).cloneNode(true);
        template.removeAttribute('style');
        template.className = 'partner-appearance-panel';
        const controls = {};
        for (const node of template.querySelectorAll('[id]')) controls[node.id] = node;
        for (const node of [template,...template.querySelectorAll('[id], [for], [aria-labelledby]')]) {
            for (const attr of ['id','for','aria-labelledby']) {
                if (node.hasAttribute(attr)) node.setAttribute(attr,node.getAttribute(attr).split(/\s+/).map(id => 'partner-' + id).join(' '));
            }
        }
        return {template,controls};
    }

    const heartPaths = [
        'M 15,68 L 115,68 L 128,68 L 136,53 L 145,82 L 154,68 L 210,68 C 228,68 242,20 232,16 C 222,12 216,60 222,78 C 226,89 242,88 265,78 C 282,70 302,68 320,62',
        'M 685,68 L 590,68 L 580,55 L 570,80 L 562,68 L 520,68 C 504,68 486,62 478,46 C 470,32 486,22 498,32 C 508,40 498,64 476,72 C 458,78 446,72 436,42 L 418,84 L 400,38 C 392,56 386,64 380,62',
        'M 350,86 C 334,74 320,60 320,45 C 320,33 330,25 340,25 C 346,25 350,30 350,35 C 350,30 354,25 360,25 C 370,25 380,33 380,45 C 380,60 366,74 350,86 Z'
    ];
    let heartSequence = 0;

    function svgElement(tag,attributes) {
        const node = document.createElementNS('http://www.w3.org/2000/svg',tag);
        for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
        return node;
    }

    function heartTrace() {
        const svg = svgElement('svg',{class:'partner-heart-trace',viewBox:'0 0 700 116','aria-hidden':'true'});
        const defs = svgElement('defs',{});
        const id = 'partner-heart-' + ++heartSequence;
        svg.append(defs);
        heartPaths.forEach((path,index) => {
            const gradientId = id + '-' + index;
            const gradient = svgElement('linearGradient',{id:gradientId,x1:index === 1 ? '100%' : '0%',
                x2:index === 1 ? '0%' : '100%',y1:'0%',y2:index === 2 ? '100%' : '0%'});
            const colors = index === 2 ? ['#fffdf9','#f5d38c','#fffdf9'] : ['#93c4b0','#e6fbf0','#fffdf9'];
            colors.forEach((color,stop) => gradient.append(svgElement('stop',{offset:stop / 2,'stop-color':color})));
            defs.append(gradient);
            const line = svgElement('g',{class:index === 2 ? 'partner-heart-center' : 'partner-heart-wave'});
            line.append(svgElement('path',{d:path,class:'partner-heart-track'}),
                svgElement('path',{d:path,pathLength:1,class:'partner-heart-draw',stroke:'url(#' + gradientId + ')'}));
            svg.append(line);
        });
        return svg;
    }

    function headphoneCords() {
        const svg = svgElement('svg',{class:'partner-headphone-cords',viewBox:'0 0 200 94','aria-hidden':'true'});
        svg.append(svgElement('path',{d:'M30 40 C8 35 6 54 17 68 C23 75 32 78 40 81 M170 40 C192 35 194 54 183 68 C177 75 168 78 160 81'}));
        svg.append(svgElement('circle',{cx:30,cy:40,r:3}),svgElement('circle',{cx:170,cy:40,r:3}));
        return svg;
    }

    const appearanceKey = id => getStorageKey('partnerPhoneAppearance:' + (id || 'primary'));
    const readAppearance = id => Promise.resolve().then(() => localforage.getItem(appearanceKey(id)));
    const defaultTextColor = '#596579';

    const percent = (value,min = 0,max = 100) =>
        Number.isFinite(value) ? Math.max(min,Math.min(max,value)) : 100;

    function textStyle(node, style) {
        if (!node) return;
        node.dataset.phoneTextFinish = style?.finish === 'solid' ? 'solid' : 'glass';
        node.style.setProperty('--phone-display-ink',/^#[0-9a-f]{6}$/i.test(style?.color) ? style.color : defaultTextColor);
        node.style.setProperty('--phone-display-opacity',percent(style?.opacity) / 100);
        if (node.matches('[data-phone-time]')) {
            const width = percent(style?.size,65,150) / 5;
            node.style.setProperty('--phone-clock-size',width + 'cqw');
            node.style.setProperty('--phone-clock-size-fallback',width + 'vw');
        }
        if (node.matches('[data-phone-time], .partner-clock-preview')) {
            node.style.setProperty('--phone-number-scale',percent(style?.size,65,150) / 100);
        }
    }

    function applyClockStyle(phone, appearance) {
        textStyle(phone.querySelector('[data-phone-time]'),appearance?.clockText);
        textStyle(phone.querySelector('[data-phone-date]'),{...appearance?.clockText,opacity:appearance?.clockDateOpacity});
    }

    function create(container, person, page, desktop, settingsPage) {
        const phone = container.closest('.partner-phone');
        const storeKey = appearanceKey(person.id);
        const defaults = {shape:'square',positions:{},widget:'photo',glass:37,darkness:48,importantDays:[]};
        let model = defaults;
        let writes = Promise.resolve();
        let font;
        let fontVersion = 0;
        const desktopShell = el('section','partner-phone-desktop-shell');
        const desktopScroll = el('div','partner-phone-desktop');
        const pager = el('nav','partner-phone-pager');
        pager.setAttribute('aria-label','他的手机桌面分页');
        let desktopPage = 0;
        const pageButtons = [0,1].map(index => {
            const control = button('',() => switchPage(index),'partner-phone-page-dot');
            control.setAttribute('aria-label','第 ' + (index + 1) + ' 页');
            return control;
        });
        pageButtons[0].setAttribute('aria-current','page');
        pager.append(...pageButtons);
        const dock = el('nav','partner-phone-dock');
        dock.setAttribute('aria-label','固定应用');
        desktopShell.append(desktopScroll,pager,dock);

        function switchPage(index) {
            if (index === desktopPage || !pageButtons[index]) return;
            desktopPage = index;
            pageButtons.forEach((control,position) => {
                if (position === index) control.setAttribute('aria-current','page');
                else control.removeAttribute('aria-current');
            });
            desktopScroll.scrollTop = 0;
            show();
        }

        let swipeStart;
        let swipeUntil = 0;
        desktopScroll.addEventListener('pointerdown',event => {
            if (event.isPrimary && event.pointerType === 'touch' && !event.target.closest('input,select,textarea')) {
                swipeStart = {id:event.pointerId,x:event.clientX,y:event.clientY};
            }
        });
        desktopScroll.addEventListener('pointercancel',event => {
            if (swipeStart?.id === event.pointerId) swipeStart = null;
        });
        desktopScroll.addEventListener('pointerup',event => {
            if (swipeStart?.id !== event.pointerId) return;
            const dx = event.clientX - swipeStart.x;
            const dy = event.clientY - swipeStart.y;
            swipeStart = null;
            if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            swipeUntil = performance.now() + 320;
            switchPage(dx < 0 ? 1 : 0);
        });
        desktopScroll.addEventListener('click',event => {
            if (event.detail && performance.now() < swipeUntil) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        },true);
        const styles = el('style');
        const current = () => phone.open && styles.isConnected;
        phone.append(styles);
        const ready = readAppearance(person.id).then(async saved => {
            model = {...defaults,...saved};
            person.appearance = model;
            apply();
            if (model.fontUrl) loadFont(model.fontUrl).catch(console.warn);
            const tiles = secondPageTiles();
            const needsPhotoMigration = tiles.some(tile => tile.content === 'photo' && tile.shape !== 'app' && !('photo' in tile));
            if (needsPhotoMigration || tiles.length !== model.secondPageTiles?.length) {
                await save({secondPageTiles:tiles.map(tile => tile.content === 'photo' && tile.shape !== 'app' && !('photo' in tile)
                    ? {...tile,photo:model.picture || '',photoCrop:model.pictureCrop ?? null} : tile)});
            }
        }).catch(error => console.warn('读取手机外观失败',error));
        phone.addEventListener('close',() => {
            styles.remove();
            if (font) document.fonts.delete(font);
            fontVersion++;
            delete phone.dataset.customBubbles;
        },{once:true});

        let calendarDay = new Date().toDateString();
        const calendarTimer = setInterval(() => {
            if (!current() || !desktopShell.isConnected) return;
            const today = new Date().toDateString();
            if (today !== calendarDay || (!model.delegatedHome &&
                ((model.calendarBackgroundAt && model.calendarBackgroundAt <= Date.now() && hasWidget('calendar')) ||
                (model.calendarPhotoAt && model.calendarPhotoAt <= Date.now() && hasWidget('calendar','wide'))))) {
                calendarDay = today;
                show();
            }
        },60000);
        phone.addEventListener('close',() => clearInterval(calendarTimer),{once:true});

        function apply() {
            person.appearance = model;
            applyClockStyle(phone,model);
            phone.toggleAttribute('data-custom-bubbles',Boolean(model.bubbleCss?.trim()));
            styles.textContent = model.bubbleCss?.trim()
                ? '@scope (.partner-phone[data-custom-bubbles] .pw-chat) {\n' +
                    model.bubbleCss.replace(/#chat-container\b/g,':scope') + '\n}'
                : '';
            phone.style.setProperty('--hs-glass-opacity',1 - model.glass / 100);
            phone.style.setProperty('--hs-night-darkness',model.darkness / 100);
            phone.toggleAttribute('data-phone-font-size',Boolean(model.fontSize));
            if (model.fontSize) phone.style.setProperty('--phone-chat-font-size',model.fontSize + 'px');
            else phone.style.removeProperty('--phone-chat-font-size');
            const family = font ? '"PartnerPhoneFont", ' + DEFAULT_MESSAGE_FONT_FAMILY
                : model.fontMode === 'system' ? SYSTEM_MESSAGE_FONT_FAMILY
                : model.fontMode === 'default' ? DEFAULT_MESSAGE_FONT_FAMILY : '';
            if (family) phone.style.setProperty('--message-font-family',family);
            else phone.style.removeProperty('--message-font-family');
        }

        function save(patch) {
            const task = writes.catch(() => {}).then(async () => {
                const changes = typeof patch === 'function' ? patch(model) : patch;
                if (!changes) return;
                const next = {...model,...changes};
                await localforage.setItem(storeKey,next);
                model = next;
                if (current()) apply();
            });
            writes = task;
            return task;
        }

        function report(status, work) {
            return Promise.resolve().then(work).catch(error => {
                console.warn(error);
                status.textContent = error.message || '保存失败，请重试。';
            });
        }

        function nextLayoutChange() {
            return Date.now() + (7 + Math.floor(Math.random() * 9)) * day;
        }

        async function rotateLayout() {
            if (!model.nextLayoutAt) await save({nextLayoutAt:nextLayoutChange()});
            else if (model.nextLayoutAt <= Date.now()) {
                await save({shape:model.shape === 'square' ? 'wide' : 'square',nextLayoutAt:nextLayoutChange()});
            }
        }

        let delegatedReview;
        function reviewDelegatedHome() {
            if (!model.delegatedHome || model.delegatedReviewAt > Date.now()) return;
            if (!delegatedReview) {
                const due = model.delegatedReviewAt;
                delegatedReview = (async () => {
                    const photos = (await window.PartnerPhotos.library(person.id)).filter(photo => photo.src);
                    const nextAt = delegatedNextReview();
                    const locked = coinFlip();
                    const home = coinFlip();
                    let committed = false;
                    await save(saved => {
                        if (!current() || !saved.delegatedHome || saved.delegatedReviewAt !== due) return;
                        const patch = {delegatedReviewAt:nextAt};
                        const changeFirst = coinFlip();
                        const changeSecond = coinFlip();
                        const originalTiles = secondPageTiles();
                        if (changeFirst) {
                            const reserved = changeSecond ? [] : originalTiles
                                .filter(tile => tile.shape === 'square' || tile.shape === 'wide').map(tile => tile.content);
                            const shape = pick(['square','wide']);
                            const types = Object.keys(widgetTypes)
                                .filter(type => widgetAllowed(type,shape) && !reserved.includes(type));
                            const widget = pick(types.filter(type => type !== widgetType(saved.shape))) ||
                                pick(types) || widgetType(shape);
                            const fallback = Object.keys(widgetTypes).filter(type =>
                                widgetAllowed(type,'square') && widgetAllowed(type,'wide') && !reserved.includes(type));
                            const positions = shuffled(slotsFor(shape));
                            Object.assign(patch,{shape,widget,widgetBeforePeriod:pick(fallback) || 'photo',
                                positions:{...saved.positions,[shape]:Object.fromEntries(
                                    apps.map((app,index) => [app.id,positions[index]]))}});
                        }

                        let tiles = originalTiles;
                        if (changeSecond) {
                            const lastPreset = saved.delegatedPreset;
                            const presetId = pick(secondPagePresets.map((_,index) => index).filter(index => index !== lastPreset));
                            const names = shuffled(apps.map(app => app.id));
                            const previousPhotos = originalTiles.filter(tile => tile.content === 'photo' && tile.shape !== 'app');
                            tiles = uniqueSecondPageTiles(secondPagePresets[presetId],true,{...saved,...patch}).map(tile => {
                                if (tile.shape === 'app') return {...tile,content:names.shift() || tile.content};
                                if (tile.content !== 'photo') return tile;
                                const position = previousPhotos.findIndex(previous => previous.shape === tile.shape);
                                const previous = position < 0 ? null : previousPhotos.splice(position,1)[0];
                                return {...tile,photo:previous?.photo || '',photoCrop:previous?.photoCrop ?? null};
                            });
                            patch.delegatedPreset = presetId;
                        }

                        const replacement = source => coinFlip() ? pick(photos.filter(photo => photo.src !== source))?.src : null;
                        for (const field of ['picture','calendarPhoto','calendarBackground','importantWidgetBackground',
                            'chatBackground','musicWidgetDisc']) {
                            const source = replacement(saved[field]);
                            if (source) patch[field] = source;
                        }
                        if (patch.picture) patch.pictureCrop = null;
                        patch.secondPageTiles = tiles.map(tile => {
                            if (tile.content !== 'photo' || tile.shape === 'app') return tile;
                            const photo = replacement(tile.photo);
                            return photo ? {...tile,photo,photoCrop:null} : tile;
                        });
                        patch.importantDays = saved.importantDays.map(item => {
                            const cover = replacement(item.cover);
                            return cover ? {...item,cover,coverCrop:null} : item;
                        });
                        committed = true;
                        return patch;
                    });
                    if (committed && model.delegatedHome && (locked || home)) {
                        await window.PartnerPhotos.rotateDelegatedWallpapers(person.id,{locked,home});
                        if (current()) phone.dispatchEvent(new Event('partner-wallpaper-change'));
                    }
                })().finally(() => { delegatedReview = null; });
            }
            return delegatedReview;
        }

        function positions(shape, apps) {
            const valid = slotsFor(shape);
            const saved = model.positions[shape] || {};
            const placed = {};
            for (const app of apps) {
                const index = saved[app.id];
                if (valid.includes(index) && !Object.values(placed).includes(index)) placed[app.id] = index;
            }
            for (const app of apps) {
                if (placed[app.id] == null) placed[app.id] = valid.find(index => !Object.values(placed).includes(index));
            }
            return placed;
        }

        function grid(shape, makeWidget, makeApp, updatePosition) {
            const grid = el('div','partner-phone-grid');
            grid.style.setProperty('--phone-grid-rows',desktopRows);
            grid.dataset.shape = shape;
            const bounds = el('div','partner-phone-widget');
            bounds.append(makeWidget(shape));
            grid.append(bounds);
            const layout = positions(shape,apps);
            const movedApps = secondPageAppIds();
            for (const index of slotsFor(shape)) {
                const app = apps.find(item => layout[item.id] === index && !movedApps.has(item.id));
                const cell = updatePosition ? updatePosition(app,index) : app && makeApp(app);
                if (!cell) continue;
                cell.style.gridArea = (Math.floor(index / 4) + 1) + ' / ' + (index % 4 + 1);
                grid.append(cell);
            }
            return grid;
        }

        function selectImportant() {
            return model.importantDays.find(item => item.id === model.importantSelected)
                || sortedImportantDays()[0];
        }

        function sortedImportantDays() {
            return [...model.importantDays].sort((a,b) =>
                Number(b.id === model.importantPinned) - Number(a.id === model.importantPinned) || a.date.localeCompare(b.date));
        }

        function selectWidgetDay() {
            return model.importantDays.find(item => item.id === model.importantWidgetSelected) || selectImportant();
        }

        function widgetDialog(title, opener) {
            if (phone.querySelector('.partner-widget-overlay')) return null;
            const overlay = el('div','partner-widget-overlay');
            const panel = el('section','hs-countdown-picker');
            panel.setAttribute('role','dialog');
            panel.setAttribute('aria-modal','true');
            panel.setAttribute('aria-label',title);
            const body = el('form');
            body.append(el('h2','',title));
            panel.append(body);
            overlay.append(panel);
            const screen = container.firstElementChild;
            const previousBack = container.partnerPhoneBack;
            if (screen) screen.inert = true;
            const close = () => {
                overlay.remove();
                if (screen) screen.inert = false;
                if (container.partnerPhoneBack === back) container.partnerPhoneBack = previousBack;
                phone.removeEventListener('close',close);
                if (phone.open && opener.isConnected) opener.focus({preventScroll:true});
            };
            const back = () => { close(); return true; };
            container.partnerPhoneBack = back;
            overlay.addEventListener('keydown',event => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                close();
            });
            phone.addEventListener('close',close,{once:true});
            phone.append(overlay);
            return {body,close};
        }

        function chooseWidgetDay(opener,shape) {
            const picker = widgetDialog('选择重要日',opener);
            if (!picker) return;
            const {body,close} = picker;
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            const label = el('label','','他的手机中的重要日');
            const select = el('select','modal-input');
            const selected = selectWidgetDay();
            for (const item of sortedImportantDays()) {
                select.add(new Option(item.name,item.id,false,item.id === selected?.id));
            }
            label.append(select);
            const actions = el('div','hs-layout-actions');
            const confirm = el('button','modal-btn modal-btn-primary','确定');
            const canSave = () => shape === 'wide' || Boolean(select.options.length);
            confirm.disabled = !canSave();
            actions.append(button('取消',close),confirm);
            if (!select.options.length) body.append(el('p','hs-hint','请先在「重要日」里添加记录。'));
            body.append(label);
            const quotes = {};
            if (shape === 'wide') {
                for (const [key,caption] of [['his','他的文案'],['mine','我的文案']]) {
                    const field = el('label','partner-widget-quote-field',caption);
                    const input = el('textarea','modal-input');
                    input.rows = 2;
                    input.maxLength = 120;
                    input.placeholder = '点击即可编辑';
                    input.setAttribute('aria-label',caption);
                    input.value = model.importantWidgetQuotes?.[key] || '';
                    quotes[key] = input;
                    field.append(input);
                    body.append(field);
                }
            }
            body.append(actions,status);
            select.focus();
            body.onsubmit = event => {
                event.preventDefault();
                if (confirm.disabled) return;
                confirm.disabled = true;
                report(status,async () => {
                    await save({
                        ...(select.value && {importantWidgetSelected:select.value}),
                        ...(shape === 'wide' && {importantWidgetQuotes:{his:quotes.his.value.trim(),mine:quotes.mine.value.trim()}})
                    });
                    if (body.isConnected) { close(); desktop(); }
                }).finally(() => { confirm.disabled = !canSave(); });
            };
        }

        function chooseWidgetBackground(opener,field = 'importantWidgetBackground',title = '更换重要日背景',refresh = desktop) {
            const picker = widgetDialog(title,opener);
            if (!picker) return;
            const {body,close} = picker;
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            const pictures = el('div','partner-cover-pictures');
            const set = async source => {
                await save({[field]:source,...(field === 'calendarBackground' &&
                    {calendarBackgroundAt:source ? nextCalendarPhoto() : null})});
                if (body.isConnected) { close(); refresh(); }
            };
            const input = filePicker(file => report(status,async () => set(await optimizeImage(file,1280,.84))));
            input.hidden = false;
            input.setAttribute('aria-label','从本机相册选择图片');
            const local = el('label','modal-btn modal-btn-secondary partner-cover-upload',field === 'calendarBackground' ? '从本机相册选择' : '从相机选择');
            local.append(input);
            const browse = button('从他的手机选择',() => report(status,async () => {
                const photos = await window.PartnerPhotos.backgroundChoices(person.id);
                if (!body.isConnected) return;
                pictures.replaceChildren();
                if (!photos.length) pictures.textContent = '他的「背景」相簿还没有照片';
                for (const [index,photo] of photos.entries()) {
                    const tile = button('',() => report(status,() => set(photo.src)),'bg-item');
                    tile.setAttribute('aria-label',photo.name || '背景图片 ' + (index + 1));
                    tile.append(picture(photo.src));
                    pictures.append(tile);
                }
            }));
            const actions = el('div','partner-background-actions');
            const clear = button('清除背景',() => report(status,() => set('')));
            clear.disabled = !model[field];
            actions.append(local,browse,button('取消',close),clear);
            body.append(actions,pictures,status);
            browse.focus();
        }

        async function reviewWidgetBackground() {
            const now = Date.now();
            const due = model.importantWidgetBackgroundAt;
            if (!hasWidget('important') || due > now) return;
            const current = model.importantWidgetBackground;
            const choices = due && Math.random() < .5
                ? (await window.PartnerPhotos.backgroundChoices(person.id)).filter(photo => photo.src && photo.src !== current)
                : [];
            const chosen = choices[Math.floor(Math.random() * choices.length)];
            await save({importantWidgetBackgroundAt:now + 15 * day,
                ...(chosen && model.importantWidgetBackground === current && {importantWidgetBackground:chosen.src})});
        }

        function weatherWidget() {
            const card = el('div','partner-phone-weather hs-weather-card');
            const month = new Date().getMonth() + 1;
            const [temperature,high,low] = month >= 12 || month <= 2 ? [8,9,-2]
                : month <= 5 ? [19,23,12] : month <= 8 ? [28,32,23] : [18,22,11];
            card.dataset.tone = 'cloudy';
            window.HomeWeather.decorateCard(card);

            const reading = el('div','partner-weather-reading');
            const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
            icon.setAttribute('class','hs-weather-icon');
            icon.setAttribute('viewBox','0 0 24 24');
            icon.setAttribute('fill','none');
            icon.setAttribute('stroke','currentColor');
            icon.setAttribute('stroke-width','1.45');
            icon.setAttribute('aria-hidden','true');
            window.HomeWeather.drawIcon(icon,'cloud');
            const range = el('div','partner-weather-range');
            for (const [label,value] of [['最高',high],['最低',low]]) {
                const item = el('div','partner-weather-limit');
                item.append(el('span','',label),el('strong','',value + '°'));
                range.append(item);
            }
            reading.append(el('strong','partner-weather-temperature',temperature + '°'),
                icon,el('span','partner-weather-condition','多云'),range);
            card.append(reading);
            return card;
        }

        const musicViews = new WeakMap();
        function musicWidget() {
            const view = window.HomeShell.createMusicCardView();
            const widget = el('div','partner-phone-music');
            widget.tabIndex = 0;
            widget.setAttribute('aria-label','音乐方块，双击更换背景');
            window.HomeImageCrop.bindEditGesture(widget,() =>
                chooseWidgetBackground(widget,'musicWidgetBackground','更换音乐方块背景'),
                event => !event.target.closest('button,input'));
            if (view) {
                const sync = () => {
                    view.sync();
                    view.card.classList.toggle('music-custom-background',Boolean(model.musicWidgetBackground));
                    if (model.musicWidgetBackground) {
                        view.card.style.setProperty('--music-background','url(' + JSON.stringify(model.musicWidgetBackground) + ')');
                    } else {
                        view.card.style.removeProperty('--music-background');
                    }
                    window.HomeImageCrop.apply(view.card,null);
                    const disc = view.card.querySelector('[data-home-music-id="hs-music-disc"]');
                    disc.classList.toggle('has-cover',Boolean(model.musicWidgetDisc));
                    disc.firstElementChild.style.backgroundImage = model.musicWidgetDisc
                        ? 'url(' + JSON.stringify(model.musicWidgetDisc) + ')' : '';
                };
                widget.append(view.card);
                musicViews.set(widget,{sync});
                sync();
            }
            return widget;
        }

        let musicTab = 'music';
        let musicSync;
        async function refreshMusicMotto() {
            const pool = typeof customMottos === 'undefined' ? []
                : [...new Set(customMottos.map(text => String(text).trim()).filter(Boolean))];
            const previous = model.musicMotto;
            const current = previous?.text || document.querySelector('.header-motto')?.textContent.trim() || pool[0] || '';
            if (previous?.nextAt > Date.now() || !current) return current;
            const choices = pool.filter(text => text !== current);
            const text = previous && choices.length && Math.random() < .5
                ? choices[Math.floor(Math.random() * choices.length)] : current;
            await save({musicMotto:{text,nextAt:Date.now() + 7 * day}});
            return text;
        }
        function musicPage() {
            musicSync?.abort();
            const sync = musicSync = new AbortController();
            phone.addEventListener('close',() => sync.abort(),{once:true,signal:sync.signal});
            const page = el('section','partner-music-page');
            page.setAttribute('aria-label','网易云');
            container.replaceChildren(page);
            const returnHome = () => {
                sync.abort();
                desktop();
                return true;
            };
            container.partnerPhoneBack = returnHome;
            const hero = el('header','partner-music-hero');
            if (model.musicPageBackground) {
                page.setAttribute('data-wallpaper','');
                page.style.setProperty('--partner-music-wallpaper','url(' + JSON.stringify(model.musicPageBackground) + ')');
                const image = picture(model.musicPageBackground);
                image.decode().then(() => {
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = 12;
                    const context = canvas.getContext('2d');
                    context.drawImage(image,0,0,image.naturalWidth,image.naturalHeight / 2,0,0,12,12);
                    const pixels = context.getImageData(0,0,12,12).data;
                    let total = 0;
                    for (let i = 0; i < pixels.length; i += 4) {
                        const luminance = .2126 * pixels[i] + .7152 * pixels[i+1] + .0722 * pixels[i+2];
                        total += 255 - (255 - luminance) * pixels[i+3] / 255;
                    }
                    page.toggleAttribute('data-dark-wallpaper',total / 144 < 140);
                }).catch(() => {});
            }
            const more = button('⋮',() => {
                const picker = widgetDialog('播放器设置',more);
                if (!picker) return;
                const adjust = button('调整弹窗背景',() => {
                    picker.close();
                    chooseWidgetBackground(more,'musicPageBackground','调整弹窗背景',musicPage);
                });
                const disc = button('更换唱片图片',() => {
                    picker.close();
                    chooseWidgetBackground(more,'musicWidgetDisc','更换唱片图片',musicPage);
                });
                picker.body.append(el('div','partner-music-menu'));
                picker.body.lastElementChild.append(adjust,disc);
                adjust.focus();
            },'partner-music-more');
            more.setAttribute('aria-label','播放器设置');
            const avatar = person.avatar ? picture(person.avatar,'partner-music-avatar') : el('span','partner-music-avatar');
            const motto = el('p','partner-music-motto');
            motto.hidden = true;
            let mottoPending = false;
            const updateMotto = async () => {
                if (mottoPending || !page.isConnected) return;
                mottoPending = true;
                try {
                    motto.textContent = await refreshMusicMotto();
                    motto.hidden = !motto.textContent;
                } catch (error) {
                    console.warn(error);
                } finally {
                    mottoPending = false;
                }
            };
            updateMotto();
            const time = el('p','partner-music-duration','0分钟');
            const tabs = el('nav','partner-music-tabs');
            tabs.setAttribute('aria-label','歌曲列表');
            const list = el('div','partner-music-list');
            const status = el('p','partner-music-status');
            status.setAttribute('role','status');
            const catalog = () => (window.getMusicPlayerCatalog?.() || []).filter(track => track.title && track.url);
            let history;
            let loading = true;

            const recent = button('最近',() => show('recent'),'partner-music-tab');
            const tracks = button('音乐',() => show('music'),'partner-music-tab');
            tabs.append(recent,tracks);
            hero.append(more,avatar,el('h2','',person.name || '梦角'));
            hero.append(motto,time,tabs);
            const scroll = el('div','partner-music-scroll');
            scroll.append(list,status);
            page.append(hero,scroll);

            function play(track) {
                const audio = document.getElementById('audio');
                let url;
                try { url = new URL(track.url,document.baseURI); }
                catch {
                    status.textContent = '无法读取这首歌的文件地址。';
                    return;
                }
                const local = /^data:audio\//i.test(url.href) || url.protocol === 'blob:' ||
                    (url.protocol === 'file:' && location.protocol === 'file:') ||
                    (url.origin === location.origin && /^https?:$/.test(url.protocol));
                if (!local || !audio || !window.selectMusicInviteTrack) {
                    status.textContent = '请在音乐库添加本地音频后播放。';
                    return;
                }
                window.selectMusicInviteTrack(track.url,track.title);
                audio.play().catch(() => { status.textContent = '这首歌暂时无法播放。'; });
            }

            function show(tab) {
                musicTab = tab;
                recent.setAttribute('aria-pressed',String(tab === 'recent'));
                tracks.setAttribute('aria-pressed',String(tab === 'music'));
                status.textContent = '';
                list.replaceChildren();
                const songs = catalog();
                const songByKey = new Map(songs.map(track => ['track:' + track.url,track]));
                const entries = tab === 'music' ? songs : Object.entries(history?.tracks || {})
                    .sort(([,a],[,b]) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) || b.plays - a.plays)
                    .map(([key,entry]) => ({...entry,url:songByKey.get(key)?.url}));
                if (!entries.length) {
                    list.append(el('p','partner-music-empty',tab === 'music' ? '音乐库还没有歌曲'
                        : loading ? '正在读取最近听的歌…' : '还没有最近听的歌'));
                }
                entries.forEach((track,index) => {
                    const row = el('div','partner-music-row');
                    const copy = track.url ? button('',() => play(track),'partner-music-song') : el('div','partner-music-song');
                    copy.append(el('strong','',tab === 'recent' ? (index + 1) + '. ' + track.title : track.title));
                    if (track.sub) copy.append(el('small','',track.sub));
                    row.append(copy);
                    if (tab === 'recent') {
                        const heart = el('span','partner-music-mark','♥');
                        heart.setAttribute('aria-hidden','true');
                        row.append(el('span','partner-music-plays','循环 ' + track.plays + ' 次'),heart);
                    }
                    list.append(row);
                });
            }

            function updateTime() {
                if (loading) return;
                const session = window.MusicInvite?.stats(person.id);
                time.textContent = window.MusicHistory?.duration(window.MusicHistory.total(history,session)) || '0分钟';
            }
            const musicTick = setInterval(() => {updateTime(); updateMotto();},15000);
            sync.signal.addEventListener('abort',() => clearInterval(musicTick),{once:true});
            window.addEventListener('music-together-change',updateTime,{signal:sync.signal});
            show(musicTab);
            window.addEventListener('music-catalog-changed',() => show(musicTab),{signal:sync.signal});
            Promise.resolve(window.MusicHistory?.personal(person.id)).then(record => {
                if (!page.isConnected) return;
                history = record;
                loading = false;
                updateTime();
                show(musicTab);
            }).catch(() => {
                if (!page.isConnected) return;
                loading = false;
                show(musicTab);
                status.textContent = '暂时无法读取最近听的歌。';
            });
        }

        function importantAvatar(kind,source,name) {
            const frame = el('span','partner-important-avatar partner-important-avatar-' + kind);
            if (source) {
                const img = picture(source);
                img.alt = name;
                frame.append(img);
            } else {
                frame.setAttribute('aria-label',name);
                frame.append(el('i','fas fa-user'));
            }
            return frame;
        }

        function applyImportantStyle(widget,style = model) {
            if (!widget) return;
            const color = style.importantWidgetInk || style.importantNumber?.color || defaultTextColor;
            widget.style.setProperty('--partner-important-ink',color);
            widget.style.setProperty('--partner-quote-ink',style.importantQuoteInk || '#24262a');
            const hue = Number.isFinite(style.importantTraceHue) ? style.importantTraceHue : 155;
            widget.style.setProperty('--partner-ecg-rotation',(hue - 155) + 'deg');
        }

        function renderImportantFaces(widget,selected,shape) {
            applyImportantStyle(widget);
            const title = el('span','partner-important-widget-title',selected?.name || '重要日');
            title.dataset.phoneTextField = 'importantTitle';
            if (!selected && shape !== 'wide') {
                widget.append(title);
                return;
            }
            const count = el('span','partner-important-count');
            if (selected) {
                const info = daysInfo(selected);
                const number = el('strong','',info.number);
                const unit = el('small','',info.unit);
                number.dataset.phoneTextField = 'importantNumber';
                unit.dataset.phoneTextField = 'importantUnit';
                count.append(number,unit);
            }
            const pair = el('span','partner-important-pair');
            const him = importantAvatar('his',person.avatar,person.name || '梦角');
            const me = importantAvatar('mine',person.userAvatar,person.userName || '我');
            const date = el('span','partner-important-widget-date',selected?.date.replace(/-/g,'.') || '');
            if (shape === 'wide') {
                const center = el('span','partner-important-center');
                center.append(count,heartTrace(),title);
                pair.append(him,center,me);
                const quotes = el('span','partner-important-quotes');
                for (const key of ['his','mine']) {
                    const value = model.importantWidgetQuotes?.[key];
                    quotes.append(el('span','partner-important-quote partner-important-quote-' + key,value || ''));
                }
                widget.append(pair,quotes);
            } else {
                pair.append(him,me,headphoneCords());
                widget.append(count,pair,title,date);
            }
        }

        let phoneReminders;
        let reminderCard;
        function reminders() {
            if (!phoneReminders) {
                reminderCard = window.HomeReminders.createCard();
                reminderCard.classList.add('partner-reminder-card');
                phoneReminders = window.HomeReminders.mount(reminderCard,{
                    phone,backTarget:container,
                    scope:() => current() ? getStorageKey('partner-reminders:' + person.id) : '',
                    profile:() => person,
                    toast:message => window.showNotification?.(message,'warning')
                });
                phone.addEventListener('close',() => phoneReminders.dispose(),{once:true});
            }
            phoneReminders.sync();
            return phoneReminders;
        }
        function reminderPage() {
            try {
                reminders().open();
            } catch (error) {
                console.warn('提醒事项打开失败',error);
                window.showNotification?.('提醒事项暂时无法打开，请重新进入他的手机。','warning');
            }
        }
        function widgetAllowed(widget,shape) {
            return shape === 'wide' ? !['period','weather','music'].includes(widget) : widget !== 'reminders';
        }
        function widgetType(shape,appearance = model) {
            return widgetAllowed(appearance.widget,shape) ? appearance.widget
                : widgetAllowed(appearance.widgetBeforePeriod,shape) ? appearance.widgetBeforePeriod || 'photo' : 'photo';
        }

        function availableSecondWidgets(shape,tiles,appearance = model) {
            const used = new Set([widgetType('square',appearance),widgetType('wide',appearance)]);
            for (const tile of tiles) {
                if (tile.shape === 'square' || tile.shape === 'wide') used.add(tile.content);
            }
            return Object.keys(widgetTypes).filter(type => widgetAllowed(type,shape) && !used.has(type));
        }

        function uniqueSecondPageTiles(tiles,applyPreset = false,appearance = model) {
            const result = [];
            for (const tile of tiles) {
                if (tile.shape === 'strip') {
                    result.push(tile);
                } else if (tile.shape === 'app') {
                    if (!result.some(item => item.shape === 'app' && item.content === tile.content)) result.push(tile);
                } else {
                    const available = availableSecondWidgets(tile.shape,result,appearance);
                    if (available.includes(tile.content)) result.push(tile);
                    else if (applyPreset && available.length) result.push({...tile,content:available[0]});
                }
            }
            return result;
        }

        function secondPageTiles() {
            return Array.isArray(model.secondPageTiles) ? uniqueSecondPageTiles(model.secondPageTiles) :
                uniqueSecondPageTiles(secondPagePresets[1],true);
        }

        function secondPageAppIds() {
            return new Set(secondPageTiles().filter(tile => tile.shape === 'app').map(tile => tile.content));
        }

        function secondPageHasWidget(type) {
            return secondPageTiles().some(tile => (tile.shape === 'square' || tile.shape === 'wide') && tile.content === type);
        }

        function hasWidget(type,shape) {
            return (widgetType(model.shape) === type && (!shape || model.shape === shape)) ||
                secondPageTiles().some(tile => tile.shape !== 'app' && tile.content === type &&
                    (!shape || tile.shape === shape));
        }

        function calendarPage() {
            window.PartnerCalendar.open(container,person,desktop,widgetDialog);
        }

        const nextCalendarPhoto = () => Date.now() + (7 + Math.floor(Math.random() * 4)) * day;
        let reviewingPhoto = false;
        async function reviewCalendarPhoto() {
            if (reviewingPhoto || !hasWidget('calendar','wide') ||
                model.calendarPhotoAt > Date.now()) return;
            reviewingPhoto = true;
            const previous = model.calendarPhotoAt;
            try {
                const album = await window.PartnerPhotos.coupleChoices(person.id);
                if (!current()) return;
                const choices = album.filter(photo => photo.src && photo.src !== model.calendarPhoto);
                if (!choices.length) return;
                const photo = choices[Math.floor(Math.random() * choices.length)];
                await save(currentModel => currentModel.calendarPhotoAt === previous
                    ? {calendarPhoto:photo.src,calendarPhotoAt:nextCalendarPhoto()} : null);
            } finally {
                reviewingPhoto = false;
            }
        }

        async function reviewCalendarBackground() {
            if (!hasWidget('calendar') || !model.calendarBackgroundAt ||
                model.calendarBackgroundAt > Date.now()) return;
            const due = model.calendarBackgroundAt;
            const choices = (await window.PartnerPhotos.backgroundChoices(person.id))
                .filter(photo => photo.src && photo.src !== model.calendarBackground);
            if (!current()) return;
            const photo = choices[Math.floor(Math.random() * choices.length)];
            await save(saved => saved.calendarBackgroundAt === due
                ? {calendarBackgroundAt:nextCalendarPhoto(),...(photo && {calendarBackground:photo.src})} : null);
        }

        let calendarPeriod = {recorded:[],predicted:null};
        function refreshCalendarPeriod() {
            window.PeriodPhone?.calendar().then(period => {
                if (!current()) return;
                calendarPeriod = period;
                for (const card of container.querySelectorAll('.partner-calendar-widget')) {
                    window.PartnerCalendar.paintPeriod(card,calendarPeriod);
                }
            }).catch(console.warn);
        }
        window.addEventListener('period-records-changed',refreshCalendarPeriod);
        phone.addEventListener('close',() => window.removeEventListener('period-records-changed',refreshCalendarPeriod),{once:true});

        function chooseCalendarPhoto(opener) {
            const picker = widgetDialog('更换日历照片',opener);
            if (!picker) return;
            const {body,close} = picker;
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            const images = el('div','partner-cover-pictures');
            let busy = false;
            const change = async work => {
                if (busy) return;
                busy = true;
                try {
                    const source = await work();
                    if (!body.isConnected) return;
                    await save({calendarPhoto:source,calendarPhotoAt:nextCalendarPhoto()});
                    if (body.isConnected) {close(); desktop();}
                } catch {
                    status.textContent = '无法保存照片，请重试。';
                } finally {
                    busy = false;
                }
            };
            const upload = filePicker(file => change(() => optimizeImage(file,1024,.85)));
            upload.hidden = false;
            upload.setAttribute('aria-label','从本机相册选择日历照片');
            const local = el('label','modal-btn modal-btn-secondary partner-cover-upload','从本机相册选择');
            local.append(upload);
            const browse = button('从他的手机选择',() => report(status,async () => {
                const gallery = await window.PartnerPhotos.library(person.id);
                if (!body.isConnected) return;
                images.replaceChildren();
                if (!gallery.length) status.textContent = '他的手机图库里还没有照片。';
                for (const [index,photo] of gallery.entries()) {
                    const tile = button('',() => change(() => photo.src),'bg-item');
                    tile.setAttribute('aria-label',photo.name || '照片 ' + (index + 1));
                    tile.append(picture(photo.src));
                    images.append(tile);
                }
            }));
            const row = el('div','partner-background-actions');
            row.append(local,browse,button('取消',close));
            body.append(row,images,status);
        }

        function adjustPhoto(target,onReplace,refresh) {
            return window.HomeImageCrop.edit(model.picture,model.pictureCrop,target,'调整图片取景',{
                onReplace,allowRemove:true
            }).then(async crop => {
                if (!crop || !target.isConnected) return;
                await save(crop.removed ? {picture:'',pictureCrop:null} : {pictureCrop:crop});
                refresh();
            });
        }

        function showImage(target,source,crop) {
            target.style.backgroundImage = 'url(' + JSON.stringify(source) + ')';
            window.HomeImageCrop.apply(target,crop);
            if (crop) requestAnimationFrame(() => {
                if (target.isConnected) window.HomeImageCrop.apply(target,crop);
            });
        }

        function widgetNode(shape,preview = false,type = widgetType(shape)) {
            if (type === 'calendar') {
                const card = window.PartnerCalendar.widget(shape,model.calendarPhoto,calendarPage,
                    event => chooseCalendarPhoto(event.currentTarget),model.calendarBackground);
                card.tabIndex = 0;
                card.setAttribute('aria-label','日历组件，双击空白处更换背景');
                window.HomeImageCrop.bindEditGesture(card,() =>
                    chooseWidgetBackground(card,'calendarBackground','更换日历组件背景'),
                    event => !event.target.closest('button'));
                window.PartnerCalendar.paintPeriod(card,calendarPeriod);
                refreshCalendarPeriod();
                return card;
            }
            if (type === 'weather') return weatherWidget();
            if (type === 'reminders') {
                reminders();
                return preview ? reminderCard.cloneNode(true) : reminderCard;
            }
            if (type === 'period') {
                const widget = button('',() => window.PartnerHealth.open(container,person,desktop),'partner-period-widget');
                widget.setAttribute('aria-label','查看她的经期');
                window.PartnerHealth.fillPeriodWidget(widget);
                return widget;
            }
            if (type === 'important') {
                const widget = button('',null,'partner-phone-important-widget');
                let clickTimer;
                let doubleAt = -Infinity;
                widget.onclick = event => {
                    if (event.detail === 0) return chooseWidgetDay(widget,shape);
                    clearTimeout(clickTimer);
                    if (performance.now() - doubleAt < 380) return;
                    clickTimer = setTimeout(() => {
                        if (widget.isConnected && !widget.closest('[inert]')) chooseWidgetDay(widget,shape);
                    },360);
                };
                window.HomeImageCrop.bindEditGesture(widget,() => {
                    doubleAt = performance.now();
                    clearTimeout(clickTimer);
                    chooseWidgetBackground(widget);
                },event => event.type !== 'keydown');
                if (model.importantWidgetBackground) {
                    widget.style.backgroundImage = 'url(' + JSON.stringify(model.importantWidgetBackground) + ')';
                }
                const selected = selectWidgetDay();
                widget.setAttribute('aria-label',(selected?.name ? selected.name + '，' : '') + '选择重要日');
                widget.title = '单击选择重要日，双击更换背景';
                widget.dataset.importantShape = shape;
                renderImportantFaces(widget,selected,shape);
                return widget;
            }
            if (type === 'music') return musicWidget();
            const source = model.picture;
            const onPhoto = () => layoutPage(desktop);
            const widget = button('',onPhoto, 'partner-phone-picture');
            widget.setAttribute('aria-label',source ? '调整图片取景' : '设置首页图片');
            if (source) {
                showImage(widget,source,model.pictureCrop);
                widget.onclick = () => {
                    adjustPhoto(widget,onPhoto,desktop).catch(console.warn);
                };
            } else {
                const plus = el('span','hs-photo-add','+');
                plus.setAttribute('aria-hidden','true');
                widget.append(plus);
            }
            return widget;
        }

        function appButton(app, fixed = false) {
            const control = button('',app.open,fixed ? 'partner-phone-dock-app' : 'partner-mail-launch');
            control.dataset.phoneApp = app.id;
            control.append(typeof app.icon === 'function' ? app.icon() : picture(app.icon,'partner-mail-app-icon'));
            if (fixed) control.setAttribute('aria-label',app.label);
            else control.append(el('span','',app.label));
            return control;
        }

        const fixedIds = ['calls','settings'];
        let apps = [];
        let desktopRequest = 0;

        function secondPageGrid(makeTile,makeEmpty) {
            const layout = el('div','partner-phone-grid partner-phone-grid-second');
            layout.style.setProperty('--phone-grid-rows',desktopRows);
            const tiles = secondPageTiles();
            for (const [index,tile] of tiles.entries()) {
                const control = makeTile(tile,index);
                if (!control) continue;
                const {width,height} = secondPageShapes[tile.shape];
                control.dataset.tileShape = tile.shape;
                control.style.gridArea = (Math.floor(tile.index / 4) + 1) + ' / ' + (tile.index % 4 + 1) +
                    ' / span ' + height + ' / span ' + width;
                layout.append(control);
            }
            if (makeEmpty) {
                const occupied = new Set(tiles.flatMap(secondPageCells));
                for (const index of desktopCells) {
                    if (occupied.has(index)) continue;
                    const control = makeEmpty(index);
                    control.style.gridArea = (Math.floor(index / 4) + 1) + ' / ' + (index % 4 + 1);
                    layout.append(control);
                }
            }
            return layout;
        }

        function secondPageTile(tile) {
            if (tile.shape === 'app') {
                const app = apps.find(item => item.id === tile.content);
                return app && appButton(app);
            }
            const bounds = el('div','partner-phone-widget');
            if (tile.content !== 'photo') {
                bounds.append(widgetNode(tile.shape,false,tile.content));
                return bounds;
            }
            const updatePhoto = async (photo,photoCrop) => {
                await save(() => {
                    const tiles = secondPageTiles();
                    if (!tiles.includes(tile)) return;
                    return {secondPageTiles:tiles.map(item => item === tile ? {...item,photo,photoCrop} : item)};
                });
                if (current() && desktopShell.isConnected) await show();
            };
            const notify = error => {
                console.warn(error);
                window.showNotification?.('图片保存失败，请重试。','warning');
            };
            const upload = filePicker(async file => {
                try {
                    await updatePhoto(await optimizeImage(file,1280,.84),null);
                } catch (error) { notify(error); }
            });
            const control = button('',async () => {
                if (!tile.photo) return upload.click();
                try {
                    const crop = await window.HomeImageCrop.edit(tile.photo,tile.photoCrop,control,'调整方块照片',{
                        onReplace:() => upload.click(),allowRemove:true
                    });
                    if (crop) await updatePhoto(crop.removed ? '' : tile.photo,crop.removed ? null : crop);
                } catch (error) { notify(error); }
            },'partner-phone-picture');
            control.setAttribute('aria-label',tile.photo ? '调整此方块的照片' : '为此方块选择照片');
            if (tile.photo) showImage(control,tile.photo,tile.photoCrop);
            else {
                const plus = el('span','hs-photo-add','+');
                plus.setAttribute('aria-hidden','true');
                control.append(plus);
            }
            bounds.append(control,upload);
            return bounds;
        }

        async function show(items) {
            const request = ++desktopRequest;
            if (items) {
                apps = items.filter(app => !fixedIds.includes(app.id));
                if (!dock.childElementCount) {
                    dock.append(...fixedIds.map(id => appButton(items.find(app => app.id === id),true)));
                }
            }
            if (desktopShell.parentNode !== container) {
                desktopScroll.scrollTop = 0;
                container.replaceChildren(desktopShell);
            }
            await ready;
            try {
                if (model.delegatedHome) await reviewDelegatedHome();
                else {
                    await rotateLayout();
                    await reviewWidgetBackground();
                    await reviewCalendarPhoto();
                    await reviewCalendarBackground();
                }
            } catch (error) { console.warn('更新手机首页失败',error); }
            if (current() && desktopShell.isConnected && request === desktopRequest) {
                const previous = desktopScroll.querySelector('.partner-phone-grid');
                const next = desktopPage === 1 ? secondPageGrid(secondPageTile) :
                    grid(model.shape,widgetNode,app => appButton(app));
                if (previous) previous.replaceWith(next);
                else desktopScroll.prepend(next);
                if (!desktopShell.querySelector('.partner-important-notice')) showImportantReminder(desktopShell);
            }
        }

        const refreshPeriod = () => {
            if (!desktopShell.isConnected) return;
            for (const widget of desktopScroll.querySelectorAll('.partner-period-widget')) {
                window.PartnerHealth.fillPeriodWidget(widget);
            }
        };
        window.addEventListener('period-records-changed',refreshPeriod);
        phone.addEventListener('close',() => window.removeEventListener('period-records-changed',refreshPeriod),{once:true});
        const musicSource = document.getElementById('hs-music-card');
        const musicObserver = musicSource && new MutationObserver(() => {
            if (!desktopShell.isConnected) return;
            for (const widget of desktopScroll.querySelectorAll('.partner-phone-music')) musicViews.get(widget)?.sync();
        });
        musicObserver?.observe(musicSource,{subtree:true,childList:true,characterData:true,attributes:true});
        const layoutTimer = setInterval(() => {
            const due = model.delegatedHome ? model.delegatedReviewAt : model.nextLayoutAt;
            if (desktopShell.isConnected && due && due <= Date.now()) {
                show().catch(console.warn);
            }
        },60000);
        phone.addEventListener('close',() => {
            clearInterval(layoutTimer);
            musicObserver?.disconnect();
        },{once:true});

        function appearance() {
            const body = page(settingsPage,false,'外观设置');
            const menu = el('div','partner-appearance-menu');
            const entries = [
                ['背景 & 字体','fa-font',chatAppearance],
                ['首页背景','fa-image',homeBackground],
                ['首页布局','fa-th-large',layoutPage],
                ['第二页布局','fa-th',secondLayoutPage],
                ['交给对方布置','fa-random',delegatedHomePage],
                ['气泡 & CSS','fa-comment',bubbleAppearance]
            ];
            for (const [label,icon,open] of entries) {
                const control = button('',() => open(appearance),'partner-appearance-card');
                control.append(el('i','fas ' + icon),el('span','',label));
                menu.append(control);
            }
            body.append(menu);
        }

        function delegatedHomePage(back) {
            const body = page(back,false,'交给对方布置');
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            const toggle = button('',() => {
                const enable = !model.delegatedHome;
                toggle.disabled = true;
                report(status,async () => {
                    await save({delegatedHome:enable,delegatedReviewAt:enable ? delegatedNextReview() : null,
                        ...(!enable && {nextLayoutAt:nextLayoutChange(),importantWidgetBackgroundAt:Date.now() + 15 * day,
                            calendarPhotoAt:nextCalendarPhoto(),calendarBackgroundAt:nextCalendarPhoto()})});
                    if (current()) phone.dispatchEvent(new Event('partner-wallpaper-change'));
                    update();
                }).finally(() => { toggle.disabled = false; });
            });
            function update() {
                toggle.textContent = model.delegatedHome ? '解除绑定' : '绑定给' + (person.name || '对方');
                toggle.setAttribute('aria-pressed',String(Boolean(model.delegatedHome)));
                status.textContent = model.delegatedHome && model.delegatedReviewAt
                    ? '下次检查 ' + new Date(model.delegatedReviewAt).toLocaleDateString('zh-CN') : '当前由你布置';
            }
            body.append(el('p','hs-hint','绑定后，每隔 7–12 天检查一次。两页布局和各处照片分别有 50% 的机会更换。对方只会从五套预设里选择第二页的排版，图片从他的相册里选。'),
                el('p','hs-hint','音乐背景和重要日文字由你设置。绑定后也可以手动调整。'),toggle,status);
            update();
        }

        function secondLayoutPage() {
            const body = page(appearance,false,'第二页布局');
            const presets = el('div','partner-layout-options partner-second-presets');
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            let busy = false;
            const commit = async tiles => {
                busy = true;
                try {
                    await save({secondPageTiles:tiles});
                    redraw();
                    status.textContent = '第二页布局已保存';
                } finally {
                    busy = false;
                }
            };

            const presetLabels = ['横长块＋双正方块','错落组合','横长块＋一排应用',
                '横长块＋左侧正方块','横长块＋右侧正方块'];
            for (const [index,label] of presetLabels.entries()) {
                presets.append(button(label,() => {
                    if (busy) return;
                    const previous = secondPageTiles();
                    const next = uniqueSecondPageTiles(secondPagePresets[index],true).map(tile => {
                        if (tile.content !== 'photo') return tile;
                        const photo = previous.find(item => item.index === tile.index && item.shape === tile.shape &&
                            item.content === 'photo');
                        return {...tile,photo:photo?.photo || '',photoCrop:photo?.photoCrop ?? null};
                    });
                    report(status,() => commit(next));
                }));
            }
            body.append(presets,el('p','hs-hint','点方块可以修改或移动，点空格可以添加。应用放到这里后会从第一页移走。'),status);

            function redraw() {
                const preview = secondPageGrid((tile,position) => {
                    const app = tile.shape === 'app' && apps.find(item => item.id === tile.content);
                    const label = app?.label || widgetTypes[tile.content];
                    const control = button(label,event => editTile(event.currentTarget,tile.index,position),'partner-layout-cell');
                    if (app) {
                        control.replaceChildren(typeof app.icon === 'function' ? app.icon() : picture(app.icon),
                            el('small','',label));
                    }
                    return control;
                },index => {
                    const control = button('+',event => editTile(event.currentTarget,index),'partner-layout-cell');
                    control.setAttribute('aria-label','添加方块，第 ' + (Math.floor(index / 4) + 1) +
                        ' 行第 ' + (index % 4 + 1) + ' 列');
                    return control;
                });
                const previous = body.querySelector('.partner-phone-grid-second');
                if (previous) previous.replaceWith(preview);
                else body.append(preview);
            }

            function editTile(opener,index,position) {
                if (busy) return;
                const tiles = secondPageTiles();
                const tile = tiles[position];
                const others = tiles.filter((_,i) => i !== position);
                const picker = widgetDialog(tile ? '编辑方块' : '添加方块',opener);
                if (!picker) return;
                const {body:form,close} = picker;
                const shape = el('select','modal-input');
                const content = el('select','modal-input');
                const location = el('select','modal-input');
                const shapeLabel = el('label','partner-second-field','大小');
                const contentLabel = el('label','partner-second-field','内容');
                const locationLabel = el('label','partner-second-field','位置');
                shapeLabel.append(shape);
                contentLabel.append(content);
                locationLabel.append(location);
                const candidates = tile ? desktopCells : [index];
                for (const [key,{label}] of Object.entries(secondPageShapes)) {
                    if (candidates.some(cell => secondPageFits(cell,key,others))) shape.add(new Option(label,key));
                }
                shape.value = tile?.shape || shape.options[0].value;
                function updateFields() {
                    const selectedLocation = location.value || String(index);
                    const selectedContent = content.value || tile?.content;
                    const destinations = candidates.filter(cell => secondPageFits(cell,shape.value,others));
                    location.replaceChildren(...destinations.map(cell => new Option(
                        '第 ' + (Math.floor(cell / 4) + 1) + ' 行第 ' + (cell % 4 + 1) + ' 列',String(cell))));
                    if (destinations.includes(Number(selectedLocation))) location.value = selectedLocation;
                    const items = shape.value === 'app' ? apps
                        .filter(app => !others.some(other => other.shape === 'app' && other.content === app.id))
                        .map(app => [app.id,app.label]) :
                        shape.value === 'strip' ? [['photo','图片']] :
                        availableSecondWidgets(shape.value,others).map(type => [type,widgetTypes[type]]);
                    content.replaceChildren(...items.map(([value,label]) => new Option(label,value)));
                    if (items.some(([value]) => value === selectedContent)) content.value = selectedContent;
                    confirm.disabled = !items.length;
                }

                const notice = el('p','hs-hint');
                notice.setAttribute('role','status');
                const actions = el('div','hs-layout-actions');
                const confirm = el('button','modal-btn modal-btn-primary','保存');
                confirm.type = 'submit';
                shape.onchange = updateFields;
                updateFields();
                const saveTiles = next => {
                    if (busy) return;
                    report(notice,async () => {
                        await commit(next);
                        close();
                        body.querySelector('.partner-phone-grid-second').querySelector('button')?.focus({preventScroll:true});
                    });
                };
                actions.append(button('取消',close));
                if (tile) actions.append(button('移除',() => saveTiles(others)));
                actions.append(confirm);
                form.append(shapeLabel,contentLabel);
                if (tile) form.append(locationLabel);
                form.append(actions,notice);
                form.onsubmit = event => {
                    event.preventDefault();
                    if (!content.value) return;
                    const moved = {index:Number(location.value),shape:shape.value,content:content.value};
                    if (moved.content === 'photo') {
                        moved.photo = tile?.photo || '';
                        moved.photoCrop = tile?.photoCrop ?? null;
                    }
                    const next = [...others,moved];
                    next.sort((a,b) => a.index - b.index);
                    saveTiles(next);
                };
                shape.focus();
            }

            redraw();
        }

        function layoutPage(back = appearance) {
            const body = page(back,false,'首页布局');
            const selectors = el('div','partner-layout-options');
            const status = el('p','hs-hint','点一个应用，再点目标位置。也可以交换两个应用。');
            status.setAttribute('role','status');
            let selected;
            let busy;
            const redraw = () => {
                const shape = model.shape;
                selectors.replaceChildren();
                for (const [value,label] of [['square','大方块'],['wide','横长块']]) {
                    const control = button(label,() => run(async () => {
                        await save({shape:value});
                        selected = null;
                        redraw();
                    }));
                    control.setAttribute('aria-pressed',String(value === shape));
                    selectors.append(control);
                }
                const preview = grid(shape,value => widgetNode(value,true),appButton,(app,index) => {
                    const control = button('',() => {
                        if (busy) return;
                        if (!selected || app?.id === selected) {
                            selected = selected ? null : app?.id;
                            redraw();
                            return;
                        }
                        run(async () => {
                            const moved = positions(shape,apps);
                            const occupant = apps.find(item => moved[item.id] === index);
                            if (occupant) moved[occupant.id] = moved[selected];
                            moved[selected] = index;
                            await save({positions:{...model.positions,[shape]:moved}});
                            selected = null;
                            redraw();
                            status.textContent = '位置已保存';
                        });
                    },'partner-layout-cell');
                    control.setAttribute('aria-label',app?.label || '空位置 ' + (index + 1));
                    control.setAttribute('aria-pressed',String(Boolean(app && app.id === selected)));
                    if (app) control.append(typeof app.icon === 'function' ? app.icon() : picture(app.icon),el('small','',app.label));
                    return control;
                });
                preview.querySelector('.partner-phone-widget').inert = true;
                const previous = body.querySelector('.partner-phone-grid');
                if (previous) previous.replaceWith(preview);
                else body.append(preview);
                clear.hidden = !model.picture;
                adjust.hidden = widgetType(shape) !== "photo" || !model.picture;
                types.replaceChildren(...Object.entries(widgetTypes).filter(([value]) =>
                    widgetAllowed(value,shape) && !secondPageHasWidget(value))
                    .map(([value,label]) => new Option(label,value)));
                types.value = widgetType(shape);
            };
            const run = work => {
                if (busy) return;
                busy = true;
                report(status,work).finally(() => { busy = false; });
            };
            const types = el('select','modal-input');
            types.setAttribute('aria-label','大方块内容');
            types.onchange = () => run(async () => {
                const widget = types.value;
                if (!widgetAllowed(model.widget,model.shape) && !['period','reminders'].includes(widget)) {
                    await save({widgetBeforePeriod:widget});
                } else {
                    await save({widget,...(['period','reminders'].includes(widget) && !['period','reminders'].includes(model.widget) &&
                        {widgetBeforePeriod:model.widget})});
                }
                redraw();
            });
            const upload = filePicker(file => run(async () => {
                const source = await optimizeImage(file,1280,.84);
                await save({picture:source,pictureCrop:null,...(!secondPageHasWidget('photo') && {widget:'photo'})});
                redraw();
            }));
            const clear = button('移除图片',() => run(async () => {
                await save({picture:'',pictureCrop:null});
                redraw();
            }));
            const adjust = button('调整图片取景',() => run(() =>
                adjustPhoto(body.querySelector('.partner-phone-picture'),() => upload.click(),redraw)));
            body.append(selectors,types,button('选择图片',() => upload.click()),adjust,clear,upload,status);
            redraw();
            const settings = el('section','settings-section partner-text-settings');
            const sample = el('time','partner-clock-preview',phone.querySelector('[data-phone-time]').textContent);
            textStyle(sample,model.clockText);
            settings.append(el('div','settings-section-title','锁屏与重要日文字'),sample);
            const controls = [];
            const slider = (caption,accessibleName,min,max) => {
                const group = el('label','partner-text-slider');
                const input = el('input');
                const value = el('output');
                input.type = 'range';
                input.min = min;
                input.max = max;
                input.setAttribute('aria-label',accessibleName);
                const update = () => { value.textContent = input.value + '%'; };
                group.append(el('span','',caption),input,value);
                return {group,input,update};
            };
            const date = slider('锁屏日期不透明度','锁屏日期不透明度',0,100);
            const restoreDate = () => {
                date.input.value = percent(model.clockDateOpacity);
                date.update();
            };
            date.input.oninput = () => {
                date.update();
                applyClockStyle(phone,{...model,clockDateOpacity:Number(date.input.value)});
            };
            date.input.onchange = () => report(status,() => save({clockDateOpacity:Number(date.input.value)}));
            restoreDate();
            controls.push(restoreDate);
            settings.append(date.group);
            {
                const key = 'clockText';
                const label = '锁屏时间';
                const section = el('div','partner-text-control');
                const row = el('div','hs-countdown-control');
                const name = el('span','',label);
                const color = el('input');
                color.type = 'color';
                color.setAttribute('aria-label',label + '颜色');
                const finish = el('select');
                finish.setAttribute('aria-label',label + '效果');
                finish.add(new Option('实线','solid'));
                finish.add(new Option('毛玻璃','glass'));
                const opacity = slider('不透明度',label + '不透明度',0,100);
                const size = slider('时间大小','锁屏时间大小',65,150);
                const restore = () => {
                    color.value = model[key]?.color || defaultTextColor;
                    finish.value = model[key]?.finish || 'glass';
                    opacity.input.value = percent(model[key]?.opacity);
                    opacity.update();
                    size.input.value = percent(model[key]?.size,65,150);
                    size.update();
                };
                const text = () => ({
                    color:color.value,finish:finish.value,opacity:Number(opacity.input.value),size:Number(size.input.value)
                });
                const previewText = () => {
                    opacity.update();
                    size.update();
                    textStyle(sample,text());
                };
                const commit = () => {
                    const style = text();
                    return report(status,async () => {
                        await save({[key]:style});
                        previewText();
                    });
                };
                color.oninput = opacity.input.oninput = previewText;
                color.onchange = finish.onchange = opacity.input.onchange = commit;
                size.input.oninput = previewText;
                size.input.onchange = commit;
                restore();
                controls.push(restore);
                row.append(name,color,finish);
                section.append(row,opacity.group,size.group);
                settings.append(section);
            }
            const widgetPreview = () => body.querySelector('.partner-phone-important-widget');
            for (const [key,label,fallback] of [
                ['importantWidgetInk','重要日文字颜色',() => model.importantNumber?.color || defaultTextColor],
                ['importantQuoteInk','长方形文案颜色',() => '#24262a']
            ]) {
                const row = el('label','partner-widget-color',label);
                const color = el('input');
                color.type = 'color';
                color.setAttribute('aria-label',label);
                const restore = () => { color.value = model[key] || fallback(); };
                restore();
                controls.push(restore);
                color.oninput = () => applyImportantStyle(widgetPreview(),{...model,[key]:color.value});
                color.onchange = () => report(status,() => save({[key]:color.value}));
                row.append(color);
                settings.append(row);
            }
            const hue = slider('心电图线条色相','心电图线条色相',0,360);
            hue.input.classList.add('partner-hue-slider');
            const restoreHue = () => {
                hue.input.value = model.importantTraceHue ?? 155;
                hue.group.querySelector('output').textContent = hue.input.value + '°';
            };
            restoreHue();
            controls.push(restoreHue);
            hue.input.oninput = () => {
                hue.group.querySelector('output').textContent = hue.input.value + '°';
                applyImportantStyle(widgetPreview(),{...model,importantTraceHue:Number(hue.input.value)});
            };
            hue.input.onchange = () => report(status,() => save({importantTraceHue:Number(hue.input.value)}));
            settings.append(hue.group);
            settings.append(button('恢复默认文字样式',() => report(status,async () => {
                await save({clockDateOpacity:null,clockText:null,importantTitle:null,importantNumber:null,importantUnit:null,
                    importantWidgetInk:null,importantQuoteInk:null,importantTraceHue:null});
                for (const restore of controls) restore();
                textStyle(sample,model.clockText);
                redraw();
            })));
            body.append(settings);
        }

        function homeBackground(back) {
            const body = page(back,false,'首页背景');
            const {template,controls:c} = clonePanel('appearance-panel-home-background');
            const status = c['hs-home-wallpaper-status'];
            const gallery = c['hs-home-background-gallery'];
            const preview = c['hs-home-glass-preview'];
            const input = c['hs-home-wallpaper-file'];
            const adjust = c['hs-home-wallpaper-adjust'];
            const reset = c['hs-home-wallpaper-reset'];
            const theme = c['hs-home-background-theme'];
            let busy = false;
            let selected;
            body.append(template);
            const update = async () => {
                const {photos,activeId} = await window.PartnerPhotos.userPhoneWallpapers(person.id);
                if (!body.isConnected) return;
                selected = photos.find(photo => photo.id === activeId);
                preview.style.setProperty('--hs-wallpaper',selected ? 'url(' + JSON.stringify(selected.src) + ')' : '');
                window.HomeImageCrop.apply(preview,selected?.homeCrop);
                theme.setAttribute('aria-pressed',String(!selected));
                adjust.disabled = reset.disabled = !selected;
                gallery.querySelectorAll('.hs-wallpaper-tile').forEach(tile => tile.remove());
                for (const [index,photo] of photos.entries()) {
                    const tile = el('div','hs-wallpaper-tile');
                    const select = button('',() => change(() => window.PartnerPhotos.setPhoneHome(person.id,{id:photo.id})),'bg-item hs-wallpaper-image');
                    select.setAttribute('aria-label','首页背景 ' + (index + 1));
                    select.setAttribute('aria-pressed',String(photo.id === selected?.id));
                    select.append(picture(photo.src));
                    const remove = button('×',() => {
                        if (busy) return;
                        const confirmation = el('span','partner-wallpaper-delete');
                        const cancel = () => {
                            confirmation.remove();
                            remove.focus();
                        };
                        body.querySelectorAll('.partner-wallpaper-delete').forEach(node => node.remove());
                        confirmation.append(el('span','','删除这张壁纸？'),button('删除',() => change(async () => {
                            await window.PartnerPhotos.setPhoneHome(person.id,{remove:photo.id});
                            confirmation.remove();
                        })),button('取消',cancel));
                        gallery.after(confirmation);
                    },'bg-delete-btn');
                    remove.setAttribute('aria-label','删除首页背景 ' + (index + 1));
                    tile.append(select,remove);
                    gallery.append(tile);
                }
            };
            const change = work => {
                if (busy) return;
                busy = true;
                report(status,async () => {
                    await work();
                    if (current()) phone.dispatchEvent(new Event('partner-wallpaper-change'));
                    await update();
                }).finally(() => { busy = false; });
            };
            const add = c['hs-home-background-add'];
            const upload = el('label',add.className + ' partner-wallpaper-upload');
            upload.id = add.id;
            upload.htmlFor = input.id;
            input.hidden = false;
            input.setAttribute('aria-label','从本机相册添加首页背景');
            upload.append(...add.children,input);
            add.replaceWith(upload);
            input.onchange = () => {
                const file = input.files[0];
                input.value = '';
                if (!file) return;
                change(async () => {
                    if (file.type === 'image/svg+xml') throw new Error('请选择照片或普通图片文件。');
                    const source = await optimizeImage(file,1536,.86);
                    const image = picture(source);
                    try {
                        await image.decode();
                    } catch {
                        throw new Error('这张图片无法读取，请换一张照片。');
                    }
                    await window.PartnerPhotos.setPhoneHome(person.id,{source,name:file.name});
                    status.textContent = '已添加并设为首页背景。';
                });
            };
            adjust.onclick = () => {
                if (!selected) return;
                const photo = selected;
                change(async () => {
                    const crop = await window.HomeImageCrop.edit(photo.src,photo.homeCrop,phone,'调整首页背景取景');
                    if (crop) await window.PartnerPhotos.setPhoneHome(person.id,{id:photo.id,crop});
                });
            };
            theme.onclick = reset.onclick = () => change(() => window.PartnerPhotos.setPhoneHome(person.id,{}));
            for (const [prefix,field,css] of [['glass','glass','--hs-glass-opacity'],['dark','darkness','--hs-night-darkness']]) {
                const range = c['hs-home-' + prefix + '-range'];
                const value = c['hs-home-' + prefix + '-value'];
                range.value = model[field];
                range.oninput = () => {
                    value.textContent = range.value + '%';
                    preview.style.setProperty(css,prefix === 'glass' ? 1 - Number(range.value) / 100 : Number(range.value) / 100);
                };
                range.oninput();
                range.onchange = () => report(status,() => save({[field]:Number(range.value)}));
            }
            report(status,update);
        }

        async function loadFont(source) {
            const request = ++fontVersion;
            let next;
            if (source) {
                const url = new URL(source);
                if (!['https:','http:'].includes(url.protocol)) throw new Error('字体加载失败，请检查链接是否有效');
                next = await new FontFace('PartnerPhoneFont','url(' + JSON.stringify(url.href) + ')').load();
            }
            if (request !== fontVersion || !current()) return false;
            if (font) document.fonts.delete(font);
            font = next;
            if (font) document.fonts.add(font);
            apply();
            return true;
        }

        function chatAppearance(back) {
            const body = page(back,false,'背景 & 字体');
            const {template,controls:c} = clonePanel('appearance-panel-font');
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            const slider = c['font-size-slider'];
            const url = c['custom-font-url'];
            slider.value = model.fontSize || 16;
            url.value = model.fontUrl || '';
            slider.oninput = () => { c['font-size-value'].textContent = slider.value + 'px'; };
            slider.oninput();
            slider.onchange = () => report(status,() => save({fontSize:Number(slider.value)}));
            const choose = (source,fontMode) => report(status,async () => {
                if (!await loadFont(source)) return;
                await save({fontUrl:source,fontMode});
                url.value = source;
            });
            c['apply-font-btn'].onclick = () => choose(url.value.trim(),'custom');
            c['reset-font-btn'].onclick = () => choose('','default');
            c['follow-system-font-btn'].onclick = () => choose('','system');
            const background = el('section','settings-section');
            const upload = filePicker(file => report(status,async () => save({chatBackground:await optimizeImage(file,1536,.85)})));
            background.append(el('div','settings-section-title','聊天背景'),
                button('添加图片',() => upload.click()),button('恢复默认背景',() => report(status,() => save({chatBackground:''}))),upload);
            body.append(background,template,status);
        }

        function bubbleAppearance(back) {
            const body = page(back,false,'气泡 & CSS');
            const input = el('textarea','modal-textarea');
            input.rows = 12;
            input.value = model.bubbleCss || '';
            input.setAttribute('aria-label','自定义气泡 CSS');
            input.placeholder = '粘贴气泡 CSS';
            const status = el('p','hs-hint','留空时使用你这边的气泡。');
            status.setAttribute('role','status');
            const commit = value => report(status,async () => {
                await save({bubbleCss:value});
                input.value = value;
                status.textContent = value ? '已保存气泡 CSS' : '已恢复默认气泡';
            });
            body.append(input,button('保存',() => commit(input.value.trim())),
                button('恢复默认',() => commit('')),status);
        }

        function showImportantReminder(target) {
            const today = new Date().toDateString();
            for (const item of model.importantDays) {
                const key = storeKey + ':shown:' + item.id;
                if (localStorage.getItem(key) === today) continue;
                const message = window.getImportantDayReminder?.(item);
                if (!message) continue;
                const notice = el('dialog','partner-important-notice');
                notice.setAttribute('aria-label',item.name);
                notice.append(el('h2','',item.name),el('p','',message),button('关闭',() => notice.close()));
                notice.addEventListener('close',() => notice.remove(),{once:true});
                target.append(notice);
                try {
                    notice.showModal();
                    localStorage.setItem(key,today);
                } catch (error) {
                    notice.remove();
                    console.warn('显示重要日提醒失败',error);
                }
                break;
            }
        }

        async function reviewImportantCover(item, body) {
            const now = Date.now();
            if (!item || model.delegatedHome || item.coverReviewAt > now) return;
            const choices = item.coverReviewAt && Math.random() < .5
                ? (await window.PartnerPhotos.backgroundChoices(person.id)).filter(photo => photo.src && photo.src !== item.cover)
                : [];
            if (!current() || !body.isConnected || selectImportant() !== item) return;
            const chosen = choices[Math.floor(Math.random() * choices.length)];
            const next = {...item,coverReviewAt:now + 15 * day};
            if (chosen) Object.assign(next,{cover:chosen.src,coverCrop:null});
            await save({importantDays:model.importantDays.map(record => record === item ? next : record)});
            if (chosen && body.isConnected) importantDays();
        }

        function importantDays() {
            const body = page(desktop,false,'重要日');
            body.classList.add('partner-important-page');
            const selected = selectImportant();
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            if (selected) {
                const hero = el('section','partner-cover-hero');
                const source = document.getElementById('ann-header-card');
                if (source) {
                    const card = source.cloneNode(true);
                    const info = daysInfo(selected);
                    const banner = {anniversary:['♥','ANNIVERSARY'],countdown:['♡','COUNTDOWN'],birthday:['🎂','BIRTHDAY']};
                    const [icon,label] = banner[selected.type] || banner.anniversary;
                    card.querySelector('.ann-header-icon').textContent = icon;
                    card.querySelector('.ann-header-label').textContent = label;
                    card.querySelector('.ann-header-title').textContent = selected.name;
                    card.querySelector('.ann-header-days').replaceChildren(String(info.number),el('span','ann-header-days-unit',info.unit));
                    card.querySelector('.ann-header-date').textContent = selected.date;
                    const background = card.querySelector('.ann-header-card-bg');
                    background.removeAttribute('style');
                    if (selected.cover) {
                        card.setAttribute('data-cover-image','');
                        showImage(background,selected.cover,selected.coverCrop);
                    }
                    card.querySelector('input').remove();
                    for (const node of [card,...card.querySelectorAll('[id]')]) node.removeAttribute('id');
                    card.style.display = 'block';
                    hero.append(card);
                }
                body.append(hero);
                const picker = el('section','partner-cover-picker');
                picker.hidden = true;
                const pictures = el('div','partner-cover-pictures');
                const setCover = source => {
                    const item = model.importantDays.find(record => record.id === selected.id);
                    if (item && body.isConnected) return updateDay({...item,cover:source,coverCrop:null});
                };
                const cover = filePicker(file => report(status,async () => setCover(await optimizeImage(file,1280,.84))));
                const local = el('label','modal-btn modal-btn-secondary partner-cover-upload','从本机相册选择');
                cover.hidden = false;
                cover.setAttribute('aria-label','从本机相册更换重要日封面');
                local.append(cover);
                const browse = button('从他的手机图库选择',() => report(status,async () => {
                    pictures.textContent = '正在读取图库…';
                    const photos = await window.PartnerPhotos.library(person.id);
                    if (!picker.isConnected || picker.hidden) return;
                    pictures.replaceChildren();
                    if (!photos.length) pictures.textContent = '他的手机图库还没有照片';
                    for (const [index,photo] of photos.entries()) {
                        const tile = button('',() => report(status,() => setCover(photo.src)),'bg-item');
                        tile.setAttribute('aria-label',photo.name || '图库图片 ' + (index + 1));
                        tile.append(picture(photo.src));
                        pictures.append(tile);
                    }
                }));
                picker.append(local,browse,button('取消',() => { picker.hidden = true; }),pictures);
                const choose = () => { picker.hidden = !picker.hidden; };
                const toolbar = el('div','partner-cover-toolbar');
                const replace = button('',choose,'ann-header-upload-btn');
                replace.append(el('i','fas fa-image'),document.createTextNode('更换封面'));
                const adjust = button('调整取景',() => report(status,async () => {
                    const target = hero.querySelector('.ann-header-card-bg');
                    if (!target) return;
                    const crop = await window.HomeImageCrop.edit(selected.cover,selected.coverCrop,target,'调整重要日封面取景',
                        {onReplace:() => { picker.hidden = false; },allowRemove:true});
                    const item = model.importantDays.find(record => record.id === selected.id);
                    if (crop && item?.cover === selected.cover && body.isConnected) {
                        if (crop.removed) await setCover('');
                        else await updateDay({...item,coverCrop:crop});
                    }
                }),'ann-header-upload-btn');
                const clear = button('',() => report(status,() => setCover('')),'ann-header-upload-btn partner-cover-clear');
                clear.append(el('i','fas fa-times'),document.createTextNode('清除'));
                clear.disabled = !selected.cover;
                toolbar.append(replace);
                if (selected.cover) toolbar.append(adjust);
                toolbar.append(clear);
                hero.append(toolbar);
                body.append(picker);
                reviewImportantCover(selected,body).catch(console.warn);
            }
            const list = el('div','ann-list-container');
            const rows = sortedImportantDays();
            for (const item of rows) {
                const info = daysInfo(item);
                const row = el('div','ann-item-card ' + (item.type === 'countdown' ? 'type-future' : 'type-past'));
                row.dataset.type = item.type;
                row.classList.toggle('ann-item-active',item.id === selected?.id);
                const name = button(item.name,() => report(status,async () => {
                    await save({importantSelected:item.id});
                    if (current()) importantDays();
                }),'ann-item-name');
                name.append(el('span','ann-tag',dayTypes[item.type]));
                const number = el('div','ann-item-right');
                number.append(el('div','ann-item-days',info.number),el('div','ann-item-days-unit',info.unit));
                const edit = button('',() => editDay(item),'ann-edit-btn');
                const erase = button('',() => {
                    if (!confirm('确定删除这个重要日吗？')) return;
                    report(status,async () => {
                        await save({importantDays:model.importantDays.filter(entry => entry.id !== item.id),
                            ...(model.importantPinned === item.id && {importantPinned:null}),
                            ...(model.importantSelected === item.id && {importantSelected:null}),
                            ...(model.importantWidgetSelected === item.id && {importantWidgetSelected:null})});
                        if (current()) importantDays();
                    });
                },'ann-delete-btn');
                edit.setAttribute('aria-label','编辑');
                edit.title = '编辑';
                edit.append(el('i','fas fa-pencil-alt'));
                erase.setAttribute('aria-label','删除');
                erase.title = '删除';
                erase.append(el('i','fas fa-times'));
                const actions = el('div','partner-important-actions');
                actions.append(edit,erase);
                const pinned = model.importantPinned === item.id;
                const pin = button('',() => report(status,async () => {
                    await save(pinned ? {importantPinned:null} : {importantPinned:item.id,importantSelected:item.id});
                    if (body.isConnected) importantDays();
                }),'ann-pin-btn partner-important-pin');
                pin.setAttribute('aria-label',(pinned ? '取消置顶 ' : '置顶 ') + item.name);
                pin.setAttribute('aria-pressed',String(pinned));
                pin.append(el('i','fas fa-thumbtack'));
                row.append(name,pin,number,actions);
                list.append(row);
            }
            if (!rows.length) {
                const empty = el('div','ann-empty');
                empty.append(el('div','ann-empty-icon','💝'),el('p','','还没有纪念日\n去添加一个属于你们的日子吧~'));
                list.append(empty);
            }
            const add = button('',() => editDay(),'modal-btn modal-btn-primary partner-important-add');
            add.append(el('i','fas fa-plus'),document.createTextNode('新增重要日'));
            body.append(list,add,status);
        }

        async function updateDay(item) {
            const items = model.importantDays.filter(entry => entry.id !== item.id);
            await save({importantDays:[...items,item],importantSelected:item.id});
            if (current()) importantDays();
        }

        function editDay(item) {
            const body = page(importantDays,false,item ? '编辑重要日' : '添加重要日');
            const {template,controls:c} = clonePanel('ann-editor-slide');
            const form = el('form','ann-editor-content partner-important-form');
            form.append(...template.querySelector('.ann-editor-content').children);
            const name = c['ann-input-name'];
            const date = c['ann-input-date'];
            const submit = c['save-ann-btn'];
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            name.required = date.required = true;
            name.value = item?.name || '';
            date.value = item?.date || '';
            const option = id => c['ann-opt-' + id];
            const rules = item?.remindRules || [];
            const description = {
                anniversary:'计算从过去某一天到现在已经过了多少天 (例如: 恋爱纪念日)',
                countdown:'计算从现在到未来某一天还剩下多少天 (例如: 对方生日)',
                birthday:'每年当天会触发专属通知与寄语 (例如: 生日)'
            };
            for (const key of ['100','1000','yearly','decade']) option(key).checked = rules.includes(key);
            const custom = rules.filter(rule => rule.startsWith('custom:')).map(rule => rule.slice(7));
            option('custom-check').checked = Boolean(custom.length);
            option('custom-days').value = custom.join(', ');
            const intervals = [
                ['anniversaryYearly:','yearly-interval-check','yearly-interval-val'],
                ['interval:','interval-check','interval-years']
            ];
            for (const [prefix,checkbox,input] of intervals) {
                const value = rules.find(rule => rule.startsWith(prefix))?.slice(prefix.length) || '';
                option(checkbox).checked = Boolean(value);
                option(input).value = value;
            }
            c['ann-custom-message'].value = (item?.customMessages || []).join('\n');
            let type = item?.type || 'anniversary';
            const controls = [...form.querySelectorAll('.ann-type-btn')].map(original => {
                const control = button('',() => select(original.dataset.type),'ann-type-btn');
                control.dataset.type = original.dataset.type;
                control.append(...original.children);
                original.replaceWith(control);
                return control;
            });
            function select(value) {
                type = value;
                for (const control of controls) {
                    control.classList.toggle('active',control.dataset.type === type);
                    control.setAttribute('aria-pressed',String(control.dataset.type === type));
                }
                c['ann-type-desc'].textContent = description[type];
                option('anniversary').style.display = type === 'anniversary' ? 'block' : 'none';
                option('birthday').style.display = type === 'birthday' ? 'block' : 'none';
                c['ann-reminder-settings-group'].hidden = type === 'countdown';
            }
            select(type);
            form.append(status);
            form.onsubmit = event => {
                event.preventDefault();
                if (submit.disabled || !name.value.trim()) return;
                const remindRules = [];
                const presets = type === 'anniversary' ? ['100','1000'] : type === 'birthday' ? ['yearly','decade'] : [];
                for (const key of presets) if (option(key).checked) remindRules.push(key);
                if (type === 'anniversary' && option('custom-check').checked) {
                    for (const value of option('custom-days').value.split(/[,\n]+/)) {
                        const days = parseInt(value.trim(),10);
                        if (days > 0) remindRules.push('custom:' + days);
                    }
                }
                const interval = type === 'anniversary' ? intervals[0] : type === 'birthday' ? intervals[1] : null;
                if (interval) {
                    const [prefix,checkbox,input] = interval;
                    const years = parseInt(option(input).value,10);
                    if (option(checkbox).checked && years > 0) remindRules.push(prefix + years);
                }
                submit.disabled = true;
                report(status,() => updateDay({...item,id:item?.id || ('day-' + Date.now() + '-' + Math.random().toString(36).slice(2)),
                    name:name.value.trim(),date:date.value,type,remindRules,
                    customMessages:c['ann-custom-message'].value.split('\n').map(line => line.trim()).filter(Boolean)
                })).finally(() => { submit.disabled = false; });
            };
            body.append(form);
        }

        return {show,appearance,importantDays,musicPage,reminderPage,calendarPage};
    }

    window.PartnerPhoneHome = {create,readAppearance,applyClockStyle};
})();

