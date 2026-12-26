(() => {
    const separatePaper = document.currentScript.dataset.paper === 'separate';
    const self = 'me';
    let queue = Promise.resolve();
    const dateKey = (date = new Date()) => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),
        String(date.getDate()).padStart(2,'0')].join('-');
    const random = (min,max) => min + Math.floor(Math.random() * (max-min+1));
    const pick = list => list[random(0,list.length-1)];
    const palette = ['#302928','#273d64','#773c48','#4c5b39','#6c5039','#5c4773'];
    const sheetFor = (data,stamp) => data.sheets?.[stamp] || stamp;
    const uniqueId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
    const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
    function decorationFits(items,kind) {
        const notes = items.filter(item => item.kind === 'note').length + Number(kind === 'note');
        const stickers = items.length + 1 - notes;
        return notes <= 2 && stickers <= (notes === 2 ? 0 : 3 - notes);
    }
    function blankDecoration(kind,index,settings = {}) {
        return {id:uniqueId(),kind,x:index % 2 ? 5 : 64,y:12+index*24,size:30,angle:0,...settings};
    }
    async function compressSticker(source) {
        const url = typeof source === 'string' ? source : URL.createObjectURL(source);
        try {
            const image = new Image();
            image.src = url;
            await image.decode();
            const ratio = Math.min(1,640 / Math.max(image.naturalWidth,image.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1,Math.round(image.naturalWidth*ratio));
            canvas.height = Math.max(1,Math.round(image.naturalHeight*ratio));
            const context = canvas.getContext('2d');
            context.drawImage(image,0,0,canvas.width,canvas.height);
            return {src:canvas.toDataURL('image/webp',.8),ratio:image.naturalWidth/image.naturalHeight};
        } finally {
            if (typeof source !== 'string') URL.revokeObjectURL(url);
        }
    }
    function write(work) {
        const task = queue.catch(() => {}).then(work);
        queue = task;
        return task;
    }
    function node(tag,cls,text) {
        const element = document.createElement(tag);
        if (cls) element.className = cls;
        if (text != null) element.textContent = text;
        return element;
    }
    function button(text,action,label,cls) {
        const control = node('button',cls,text);
        control.type = 'button';
        control.onclick = action;
        if (label) control.setAttribute('aria-label',label);
        return control;
    }
    function imageFor(owner,cover) {
        const prefix = owner === self ? 'user' : 'partner';
        const file = prefix + (cover ? '-diary-cover.png' : '-diary-pages.png');
        return new URL('image/' + file,document.baseURI).href;
    }
    function crossedRanges(entry) {
        if (!entry?.lines) return entry?.crossedRanges || [];
        let start = 0;
        return entry.lines.flatMap((line,index) => {
            const end = start + line.length;
            const range = entry.crossed?.includes(index) ? [[start,end]] : [];
            start = end + 2;
            return range;
        });
    }
    function adjustCrossedRanges(ranges,previous,next) {
        let start = 0;
        while (start < previous.length && start < next.length && previous[start] === next[start]) start++;
        let end = previous.length;
        let newEnd = next.length;
        while (end > start && newEnd > start && previous[end-1] === next[newEnd-1]) {
            end--;
            newEnd--;
        }
        const shift = newEnd - end;
        return ranges.flatMap(([left,right]) => right <= start ? [[left,right]] :
            left >= end ? [[left+shift,right+shift]] : []);
    }
    function swipe(element,onTurn) {
        let start, swipedAt = -Infinity;
        element.addEventListener('pointerdown',event => {
            if (event.pointerType !== 'mouse' && event.isPrimary && !event.target.closest('button,textarea,select,input')) {
                start = {id:event.pointerId,x:event.clientX,y:event.clientY};
            }
        });
        element.addEventListener('pointercancel',() => { start = null; });
        element.addEventListener('pointerup',event => {
            if (event.pointerId !== start?.id) return;
            const dx = event.clientX - start.x, dy = event.clientY - start.y;
            start = null;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                swipedAt = performance.now();
                onTurn(dx < 0 ? 1 : -1);
            }
        });
        element.addEventListener('click',event => {
            if (event.detail && performance.now() - swipedAt < 280) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        },true);
    }

    function open(container,person,exit) {
        const viewer = person?.id || self;
        const profiles = window.XavierConversations?.profiles() || [];
        const other = person || profiles.find(profile => profile.id === window.XavierConversations?.homeId?.()) || profiles[0];
        const me = {id:self,name:person?.userName || (typeof settings !== 'undefined' && settings.myName) || '我'};
        const order = person ? [person,me,...profiles] : [me,other,...profiles];
        const books = order.filter((item,index) => item && order.findIndex(profile => profile?.id === item.id) === index);
        const prefix = getStorageKey('diary:');
        const key = (id,part) => prefix + encodeURIComponent(id) + ':' + part;
        const read = (id,part) => localforage.getItem(key(id,part));
        const store = (id,part,data) => localforage.setItem(key(id,part),data);
        const meta = async id => (await read(id,'index')) || {dates:[],readers:[],visitDays:[]};
        const root = node('section','diary-app' + (separatePaper ? ' diary-separate-paper' : ''));
        const phone = container?.closest('dialog.partner-phone');
        const dialog = container ? null : node('dialog','diary-dialog');
        if (dialog) {
            dialog.setAttribute('aria-label','日记');
            dialog.append(root);
            document.body.append(dialog);
        } else container.replaceChildren(root);
        let bookAt = 0, screen = 'shelf', day, editor, edit = false, generation = 0, direction = 0;
        let dateReturn = 'shelf';
        let draftTimer, draft, reviewDay, nextVisitAt = Infinity, visited = new Set();
        let paperObserver;
        let leaf = 0, leafCount = 1;
        let seekDate = false, resumePosition;
        const active = () => root.isConnected && prefix === getStorageKey('diary:');
        const owner = () => books[bookAt].id;
        const bookName = () => books[bookAt].name + '的日记';
        const name = id => books.find(profile => profile.id === id)?.name || '已移除角色';
        const mayRead = data => viewer === self || owner() === viewer || data.readers.includes(viewer);
        const mayEdit = id => viewer === self || viewer === id;
        const decorations = async (id,sheet) => (await read(id,'sheet:'+sheet)) || [];
        const report = error => {
            console.warn('日记操作失败',error);
            const status = root.querySelector('.diary-status');
            if (status) status.textContent = '操作失败，请重试。';
        };
        function saveEntry(id,stamp,entry) {
            return write(async () => {
                const data = await meta(id);
                await store(id,'entry:'+stamp,entry);
                if (!data.dates.includes(stamp)) await store(id,'index',{...data,dates:[...data.dates,stamp].sort()});
            });
        }
        function flush() {
            clearTimeout(draftTimer);
            if (!draft) return;
            const {id,stamp,entry} = draft;
            draft = null;
            saveEntry(id,stamp,entry).catch(report);
        }
        function changeSheet(id,stamp,join) {
            flush();
            write(async () => {
                const data = await meta(id);
                const sheets = {...data.sheets};
                const current = sheetFor(data,stamp);
                const earlier = data.dates.filter(date => date < stamp).at(-1);
                if (join && !earlier) return;
                const target = join ? sheetFor(data,earlier) : uniqueId();
                if (target === current) return;
                const sharesCurrent = knownDates(data).some(date => date !== stamp && sheetFor(data,date) === current);
                if (!sharesCurrent) {
                    const items = await decorations(id,current);
                    if (items.length) {
                        const destination = await decorations(id,target);
                        const combined = [...destination];
                        for (const item of items) {
                            if (!decorationFits(combined,item.kind)) throw Error('上一页已经没有足够的贴纸位置');
                            combined.push(item);
                        }
                        await store(id,'sheet:'+target,combined);
                    }
                }
                sheets[stamp] = target;
                await store(id,'index',{...data,sheets});
                if (!sharesCurrent) await localforage.removeItem(key(id,'sheet:'+current));
            }).then(() => {
                if (!active() || owner() !== id || day !== stamp) return;
                leaf = 0;
                seekDate = true;
                direction = join ? -1 : 1;
                render();
            }).catch(error => {
                report(error);
                const status = root.querySelector('.diary-status');
                if (status && error.message === '上一页已经没有足够的贴纸位置') status.textContent = error.message;
            });
        }
        const knownDates = data => [...new Set([...data.dates,...Object.keys(data.sheets || {})])].sort();
        async function record(id,reader,stamp,at) {
            const data = await meta(id);
            if (reader === id || (reader !== self && !data.readers.includes(reader)) || !data.dates.includes(stamp)) return;
            const visitedOn = dateKey(new Date(at));
            const field = 'visits:'+visitedOn;
            const log = await read(id,field) || [];
            log.push({reader,stamp,at});
            await store(id,field,log);
            if (!data.visitDays.includes(visitedOn)) {
                await store(id,'index',{...data,visitDays:[...data.visitDays,visitedOn].sort()});
            }
        }
        function review() {
            const today = dateKey();
            if (reviewDay === today && nextVisitAt > Date.now()) return queue;
            reviewDay = today;
            nextVisitAt = Infinity;
            return write(async () => {
                for (const role of books.filter(item => item.id !== self)) await reviewWriting(role.id,today);
                for (const book of books) {
                    let data = await meta(book.id);
                    let plan = data.visitPlan;
                    const now = Date.now();
                    if (plan?.day !== today) {
                        const eligible = data.readers.filter(reader => reader !== self && reader !== book.id &&
                            books.some(item => item.id === reader));
                        const start = new Date().setHours(8,0,0,0);
                        const end = new Date().setHours(23,59,59,999);
                        plan = {day:today,pending:eligible.flatMap(reader =>
                            Array.from({length:random(0,5)},() => ({reader,at:random(start,end)})))};
                    }
                    const pending = [];
                    for (const visit of plan.pending) {
                        if (visit.at > now) {
                            nextVisitAt = Math.min(nextVisitAt,visit.at);
                            pending.push(visit);
                        } else if (data.dates.length) {
                            await record(book.id,visit.reader,pick(data.dates),visit.at);
                        }
                    }
                    if (plan !== data.visitPlan || pending.length !== plan.pending.length) {
                        data = await meta(book.id);
                        await store(book.id,'index',{...data,visitPlan:{day:today,pending}});
                    }
                }
            }).catch(error => { reviewDay = null; report(error); });
        }
        async function reviewWriting(id,today) {
            const data = await meta(id);
            let plan = data.writingPlan;
            const now = Date.now();
            if (plan?.day !== today && plan?.at && plan.at <= now && data.writtenDay !== plan.day) {
                await generateEntry(id,plan.day,data);
                data.writtenDay = plan.day;
            }
            if (plan?.day !== today) {
                const start = new Date().setHours(12,0,0,0);
                const end = new Date().setHours(22,0,0,0);
                plan = {day:today,at:Math.random() < .85 ? random(start,end) : null};
            }
            if (data.writtenDay === today && plan === data.writingPlan) return;
            if (data.writtenDay !== today && (!plan.at || plan.at <= now)) {
                if (plan.at) await generateEntry(id,today,data);
                data.writtenDay = today;
            } else if (data.writtenDay !== today) nextVisitAt = Math.min(nextVisitAt,plan.at);
            if (plan !== data.writingPlan || data.writtenDay === today) {
                await store(id,'index',{...data,writingPlan:plan});
            }
        }
        async function generateEntry(id,stamp,data) {
            if (typeof getLetterReplyPool !== 'function') return;
            const existing = await read(id,'entry:'+stamp);
            if (existing?.text?.trim() || existing?.lines?.length) return;
            const cards = getLetterReplyPool();
            if (!cards.length) return;
            const lines = Array.from({length:random(5,20)},() => pick(cards));
            const crossed = Math.random() < .1 ? [random(0,lines.length-1)] : [];
            if (crossed.length && Math.random() < .2) crossed.push((crossed[0]+random(1,lines.length-1)) % lines.length);
            if (!data.sheets?.[stamp]) {
                const earlier = data.dates.filter(date => date < stamp).at(-1);
                if (earlier && Math.random() < .45) {
                    const sheet = sheetFor(data,earlier);
                    const stamps = data.dates.filter(date => sheetFor(data,date) === sheet);
                    const previous = await read(id,'entry:'+earlier);
                    const ink = previous?.text ?? previous?.lines?.join('  ') ?? '';
                    if (stamps.length === 1 && ink.length + lines.join('  ').length < 220) {
                        data.sheets = {...data.sheets,[stamp]:sheet};
                    }
                }
            }
            await store(id,'entry:'+stamp,{lines,crossed});
            if (!data.dates.includes(stamp)) data.dates = [...data.dates,stamp].sort();
            const sheet = sheetFor(data,stamp);
            const items = await decorations(id,sheet);
            const kind = Math.random() < .5 ? 'note' : 'sticker';
            if (Math.random() >= .18 || !decorationFits(items,kind)) return;
            try {
                if (kind === 'note') {
                    items.push(blankDecoration('note',items.length,{
                        text:Array.from({length:random(5,7)},() => pick(cards)).join('  '),
                        color:pick(palette),angle:random(-12,12)
                    }));
                } else {
                    const photos = await window.PartnerPhotos.library(id);
                    if (!photos.length) return;
                    const sticker = await compressSticker(pick(photos).src);
                    const item = blankDecoration('sticker',items.length,{ratio:sticker.ratio,angle:random(-12,12)});
                    await store(id,'sticker:'+item.id,sticker.src);
                    items.push(item);
                }
                await store(id,'sheet:'+sheet,items);
            } catch (error) { console.warn('日记贴饰暂未生成',error); }
        }
        function dispose() {
            flush();
            paperObserver?.disconnect();
            clearInterval(timer);
            window.removeEventListener('pagehide',flush);
            phone?.removeEventListener('close',dispose);
        }
        function back() {
            flush();
            if (screen === 'shelf') {
                dispose();
                if (dialog?.open) dialog.close();
                else exit?.();
            } else {
                screen = screen === 'backfill' ? dateReturn : 'shelf';
                edit = false;
                render();
            }
            return true;
        }
        if (container) container.partnerPhoneBack = back;
        phone?.addEventListener('close',dispose,{once:true});
        window.addEventListener('pagehide',flush);
        dialog?.addEventListener('close',() => { dispose(); dialog.remove(); },{once:true});
        dialog?.addEventListener('cancel',event => { event.preventDefault(); back(); });
        swipe(root,step => {
            if (screen === 'shelf') turnBook(step);
            else if (screen === 'book') turnPage(step);
        });
        function turnBook(step) {
            if (bookAt+step < 0 || bookAt+step >= books.length) return;
            bookAt += step;
            visited = new Set();
            direction = step;
            render();
        }
        let dates = [], pages = [];
        function turnPage(step) {
            if (leaf + step >= 0 && leaf + step < leafCount) {
                flush();
                leaf += step;
                direction = step;
                edit = false;
                render();
                return;
            }
            const target = pages[pages.findIndex(page => page.includes(day))+step]?.[0];
            if (!target) return;
            flush();
            day = target;
            leaf = step < 0 ? Infinity : 0;
            direction = step;
            edit = false;
            render();
        }
        async function render() {
            const ticket = ++generation;
            const id = owner();
            try {
                await queue.catch(() => {});
                const data = await meta(id);
                if (ticket !== generation || !active()) return;
                const header = node('header','diary-header');
                const body = node('main','diary-body');
                const status = node('p','diary-status');
                status.setAttribute('role','status');
                const titles = {logs:'浏览记录',readers:'选择人选',backfill:'补记日记'};
                header.append(button('‹',back,'返回'),node('h2','',titles[screen] || '日记'));
                if ((screen === 'shelf' && id === viewer) || (screen === 'book' && mayEdit(id))) {
                    const menu = node('details','diary-menu');
                    const toggle = node('summary','','⋮');
                    toggle.setAttribute('aria-label','日记选项');
                    const items = node('div');
                    if (screen === 'shelf') {
                        for (const [label,view] of [['查看浏览记录','logs'],['选择人选','readers']]) {
                            items.append(button(label,() => { screen = view; render(); }));
                        }
                    }
                    items.append(button('补记日记',() => {
                        flush();
                        dateReturn = screen;
                        screen = 'backfill';
                        edit = false;
                        render();
                    }));
                    if (screen === 'book' && data.dates.includes(day)) {
                        items.append(button('删除这篇',() => removeEntry(id,day)));
                    }
                    menu.append(toggle,items);
                    header.append(menu);
                }
                if (screen === 'shelf') renderShelf(body,data);
                if (screen === 'readers') renderReaders(body,data,id);
                if (screen === 'logs') renderLogs(body,data,id);
                if (screen === 'backfill') renderBackfill(body);
                paperObserver?.disconnect();
                let preparePaper;
                const oldPaper = direction && root.querySelector('.diary-paper');
                const turn = direction;
                if (screen === 'book') {
                    if (!mayRead(data)) { screen = 'shelf'; return render(); }
                    const sheet = sheetFor(data,day);
                    dates = [...new Set([...(mayEdit(id) ? knownDates(data) : data.dates),day,
                        ...(mayEdit(id) ? [dateKey()] : [])])].sort();
                    const groups = new Map();
                    for (const date of dates) {
                        const key = sheetFor(data,date);
                        if (!groups.has(key)) groups.set(key,[]);
                        groups.get(key).push(date);
                    }
                    pages = [...groups.values()];
                    const stamps = groups.get(sheet);
                    const [entries,items] = await Promise.all([
                        Promise.all(stamps.map(date => read(id,'entry:'+date))),decorations(id,sheet)
                    ]);
                    const images = new Map(await Promise.all(items.filter(item => item.kind === 'sticker')
                        .map(async item => [item.id,await read(id,'sticker:'+item.id)])));
                    if (ticket !== generation || !active()) return;
                    preparePaper = renderPaper(body,data,stamps,entries,id,sheet,items,images);
                }
                root.replaceChildren(header,body,status);
                if (preparePaper) {
                    preparePaper();
                    if (oldPaper && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                        const flap = oldPaper.cloneNode(true);
                        flap.querySelectorAll('.diary-page-flap,.diary-pagination-probe').forEach(item => item.remove());
                        flap.classList.add('diary-page-flap');
                        flap.dataset.flip = turn < 0 ? 'back' : 'forward';
                        flap.inert = true;
                        flap.setAttribute('aria-hidden','true');
                        root.querySelector('.diary-paper').append(flap);
                        flap.addEventListener('animationend',event => {
                            if (event.target === flap) flap.remove();
                        });
                    }
                }
            } catch (error) { report(error); }
        }
        function renderShelf(body,data) {
            body.classList.add('diary-shelf');
            const spread = node('div','diary-cover-row');
            const cover = node('img','diary-cover');
            cover.src = imageFor(owner(),true);
            cover.alt = bookName() + '封面';
            if (direction) cover.dataset.turn = direction < 0 ? 'back' : 'forward';
            direction = 0;
            const previous = button('‹',() => turnBook(-1),'上一本');
            const next = button('›',() => turnBook(1),'下一本');
            previous.disabled = bookAt === 0;
            next.disabled = bookAt === books.length-1;
            spread.append(previous,cover,next);
            const direct = owner() === viewer || viewer === self;
            const openBook = button(direct ? '打开本子' : '偷看',async () => {
                if (!mayRead(data) || (!mayEdit(owner()) && !data.dates.length)) return;
                day = owner() === viewer ? dateKey() : data.dates.at(-1) || dateKey();
                leaf = 0;
                seekDate = true;
                screen = 'book';
                edit = false;
                await render();
                if (!cover.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
                const paper = root.querySelector('.diary-paper');
                if (!paper) return;
                const flap = cover.cloneNode();
                flap.className = 'diary-cover-flap';
                flap.alt = '';
                paper.append(flap);
                flap.animate([{transform:'rotateY(0)'},{transform:'rotateY(-150deg)',opacity:0}],
                    {duration:540,easing:'cubic-bezier(.22,.7,.3,1)'}).finished.then(() => flap.remove(),() => flap.remove());
            },null,'diary-primary');
            openBook.disabled = !mayRead(data) || (!mayEdit(owner()) && !data.dates.length);
            if (direct && !openBook.disabled) {
                cover.classList.add('diary-cover-openable');
                cover.onclick = () => openBook.click();
            }
            body.append(spread,node('h3','',bookName()),openBook);
            if (openBook.disabled) body.append(node('p','diary-note',mayRead(data) ? '这本日记还没写过。' : '这本日记还没选你。'));
        }
        function focusEnd(field) {
            field.focus({preventScroll:true});
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(field);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
        }
        function renderPaper(body,data,stamps,entries,id,sheet,items,images) {
            const writable = mayEdit(id);
            const stamp = day;
            const paper = node('article','diary-paper');
            paper.dataset.writer = id === self ? 'user' : 'partner';
            paper.style.setProperty('--diary-paper','url(' + JSON.stringify(imageFor(id,false)) + ')');
            direction = 0;
            const content = node('div','diary-paper-content');
            const spacer = node('span','diary-paper-spacer');
            spacer.setAttribute('aria-hidden','true');
            content.append(spacer);
            let jump, updateTools = () => {};
            let startCurrentWriting;
            const sources = stamps.flatMap((date,index) => {
                const entry = entries[index];
                if (!entry && date !== stamp) return [];
                return [{date,entry,text:entry?.text ?? entry?.lines?.join('  ') ?? '',ranges:crossedRanges(entry)}];
            });
            const blocks = node('div','diary-leaf-text');
            content.append(blocks);
            function makeBlock(part,measure = false) {
                const {source,start,end} = part;
                const {date,entry} = source;
                const section = node('section','diary-date-block');
                const title = node('time','',date.replaceAll('-','.'));
                title.dateTime = date;
                const text = source.text.slice(start,end);
                const written = node('div','diary-writing');
                if (measure) written.textContent = text || (writable ? '在本子上写点什么…' : '');
                else {
                    let offset = start;
                    for (const [left,right] of source.ranges) {
                        const from = Math.max(start,left), to = Math.min(end,right);
                        if (to <= from) continue;
                        written.append(source.text.slice(offset,from),node('s','',source.text.slice(from,to)));
                        offset = to;
                    }
                    written.append(text ? source.text.slice(offset,end) : writable ? '在本子上写点什么…' : '');
                }
                section.append(title,written);
                if (measure) return section;
                function startWriting(focus) {
                    if (editor?.isConnected && editor !== written) editor.contentEditable = 'false';
                    day = date;
                    jump.value = date;
                    updateTools();
                    edit = true;
                    editor = written;
                    editor.classList.add('diary-editor');
                    editor.contentEditable = 'plaintext-only';
                    editor.setAttribute('role','textbox');
                    editor.setAttribute('aria-label','日记正文');
                    editor.setAttribute('aria-multiline','true');
                    editor.textContent = text;
                    const prefix = source.text.slice(0,start);
                    const suffix = source.text.slice(end);
                    const reflowIfNeeded = () => {
                        if (!written.isConnected) return;
                        if (blocks.lastElementChild?.getBoundingClientRect().bottom <= content.getBoundingClientRect().bottom + 1) return;
                        resumePosition = {date,offset:start+written.innerText.length};
                        flush();
                        render();
                    };
                    editor.oninput = event => {
                        const nextText = prefix + written.innerText + suffix;
                        source.ranges = adjustCrossedRanges(source.ranges,source.text,nextText);
                        source.text = nextText;
                        draft = {id,stamp:date,entry:{text:nextText,crossedRanges:source.ranges}};
                        clearTimeout(draftTimer);
                        draftTimer = setTimeout(flush,250);
                        if (!event.isComposing) reflowIfNeeded();
                    };
                    editor.oncompositionend = () => requestAnimationFrame(reflowIfNeeded);
                    editor.onblur = () => {
                        flush();
                        if (written.isConnected && editor === written) edit = false;
                    };
                    written.onclick = null;
                    written.onkeydown = null;
                    if (focus) focusEnd(editor);
                }
                if (writable) {
                    section.dataset.editable = '';
                    if (date === day) startCurrentWriting = () => {
                        if (written.isContentEditable) focusEnd(written);
                        else startWriting(true);
                    };
                    if (edit && date === day) startWriting(false);
                    else {
                        written.tabIndex = 0;
                        written.setAttribute('role','button');
                        written.setAttribute('aria-label','在这页续写');
                        section.onclick = () => {
                            if (!written.isContentEditable) startWriting(true);
                        };
                        written.onkeydown = event => {
                            if (event.key !== 'Enter' && event.key !== ' ') return;
                            event.preventDefault();
                            startWriting(true);
                        };
                    }
                }
                if (id !== viewer && entry && !visited.has(date)) {
                    visited.add(date);
                    write(() => record(id,viewer,date,Date.now())).catch(report);
                }
                return section;
            }
            if (writable) {
                paper.onclick = event => {
                    if (event.target === paper || event.target === content || event.target === spacer) startCurrentWriting?.();
                };
            }
            paper.append(content);
            const nav = node('div','diary-paper-nav');
            const previous = button('‹',() => turnPage(-1),'上一页');
            const next = button('›',() => turnPage(1),'下一页');
            const activePage = pages.findIndex(page => page.includes(stamp));
            const pageNumber = node('span','diary-leaf-number');
            pageNumber.setAttribute('aria-live','polite');
            jump = node('select');
            jump.setAttribute('aria-label','跳到日期');
            jump.append(...dates.map(date => new Option(date,date,false,date === stamp)));
            jump.onchange = () => {
                flush();
                const target = jump.value;
                direction = sheetFor(data,target) === sheet ? 0 : dates.indexOf(target) < dates.indexOf(day) ? -1 : 1;
                day = target;
                leaf = 0;
                seekDate = true;
                edit = false;
                render();
            };
            nav.append(previous,jump,next,pageNumber);
            body.append(paper,nav);
            const panel = node('div','diary-decoration-panel');
            panel.hidden = true;
            let noteButton, stickerButton, placementMessage;
            if (writable) {
                const tools = node('div','diary-paper-tools');
                const message = node('p','diary-note');
                placementMessage = message;
                message.setAttribute('role','status');
                const join = button('同页续写',() => changeSheet(id,day,true));
                const split = button('另起一页',() => changeSheet(id,day,false));
                updateTools = () => {
                    const earlier = data.dates.filter(date => date < day).at(-1);
                    join.disabled = !earlier || sheetFor(data,earlier) === sheet;
                    split.disabled = stamps.length < 2;
                };
                updateTools();
                function add(kind) {
                    flush();
                    if (!decorationFits(items,kind)) {
                        message.textContent = '这一页可以贴 3 张贴纸、1 张便签和 2 张贴纸，或 2 张便签。';
                        return;
                    }
                    edit = false;
                    if (kind === 'note') {
                        openDecoration(blankDecoration('note',items.length,{text:'',color:palette[0]}),null,true);
                        return;
                    }
                    const albumOwner = viewer === self ? (id === self ? other?.id : id) : viewer;
                    window.PartnerPhotos.chooseImage(albumOwner,{title:'选择日记贴纸',prepareLocal:compressSticker})
                        .then(async photo => {
                            if (!photo || !active() || !paper.isConnected) return;
                            const sticker = photo.ratio ? photo : await compressSticker(photo.src);
                            if (!paper.isConnected) return;
                            const item = blankDecoration(kind,items.length,{ratio:sticker.ratio});
                            openDecoration(item,sticker.src,true);
                        }).catch(report);
                }
                noteButton = button('贴便签',() => add('note'));
                stickerButton = button('选贴纸',() => add('sticker'));
                tools.append(join,split,noteButton,stickerButton);
                body.append(tools,message,panel);
            }

            const handles = new Map();
            function paintItem(item,element,width,height) {
                const w = width * item.size / 100;
                const h = item.kind === 'note' ? w : w / item.ratio;
                const radians = item.angle * Math.PI / 180;
                const clipW = Math.min(width,Math.abs(w*Math.cos(radians))+Math.abs(h*Math.sin(radians)));
                const clipH = Math.min(height,Math.abs(w*Math.sin(radians))+Math.abs(h*Math.cos(radians)));
                const cx = clamp(width*item.x/100+w/2,clipW/2,width-clipW/2);
                const cy = clamp(height*item.y/100+h/2,clipH/2,height-clipH/2);
                Object.assign(element.style,{left:cx-w/2+'px',top:cy-h/2+'px',width:w+'px',height:h+'px',
                    transform:'rotate('+item.angle+'deg)'});
                return {left:cx-clipW/2,right:cx+clipW/2,top:clamp(cy-clipH/2-6,0,height),
                    bottom:clamp(cy+clipH/2+6,0,height)};
            }
            function layoutDecorations() {
                const width = content.clientWidth, height = content.clientHeight;
                if (!width || !height) return;
                const boxes = [...handles.values()].map(({item,element}) => paintItem(item,element,width,height));
                if (!boxes.length) { spacer.hidden = true; return; }
                spacer.hidden = false;
                const fromLeft = boxes.reduce((sum,b) => sum+b.right,0) <= boxes.reduce((sum,b) => sum+width-b.left,0);
                const edge = fromLeft ? 'left' : 'right';
                const limits = [0,...new Set(boxes.flatMap(box => [box.top,box.bottom])),height].sort((a,b) => a-b);
                const points = [];
                let max = 1;
                for (let index = 1; index < limits.length; index++) {
                    const top = limits[index-1], bottom = limits[index];
                    if (top === bottom) continue;
                    const extent = Math.min(width,Math.max(0,...boxes.filter(box => box.top < bottom && box.bottom > top)
                        .map(box => (fromLeft ? box.right : width-box.left)+7)));
                    max = Math.max(max,extent);
                    points.push([extent,top],[extent,bottom]);
                }
                const far = points.map(([extent,y]) => (fromLeft ? extent : max-extent)+'px '+y+'px');
                const origin = fromLeft ? 0 : max;
                Object.assign(spacer.style,{cssFloat:edge,width:max+'px',height:height+'px',
                    shapeOutside:'polygon('+origin+'px 0px,'+far.join(',')+','+origin+'px '+height+'px)'});
            }
            function paintDecoration(item,source,preview = false) {
                const marker = writable && !preview ? button('',null,item.kind === 'note' ? '调整便签' : '调整贴纸',
                    'diary-decoration') : node('div','diary-decoration');
                marker.dataset.kind = item.kind;
                if (item.kind === 'note') {
                    marker.append(node('span','diary-note-copy',item.text));
                    marker.style.color = item.color;
                } else if (source) {
                    const image = node('img');
                    image.src = source;
                    image.alt = '';
                    image.draggable = false;
                    marker.append(image);
                }
                content.append(marker);
                handles.set(item.id,{item,element:marker});
                if (!writable || preview) return;
                marker.onclick = () => openDecoration(item,source,false);
                let drag;
                marker.onpointerdown = event => {
                    if (!event.isPrimary || event.button !== 0) return;
                    marker.setPointerCapture(event.pointerId);
                    drag = {x:event.clientX,y:event.clientY,item:{...item},moved:false};
                };
                marker.onpointermove = event => {
                    if (!drag) return;
                    const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
                    if (!drag.moved && Math.hypot(dx,dy) < 5) return;
                    drag.moved = true;
                    item.x = clamp(drag.item.x+dx/content.clientWidth*100,0,100);
                    item.y = clamp(drag.item.y+dy/content.clientHeight*100,0,100);
                    layoutDecorations();
                };
                marker.onpointerup = () => {
                    const moved = drag?.moved;
                    drag = null;
                    if (!moved) return;
                    marker.onclick = event => event.preventDefault();
                    commitDecorations(items).catch(report);
                };
                marker.onpointercancel = () => {
                    if (drag?.moved) Object.assign(item,drag.item);
                    drag = null;
                    layoutDecorations();
                };
            }
            async function commitDecorations(next,created,source) {
                flush();
                await write(async () => {
                    if (created && source) await store(id,'sticker:'+created.id,source);
                    await store(id,'sheet:'+sheet,next);
                    const latest = await meta(id);
                    if (!latest.dates.includes(stamp)) {
                        await store(id,'index',{...latest,dates:[...latest.dates,stamp].sort()});
                    }
                    const removed = items.filter(item => item.kind === 'sticker' && !next.some(other => other.id === item.id));
                    for (const item of removed) await localforage.removeItem(key(id,'sticker:'+item.id));
                });
                if (active() && paper.isConnected) render();
            }
            function openDecoration(original,source,isNew) {
                if (panel.childElementCount) return;
                const item = {...original};
                if (isNew) paintDecoration(item,source,true);
                const current = handles.get(item.id);
                const element = current.element;
                current.item = item;
                panel.hidden = false;
                const caption = node('h3','',item.kind === 'note' ? '便签设置' : '贴纸设置');
                panel.append(caption);
                if (item.kind === 'note') {
                    const text = node('textarea');
                    text.value = item.text;
                    text.setAttribute('aria-label','便签内容');
                    text.placeholder = '写在便签上…';
                    const color = node('input');
                    color.type = 'color';
                    color.value = item.color;
                    color.setAttribute('aria-label','便签字色');
                    text.oninput = () => {
                        item.text = text.value;
                        element.querySelector('.diary-note-copy').textContent = item.text;
                    };
                    color.oninput = () => { item.color = color.value; element.style.color = item.color; };
                    panel.append(text,color);
                }
                for (const [field,label,min,max] of [['size','大小',12,56],['angle','旋转',-180,180],
                    ['x','横向位置',0,100],['y','纵向位置',0,100]]) {
                    const row = node('label','',label);
                    const range = node('input');
                    Object.assign(range,{type:'range',min,max,value:Math.round(item[field])});
                    range.oninput = () => { item[field] = Number(range.value); layoutDecorations(); };
                    row.append(range);
                    panel.append(row);
                }
                panel.append(button('保存',() => {
                    const next = isNew ? [...items,item] : items.map(value => value.id === item.id ? item : value);
                    commitDecorations(next,isNew ? item : null,source).catch(report);
                }),button('取消',render));
                if (!isNew) panel.append(button('移除',() => commitDecorations(items.filter(value => value.id !== item.id)).catch(report)));
                layoutDecorations();
                panel.scrollIntoView({block:'nearest'});
            }
            items.forEach(item => paintDecoration(item,images.get(item.id)));
            function paginate() {
                const bounds = content.getBoundingClientRect();
                if (!bounds.width || !bounds.height) return;
                let measured = [];
                const probe = node('div','diary-pagination-probe');
                probe.setAttribute('aria-hidden','true');
                content.append(probe);
                // Measure in a separate layer using the actual font, paper margins and first-page sticker exclusions.
                layoutDecorations();
                const flow = spacer.cloneNode();
                probe.append(flow);
                const room = part => {
                    const block = makeBlock(part,true);
                    probe.append(block);
                    const fits = block.getBoundingClientRect().bottom <= probe.getBoundingClientRect().bottom + .5;
                    block.remove();
                    return fits;
                };
                const leaves = [];
                function seal() {
                    leaves.push(measured);
                    measured = [];
                    probe.replaceChildren();
                }
                for (const source of sources) {
                    const length = source.text.length;
                    let start = 0;
                    do {
                        const remainder = {source,start,end:length};
                        if (room(remainder)) {
                            measured.push(remainder);
                            probe.append(makeBlock(remainder,true));
                            break;
                        }
                        let low = start, high = length;
                        while (low + 1 < high) {
                            const mid = (low + high) >>> 1;
                            if (room({source,start,end:mid})) low = mid;
                            else high = mid;
                        }
                        if (low === start && (measured.length || (!leaves.length && !flow.hidden))) {
                            seal();
                            continue;
                        }
                        let end = Math.max(start + 1,low);
                        if (end < length && /[\uDC00-\uDFFF]/.test(source.text[end])) {
                            end = end-1 > start ? end-1 : Math.min(length,end+1);
                        }
                        measured.push({source,start,end});
                        start = end;
                        seal();
                    } while (start < length);
                }
                if (measured.length || !leaves.length) seal();
                probe.remove();
                leafCount = leaves.length;
                if (resumePosition || seekDate) {
                    const target = resumePosition || {date:day,offset:0};
                    const index = leaves.findIndex(page => page.some(({source,start,end}) => source.date === target.date &&
                        target.offset >= start && (target.offset < end || (end === source.text.length && target.offset === end))));
                    if (index !== -1) leaf = index;
                    resumePosition = null;
                    seekDate = false;
                }
                leaf = clamp(leaf,0,leafCount-1);
                if (leaves[leaf].length && !leaves[leaf].some(part => part.source.date === day)) {
                    day = leaves[leaf][0].source.date;
                    jump.value = day;
                    updateTools();
                }
                for (const {element} of handles.values()) element.hidden = leaf !== 0;
                if (leaf) spacer.hidden = true;
                else layoutDecorations();
                startCurrentWriting = undefined;
                blocks.replaceChildren(...leaves[leaf].map(part => makeBlock(part)));
                previous.disabled = !leaf && activePage === 0;
                next.disabled = leaf === leafCount-1 && activePage === pages.length-1;
                pageNumber.textContent = leafCount > 1 ? (leaf + 1) + ' / ' + leafCount : '';
                if (noteButton) {
                    noteButton.disabled = stickerButton.disabled = Boolean(leaf);
                    placementMessage.textContent = leaf ? '贴饰在第一页调整。' : '';
                }
                if (edit && editor?.isConnected) focusEnd(editor);
            }
            return () => {
                paginate();
                let width = content.clientWidth, height = content.clientHeight;
                paperObserver = new ResizeObserver(() => {
                    if (width === content.clientWidth && height === content.clientHeight) return;
                    width = content.clientWidth;
                    height = content.clientHeight;
                    if (!edit) paginate();
                });
                paperObserver.observe(content);
                if (document.fonts?.status === 'loading') document.fonts.ready.then(() => {
                    if (content.isConnected && !edit) paginate();
                });
            };
        }
        async function removeEntry(id,stamp) {
            if (!mayEdit(id) || !confirm('删除 ' + stamp + ' 的日记？')) return;
            flush();
            try {
                await write(async () => {
                    const current = await meta(id);
                    const sheet = sheetFor(current,stamp);
                    const keepSheet = knownDates(current).some(date => date !== stamp && sheetFor(current,date) === sheet);
                    const sheets = {...current.sheets};
                    delete sheets[stamp];
                    await localforage.removeItem(key(id,'entry:'+stamp));
                    await store(id,'index',{...current,sheets,dates:current.dates.filter(date => date !== stamp)});
                    if (!keepSheet) {
                        const items = await decorations(id,sheet);
                        await localforage.removeItem(key(id,'sheet:'+sheet));
                        for (const item of items) {
                            if (item.kind === 'sticker') await localforage.removeItem(key(id,'sticker:'+item.id));
                        }
                    }
                });
                day = (await meta(id)).dates.at(-1) || dateKey();
                leaf = 0;
                seekDate = true;
                edit = false;
                render();
            } catch (error) { report(error); }
        }
        function renderBackfill(body) {
            body.classList.add('diary-settings');
            const form = node('form','diary-backfill');
            const label = node('label','','日记日期');
            const input = node('input');
            input.type = 'date';
            input.required = true;
            input.max = dateKey();
            const yesterday = new Date();
            yesterday.setDate(yesterday.getDate()-1);
            input.value = dateKey(yesterday);
            label.append(input);
            const submit = node('button','diary-primary','打开这一页');
            submit.type = 'submit';
            form.append(label,submit);
            form.onsubmit = event => {
                event.preventDefault();
                if (!mayEdit(owner()) || !input.validity.valid || !input.value) return;
                day = input.value;
                screen = 'book';
                leaf = 0;
                seekDate = true;
                direction = -1;
                edit = true;
                render();
            };
            body.append(form);
        }
        function renderReaders(body,data,id) {
            body.classList.add('diary-settings');
            const form = node('form');
            const candidates = books.filter(item => item.id !== id && item.id !== self);
            if (!candidates.length) {
                body.append(node('p','diary-note','没有其他角色可选。'));
                return;
            }
            for (const book of candidates) {
                const row = node('label','',book.name);
                const checkbox = node('input');
                checkbox.type = 'checkbox';
                checkbox.name = 'reader';
                checkbox.value = book.id;
                checkbox.checked = data.readers.includes(book.id);
                row.append(checkbox);
                form.append(row);
            }
            const save = node('button','diary-primary','保存');
            save.type = 'submit';
            form.append(save);
            form.onsubmit = async event => {
                event.preventDefault();
                const readers = new FormData(form).getAll('reader');
                try {
                    await write(async () => store(id,'index',{...await meta(id),readers}));
                    back();
                } catch (error) { report(error); }
            };
            body.append(form);
        }
        function renderLogs(body,data,id) {
            body.classList.add('diary-settings');
            if (!data.visitDays.length) { body.append(node('p','diary-note','还没有浏览记录。')); return; }
            const picker = node('select');
            picker.setAttribute('aria-label','浏览日期');
            picker.append(...data.visitDays.slice().reverse().map(date => new Option(date,date)));
            const list = node('div','diary-log');
            const display = async () => {
                const date = picker.value;
                try {
                    const entries = await read(id,'visits:'+date) || [];
                    if (!list.isConnected || date !== picker.value) return;
                    list.replaceChildren(...entries.sort((a,b) => b.at-a.at).map(entry => {
                        const row = node('article');
                        row.append(node('p','',name(entry.reader) +
                            (entry.reader === self ? ' 查看了你 ' : ' 偷偷查看了你 ') + entry.stamp + ' 的日记'),
                            node('time','',new Date(entry.at).toLocaleString('zh-CN',{hour12:false})));
                        return row;
                    }));
                } catch (error) { report(error); }
            };
            picker.onchange = display;
            body.append(picker,list);
            queueMicrotask(display);
        }
        const timer = setInterval(() => {
            if (!active()) dispose();
            else if (reviewDay !== dateKey() || nextVisitAt <= Date.now()) {
                review().then(() => { if (!edit && (screen === 'shelf' || screen === 'book')) render(); });
            }
        },60000);
        if (dialog) dialog.showModal();
        review().then(render);
    }
    window.PartnerDiary = {open};
})();
