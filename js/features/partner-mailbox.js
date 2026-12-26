(() => {
    const plainPaper = document.currentScript?.dataset.paper === 'plain';
    const folders = {
        inbox: { title: '收件箱', icon: 'fas fa-inbox' },
        flagged: { title: '星标邮箱', icon: 'fas fa-star' },
        sent: { title: '已发送', icon: 'fas fa-paper-plane' }
    };

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function button(text, className, action) {
        const node = element('button', className, text);
        node.type = 'button';
        node.onclick = action;
        return node;
    }

    function image(src, className) {
        const node = element('img', className);
        node.src = src;
        node.alt = '';
        return node;
    }

    function normalizeLetters(envelope, incoming, person) {
        const groups = [
            [envelope?.outbox, 'user', 'original', 'outbox'],
            [envelope?.inbox, 'partner', 'reply', 'outbox'],
            [incoming?.received, 'partner', 'original', 'received'],
            [incoming?.myReplies, 'user', 'reply', 'received']
        ];
        const letters = groups.flatMap(([rows, author, kind, thread]) => (Array.isArray(rows) ? rows : [])
            .filter(row => row?.id != null && typeof row.content === 'string')
            .map(row => ({ ...row, author, kind, thread, key: thread + ':' + kind + ':' + row.id,
                time: row.sentTime ?? row.receivedTime })));
        const originals = new Map(letters.filter(letter => letter.kind === 'original')
            .map(letter => [letter.thread + ':' + letter.id, letter]));
        const aliases = new Map();
        function alias(name, id) {
            if (!name || !id) return;
            if (!aliases.has(name)) aliases.set(name, new Set());
            aliases.get(name).add(id);
        }
        for (const profile of person.profiles) alias(profile.name, profile.id);
        alias(person.name, person.id);
        for (const letter of letters) alias(letter.partnerName, letter.partnerId);
        return letters.filter(letter => {
            const original = originals.get(letter.thread + ':' + letter.refId);
            const id = letter.partnerId || original?.partnerId;
            if (id) return id === person.id;
            const label = letter.partnerName || original?.partnerName;
            const matches = aliases.get(label);
            if (matches?.size) return matches.size === 1 && matches.has(person.id);
            return person.id === person.primaryId;
        }).sort((a,b) => +new Date(b.time || 0) - +new Date(a.time || 0));
    }

    function dateLabel(value) {
        if (!value) return '日期未知';
        const date = new Date(value);
        if (!Number.isFinite(+date)) return '日期未知';
        return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
            .map(part => String(part).padStart(2, '0')).join('.');
    }

    // A letter keeps the same decisions when it is reopened or moved between folders.
    function seededChance(key) {
        let hash = 0x811c9dc5;
        for (const char of key) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193);
        hash = Math.imul(hash ^ hash >>> 16, 0x85ebca6b);
        hash = Math.imul(hash ^ hash >>> 13, 0xc2b2ae35);
        return ((hash ^ hash >>> 16) >>> 0) / 4294967296;
    }

    function annotations(letter, profileKey) {
        if (!letter.canAnnotate) return [];
        const types = ['theme','pink','yellow','wave'];
        const pool = window.Gomoku?.emojiPool() || [];
        return Array.from(letter.content.matchAll(/[^，,。！？!?；;\r\n]+[，,。！？!?；;]?/gu)).flatMap(match => {
            if (!match[0].trim()) return [];
            const seed = profileKey + ':' + letter.key + ':' + (letter.partnerMailEditedAt || 0) + ':' + match.index;
            if (seededChance(seed) >= .10) return [];
            const type = types[Math.floor(seededChance(seed + ':ink') * types.length)];
            const emoji = type === 'theme' && pool.length ? pool[Math.floor(seededChance(seed + ':emoji') * pool.length)] : '';
            return [{ type, emoji, text:match[0], start:match.index, end:match.index + match[0].length }];
        });
    }

    function deliveryDelay(key) {
        return (30 + Math.floor(seededChance(key) * 91)) * 60000;
    }

    let exportPaperImage;
    function loadExportPaper() {
        if (!exportPaperImage) exportPaperImage = new Promise((resolve,reject) => {
            const script = element('script');
            script.src = 'js/features/partner-stationery-export.js?v=1';
            script.onload = async () => {
                const paper = image(window.PartnerStationeryExport);
                try { await paper.decode(); resolve(paper); } catch (error) { reject(error); }
                script.remove();
            };
            script.onerror = () => { script.remove(); reject(new Error('Stationery unavailable')); };
            document.head.append(script);
        }).catch(error => { exportPaperImage = null; throw error; });
        return exportPaperImage;
    }

    function paperLayout(letter, person) {
        const width = 400;
        const height = width * (plainPaper ? 1234 / 820 : 1398 / 1080);
        const top = height * (plainPaper ? .10 : .23);
        const left = width * .12;
        const fromUser = letter.author === 'user';
        const size = (plainPaper ? 17 : 15) + (fromUser ? 0 : 2);
        const family = fromUser ? 'PartnerMailUser' : 'PartnerMailWriter';
        const font = size + 'px ' + family + ', KaiTi, serif';
        const lineHeight = size * 1.65;
        const capacity = Math.max(1, Math.floor((height * .90 - top) / lineHeight));
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = font;
        const lines = [];
        let text = '';
        let start = 0;
        let offset = 0;
        const flush = () => { lines.push({text,start}); text = ''; };
        for (const char of letter.content) {
            if (char === '\n' || char === '\r') {
                if (char === '\n' || letter.content[offset + 1] !== '\n') flush();
                offset += char.length;
                start = offset;
                continue;
            }
            if (text && ctx.measureText(text + char).width > width - 2 * left - 4) {
                flush();
                start = offset;
            }
            text += char;
            offset += char.length;
        }
        if (text || !lines.length) flush();
        const pages = [];
        for (let index = 0; index < lines.length; index += capacity) pages.push(lines.slice(index,index + capacity));
        if (pages.at(-1).length === capacity) pages.push([]);
        return {width,height,top,left,size,font,lineHeight,pages, signature:letter.author === 'user' ? person.userName : person.name};
    }

    function annotateLine(node, line, marks) {
        let position = line.start;
        const end = position + line.text.length;
        for (const mark of marks) {
            if (mark.end <= position || mark.start >= end) continue;
            const start = Math.max(position,mark.start);
            if (start > position) node.append(document.createTextNode(line.text.slice(position - line.start,start - line.start)));
            position = Math.min(end,mark.end);
            const span = element('span','partner-mail-mark',line.text.slice(start - line.start,position - line.start));
            span.dataset.ink = mark.type;
            if (mark.emoji && start === mark.start) span.dataset.emoji = mark.emoji;
            node.append(span);
        }
        if (position < end) node.append(document.createTextNode(line.text.slice(position - line.start)));
    }

    async function exportPaper(layout, filename, stationery) {
        await stationery.decode();
        const zip = layout.pages.length > 1 ? new JSZip() : null;
        let png;
        const canvas = document.createElement('canvas');
        canvas.width = stationery.naturalWidth;
        canvas.height = stationery.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.scale(canvas.width / layout.width, canvas.height / layout.height);
        ctx.font = layout.font;
        ctx.textBaseline = 'top';
        for (const [index, lines] of layout.pages.entries()) {
            ctx.drawImage(stationery, 0, 0, layout.width, layout.height);
            ctx.fillStyle = '#2d241a';
            ctx.textAlign = 'left';
            lines.forEach((line,row) => ctx.fillText(line.text,layout.left,layout.top + row * layout.lineHeight));
            if (index === layout.pages.length - 1) {
                ctx.textAlign = 'right';
                ctx.fillText(layout.signature,layout.width - layout.left,layout.top + lines.length * layout.lineHeight);
            }
            png = await new Promise((resolve, reject) => canvas.toBlob(blob =>
                blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'));
            if (zip) zip.file(filename + '-' + String(index + 1).padStart(2,'0') + '.png',png);
        }
        const blob = zip ? await zip.generateAsync({type:'blob'}) : png;
        return {blob, name:filename + (zip ? '.zip' : '.png')};
    }

    function mount(container, person) {
        const scope = base => typeof getStorageKey === 'function' ? getStorageKey(base) : base;
        const profileKey = scope('partner-mail:' + (person.id || 'primary'));
        let letters = [];
        let folder = 'inbox';
        let kind = 'original';
        let flaggedView = 'letters';
        let generation = 0;
        let downloadUrl;

        const home = window.PartnerPhoneHome.create(container,person,page,desktop,settingsPage);

        function desktop() {
            generation++;
            releaseDownload();
            container.partnerPhoneBack = null;
            home.show([
                {id:'wechat',label:'微信',icon:'image/WeChat.jpg',open:() => window.PartnerWeChat.open(container,person,desktop)},
                {id:'photos',label:'相册',icon:'image/Photo%20album.jpg',open:() => window.PartnerPhotos.open(container,person,desktop)},
                {id:'mail',label:'邮箱',icon:'image/letter.jpg',open},
                {id:'alarm',label:'闹钟',icon:'image/Alarm%20clock.jpg',open:() => window.PartnerAlarm.open(container,person,desktop)},
                {id:'health',label:'健康',icon:'image/Health.jpg',open:() => window.PartnerHealth.open(container,person,desktop)},
                {id:'calls',label:'电话',icon:'image/Phone.jpg',open:() => window.PartnerCalls.open(container,person,desktop)},
                {id:'reminders',label:'提醒事项',icon:'image/Reminders.png',open:home.reminderPage},
                {id:'music',label:'网易云',icon:'image/Muisc.png',open:home.musicPage},
                {id:'calendar',label:'日历',icon:window.PartnerCalendar.icon,open:home.calendarPage},
                {id:'important',label:'重要日',icon:'image/Anniversary.png',open:home.importantDays},
                {id:'diary',label:'日记',icon:'image/Diary.png',open:() => window.PartnerDiary.open(container,person,desktop)},
                {id:'settings',label:'设置',icon:'image/Settings.jpg',open:settingsPage}
            ]);
            window.PartnerAlarm?.track(person);
        }

        function settingsPage() {
            const view = page(desktop,false,'设置');
            const appearance = button('外观设置','partner-phone-setting',home.appearance);
            const password = button('密码设置','partner-phone-setting',person.openPasscodeSettings);
            for (const control of [appearance,password]) {
                const arrow = element('span','','›');
                arrow.setAttribute('aria-hidden','true');
                control.append(arrow);
            }
            const status = element('p','partner-phone-setting-status');
            status.setAttribute('role','status');
            view.append(appearance,password,status);
        }

        function releaseDownload() {
            if (!downloadUrl) return;
            URL.revokeObjectURL(downloadUrl);
            downloadUrl = null;
        }

        function page(back, showAvatar = false, title = person.name + '的邮箱') {
            releaseDownload();
            container.partnerPhoneBack = () => { back(); return true; };
            const root = element('div','partner-mail-page');
            const header = element('header','partner-mail-header');
            if (back !== desktop && !showAvatar) {
                const previous = button('‹','partner-phone-subpage-back',back);
                previous.setAttribute('aria-label','返回');
                header.append(previous);
            }
            if (showAvatar && person.avatar) header.append(image(person.avatar,'partner-mail-avatar'));
            const heading = element('h2','',title);
            heading.tabIndex = -1;
            header.append(heading);
            const body = element('div','partner-mail-body');
            root.append(header,body);
            container.replaceChildren(root);
            heading.focus({preventScroll:true});
            return body;
        }

        function menu() {
            const body = page(desktop,true);
            body.append(element('h3','partner-mail-section','我的邮件'));
            for (const [id, item] of Object.entries(folders)) {
                const row = button('','partner-mail-folder',async () => {
                    folder = id;
                    kind = 'original';
                    flaggedView = 'letters';
                    try { await reloadLetters(); } catch {}
                    if (!body.isConnected) return;
                    list();
                });
                const icon = element('span','partner-mail-folder-icon');
                icon.dataset.folder = id;
                icon.append(element('i',item.icon));
                icon.setAttribute('aria-hidden','true');
                row.append(icon,element('span','',item.title),element('span','partner-mail-folder-chevron','›'));
                body.append(row);
            }
        }

        function envelope() {
            const icon = element('span','partner-mail-envelope');
            icon.setAttribute('aria-hidden','true');
            return icon;
        }

        function list() {
            const body = page(menu);
            body.append(element('h3','partner-mail-section',folders[folder].title));
            const tabs = element('div','partner-mail-tabs');
            for (const [id,label] of [['original',folder === 'sent' ? '发信' : '收信'],['reply','回信']]) {
                const tab = button(label,'',() => { kind = id; list(); });
                tab.setAttribute('aria-pressed', String(id === kind));
                tabs.append(tab);
            }
            if (folder === 'flagged') {
                tabs.replaceChildren();
                for (const [id,label] of [['letters','信件'],['sentences','句子']]) {
                    const tab = button(label,'',() => { flaggedView = id; list(); });
                    tab.setAttribute('aria-pressed',String(id === flaggedView));
                    tabs.append(tab);
                }
            }
            body.append(tabs);
            const grid = element('div','partner-mail-grid');
            if (folder === 'flagged' && flaggedView === 'sentences') grid.classList.add('partner-mail-sentences');
            for (const letter of letters) {
                if (folder === 'flagged' && flaggedView === 'sentences') {
                    for (const mark of annotations(letter,profileKey).filter(item => item.type === 'yellow')) {
                        const quote = button('', 'partner-mail-sentence', () => detail(letter,list,{ showMarks:true, offset:mark.start }));
                        quote.append(element('span','',mark.text),element('time','',dateLabel(letter.time)));
                        grid.append(quote);
                    }
                    continue;
                }
                if (folder === 'flagged' ? !starred(letter) :
                    letter.kind !== kind || letter.author !== (folder === 'inbox' ? 'user' : 'partner')) continue;
                const date = dateLabel(letter.time);
                const tile = button('','partner-mail-tile',() => detail(letter));
                tile.setAttribute('aria-label',date + '的' + (letter.kind === 'reply' ? '回信' : '信件'));
                tile.append(envelope(),element('span','',date));
                grid.append(tile);
            }
            body.append(grid.childElementCount ? grid : element('p','partner-mail-empty','这里还没有邮件'));
        }

        function starred(letter) {
            return letter.author === 'user' && seededChance(profileKey + ':' + letter.key + ':star') < .75;
        }

        async function detail(letter, back = list, options = {}) {
            const body = page(back);
            body.classList.add('partner-mail-reading');
            const paper = element('article','partner-mail-paper');
            const content = element('div','partner-mail-ink');
            content.dataset.author = letter.author;
            content.setAttribute('aria-label','信件正文');
            const stationery = image('image/stationery.png','partner-mail-stationery');
            stationery.width = plainPaper ? 820 : 1080;
            stationery.height = plainPaper ? 1234 : 1398;
            paper.toggleAttribute('data-plain-paper',plainPaper);
            paper.append(stationery,content);
            const tools = element('div','partner-mail-reading-tools');
            tools.append(element('time','',dateLabel(letter.time)));
            if (starred(letter)) {
                const flag = element('span','partner-mail-flag','★');
                flag.setAttribute('aria-label','他已收藏');
                tools.append(flag);
            }
            const related = letters.find(other => other.thread === letter.thread &&
                (letter.kind === 'reply' ? other.kind === 'original' && other.id === letter.refId
                    : other.kind === 'reply' && other.refId === letter.id));
            const actions = element('div','partner-mail-reading-actions');
            actions.append(button('返回','',back));
            let index = options.index || 0;
            let showMarks = Boolean(options.showMarks);
            const relatedButton = button(letter.kind === 'reply' ? '查看原信' : '查看回信','',
                () => detail(related,() => detail(letter,back,{index,showMarks})));
            relatedButton.disabled = !related;
            actions.append(relatedButton);
            const marks = annotations(letter,profileKey);
            const pager = element('div','partner-mail-pager');
            const counter = element('span','','');
            counter.setAttribute('aria-live','polite');
            const previous = button('上一页','',() => turn(-1));
            const next = button('下一页','',() => turn(1));
            pager.append(previous,counter,next);
            const extra = element('div','partner-mail-reading-actions');
            const feedback = element('p','partner-mail-export-status');
            feedback.setAttribute('role','status');
            const saved = button('保存图片','',async () => {
                saved.disabled = true;
                feedback.textContent = '正在生成图片…';
                try {
                    const exportImage = await loadExportPaper();
                    const file = await exportPaper(layout, '信件-' + dateLabel(letter.time), exportImage);
                    if (!body.isConnected) return;
                    releaseDownload();
                    downloadUrl = URL.createObjectURL(file.blob);
                    const link = element('a','partner-mail-download',
                        layout.pages.length > 1 ? '点此下载 ZIP（每页一张 PNG）' : '点此保存 PNG');
                    link.href = downloadUrl;
                    link.download = file.name;
                    feedback.replaceChildren(link);
                } catch {
                    feedback.textContent = '图片生成失败，请重试';
                } finally { saved.disabled = false; }
            });
            const toggle = button('查看注释','',() => { showMarks = !showMarks; render(); });
            extra.append(saved);
            if (letter.author === 'user') extra.append(toggle);
            body.append(tools,paper,pager,actions,extra,feedback);
            saved.disabled = toggle.disabled = true;
            const family = letter.author === 'user' ? 'PartnerMailUser' : 'PartnerMailWriter';
            try { await document.fonts?.load('17px ' + family,letter.content); } catch {}
            if (!body.isConnected) return;
            const layout = paperLayout(letter,person);
            if (options.offset != null) {
                const target = layout.pages.findIndex(lines => lines.some(line =>
                    line.start <= options.offset && line.start + line.text.length > options.offset));
                if (target >= 0) index = target;
            }
            content.style.setProperty('--mail-ink-size', (layout.size / 4) + 'cqw');
            pager.hidden = layout.pages.length <= 1;
            saved.disabled = false;
            toggle.disabled = false;
            render();

            function render() {
                const lines = layout.pages[index];
                content.replaceChildren(...lines.map(line => {
                    const node = element('div','partner-mail-line');
                    annotateLine(node,line,showMarks ? marks : []);
                    return node;
                }));
                if (index === layout.pages.length - 1) content.append(element('div','partner-mail-signature',layout.signature));
                toggle.textContent = showMarks ? '隐藏注释' : '查看注释';
                toggle.setAttribute('aria-pressed',String(showMarks));
                if (!feedback.querySelector('a')) {
                    feedback.textContent = showMarks && !marks.length
                        ? (letter.canAnnotate ? '这封信暂无注释' : '他还没有读完这封信') : '';
                }
                previous.disabled = index === 0;
                next.disabled = index === layout.pages.length - 1;
                counter.textContent = (index + 1) + ' / ' + layout.pages.length;
            }

            function turn(step) {
                const target = index + step;
                if (target < 0 || target >= layout.pages.length) return;
                index = target;
                render();
            }
            let start;
            paper.addEventListener('touchstart',event => { start = event.touches[0]; },{passive:true});
            paper.addEventListener('touchend',event => {
                if (!start || !event.changedTouches.length) return;
                const end = event.changedTouches[0];
                const x = end.clientX - start.clientX;
                const y = end.clientY - start.clientY;
                if (Math.abs(x) >= 40 && Math.abs(x) > Math.abs(y)) turn(x > 0 ? 1 : -1);
                start = null;
            },{passive:true});
            paper.addEventListener('touchcancel',() => { start = null; });
        }

        async function open() {
            const request = ++generation;
            const envelopeKey = scope('envelopeData');
            const body = page(desktop);
            body.append(element('p','partner-mail-empty','正在读取邮件…'));
            try {
                await reloadLetters();
                if (request !== generation || !body.isConnected || envelopeKey !== scope('envelopeData')) return;
                menu();
            } catch {
                if (request === generation) body.replaceChildren(button('读取失败，重试','partner-mail-retry',open));
            }
        }

        async function reloadLetters() {
            const [envelope,incoming] = await Promise.all([
                localforage.getItem(scope('envelopeData')),
                localforage.getItem(scope('incomingLetterData'))
            ]);
            const rows = normalizeLetters(envelope,incoming,person);
            const now = window.GameQuiet?.phoneTime(person.id) ?? Date.now();
            letters = rows.filter(letter => {
                if (letter.author !== 'user') return true;
                const seed = profileKey + ':' + letter.key;
                const replied = letter.status === 'replied' || rows.some(reply =>
                    reply.thread === letter.thread && reply.kind === 'reply' && String(reply.refId) === String(letter.id));
                const editedAt = Number(letter.partnerMailEditedAt || 0);
                const reread = !editedAt || now >= editedAt + deliveryDelay(seed + ':' + editedAt);
                letter.canAnnotate = reread && (letter.kind === 'reply' ? letter.isRead === true : replied);
                if (letter.kind === 'reply' || !letter.time) return true;
                return now >= +new Date(letter.time) + deliveryDelay(seed);
            });
        }

        desktop();
    }

    window.PartnerMailbox = { mount };
})();
