(() => {
    const day = 86400000;
    const dayTypes = {anniversary:'纪念日', countdown:'倒数日', birthday:'生日'};
    const widgetTypes = {photo:'图片', weather:'天气', important:'重要日', music:'音乐'};
    const slotsFor = shape => Array.from({length:20}, (_, index) => index)
        .filter(index => index >= 8 || (shape === 'square' && index % 4 >= 2));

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
        if (node.matches('[data-phone-text-field="importantNumber"], [data-phone-time], .partner-clock-preview')) {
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
        const dock = el('nav','partner-phone-dock');
        dock.setAttribute('aria-label','固定应用');
        desktopShell.append(desktopScroll,dock);
        const styles = el('style');
        const current = () => phone.open && styles.isConnected;
        phone.append(styles);
        const ready = readAppearance(person.id).then(saved => {
            model = {...defaults,...saved};
            person.appearance = model;
            apply();
            if (model.fontUrl) loadFont(model.fontUrl).catch(console.warn);
        }).catch(error => console.warn('读取手机外观失败',error));
        phone.addEventListener('close',() => {
            styles.remove();
            if (font) document.fonts.delete(font);
            fontVersion++;
            delete phone.dataset.customBubbles;
        },{once:true});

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
                const next = {...model,...patch};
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

        function grid(shape, apps, makeWidget, makeApp, updatePosition) {
            const grid = el('div','partner-phone-grid');
            grid.dataset.shape = shape;
            const bounds = el('div','partner-phone-widget');
            bounds.append(makeWidget());
            grid.append(bounds);
            const layout = positions(shape,apps);
            for (const index of slotsFor(shape)) {
                const app = apps.find(item => layout[item.id] === index);
                const cell = updatePosition ? updatePosition(app,index) : app && makeApp(app);
                if (!cell) continue;
                cell.style.gridArea = (Math.floor(index / 4) + 1) + ' / ' + (index % 4 + 1);
                grid.append(cell);
            }
            return grid;
        }

        function selectImportant() {
            return model.importantDays.find(item => item.id === model.importantSelected)
                || model.importantDays[0];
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
            if (view) {
                widget.append(view.card);
                musicViews.set(widget,view);
            }
            return widget;
        }

        function widgetNode() {
            if (model.widget === 'weather') return weatherWidget();
            if (model.widget === 'important') {
                const widget = button('',() => importantDays(), 'partner-phone-important-widget');
                const selected = selectImportant();
                const title = el('span','',selected?.name || '重要日');
                title.dataset.phoneTextField = 'importantTitle';
                textStyle(title,model.importantTitle);
                widget.append(title);
                if (selected) {
                    const info = daysInfo(selected);
                    const number = el('strong','',info.number);
                    const unit = el('small','',info.unit);
                    number.dataset.phoneTextField = 'importantNumber';
                    textStyle(number,model.importantNumber);
                    unit.dataset.phoneTextField = 'importantUnit';
                    textStyle(unit,model.importantUnit);
                    widget.append(number,unit);
                }
                return widget;
            }
            if (model.widget === 'music') return musicWidget();
            const source = model.picture;
            const widget = button('',() => layoutPage(desktop), 'partner-phone-picture');
            widget.setAttribute('aria-label','设置首页图片');
            if (source) widget.append(picture(source));
            else {
                const plus = el('span','hs-photo-add','+');
                plus.setAttribute('aria-hidden','true');
                widget.append(plus);
            }
            return widget;
        }

        function appButton(app, fixed = false) {
            const control = button('',app.open,fixed ? 'partner-phone-dock-app' : 'partner-mail-launch');
            control.dataset.phoneApp = app.id;
            control.append(picture(app.icon,fixed ? 'partner-phone-dock-mark' : 'partner-mail-app-icon'),el('span','',app.label));
            return control;
        }

        const fixedIds = ['calls','wechat','settings'];
        let apps = [];
        let desktopRequest = 0;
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
            try { await rotateLayout(); } catch (error) { console.warn('切换手机布局失败',error); }
            if (current() && desktopShell.isConnected && request === desktopRequest) {
                const previous = desktopScroll.querySelector('.partner-phone-grid');
                const next = grid(model.shape,apps,widgetNode,app => appButton(app));
                if (previous) previous.replaceWith(next);
                else desktopScroll.prepend(next);
                if (!desktopShell.querySelector('.partner-important-notice')) showImportantReminder(desktopShell);
            }
        }

        const musicSource = document.getElementById('hs-music-card');
        const musicObserver = musicSource && new MutationObserver(() => {
            const widget = desktopShell.isConnected && desktopScroll.querySelector('.partner-phone-music');
            if (widget) musicViews.get(widget)?.sync();
        });
        musicObserver?.observe(musicSource,{subtree:true,childList:true,characterData:true,attributes:true});
        const layoutTimer = setInterval(() => {
            if (desktopShell.isConnected && model.nextLayoutAt && model.nextLayoutAt <= Date.now()) {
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
                ['气泡 & CSS','fa-comment',bubbleAppearance]
            ];
            for (const [label,icon,open] of entries) {
                const control = button('',() => open(appearance),'partner-appearance-card');
                control.append(el('i','fas ' + icon),el('span','',label));
                menu.append(control);
            }
            body.append(menu);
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
                const preview = grid(shape,apps,widgetNode,appButton,(app,index) => {
                    const control = button('',() => {
                        if (busy) return;
                        if (!selected || app?.id === selected) {
                            selected = selected ? null : app?.id;
                            redraw();
                            return;
                        }
                        run(async () => {
                            const moved = positions(shape,apps);
                            if (app) moved[app.id] = moved[selected];
                            moved[selected] = index;
                            await save({positions:{...model.positions,[shape]:moved}});
                            selected = null;
                            redraw();
                            status.textContent = '位置已保存';
                        });
                    },'partner-layout-cell');
                    control.setAttribute('aria-label',app?.label || '空位置 ' + (index + 1));
                    control.setAttribute('aria-pressed',String(Boolean(app && app.id === selected)));
                    if (app) control.append(picture(app.icon),el('small','',app.label));
                    return control;
                });
                preview.querySelector('.partner-phone-widget').inert = true;
                const previous = body.querySelector('.partner-phone-grid');
                if (previous) previous.replaceWith(preview);
                else body.append(preview);
                clear.hidden = !model.picture;
            };
            const run = work => {
                if (busy) return;
                busy = true;
                report(status,work).finally(() => { busy = false; });
            };
            const types = el('select','modal-input');
            types.setAttribute('aria-label','大方块内容');
            for (const [value,label] of Object.entries(widgetTypes)) types.add(new Option(label,value));
            types.value = model.widget;
            types.onchange = () => run(async () => { await save({widget:types.value}); redraw(); });
            const upload = filePicker(file => run(async () => {
                const source = await optimizeImage(file,1280,.84);
                await save({picture:source,widget:'photo'});
                types.value = 'photo';
                redraw();
            }));
            const clear = button('移除图片',() => run(async () => {
                await save({picture:''});
                redraw();
            }));
            body.append(selectors,types,button('选择图片',() => upload.click()),clear,upload,status);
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
            for (const [key,label] of [['clockText','锁屏时间'],['importantTitle','重要日标题'],
                ['importantNumber','重要日数字'],['importantUnit','重要日单位']]) {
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
                const sizeLabel = {clockText:'时间大小',importantNumber:'数字大小'}[key];
                const size = sizeLabel ? slider(sizeLabel,key === 'clockText' ? '锁屏时间大小' : '重要日数字大小',65,150) : null;
                const restore = () => {
                    color.value = model[key]?.color || defaultTextColor;
                    finish.value = model[key]?.finish || 'glass';
                    opacity.input.value = percent(model[key]?.opacity);
                    opacity.update();
                    if (size) {
                        size.input.value = percent(model[key]?.size,65,150);
                        size.update();
                    }
                };
                const text = () => ({
                    color:color.value,finish:finish.value,opacity:Number(opacity.input.value),
                    ...(size && {size:Number(size.input.value)})
                });
                const previewText = () => {
                    opacity.update();
                    size?.update();
                    if (key === 'clockText') textStyle(sample,text());
                    else textStyle(body.querySelector('[data-phone-text-field="' + key + '"]'),text());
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
                if (size) {
                    size.input.oninput = previewText;
                    size.input.onchange = commit;
                }
                restore();
                controls.push(restore);
                row.append(name,color,finish);
                section.append(row,opacity.group);
                if (size) section.append(size.group);
                settings.append(section);
            }
            settings.append(button('恢复默认文字样式',() => report(status,async () => {
                await save({clockDateOpacity:null,clockText:null,importantTitle:null,importantNumber:null,importantUnit:null});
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

        function importantDays() {
            const body = page(desktop,false,'重要日');
            body.classList.add('partner-important-page');
            const selected = selectImportant();
            const status = el('p','hs-hint');
            status.setAttribute('role','status');
            if (selected) {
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
                    if (selected.cover) card.querySelector('.ann-header-card-bg').style.backgroundImage = 'url(' + JSON.stringify(selected.cover) + ')';
                    card.querySelector('input').remove();
                    for (const node of [card,...card.querySelectorAll('[id]')]) node.removeAttribute('id');
                    card.style.display = 'block';
                    body.append(card);
                }
                const cover = filePicker(file => report(status,async () => {
                    const image = await optimizeImage(file,1280,.84);
                    await updateDay({...selected,cover:image});
                }));
                body.append(button('更换封面',() => cover.click()),cover);
                if (selected.cover) body.append(button('清除',() => report(status,() => updateDay({...selected,cover:''}))));
            }
            const list = el('div','ann-list-container');
            const rows = [...model.importantDays].sort((a,b) =>
                Number(b.id === selected?.id) - Number(a.id === selected?.id) || a.date.localeCompare(b.date));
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
                const edit = button('编辑',() => editDay(item),'ann-edit-btn');
                const erase = button('删除',() => {
                    if (!confirm('确定删除这个重要日吗？')) return;
                    report(status,async () => {
                        await save({importantDays:model.importantDays.filter(entry => entry.id !== item.id)});
                        if (current()) importantDays();
                    });
                },'ann-delete-btn');
                row.append(name,number,edit,erase);
                list.append(row);
            }
            if (!rows.length) {
                const empty = el('div','ann-empty');
                empty.append(el('div','ann-empty-icon','💝'),el('p','','还没有纪念日\n去添加一个属于你们的日子吧~'));
                list.append(empty);
            }
            body.append(list,button('新增重要日',() => editDay(), 'modal-btn modal-btn-primary'),status);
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

        return {show,appearance,importantDays};
    }

    window.PartnerPhoneHome = {create,readAppearance,applyClockStyle};
})();

