(() => {
    const favorites = 'favorites';
    const wallpapers = 'wallpapers';
    const backgrounds = 'backgrounds';
    const standardAlbums = [[favorites,'个人收藏'],[wallpapers,'壁纸'],['couple','情侣相册'],[backgrounds,'背景']];
    const writes = new Map();
    const day = 86400000;
    const nextReview = now => now + (3 + Math.floor(Math.random() * 10)) * day;
    const keyFor = id => getStorageKey('partnerPhotoGallery:' + (id || 'primary'));
    const uid = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);

    function element(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text) node.textContent = text;
        return node;
    }

    function button(label, action, cls = '') {
        const node = element('button',cls,label);
        node.type = 'button';
        node.onclick = action;
        return node;
    }

    function picture(photo, lazy = true) {
        const img = element('img');
        img.src = photo.src;
        img.alt = '';
        img.decoding = 'async';
        if (lazy) img.loading = 'lazy';
        return img;
    }

    async function read(key) {
        const saved = await localforage.getItem(key);
        const photos = Array.isArray(saved?.photos) ? saved.photos : [];
        const albums = Array.isArray(saved?.albums) ? saved.albums : [];
        const defaults = standardAlbums.map(([id,name]) => albums.find(album => album.id === id) || {id,name,ids:[]});
        const allAlbums = [...defaults,...albums.filter(album => !defaults.some(item => item.id === album.id))];
        // Earlier versions put cropped home uploads in the wallpaper album without a source marker.
        const legacy = Array.isArray(saved?.userHomeWallpapers) ? [] : byAlbum({photos,albums:allAlbums},wallpapers)
            .filter(photo => photo.homeCrop && !allAlbums.some(album => album.id !== wallpapers && album.ids.includes(photo.id)));
        const migrated = new Set(legacy.map(photo => photo.id));
        const homeId = saved?.homeWallpaperId || null;
        const lockId = saved?.lockWallpaperId ?? homeId;
        return {
            photos:photos.filter(photo => !migrated.has(photo.id)),
            albums:allAlbums.map(album => album.id === wallpapers && migrated.size
                ? {...album,ids:album.ids.filter(id => !migrated.has(id))} : album),
            userHomeWallpapers:saved?.userHomeWallpapers || legacy,
            userHomeWallpaperId:saved?.userHomeWallpaperId || (migrated.has(homeId) ? homeId : null),
            homeWallpaperId:migrated.has(homeId) ? null : homeId,
            lockWallpaperId:migrated.has(lockId) ? null : lockId,
            phoneWallpaperAt:saved?.phoneWallpaperAt || 0, homeWallpaperDefault:Boolean(saved?.homeWallpaperDefault),
            backgroundId:saved?.backgroundId || null, backgroundAt:saved?.backgroundAt || 0
        };
    }

    function update(key, change) {
        const pending = writes.get(key) || Promise.resolve();
        const task = pending.catch(() => {}).then(async () => {
            const model = await read(key);
            if (change(model) !== false) await localforage.setItem(key,model);
            return model;
        });
        writes.set(key,task);
        const done = () => { if (writes.get(key) === task) writes.delete(key); };
        task.then(done,done);
        return task;
    }

    function byAlbum(model, id) {
        const album = model.albums.find(item => item.id === id);
        const byId = new Map(model.photos.map(photo => [photo.id,photo]));
        return (album?.ids || []).map(photoId => byId.get(photoId)).filter(Boolean);
    }

    function reviewFavorites(model, now = Date.now()) {
        const album = model.albums.find(item => item.id === favorites);
        let changed = false;
        for (const photo of model.photos) {
            if (album.ids.includes(photo.id) || photo.reviewAt > now) continue;
            const checks = photo.reviewAt > 0 ? 1 + Math.floor((now - photo.reviewAt) / (7 * day)) : 1;
            if (Math.random() < 1 - .95 ** checks) album.ids.push(photo.id);
            photo.reviewAt = nextReview(now);
            changed = true;
        }
        return changed;
    }

    async function wallpaperChoices(roleId) {
        return byAlbum(await read(keyFor(roleId)),wallpapers);
    }

    async function albumChoices(roleId,album) {
        const model = await read(keyFor(roleId));
        return album ? byAlbum(model,album) : model.photos;
    }

    async function addToAlbum(roleId,album,src,name) {
        return update(keyFor(roleId),data => {
            const target = data.albums.find(item => item.id === album);
            if (!target) return false;
            let photo = data.photos.find(item => item.src === src);
            if (!photo) {
                photo = {id:uid(),src,name,addedAt:Date.now(),reviewAt:0};
                data.photos.unshift(photo);
            }
            if (!target.ids.includes(photo.id)) target.ids.unshift(photo.id);
        });
    }

    function chooseImage(roleId,{title = '选择图片',album,clearLabel,hasImage = false,prepareLocal,
        opener = document.activeElement} = {}) {
        const dialog = element('dialog','partner-image-source');
        dialog.setAttribute('aria-label',title);
        const sources = element('section','partner-image-source-options');
        const actions = element('div','partner-image-source-actions');
        const secondary = element('div','partner-image-source-secondary');
        const gallery = element('section','partner-image-album');
        gallery.hidden = true;
        const images = element('div','partner-photo-grid');
        const status = element('p','hs-hint');
        status.setAttribute('role','status');
        const albumStatus = element('p','partner-image-album-status');
        albumStatus.setAttribute('role','status');
        const albumName = standardAlbums.find(([id]) => id === album)?.[1] || '图库';
        const heading = element('header','partner-image-album-header');
        const albumBack = button('‹',showSources,'partner-image-neutral');
        albumBack.setAttribute('aria-label','返回图片来源');
        heading.append(albumBack,element('h2','',albumName));
        gallery.append(heading,albumStatus,images);
        const input = element('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.hidden = true;
        let selected;
        let request = 0;
        const phone = opener?.closest('dialog.partner-phone') || document.querySelector('dialog.partner-phone[open]');
        const parent = phone || opener?.closest('dialog');
        if (phone) dialog.dataset.activityDialog = 'partner-phone';
        const choose = photo => { selected = photo; dialog.close(); };
        const local = button('从本机相册选择',() => input.click(),'partner-image-choice');
        input.onchange = async () => {
            const file = input.files[0];
            input.value = '';
            if (!file || !file.type.startsWith('image/') || file.type === 'image/svg+xml') return;
            try {
                const photo = prepareLocal ? await prepareLocal(file) : {src:await optimizeImage(file,1536,.85)};
                if (dialog.open) choose({...photo,name:file.name});
            } catch {
                status.textContent = '图片无法读取，请重试。';
            }
        };
        const browse = button('从他的手机选择',async () => {
            const ticket = ++request;
            sources.hidden = true;
            gallery.hidden = false;
            dialog.dataset.imageView = 'album';
            dialog.setAttribute('aria-label',albumName);
            dialog.scrollTop = 0;
            images.replaceChildren();
            albumStatus.textContent = '正在读取相册…';
            albumBack.focus();
            try {
                const photos = await albumChoices(roleId,album);
                if (!dialog.open || ticket !== request) return;
                albumStatus.textContent = photos.length ? '' : '他的「' + albumName + '」还没有照片。';
                images.replaceChildren(...photos.map((photo,index) => {
                    const item = button('',() => choose(photo));
                    item.setAttribute('aria-label',photo.name || '照片 ' + (index + 1));
                    item.append(picture(photo));
                    return item;
                }));
            } catch {
                if (dialog.open && ticket === request) albumStatus.textContent = '相册读取失败，请返回后重试。';
            }
        },'partner-image-choice');
        function showSources() {
            request++;
            gallery.hidden = true;
            sources.hidden = false;
            delete dialog.dataset.imageView;
            dialog.setAttribute('aria-label',title);
            browse.focus();
        }
        actions.append(local,browse);
        secondary.append(button('取消',() => dialog.close(),'partner-image-neutral'));
        if (clearLabel) {
            const clear = button(clearLabel,() => choose({src:'',removed:true}),'partner-image-neutral');
            clear.disabled = !hasImage;
            secondary.append(clear);
        }
        sources.append(element('h2','',title),actions,secondary,input,status);
        dialog.append(sources,gallery);
        dialog.addEventListener('cancel',event => {
            if (gallery.hidden) return;
            event.preventDefault();
            showSources();
        });
        return new Promise(resolve => {
            const closeWithParent = () => { if (dialog.open) dialog.close(); };
            parent?.addEventListener('close',closeWithParent,{once:true});
            dialog.addEventListener('close',() => {
                parent?.removeEventListener('close',closeWithParent);
                dialog.remove();
                if (opener?.isConnected && (!parent || parent.open)) opener.focus({preventScroll:true});
                resolve(selected);
            },{once:true});
            document.body.append(dialog);
            dialog.showModal();
        });
    }

    const nextPhoneWallpaper = now => now + (7 + Math.floor(Math.random() * 4)) * day;

    async function phoneWallpapers(roleId) {
        const now = Date.now();
        const key = keyFor(roleId);
        const model = await update(key,data => {
            const choices = byAlbum(data,wallpapers);
            if (!choices.length) return false;
            const pick = current => {
                const others = choices.filter(photo => photo.id !== current);
                return (others[Math.floor(Math.random() * others.length)] || choices[0]).id;
            };
            const fields = ['lockWallpaperId','homeWallpaperId'];
            const missing = fields.filter(field => !(field === 'homeWallpaperId' && data.homeWallpaperDefault)
                && !(field === 'homeWallpaperId' && data.userHomeWallpaperId)
                && !data.photos.some(photo => photo.id === data[field]));
            if (!missing.length) return false;
            for (const field of missing) data[field] = pick(null);
            data.phoneWallpaperAt = nextPhoneWallpaper(now);
        });
        const choices = model.photos;
        const locked = choices.find(photo => photo.id === model.lockWallpaperId);
        const manual = model.userHomeWallpapers.find(photo => photo.id === model.userHomeWallpaperId);
        const home = manual || (model.homeWallpaperDefault ? null : choices.find(photo => photo.id === model.homeWallpaperId));
        return {locked:locked?.src || '',home:home?.src || '',homeCrop:home?.homeCrop,nextAt:model.phoneWallpaperAt};
    }

    async function rotateDelegatedWallpapers(roleId,{locked,home}) {
        const key = keyFor(roleId);
        return update(key,data => {
            const preferred = byAlbum(data,wallpapers);
            const manual = data.userHomeWallpapers.find(photo => photo.id === data.userHomeWallpaperId);
            let changed = false;
            for (const [enabled,field] of [[locked,'lockWallpaperId'],[home,'homeWallpaperId']]) {
                if (!enabled) continue;
                const current = field === 'homeWallpaperId' && manual ? manual :
                    data.photos.find(photo => photo.id === data[field]);
                const choices = preferred.filter(photo => photo.src && photo.src !== current?.src);
                if (!choices.length) continue;
                data[field] = choices[Math.floor(Math.random() * choices.length)].id;
                if (field === 'homeWallpaperId') {
                    data.homeWallpaperDefault = false;
                    data.userHomeWallpaperId = null;
                }
                changed = true;
            }
            return changed;
        });
    }

    async function userPhoneWallpapers(roleId) {
        const model = await read(keyFor(roleId));
        return {photos:model.userHomeWallpapers,activeId:model.userHomeWallpaperId};
    }

    async function setPhoneHome(roleId,{id,source,name,crop,remove}) {
        return update(keyFor(roleId),data => {
            if (remove) {
                data.userHomeWallpapers = data.userHomeWallpapers.filter(photo => photo.id !== remove);
                if (data.userHomeWallpaperId === remove) data.userHomeWallpaperId = null;
                return;
            }
            if (source) {
                id = uid();
                data.userHomeWallpapers.unshift({id,src:source,name});
            }
            const photo = data.userHomeWallpapers.find(item => item.id === id);
            if (id && !photo) return false;
            if (crop && photo) photo.homeCrop = crop;
            data.userHomeWallpaperId = photo?.id || null;
            data.homeWallpaperDefault = !photo;
            if (data.phoneWallpaperAt <= Date.now()) data.phoneWallpaperAt = nextPhoneWallpaper(Date.now());
        });
    }

    const nextBackground = now => now + (7 + Math.floor(Math.random() * 4)) * day;

    async function momentBackground(roleId, source) {
        let accepted = !source;
        const now = window.GameQuiet?.phoneTime(roleId) ?? Date.now();
        const model = await update(keyFor(roleId),data => {
            const choices = byAlbum(data,backgrounds);
            if (!choices.length) return false;
            const current = choices.find(photo => photo.id === data.backgroundId);
            if (source) {
                const picked = choices.find(photo => photo.src === source);
                if (!picked) return false;
                data.backgroundId = picked.id;
                accepted = true;
            } else {
                if (current && data.backgroundAt > now) return false;
                const others = choices.filter(photo => photo !== current);
                data.backgroundId = (others[Math.floor(Math.random() * others.length)] || choices[0]).id;
            }
            data.backgroundAt = nextBackground(source ? Date.now() : now);
        });
        return accepted ? byAlbum(model,backgrounds).find(photo => photo.id === model.backgroundId)?.src || '' : '';
    }

    async function randomChatPhoto(roleId) {
        if (!roleId || Math.random() >= .04) return null;
        const model = await read(keyFor(roleId));
        const excluded = new Set(model.albums.filter(album => album.id === wallpapers || album.id === backgrounds)
            .flatMap(album => album.ids));
        const gallery = model.photos.filter(photo => !excluded.has(photo.id));
        return gallery[Math.floor(Math.random() * gallery.length)]?.src || null;
    }

    async function randomMomentPhoto(roleId) {
        const model = await update(keyFor(roleId),reviewFavorites);
        const excluded = new Set(model.albums.find(album => album.id === wallpapers).ids);
        const available = model.photos.filter(photo => !excluded.has(photo.id));
        return available[Math.floor(Math.random() * available.length)]?.src || null;
    }

    function open(container, person, desktop) {
        const key = keyFor(person.id);
        let root, model, activeAlbum = null, tab = 'library', mode = '';
        let selected = new Set();
        let busy = false;
        let message = '';
        const chooseFile = element('input');
        chooseFile.type = 'file';
        chooseFile.accept = 'image/*';
        chooseFile.multiple = true;
        chooseFile.hidden = true;
        chooseFile.onchange = async () => {
            const files = [...chooseFile.files].filter(file => file.type.startsWith('image/') && file.type !== 'image/svg+xml');
            chooseFile.value = '';
            if (!files.length || busy || !root.isConnected) return;
            await change(async () => {
                const photos = [];
                for (const file of files) {
                    try {
                        const src = await optimizeImage(file,1280,.82);
                        const test = new Image();
                        test.src = src;
                        await test.decode();
                        photos.push({id:uid(),src,name:file.name,addedAt:Date.now(),reviewAt:0});
                    } catch {}
                }
                if (!photos.length) throw new Error('No readable photos');
                const added = await update(key, data => {
                    data.photos.unshift(...photos);
                    if (window.GameQuiet?.phoneTime(person.id) === undefined) reviewFavorites(data);
                });
                return {data:added,text:photos.length === files.length ? '已添加照片' :
                    '已添加 ' + photos.length + ' 张，其余图片无法读取'};
            });
        };

        function frame(title, back, controls = [], showBack = true) {
            container.partnerPhoneBack = () => { if (!busy) back(); return true; };
            root = element('section','partner-photos');
            const header = element('header','partner-photos-header');
            const previous = button('‹',() => { if (!busy) back(); },'partner-photos-round partner-photos-back');
            previous.setAttribute('aria-label','返回');
            const heading = element('h2','',title);
            const actions = element('div','partner-photos-header-actions');
            actions.append(...controls);
            if (showBack) header.append(previous);
            header.append(heading,actions);
            root.append(header,chooseFile);
            container.replaceChildren(root);
            return root;
        }

        function resetSelection() {
            mode = '';
            selected.clear();
            render();
        }

        function back() {
            if (busy) return;
            if (mode) return resetSelection();
            if (activeAlbum) {
                activeAlbum = null;
                return render();
            }
            desktop();
        }

        async function change(action, after = render) {
            if (busy) return;
            busy = true;
            const view = root;
            view.inert = true;
            let completed = false;
            try {
                const result = await action();
                model = result.data || model;
                message = result.text || '';
                completed = true;
            } catch {
                message = '操作未完成，请重试';
            } finally {
                busy = false;
                view.inert = false;
            }
            if (view.isConnected && key === keyFor(person.id)) {
                if (completed) after();
                else {
                    let status = view.querySelector('[role="status"]');
                    if (!status) {
                        status = element('p','partner-photos-status');
                        status.setAttribute('role','status');
                        view.append(status);
                    }
                    status.textContent = message;
                }
            }
        }

        function applyChange(edit, text, after) {
            return change(async () => ({data:await update(key,edit),text}),after);
        }

        function createAlbum() {
            const layout = frame('新建相簿',render);
            const form = element('form','partner-photos-form');
            const name = element('input');
            name.required = true;
            name.maxLength = 32;
            name.placeholder = '相簿名称';
            name.setAttribute('aria-label','相簿名称');
            const submit = element('button','','创建');
            submit.type = 'submit';
            const status = element('p','partner-photos-status');
            status.setAttribute('role','status');
            form.append(name,submit,status);
            layout.append(form);
            form.onsubmit = event => {
                event.preventDefault();
                const title = name.value.trim();
                if (!title || model.albums.some(album => album.name === title)) {
                    status.textContent = '请输入尚未使用的相簿名称';
                    return;
                }
                applyChange(data => {
                    if (data.albums.some(album => album.name === title)) throw new Error('Duplicate album');
                    data.albums.push({ id:uid(),name:title,ids:[] });
                },'已创建相簿');
            };
            name.focus();
        }

        function addToAlbum(albumId) {
            const ids = [...selected];
            return applyChange(data => {
                const album = data.albums.find(item => item.id === albumId);
                const valid = new Set(data.photos.map(photo => photo.id));
                if (album) album.ids = [...new Set([...album.ids,...ids.filter(id => valid.has(id))])];
            },'已添加到相簿',resetSelection);
        }

        function albumPicker() {
            const layout = frame('添加到相簿',render);
            const choices = element('div','partner-photos-choices');
            for (const album of model.albums) choices.append(button(album.name,() => addToAlbum(album.id)));
            layout.append(choices);
        }

        function deleteSelection() {
            const ids = new Set(selected);
            if (!ids.size || !confirm('删除选中的 ' + ids.size + ' 张照片？')) return;
            applyChange(data => {
                data.photos = data.photos.filter(photo => !ids.has(photo.id));
                for (const album of data.albums) album.ids = album.ids.filter(id => !ids.has(id));
                if (ids.has(data.homeWallpaperId)) data.homeWallpaperId = null;
                if (ids.has(data.lockWallpaperId)) data.lockWallpaperId = null;
            },'已删除照片',resetSelection);
        }

        function removeSelection() {
            const ids = new Set(selected);
            applyChange(data => {
                const album = data.albums.find(item => item.id === activeAlbum);
                album.ids = album.ids.filter(id => !ids.has(id));
                if (album.id === wallpapers && ids.has(data.homeWallpaperId)) data.homeWallpaperId = null;
                if (album.id === wallpapers && ids.has(data.lockWallpaperId)) data.lockWallpaperId = null;
                if (album.id === favorites) {
                    for (const photo of data.photos) if (ids.has(photo.id)) photo.reviewAt = nextReview(Date.now());
                }
            },'已从相簿移除',resetSelection);
        }

        function preview(photo) {
            const layout = frame('照片',render);
            const source = picture(photo,false);
            source.className = 'partner-photo-preview';
            const actions = element('div','partner-photos-selection');
            const starred = model.albums.find(album => album.id === favorites).ids.includes(photo.id);
            actions.append(button(starred ? '取消收藏' : '收藏', () => applyChange(data => {
                const album = data.albums.find(item => item.id === favorites);
                const row = data.photos.find(item => item.id === photo.id);
                if (!row) return;
                if (starred) {
                    album.ids = album.ids.filter(id => id !== photo.id);
                    row.reviewAt = nextReview(Date.now());
                } else if (!album.ids.includes(photo.id)) album.ids.push(photo.id);
            },starred ? '已取消收藏' : '已收藏',() => preview(photo))));
            if (byAlbum(model,wallpapers).some(item => item.id === photo.id)) {
                actions.append(button('设为聊天壁纸', () => change(async () => {
                    if (!await window.PartnerWeChat.setWallpaper(person.id,photo.src)) throw new Error('Wallpaper unavailable');
                    return {text:'已设为聊天壁纸'};
                },() => preview(photo))));
                actions.append(button('设为手机壁纸', () => applyChange(data => {
                    if (byAlbum(data,wallpapers).some(item => item.id === photo.id)) {
                        data.homeWallpaperId = photo.id;
                        data.lockWallpaperId = photo.id;
                        data.homeWallpaperDefault = false;
                        data.userHomeWallpaperId = null;
                        data.phoneWallpaperAt = nextPhoneWallpaper(Date.now());
                    }
                },'已设为手机壁纸，下次打开手机时显示',() => preview(photo))));
            }
            const status = element('p','partner-photos-status',message);
            status.setAttribute('role','status');
            layout.append(source,actions,status);
        }

        function render() {
            if (busy) return;
            const album = model.albums.find(item => item.id === activeAlbum);
            const albumsView = tab === 'albums' && !album;
            const chooseMore = mode === 'add';
            const icons = [button('＋',() => {
                if (albumsView) return createAlbum();
                if (!album) return chooseFile.click();
                mode = 'add';
                selected.clear();
                render();
            },'partner-photos-round')];
            icons[0].setAttribute('aria-label',albumsView ? '新建相簿' : album ? '从图库添加照片' : '导入照片');
            if (!albumsView) {
                const select = button(mode ? '取消' : album ? '…' : '选择',() => {
                    if (mode) return resetSelection();
                    mode = 'select';
                    render();
                },'partner-photos-pick');
                if (album && !mode) select.setAttribute('aria-label','选择照片');
                icons.push(select);
            }
            const title = chooseMore ? '从图库选择' : album?.name || (albumsView ? '相簿' : '图库');
            const layout = frame(title,back,mode ? icons.slice(1) : icons,Boolean(album || mode));
            if (album && !mode) layout.querySelector('h2').classList.add('partner-photos-visually-hidden');
            layout.classList.add('partner-photos-browser');
            if (album && !chooseMore) layout.classList.add('partner-photos-album-page');
            const scroll = element('main','partner-photos-scroll');
            if (albumsView) {
                const grid = element('div','partner-photos-albums');
                for (const item of model.albums) {
                    const tile = button('',() => { activeAlbum = item.id; message = ''; render(); },'partner-photo-cover');
                    const cover = byAlbum(model,item.id)[0];
                    if (cover) tile.append(picture(cover));
                    tile.append(element('span','',item.name));
                    grid.append(tile);
                }
                scroll.append(grid);
            } else {
                const contents = album && !chooseMore ? byAlbum(model,album.id) : model.photos
                    .filter(photo => !chooseMore || !album.ids.includes(photo.id));
                if (album && !chooseMore) {
                    const hero = element('div','partner-photos-hero');
                    if (contents[0]) hero.append(picture(contents[0],false));
                    const caption = element('div','partner-photos-hero-caption');
                    caption.append(element('strong','',album.name),element('span','',contents.length + ' 张照片'));
                    hero.append(caption);
                    scroll.append(hero);
                }
                const grid = element('div','partner-photo-grid');
                for (const photo of contents) {
                    const tile = button('',() => {
                        if (!mode) return preview(photo);
                        if (selected.has(photo.id)) selected.delete(photo.id);
                        else selected.add(photo.id);
                        const previousScroll = scroll.scrollTop;
                        render();
                        root.querySelector('.partner-photos-scroll').scrollTop = previousScroll;
                    },'partner-photo-tile');
                    tile.setAttribute('aria-label',photo.name || '照片');
                    if (mode) tile.setAttribute('aria-pressed',String(selected.has(photo.id)));
                    tile.append(picture(photo));
                    grid.append(tile);
                }
                scroll.append(grid);
                if (!contents.length) scroll.append(element('p','partner-photos-status','暂无照片'));
            }
            layout.append(scroll);
            if (mode) {
                const bar = element('div','partner-photos-selection');
                bar.append(element('span','',selected.size + ' 张'));
                const actions = chooseMore ? [button('添加',() => addToAlbum(album.id))]
                    : [button('添加到相簿',albumPicker),album ? button('移出相簿',removeSelection) : button('删除',deleteSelection)];
                for (const action of actions) action.disabled = !selected.size;
                bar.append(...actions);
                layout.append(bar);
            } else if (!album) {
                const tabs = element('nav','partner-photos-tabs');
                tabs.setAttribute('aria-label','相册页面');
                for (const [id,label] of [['library','图库'],['albums','相簿']]) {
                    const control = button(label,() => { tab = id; message = ''; render(); });
                    control.setAttribute('aria-pressed',String(tab === id));
                    tabs.append(control);
                }
                layout.append(tabs);
            }
            if (message) {
                const status = element('p','partner-photos-status',message);
                status.setAttribute('role','status');
                layout.append(status);
            }
        }

        const loading = frame('图库',desktop,[],false);
        loading.append(element('p','partner-photos-status','正在读取照片…'));
        update(key,data => window.GameQuiet?.phoneTime(person.id) === undefined && reviewFavorites(data)).then(data => {
            if (!loading.isConnected || key !== keyFor(person.id)) return;
            model = data;
            render();
        }).catch(() => {
            if (loading.isConnected) loading.replaceChildren(button('读取失败，重试',() => open(container,person,desktop)));
        });
    }

    window.addEventListener('partner-phone-close',event => {
        if (event.detail) update(keyFor(event.detail),reviewFavorites).catch(console.warn);
    });
    window.PartnerPhotos = {open, wallpaperChoices, albumChoices, addToAlbum, chooseImage, phoneWallpapers, rotateDelegatedWallpapers, userPhoneWallpapers, setPhoneHome, randomMomentPhoto, randomChatPhoto, momentBackground,
        coupleChoices: async roleId => byAlbum(await read(keyFor(roleId)),'couple'),
        backgroundChoices: async roleId => byAlbum(await read(keyFor(roleId)),backgrounds),
        library: async roleId => (await read(keyFor(roleId))).photos};
})();
