(() => {
    'use strict';
    const minute = 60_000;
    const indexDay = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
    function localDate(index) {
        const utc = new Date(index * 86_400_000);
        return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
    }
    function rng(key) {
        let seed = 2166136261;
        for (const char of key) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
        return () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }
    const roll = (random, min, max) => min + Math.floor(random() * (max - min + 1));

    function listeningDay(role, day) {
        const monday = day - (localDate(day).getDay() + 6) % 7;
        const week = rng(role + ':week:' + monday);
        const dates = Array.from({length:7}, (_, index) => monday + index);
        const count = roll(week, 1, 7);
        const scheduled = Array.from({length:count}, () => dates.splice(roll(week, 0, dates.length - 1), 1)[0]);
        if (!scheduled.includes(day)) return null;
        const random = rng(role + ':day:' + day);
        const minutes = roll(random, 15, 90);
        const start = localDate(day);
        start.setHours(8, roll(random, 0, 14 * 60));
        return { start: start.getTime(), end:start.getTime() + minutes * minute, minutes, random };
    }

    function settle(state, role, catalog, now) {
        const first = indexDay(new Date(state.startedAt));
        const today = indexDay(new Date(now));
        const record = state.roles[role] || {next:first, total:0, tracks:{}, togetherTracks:{}};
        if (!catalog.length || record.next > today) return {record, changed:false};
        let changed = false;
        for (let day = record.next; day <= today; day++) {
            const session = listeningDay(role, day);
            if (session && session.start >= state.startedAt) {
                if (session.end > now) break;
                accumulate(record, catalog, session);
            }
            record.next = day + 1;
            changed = true;
        }
        if (changed) state.roles[role] = record;
        return {record, changed};
    }

    function accumulate(record, catalog, {random, minutes, end}) {
        const playlist = [...catalog];
        let remaining = minutes;
        while (remaining >= 3) {
            if (!playlist.length) playlist.push(...catalog);
            const track = playlist.splice(roll(random, 0, playlist.length - 1), 1)[0];
            const length = roll(random, 3, Math.min(5, remaining));
            const plays = Math.min(roll(random, 1, 5), Math.floor(remaining / length));
            const previous = record.tracks[track.key];
            record.tracks[track.key] = {title:track.title, sub:track.sub, plays:(previous?.plays || 0) + plays,lastPlayedAt:end - (remaining - length * plays) * minute};
            remaining -= length * plays;
        }
        record.total += minutes * minute;
    }

    let chain = Promise.resolve();
    function update(session) {
        const request = chain.then(async () => {
            if (typeof SESSION_ID === 'undefined' || !SESSION_ID) return null;
            const key = getStorageKey('musicListeningHistoryV1');
            async function save() {
                const stored = await localforage.getItem(key);
                const now = Date.now();
                const state = stored || {startedAt:now, roles:{}};
                const catalog = Array.from(new Map((window.getMusicPlayerCatalog?.() || [])
                    .filter(song => song?.title && song.url).map(song => [song.url,
                        {key:'track:' + song.url, title:song.title, sub:song.sub || ''}])).values());
                const result = session?.partner?.id ? settle(state, 'role:' + session.partner.id, catalog, now) : null;
                if (!stored || result?.changed) await localforage.setItem(key, state);
                return result?.record || null;
            }
            return navigator.locks ? navigator.locks.request(key, save) : save();
        });
        chain = request.catch(() => {});
        return request;
    }

    function recordTogether(roleId, track) {
        if (!roleId || !track?.url || !track.title || typeof SESSION_ID === 'undefined' || !SESSION_ID) return;
        const key = getStorageKey('musicListeningHistoryV1');
        const role = 'role:' + roleId;
        const request = chain.then(async () => {
            async function append() {
                const state = await localforage.getItem(key) || {startedAt:Date.now(), roles:{}};
                const entry = state.roles[role] ||= {next:indexDay(new Date(state.startedAt)), total:0, tracks:{}};
                const tracks = entry.togetherTracks ||= {};
                const id = 'track:' + track.url;
                tracks[id] = {title:track.title, sub:track.sub || '', plays:(tracks[id]?.plays || 0) + 1};
                await localforage.setItem(key, state);
            }
            if (navigator.locks) await navigator.locks.request(key, append);
            else await append();
        });
        chain = request.catch(() => {});
        return request;
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    const total = (record,session) => (record?.total || 0) + (session?.total || 0);
    function duration(ms) {
        const minutes = Math.floor(ms / minute);
        return (minutes >= 60 ? Math.floor(minutes / 60) + '小时' : '') + minutes % 60 + '分钟';
    }

    function previewRecord() {
        const catalog = (window.getMusicPlayerCatalog?.() || []).filter(song => song?.title);
        const tracks = [10, 5, 3].map((plays, index) => ({
            title: catalog[index]?.title || ['不被祝福的幸福', '新地球', '浪费'][index],
            sub: catalog[index]?.sub || '',
            plays
        }));
        return {total:65 * minute, tracks};
    }

    function mount(pages) {
        const page = element('section', 'music-dialog-page music-history');
        page.setAttribute('aria-label', '听歌记录');
        page.inert = true;
        const summary = element('div', 'music-history-summary');
        const avatar = element('span', 'music-avatar');
        const info = element('div', 'music-history-info');
        const heading = element('h2', 'music-history-name');
        const time = element('p', 'music-history-time');
        info.append(heading, time);
        summary.append(avatar, info);
        const list = element('ol', 'music-history-tracks');
        const empty = element('p', 'music-history-empty', '还没有听歌记录');
        page.append(summary, list, empty);
        pages.insertBefore(page, pages.children[1] || null);
        let signature, preview, revision = 0;

        async function refresh(session) {
            const requested = ++revision;
            const record = preview || await update(session);
            if ((!session?.partner && !preview) || requested !== revision) return;
            const partner = session?.partner || {name:'Ta'};
            const identity = JSON.stringify([partner.id, partner.name, partner.avatar]);
            if (avatar.dataset.identity !== identity) {
                avatar.dataset.identity = identity;
                avatar.textContent = Array.from(partner.name || 'Ta')[0];
                if (partner.avatar) {
                    const image = element('img', '');
                    image.src = partner.avatar;
                    image.alt = '';
                    avatar.replaceChildren(image);
                }
                heading.textContent = (partner.name || 'Ta') + '的播放记录';
            }
            time.textContent = '听歌时长：' + duration(total(record,session));
            const byTrack = {...record?.tracks};
            for (const [key, track] of Object.entries(record?.togetherTracks || {})) {
                byTrack[key] = {...track, plays:track.plays + (byTrack[key]?.plays || 0)};
            }
            const allTracks = Object.values(byTrack);
            const tracks = allTracks.filter(track => track.plays >= 2)
                .sort((a, b) => b.plays - a.plays || a.title.localeCompare(b.title, 'zh-CN'));
            empty.textContent = allTracks.length ? '还没有重复听过的歌曲' :
                session?.total ? '有一起听时长，暂无逐首记录' : '还没有听歌记录';
            const next = JSON.stringify(tracks);
            if (next === signature) return;
            signature = next;
            empty.hidden = tracks.length > 0;
            list.replaceChildren(...tracks.map((track, index) => {
                const row = element('li', 'music-history-track');
                const labels = element('div', 'music-history-track-label');
                labels.append(element('strong', '', (index + 1) + '.' + track.title));
                if (track.sub) labels.append(element('span', '', track.sub));
                const heart = element('span', 'music-history-likes');
                heart.setAttribute('aria-hidden', 'true');
                if (track.plays >= 3) heart.append(element('i', track.plays < 5 ? 'is-light' : ''));
                if (track.plays >= 10) heart.append(element('i', 'is-second'));
                row.append(labels, element('span', 'music-history-plays', '循环 ' + track.plays + ' 次'), heart);
                return row;
            }));
        }
        return {refresh, setPreview(enabled) { preview = enabled ? previewRecord() : null; }};
    }

    window.MusicHistory = {mount, recordTogether, duration, total, start:() => update(), personal: id => update({partner:{id}})};
})();
