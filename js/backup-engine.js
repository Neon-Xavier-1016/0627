/**
 * 统一备份/恢复：v5 默认 ZIP（结构 JSON + media/ 二进制），避免单文件巨型 JSON 无法解析；
 * v4 单文件 JSON 仍可导入。依赖：localforage、JSZip（CDN）、全局 APP_PREFIX / SESSION_ID。
 */
(function (global) {
    'use strict';

    var MIN_MEDIA_CHARS = 800;
    var restoring = false;
    var musicDurationSuffix = 'musicTogetherMilliseconds';

    function mergeMusicDurations(target, source, sourceId, targetId) {
        if (typeof source === 'string') {
            try { source = JSON.parse(source); }
            catch { return target; }
        }
        if (!source || typeof source !== 'object' || Array.isArray(source)) return target;
        for (var [id, value] of Object.entries(source)) {
            if (!id || !Number.isFinite(value) || value <= 0) continue;
            var roleId = sourceId && targetId && id === sourceId ? targetId : id;
            target[roleId] = Math.max(target[roleId] || 0, value);
        }
        return target;
    }

    async function persistMusicDurations(values) {
        var key = APP_PREFIX + musicDurationSuffix;
        var save = async function () {
            var totals = mergeMusicDurations(Object.create(null), await localforage.getItem(key));
            mergeMusicDurations(totals, safeGetItem(key));
            mergeMusicDurations(totals, values);
            await localforage.setItem(key, { ...totals });
            // Another tab may have checkpointed while IndexedDB was writing.
            mergeMusicDurations(totals, safeGetItem(key));
            safeSetItem(key, JSON.stringify(totals));
            return totals;
        };
        return navigator.locks?.request(key, save) ?? save();
    }

    function isDataMediaUrl(s) {
        return typeof s === 'string' && s.length > MIN_MEDIA_CHARS && /^data:(image|video)\//i.test(s);
    }

    function isZipArrayBuffer(ab) {
        if (!ab || ab.byteLength < 4) return false;
        var u = new Uint8Array(ab);
        return u[0] === 0x50 && u[1] === 0x4b && (u[2] === 0x03 || u[2] === 0x05 || u[2] === 0x07) &&
            (u[3] === 0x04 || u[3] === 0x06 || u[3] === 0x08);
    }

    function dataUrlToBinary(dataUrl) {
        if (typeof dataUrl !== 'string') return null;
        var m = /^data:([^,]+),([\s\S]*)$/.exec(dataUrl);
        if (!m) return null;
        var header = m[1];
        var body = m[2].replace(/\s/g, '');
        var mime = header.split(';')[0].trim();
        var isB64 = /;base64/i.test(header);
        if (isB64) {
            try {
                var binary = atob(body);
                var len = binary.length;
                var bytes = new Uint8Array(len);
                for (var i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
                return { mime: mime, bytes: bytes };
            } catch (e) {
                return null;
            }
        }
        try {
            return { mime: mime, bytes: new TextEncoder().encode(decodeURIComponent(body)) };
        } catch (e2) {
            return null;
        }
    }

    function uint8ToBase64Chunked(u8) {
        var CHUNK = 0x8000;
        var str = '';
        for (var i = 0; i < u8.length; i += CHUNK) {
            str += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + CHUNK, u8.length)));
        }
        return btoa(str);
    }

    function binaryToDataUrl(mime, u8) {
        return 'data:' + (mime || 'application/octet-stream') + ';base64,' + uint8ToBase64Chunked(u8);
    }

    function deepCloneJsonSafe(obj) {
        try {
            return JSON.parse(JSON.stringify(obj, function (k, v) {
                if (v instanceof Date) return v.toISOString();
                return v;
            }));
        } catch (e) {
            return obj;
        }
    }

    /**
     * 将大树中的 data: 媒体字符串抽离到 store，原处替换为 { __mRef: id }（导入时再展开）
     */
    function extractMediaTree(node, state) {
        if (!state) state = { store: {}, map: new Map(), n: 0 };
        if (node === null || node === undefined) return node;
        if (typeof node === 'string') {
            if (isDataMediaUrl(node)) {
                var id = state.map.get(node);
                if (!id) {
                    id = 'm' + state.n++;
                    state.map.set(node, id);
                    state.store[id] = node;
                }
                return { __mRef: id };
            }
            return node;
        }
        if (Array.isArray(node)) return node.map(function (x) { return extractMediaTree(x, state); });
        if (typeof node === 'object') {
            if (node instanceof Date) return node.toISOString();
            var out = {};
            for (var k in node) {
                if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
                out[k] = extractMediaTree(node[k], state);
            }
            return out;
        }
        return node;
    }

    function inlineMediaTree(node, store) {
        if (!store) store = {};
        if (node === null || node === undefined) return node;
        if (typeof node === 'object' && !Array.isArray(node) && node.__mRef && typeof node.__mRef === 'string') {
            var blob = store[node.__mRef];
            return blob !== undefined && blob !== null ? blob : node;
        }
        if (Array.isArray(node)) return node.map(function (x) { return inlineMediaTree(x, store); });
        if (typeof node === 'object') {
            var o = {};
            for (var k in node) {
                if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
                o[k] = inlineMediaTree(node[k], store);
            }
            return o;
        }
        return node;
    }

    function processLocalStorageValueForExport(str, state) {
        if (str == null) return str;
        if (typeof str !== 'string') return str;
        if (isDataMediaUrl(str)) {
            var id = state.map.get(str);
            if (!id) {
                id = 'm' + state.n++;
                state.map.set(str, id);
                state.store[id] = str;
            }
            return JSON.stringify({ __mRef: id });
        }
        try {
            var parsed = JSON.parse(str);
            var extracted = extractMediaTree(parsed, state);
            return JSON.stringify(extracted);
        } catch (e) {
            return str;
        }
    }

    function processLocalStorageValueForImport(str, store) {
        if (str == null) return str;
        if (typeof str !== 'string') return str;
        try {
            var parsed = JSON.parse(str);
            return JSON.stringify(inlineMediaTree(parsed, store));
        } catch (e) {
            return str;
        }
    }

    function inferBackupSessionId(keys, appPrefix) {
        var suffixes = ['_chatSettings', '_chatMessages', '_customEmojis', '_multiCharacterConversations'];
        for (var key of keys) {
            if (!key.startsWith(appPrefix)) continue;
            var suffix = suffixes.find(function (name) { return key.endsWith(name); });
            if (suffix) return key.slice(appPrefix.length, -suffix.length) || null;
        }
        return null;
    }

    function remapStorageKey(key, sourcePrefix, targetPrefix, sourceId, targetId) {
        if (!key.startsWith(sourcePrefix)) return key;
        var suffix = key.slice(sourcePrefix.length);
        var sessionPrefix = sourceId + '_';
        if (sourceId && targetId && suffix.startsWith(sessionPrefix)) {
            suffix = targetId + '_' + suffix.slice(sessionPrefix.length);
        }
        return targetPrefix + suffix;
    }

    function remapSessionReferences(key, value, oldId, newId, prefix) {
        if (!oldId || !newId || String(oldId) === String(newId)) return value;
        var role = function (id) { return id != null && String(id) === String(oldId) ? newId : id; };
        var mapEntries = function (entries, convert) {
            return Array.isArray(entries) ? entries.map(function (item) { return item && convert(item); }) : entries;
        };
        var linkQaRole = function (item) {
            return item?.roleId == null ? item : { ...item, roleId: role(item.roleId) };
        };
        var messages = function (items) {
            return mapEntries(items, function (msg) {
                var entry = { ...linkQaRole(msg) };
                for (var field of ['qaSurvey', 'memoryMatchResult', 'activityInvite', 'musicInvite']) {
                    if (msg[field]) entry[field] = linkQaRole(msg[field]);
                }
                return entry;
            });
        };
        if (key.startsWith(prefix) && key.endsWith('_chatMessages')) return messages(value);
        if (key.startsWith(prefix) && key.endsWith('_qaData') && value) {
            var history = function (group) {
                return group ? { ...group, history: mapEntries(group.history, linkQaRole) } : group;
            };
            var survey = function (group) {
                return group ? { ...history(group), currentPending: linkQaRole(group.currentPending) } : group;
            };
            var mine = value.myQuestions;
            return {
                ...value,
                ...(mine ? { myQuestions: {
                    ...history(mine), pending: mapEntries(mine.pending, linkQaRole), currentPending: linkQaRole(mine.currentPending)
                } } : {}),
                ...(value.yesNo ? { yesNo: history(value.yesNo) } : {}),
                ...(value.surveys ? { surveys: { slow: survey(value.surveys.slow), fast: survey(value.surveys.fast) } } : {})
            };
        }
        if (key === prefix + 'characterSessionAnchor' || key === prefix + 'lastSessionId') return role(value);
        if (key === prefix + 'sessionList') {
            return mapEntries(value, function (entry) { return { ...entry, id: role(entry.id) }; });
        }
        if (key === 'momentProfileSignatures' && value && Object.hasOwn(value, oldId)) {
            const updated = { ...value };
            updated[newId] ??= updated[oldId];
            delete updated[oldId];
            return updated;
        }
        if (key === 'moments') {
            return mapEntries(value, function (moment) {
                const linkRole = function (item, field) {
                    return item && item[field] != null ? { ...item, [field]: role(item[field]) } : item;
                };
                return {
                    ...linkRole(moment, 'partnerId'),
                    comments: mapEntries(moment.comments, function (comment) { return linkRole(comment, 'partnerId'); }),
                    likes: mapEntries(moment.likes, function (like) { return linkRole(like, 'roleId'); })
                };
            });
        }
        if (key.startsWith(prefix) && key.endsWith('_chatSettings') && value) {
            var restoredSettings = { ...value };
            if (Array.isArray(value.messageCards)) {
                var linkCardRole = function (item) {
                    return item?.partnerId == null ? item : { ...item, partnerId: role(item.partnerId) };
                };
                restoredSettings.messageCards = mapEntries(value.messageCards, function (card) {
                    return {
                        ...linkCardRole(card),
                        ...(card.reply ? { reply: linkCardRole(card.reply) } : {}),
                        ...(card.otherReplies ? { otherReplies: mapEntries(card.otherReplies, linkCardRole) } : {})
                    };
                });
            }
            if (value.imagePool?.roles) {
                var pools = Object.fromEntries(Object.entries(value.imagePool.roles).map(function ([id, pool]) {
                    return [role(id), pool];
                }));
                restoredSettings.imagePool = { ...value.imagePool, roles: pools };
            }
            return restoredSettings;
        }
        if (key.startsWith(prefix) && key.endsWith('_multiCharacterConversations') && value) {
            return {
                ...value,
                selected: role(value.selected),
                roles: mapEntries(value.roles, function (entry) {
                    return { ...entry, id: role(entry.id), ...(entry.messages ? { messages: messages(entry.messages) } : {}) };
                }),
                groups: mapEntries(value.groups, function (group) {
                    return { ...group, members: mapEntries(group.members, role), messages: messages(group.messages) };
                }),
                removed: mapEntries(value.removed, function (entry) { return { ...entry, id: role(entry.id) }; })
            };
        }
        if (key.startsWith(prefix) && key.endsWith('_stickerLibraryShared')) {
            return mapEntries(value, function (entry) {
                return { ...entry, roles: mapEntries(entry.roles, role) };
            });
        }
        return value;
    }

    /** 与 group-chat 导出勾选项一致：未勾选的模块对应键名子串会被排除 */
    function buildModuleSkipPatterns(flags) {
        flags = flags || {};
        var p = [];
        if (!flags.inclStickers) p.push('stickerLibrary', 'myStickerLibrary');
        if (!flags.inclThemes) p.push('backgroundGallery', 'chatBackground', 'partnerAvatar', 'myAvatar', 'playerCover');
        if (!flags.inclMsgs) p.push('chatMessages');
        if (!flags.inclSet) p.push('chatSettings', 'partnerPersonas', 'showPartnerNameInChat');
        if (!flags.inclCustom) p.push('customPartnerMoods', 'customReplies', 'customPokes', 'customStatuses', 'customMottos', 'customIntros', 'customEmojis', 'customReplyGroups', 'customPokeGroups', 'customStatusGroups');
        if (!flags.inclAnn) p.push('anniversaries');
        if (!flags.inclThemes) p.push('customThemes', 'themeSchemes');
        if (!flags.inclDg) p.push('dg_custom_data', 'dg_status_pool', 'weekly_fortune', 'daily_fortune', 'customWeather_');
        return p;
    }

    function shouldSkipKeyGroupChat(key, flags) {
        if (!key) return true;

        var forceInclude = [
            'moments', 'incoming', 'outbox', 'envelope',
            'period', 'periodRecords', 'period_records',
            'sticker'          // ← 只需这一个词
        ];
        if (forceInclude.some(function(p) { return key.indexOf(p) !== -1; })) {
            return false;
        }

        if (key.startsWith('annHeaderBg_')) return true;
        if (key.indexOf('dg_header_bg') !== -1 || key.indexOf('dg_overlay_bg') !== -1) return true;
        var patterns = buildModuleSkipPatterns(flags || {});
        return patterns.some(function (p) { return key.indexOf(p) !== -1; });
    }

    /**
     * 从当前环境收集备份数据并打包为 v4（紧凑 JSON + mediaStore）
     */
    async function buildBackupPayload(flags) {
        flags = flags || {
            inclMsgs: true, inclSet: true, inclCustom: true, inclAnn: true,
            inclThemes: true, inclDg: true, inclStickers: true
        };
        if (restoring) throw new Error('正在恢复备份，请稍后再导出。');
        if (typeof waitForAppDataSaves === 'function') await waitForAppDataSaves();
        await global.MusicInvite?.flushDuration?.();
        if (typeof saveData === 'function' && typeof SESSION_ID !== 'undefined' && SESSION_ID) await saveData();

        var lfData = {};
        var state = { store: {}, map: new Map(), n: 0 };
        var keys = await localforage.keys();
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (shouldSkipKeyGroupChat(key, flags)) continue;
            try {
                var rawVal = await localforage.getItem(key);
                if (rawVal === null || rawVal === undefined) continue;
                if (key.startsWith('voice_blob_')) {
                    if (rawVal instanceof Blob && rawVal.size) {
                        var id = 'm' + state.n++;
                        state.store[id] = binaryToDataUrl(rawVal.type, new Uint8Array(await rawVal.arrayBuffer()));
                        lfData[key] = { __mRef: id };
                    }
                    continue;
                }
                lfData[key] = deepCloneJsonSafe(rawVal);
            } catch (e) { console.warn('[backup] 读取失败', key, e); }
        }
        var lsData = {};
        for (var j = 0; j < localStorage.length; j++) {
            var lk = localStorage.key(j);
            if (!lk || shouldSkipKeyGroupChat(lk, flags)) continue;
            try {
                lsData[lk] = localStorage.getItem(lk);
            } catch (e2) {}
        }
        if (typeof getStorageKey === 'function' && typeof SESSION_ID !== 'undefined' && SESSION_ID) {
            if (flags.inclCustom && typeof customEmojis !== 'undefined' && Array.isArray(customEmojis) &&
                (typeof hasLoadedCustomEmojis !== 'function' || hasLoadedCustomEmojis())) {
                lfData[getStorageKey('customEmojis')] = customEmojis.slice();
            }
            if (flags.inclSet && global.settings?.imagePool) {
                var settingsKey = getStorageKey('chatSettings');
                lfData[settingsKey] = {
                    ...lfData[settingsKey],
                    imagePool: deepCloneJsonSafe(global.settings.imagePool)
                };
            }
        }
        var lfOut = {};
        for (var k in lfData) {
            if (!Object.prototype.hasOwnProperty.call(lfData, k)) continue;
            lfOut[k] = extractMediaTree(lfData[k], state);
        }
        var lsOut = {};
        for (var k2 in lsData) {
            if (!Object.prototype.hasOwnProperty.call(lsData, k2)) continue;
            lsOut[k2] = processLocalStorageValueForExport(lsData[k2], state);
        }
        return {
            type: 'chatapp-backup-v4',
            formatVersion: 4,
            appName: 'ChatApp',
            timestamp: new Date().toISOString(),
            sessionId: typeof SESSION_ID !== 'undefined' ? SESSION_ID : null,
            appPrefix: typeof APP_PREFIX !== 'undefined' ? APP_PREFIX : 'CHAT_APP_V3_',
            modules: flags,
            mediaStore: state.store,
            localforage: lfOut,
            localStorage: lsOut
        };
    }

    function serializeBackupV4(payload) {
        var bom = '\uFEFF';
        return bom + JSON.stringify(payload);
    }

    function downloadBlob(blob, fileName) {
        if (typeof downloadFileFallback === 'function') {
            downloadFileFallback(blob, fileName);
            return;
        }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }

    /**
     * 从 ZIP 解析备份（v5）；若包内为旧版单 JSON（仅改扩展名等）则按其中 JSON 原样返回。
     */
    async function parseZipBackup(arrayBuffer) {
        if (typeof JSZip === 'undefined') throw new Error('JSZip 未加载，无法读取 ZIP 备份，请检查网络后刷新页面');
        var zip = await JSZip.loadAsync(arrayBuffer);
        var jsonFile = zip.file('backup.json');
        if (!jsonFile) {
            var names = Object.keys(zip.files).filter(function (n) {
                var e = zip.files[n];
                return e && !e.dir && /\.json$/i.test(n);
            });
            if (names.length === 1) jsonFile = zip.file(names[0]);
        }
        if (!jsonFile) throw new Error('ZIP 内未找到 backup.json');
        var raw = await jsonFile.async('string');
        if (raw.length && raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
        var data = JSON.parse(raw);
        var idx = data.mediaIndex;
        if (data.formatVersion === 5 && data.type === 'chatapp-backup-v5' && idx && typeof idx === 'object') {
            var built = {};
            var ids = Object.keys(idx);
            for (var i = 0; i < ids.length; i++) {
                var id = ids[i];
                var meta = idx[id];
                var path = (meta && meta.path) ? meta.path : ('media/' + id);
                var zf = zip.file(path);
                if (!zf) {
                    console.warn('[backup] ZIP 缺少媒体文件', path);
                    continue;
                }
                var mimeMeta = (meta && meta.mime) ? meta.mime : 'application/octet-stream';
                if (mimeMeta === 'text/plain+dataurl') {
                    built[id] = await zf.async('string');
                } else {
                    var ab = await zf.async('arraybuffer');
                    built[id] = binaryToDataUrl(mimeMeta, new Uint8Array(ab));
                }
            }
            var ms = data.mediaStore || {};
            for (var k in ms) {
                if (Object.prototype.hasOwnProperty.call(ms, k) && built[k] == null) built[k] = ms[k];
            }
            data.mediaStore = built;
        }
        return data;
    }

    async function loadBackupFromArrayBuffer(ab) {
        if (isZipArrayBuffer(ab)) return await parseZipBackup(ab);
        var text = new TextDecoder('utf-8', { fatal: false }).decode(ab);
        if (text.length && text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        return JSON.parse(text);
    }

    async function loadBackupFromFile(file) {
        var ab = await file.arrayBuffer();
        return await loadBackupFromArrayBuffer(ab);
    }

    async function exportBackupToFile(flags) {
        if (typeof showNotification === 'function') showNotification('正在打包备份（ZIP：结构与媒体分离）…', 'info', 4000);
        var payload = await buildBackupPayload(flags);
        var dateStr = new Date().toISOString().slice(0, 10);
        var fileNameZip = 'chatapp-backup-' + dateStr + '.zip';

        if (typeof JSZip !== 'undefined') {
            try {
                var zip = new JSZip();
                var store = payload.mediaStore || {};
                var mediaIndex = {};
                for (var sid in store) {
                    if (!Object.prototype.hasOwnProperty.call(store, sid)) continue;
                    var url = store[sid];
                    var parts = dataUrlToBinary(url);
                    var path = 'media/' + sid;
                    if (parts && parts.bytes && parts.bytes.length) {
                        zip.file(path, parts.bytes, { binary: true });
                        mediaIndex[sid] = { path: path, mime: parts.mime };
                    } else {
                        var txtPath = path + '.txt';
                        zip.file(txtPath, String(url));
                        mediaIndex[sid] = { path: txtPath, mime: 'text/plain+dataurl' };
                    }
                }
                var jsonBody = {
                    type: 'chatapp-backup-v5',
                    formatVersion: 5,
                    appName: payload.appName || 'ChatApp',
                    timestamp: payload.timestamp,
                    sessionId: payload.sessionId,
                    appPrefix: payload.appPrefix,
                    modules: payload.modules,
                    localforage: payload.localforage,
                    localStorage: payload.localStorage,
                    mediaIndex: mediaIndex
                };
                zip.file('backup.json', '\uFEFF' + JSON.stringify(jsonBody));
                var zipBlob = await zip.generateAsync({
                    type: 'blob',
                    compression: 'DEFLATE',
                    compressionOptions: { level: 6 }
                });
                if (navigator.share && /Mobile|Android|iPhone|iPad/.test(navigator.userAgent)) {
                    try {
                        var shareFile = new File([zipBlob], fileNameZip, { type: 'application/zip' });
                        if (navigator.canShare && navigator.canShare({ files: [shareFile] })) {
                            await navigator.share({
                                files: [shareFile],
                                title: '传讯全量备份',
                                text: 'ZIP 备份：' + new Date().toLocaleDateString()
                            });
                            if (typeof showNotification === 'function') showNotification('备份导出成功', 'success');
                            return;
                        }
                    } catch (e) { /* fall through */ }
                }
                downloadBlob(zipBlob, fileNameZip);
                if (typeof showNotification === 'function') {
                    showNotification('已导出 ZIP：主 JSON 不含大图，导入更不易失败', 'success', 3500);
                }
                return;
            } catch (zipErr) {
                console.error('[backup] ZIP 导出失败，回退单文件 JSON', zipErr);
                if (typeof showNotification === 'function') {
                    showNotification('ZIP 打包失败，已改为单文件 JSON（大备份可能较难解析）', 'warning', 4500);
                }
            }
        } else if (typeof showNotification === 'function') {
            showNotification('JSZip 未加载，将导出单文件 JSON', 'warning', 3000);
        }

        var str = serializeBackupV4(payload);
        var blob = new Blob([str], { type: 'application/json;charset=utf-8' });
        var fileName = 'chatapp-backup-' + dateStr + '.json';
        if (navigator.share && /Mobile|Android|iPhone|iPad/.test(navigator.userAgent)) {
            try {
                var f = new File([blob], fileName, { type: 'application/json' });
                if (navigator.canShare && navigator.canShare({ files: [f] })) {
                    await navigator.share({ files: [f], title: '传讯全量备份', text: '备份日期：' + new Date().toLocaleDateString() });
                    if (typeof showNotification === 'function') showNotification('备份导出成功', 'success');
                    return;
                }
            } catch (e2) { /* fall through */ }
        }
        downloadBlob(blob, fileName);
        if (typeof showNotification === 'function') showNotification('备份导出成功（JSON）', 'success');
    }

    function getLfSource(data) {
        if (!data || typeof data !== 'object') return {};
        var a = data.indexedDB || {};
        var b = data.localforage || {};
        var out = {};
        for (var k in a) {
            if (Object.prototype.hasOwnProperty.call(a, k)) out[k] = a[k];
        }
        for (var k2 in b) {
            if (Object.prototype.hasOwnProperty.call(b, k2)) out[k2] = b[k2];
        }
        return out;
    }

    function matchAnyNeedles(key, needles) {
        if (!key || !needles || !needles.length) return false;
        for (var i = 0; i < needles.length; i++) {
            if (key.indexOf(needles[i]) !== -1) return true;
        }
        return false;
    }

    function matchLsKey(key, cat) {
        if (!cat) return false;
        if (cat.localStorageNeedles && matchAnyNeedles(key, cat.localStorageNeedles)) return true;
        if (cat.localStoragePrefixes && cat.localStoragePrefixes.some(function (p) { return key.indexOf(p) === 0; })) return true;
        return false;
    }

    function filterLfByCategories(lf, selectedIds, categories) {
        if (!selectedIds || !selectedIds.length) return {};
        var selected = categories.filter(function (c) { return selectedIds.indexOf(c.id) !== -1; });
        var out = {};
        for (var k in lf) {
            if (!Object.prototype.hasOwnProperty.call(lf, k)) continue;
            var ok = selected.some(function (c) { return matchAnyNeedles(k, c.indexedDBNeedles); });
            if (ok) out[k] = lf[k];
        }
        return out;
    }

    function filterLsByCategories(ls, selectedIds, categories) {
        if (!selectedIds || !selectedIds.length) return {};
        var selected = categories.filter(function (c) { return selectedIds.indexOf(c.id) !== -1; });
        var out = {};
        for (var k in ls) {
            if (!Object.prototype.hasOwnProperty.call(ls, k)) continue;
            var ok = selected.some(function (c) { return matchLsKey(k, c); });
            if (ok) out[k] = ls[k];
        }
        return out;
    }

    /**
     * 将备份写入存储（已解析的对象）
     * @param {object} data 原始备份 JSON
     * @param {{ selective?: boolean, selectedCategoryIds?: string[], categories?: array }} opt
     */
    async function applyBackupToStorage(data, opt) {
        if (restoring) throw new Error('已有一份备份正在恢复。');
        restoring = true;
        try {
            if (typeof waitForAppDataSaves === 'function') await waitForAppDataSaves();
            await writeBackupToStorage(data, opt);
        } catch (error) {
            restoring = false;
            throw error;
        }
        // The restore entry points reload the page after success. Keep stale autosaves blocked until then.
    }

    async function writeBackupToStorage(data, opt) {
        opt = opt || {};
        var selective = !!opt.selective;
        var mediaStore = data.mediaStore || {};
        var lfRaw = getLfSource(data);
        var lsRaw = data.localStorage || {};

        if (selective && opt.selectedCategoryIds && opt.categories) {
            lfRaw = filterLfByCategories(lfRaw, opt.selectedCategoryIds, opt.categories);
            lsRaw = filterLsByCategories(lsRaw, opt.selectedCategoryIds, opt.categories);
        }

        var lfKeys = Object.keys(lfRaw);
        var appPfx = typeof APP_PREFIX !== 'undefined' ? APP_PREFIX : 'CHAT_APP_V3_';
        var sourcePrefix = data.appPrefix || appPfx;
        var backupSid = data.sessionId || lfRaw[sourcePrefix + 'characterSessionAnchor'] ||
            lfRaw[sourcePrefix + 'lastSessionId'] || inferBackupSessionId(lfKeys, sourcePrefix);
        var curSid = typeof SESSION_ID !== 'undefined' ? SESSION_ID : null;
        var failures = [];
        var restoredEmojiLists = new Map();
        var musicKey = sourcePrefix + musicDurationSuffix;
        var musicTotals = mergeMusicDurations(Object.create(null), lfRaw[musicKey], backupSid, curSid);
        mergeMusicDurations(musicTotals, lsRaw[musicKey], backupSid, curSid);
        if (Object.keys(musicTotals).length) await persistMusicDurations(musicTotals);

        for (var i = 0; i < lfKeys.length; i++) {
            var lk = lfKeys[i];
            if (lk === musicKey) continue;
            var targetKey = remapStorageKey(lk, sourcePrefix, appPfx, backupSid, curSid);
            var val = remapSessionReferences(lk, inlineMediaTree(lfRaw[lk], mediaStore), backupSid, curSid, sourcePrefix);
            if (lk.startsWith('voice_blob_')) {
                var audio = dataUrlToBinary(val);
                if (!audio?.bytes.length) continue;
                val = new Blob([audio.bytes], { type: audio.mime });
            }
            try {
                await localforage.setItem(targetKey, val);
                if (targetKey.startsWith(appPfx) && targetKey.endsWith('_customEmojis') && Array.isArray(val)) {
                    restoredEmojiLists.set(targetKey + 'Backup', val);
                }
            } catch (e) {
                failures.push(targetKey);
                console.warn('[backup] 写入失败', targetKey, e);
            }
        }

        for (var k in lsRaw) {
            if (!Object.prototype.hasOwnProperty.call(lsRaw, k)) continue;
            if (k === musicKey) continue;
            var targetLsKey = remapStorageKey(k, sourcePrefix, appPfx, backupSid, curSid);
            try {
                var lsv = processLocalStorageValueForImport(lsRaw[k], mediaStore);
                if (typeof lsv === 'string' && lsv.indexOf('data:image/') === 0 && lsv.length > 2000) continue;
                localStorage.setItem(targetLsKey, lsv);
            } catch (e2) {
                console.warn('[backup] localStorage 恢复失败', targetLsKey, e2);
            }
        }

        for (var [shadowKey, items] of restoredEmojiLists) {
            try {
                localStorage.removeItem(shadowKey);
                localStorage.setItem(shadowKey, JSON.stringify({ items: items }));
            } catch (error) {
                console.warn('[backup] Emoji 备用存储写入失败', error);
            }
        }

        if (curSid) {
            await localforage.setItem(appPfx + 'lastSessionId', curSid);
            await localforage.setItem(appPfx + 'characterSessionAnchor', curSid);
        }
        if (failures.length) throw new Error('有 ' + failures.length + ' 项数据未能写入，请重试恢复。');
    }

    function isFullBackupShape(d) {
        if (!d || typeof d !== 'object') return false;
        if (d.formatVersion === 5 && d.type === 'chatapp-backup-v5') return true;
        if (d.formatVersion === 4 && d.type === 'chatapp-backup-v4') return true;
        if (d.type === 'full' || (typeof d.type === 'string' && d.type.indexOf('full-backup') !== -1)) return true;
        if (d.indexedDB && typeof d.indexedDB === 'object') return true;
        if (d.localforage && typeof d.localforage === 'object') return true;
        return false;
    }

    global.ChatBackup = {
        persistMusicDurations: persistMusicDurations,
        MIN_MEDIA_CHARS: MIN_MEDIA_CHARS,
        extractMediaTree: extractMediaTree,
        inlineMediaTree: inlineMediaTree,
        buildBackupPayload: buildBackupPayload,
        exportBackupToFile: exportBackupToFile,
        loadBackupFromFile: loadBackupFromFile,
        loadBackupFromArrayBuffer: loadBackupFromArrayBuffer,
        applyBackupToStorage: applyBackupToStorage,
        isRestoring: function () { return restoring; },
        serializeBackupV4: serializeBackupV4,
        getLfSource: getLfSource,
        isFullBackupShape: isFullBackupShape,
        shouldSkipKeyGroupChat: shouldSkipKeyGroupChat,
        buildModuleSkipPatterns: buildModuleSkipPatterns
    };
})(typeof window !== 'undefined' ? window : this);
