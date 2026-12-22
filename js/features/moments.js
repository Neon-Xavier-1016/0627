// js/features/moments.js
(function() {
    'use strict';

    window.settings = window.settings || {};

    // ==================== 配置 ====================
    var CONFIG = {
        MAX_MOMENTS: 100,
        MAX_PINNED: 10,
        PARTNER_AUTO_PIN_CHANCE: 0.08,

        // 每周发帖计划：每周随机选 2~4 天，每天 1 条
        WEEKLY_MIN_DAYS: 2,
        WEEKLY_MAX_DAYS: 4,

        // 每天允许发帖的时间窗口（小时，24 小时制）
        DAILY_WINDOW_START: 9,   // 9:00
        DAILY_WINDOW_END: 22,    // 22:00

        // 调度器检查间隔
        AUTO_CHECK_INTERVAL: 30 * 1000,

        // 图片概率
        STICKER_RATIO: 0.4,

        // 评论 / 点赞回复延时：5min ~ 3h
        REPLY_DELAY_MIN: 5 * 60 * 1000,
        REPLY_DELAY_MAX: 3 * 60 * 60 * 1000,

        // 每条朋友圈最多自动回复轮次
        MAX_AUTO_REPLY_ROUNDS: 2,

        // 对方发圈自赞概率
        PARTNER_SELF_LIKE_RATIO: 0.7,

        // 图片
        IMAGE_MAX_WIDTH: 1080,
        IMAGE_QUALITY: 0.7,
        IMAGE_TARGET_SIZE: 650 * 1024,
        MAX_IMAGES: 9,
        COVER_MAX_SIZE: 5 * 1024 * 1024,
    };

    // ==================== 状态 ====================
    var moments = [];
    var pendingTasks = [];
    var scheduledMoments = [];   // 手动定时发布队列
    var redDot = false;
    let interactionView = 'feed';
    const interactionStack = [];
    const interactionDOM = {};
    const interactionSegmenter = typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    var currentFilter = 'all';
    var editingMomentId = null;
    var autoCheckTimer = null;
    var replyLibCache = [];
    var stickerCache = [];

    // 每周计划：{ weekKey: '2025-W35', days: [{ date: '2025-08-26', time: 1756... }, ...] }
    var weeklyPlan = null;

    var dom = {
        modal: null,
        list: null,
        unreadBanner: null,
        entryBtn: null,
        coverImg: null,
        userAvatar: null,
        userName: null,
        editorModal: null,
    };

    // ==================== 工具函数 ====================
    function generateId() {
        return 'm_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
    }
    function generateCommentId() {
        return 'c_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
    }
    function generateTaskId() {
        return 'task_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
    }
    function generateScheduledId() {
        return 'sch_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
    }
    function randomInt(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }
    function showToast(msg) {
        if (window.showNotification) window.showNotification(msg, 'info');
        else console.log('[朋友圈]', msg);
    }
    function formatTime(timestamp) {
        var now = Date.now();
        var diff = now - timestamp;
        var seconds = Math.floor(diff / 1000);
        var minutes = Math.floor(seconds / 60);
        var hours = Math.floor(minutes / 60);
        var days = Math.floor(hours / 24);
        var date = new Date(timestamp);
        var year = date.getFullYear();
        var month = String(date.getMonth() + 1).padStart(2, '0');
        var day = String(date.getDate()).padStart(2, '0');
        var hh = String(date.getHours()).padStart(2, '0');
        var mm = String(date.getMinutes()).padStart(2, '0');
        if (seconds < 60) return '刚刚';
        if (minutes < 60) return minutes + '分钟前';
        if (hours < 24) return hours + '小时前';
        if (days === 1) return '昨天 ' + hh + ':' + mm;
        if (days < 7) return days + '天前';
        if (year === new Date(now).getFullYear()) {
            return month + '月' + day + '日 ' + hh + ':' + mm;
        }
        return year + '年' + month + '月' + day + '日 ' + hh + ':' + mm;
    }
    function formatDateTime(ts) {
        var d = new Date(ts);
        var M = String(d.getMonth() + 1).padStart(2, '0');
        var D = String(d.getDate()).padStart(2, '0');
        var h = String(d.getHours()).padStart(2, '0');
        var m = String(d.getMinutes()).padStart(2, '0');
        return M + '-' + D + ' ' + h + ':' + m;
    }

    // ==================== 每周计划 ====================
    function getWeekKey(date) {
        var d = date ? new Date(date) : new Date();
        d.setHours(0, 0, 0, 0);
        // 以周一为一周开始
        var day = d.getDay();
        var diff = (day === 0 ? -6 : 1 - day);
        d.setDate(d.getDate() + diff);
        var year = d.getFullYear();
        var startOfYear = new Date(year, 0, 1);
        var week = Math.ceil(((d - startOfYear) / 86400000 + startOfYear.getDay() + 1) / 7);
        return year + '-W' + String(week).padStart(2, '0');
    }

    function getWeekStartDate(date) {
        var d = date ? new Date(date) : new Date();
        d.setHours(0, 0, 0, 0);
        var day = d.getDay();
        var diff = (day === 0 ? -6 : 1 - day);
        d.setDate(d.getDate() + diff);
        return d;
    }

    /**
     * 生成本周计划：随机选 N 天，每天一个随机时间点
     */
    function buildWeeklyPlan(weekKey, date, startsAt = null) {
        var weekStart = getWeekStartDate(date);

        var dayCount = randomInt(CONFIG.WEEKLY_MIN_DAYS, CONFIG.WEEKLY_MAX_DAYS);

        // 候选天：本周一到周日
        var candidates = [];
        for (var i = 0; i < 7; i++) {
            var d = new Date(weekStart);
            d.setDate(weekStart.getDate() + i);
            const start = new Date(d);
            start.setHours(CONFIG.DAILY_WINDOW_START, 0, 0, 0);
            const end = new Date(d);
            end.setHours(CONFIG.DAILY_WINDOW_END, 0, 0, 0);
            const firstMinute = Math.ceil(Math.max(start.getTime(), startsAt ?? 0) / 60000);
            const lastMinute = Math.ceil(end.getTime() / 60000) - 1;
            if (firstMinute <= lastMinute) candidates.push({ date: d, firstMinute, lastMinute });
        }

        const wallDays = new Set((window.MessageCards?.scheduledPostTimes?.() || [])
            .map(time => new Date(time).toDateString()));
        const preferred = candidates.filter(slot => !wallDays.has(slot.date.toDateString()));
        const overlapping = candidates.filter(slot => wallDays.has(slot.date.toDateString()));
        const chosenDays = [];
        while (chosenDays.length < dayCount && (preferred.length || overlapping.length)) {
            const pool = preferred.length ? preferred : overlapping;
            chosenDays.push(pool.splice(randomInt(0, pool.length - 1), 1)[0]);
        }

        // 为每天生成一个时间点
        var days = chosenDays.map(function({ date: d, firstMinute, lastMinute }) {
            return {
                date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
                time: randomInt(firstMinute, lastMinute) * 60000,
                published: false,
            };
        });

        // 按时间排序
        days.sort(function(a, b) { return a.time - b.time; });

        return { weekKey: weekKey, weekStart: weekStart.getTime(), days: days };
    }

    function loadWeeklyPlan() {
        return localforage.getItem('momentWeeklyPlan').then(function(data) {
            weeklyPlan = data || null;
            return weeklyPlan;
        });
    }
    function saveWeeklyPlan() {
        return localforage.setItem('momentWeeklyPlan', weeklyPlan);
    }

    /**
     * 首次创建计划；跨周的旧计划留给检查器补发
     */
    function ensureWeeklyPlan() {
        if (!weeklyPlan) {
            const startedAt = Date.now();
            weeklyPlan = { ...buildWeeklyPlan(getWeekKey(startedAt), startedAt, startedAt + 1), startedAt };
            saveWeeklyPlan();
            console.log('[朋友圈] 已生成本周发帖计划:', weeklyPlan.days.map(function(d) {
                return d.date + ' ' + formatDateTime(d.time);
            }));
        }
        return weeklyPlan;
    }

    // ==================== 字卡库 / 表情库 兼容层 ====================
    function normalizeReplyLibrary(raw) {
        if (!Array.isArray(raw)) return [];
        var out = [];
        for (var i = 0; i < raw.length; i++) {
            var item = raw[i];
            var text = '';
            if (typeof item === 'string') text = item;
            else if (item && typeof item === 'object') {
                text = item.text || item.content || item.card || '';
            }
            if (text && String(text).trim()) out.push(String(text).trim());
        }
        return out;
    }

    function findReplyLibraryFromWindow() {
        var candidates = [
            window._customReplies,
            window.replyLibrary,
            window.replyCards,
            window.customReplies,
            window.settings && window.settings._customReplies,
            window.settings && window.settings.replyLibrary,
        ];
        for (var i = 0; i < candidates.length; i++) {
            var normalized = normalizeReplyLibrary(candidates[i]);
            if (normalized.length > 0) return normalized;
        }
        return [];
    }

    function findStickerLibraryFromWindow() {
        var candidates = [
            window.partnerStickerLibrary,
            window.stickerLibrary,
            window.settings && window.settings.partnerStickerLibrary,
            window.settings && window.settings.stickerLibrary,
        ];
        for (var i = 0; i < candidates.length; i++) {
            var c = candidates[i];
            if (Array.isArray(c) && c.length > 0) return c;
        }
        return [];
    }

    function loadLibsFromStorage() {
        return localforage.keys().then(function(keys) {
            var replyKey = null;
            var partnerStickerKey = null;

            for (var i = 0; i < keys.length; i++) {
                var k = keys[i];
                if (/_customReplies$/.test(k)) replyKey = k;
                if (k.indexOf('myStickerLibrary') !== -1) continue;
                if (/_stickerLibrary$/.test(k) || k === 'stickerLibrary') {
                    partnerStickerKey = k;
                }
            }

            var tasks = [];
            if (replyKey) {
                tasks.push(localforage.getItem(replyKey).then(function(data) {
                    var normalized = normalizeReplyLibrary(data);
                    if (normalized.length > 0) replyLibCache = normalized;
                }));
            }
            if (partnerStickerKey) {
                tasks.push(localforage.getItem(partnerStickerKey).then(function(data) {
                    if (Array.isArray(data) && data.length > 0) {
                        stickerCache = data;
                        console.log('[朋友圈] 已加载对方表情库，共', data.length, '条');
                    }
                }));
            }
            return Promise.all(tasks);
        }).catch(function(err) {
            console.warn('[朋友圈] 从存储读库失败:', err);
        });
    }

    function getMomentMainCards() {
        if (typeof customReplies !== 'undefined' && Array.isArray(customReplies)) return customReplies;
        var fromWindow = findReplyLibraryFromWindow();
        if (fromWindow.length > 0) replyLibCache = fromWindow;
        return replyLibCache;
    }
    function getReplyLibrary() {
        return getLetterReplyPool(getMomentMainCards());
    }
    function getStickerLibrary() {
        var fromWindow = findStickerLibraryFromWindow();
        if (fromWindow.length > 0) {
            stickerCache = fromWindow;
            return fromWindow;
        }
        return stickerCache;
    }

    function getRandomReplyCards(count) {
        return drawSceneReplyCards(count, getMomentMainCards(), [], true);
    }
    function getRandomSticker(roleId) {
        var lib = window.StickerAssets?.available(roleId) || getStickerLibrary();
        if (!lib.length) return null;
        return lib[randomInt(0, lib.length - 1)];
    }

    // ==================== 头像辅助 ====================
    function getAvatar(publisher) {
        var avatar = '';
        if (publisher === 'me') {
            avatar = localStorage.getItem('myAvatar') || (window.settings ? window.settings.myAvatar : '') || '';
        } else if (publisher === 'partner') {
            avatar = localStorage.getItem('partnerAvatar') || (window.settings ? window.settings.partnerAvatar : '') || '';
        }
        if (!avatar) {
            avatar = 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'%23ccc\'%3E%3Ccircle cx=\'12\' cy=\'12\' r=\'10\'/%3E%3C/svg%3E';
        }
        return avatar;
    }

    // ==================== 聊天头像设置联动 ====================
    var chatAvatarSettings = {
        size: 36,
        myShape: 'circle',
        partnerShape: 'circle',
        cornerRadius: 8,
    };

    function loadChatAvatarSettings() {
        var src = (window.settings && typeof window.settings === 'object') ? window.settings : {};

        var size = parseInt(src.inChatAvatarSize, 10);
        if (!size || isNaN(size)) size = 36;

        var myShape = src.myAvatarShape || 'circle';
        var partnerShape = src.partnerAvatarShape || src.myAvatarShape || 'circle';

        var r = src.inChatAvatarCornerRadius;
        if (r === undefined) r = src.myAvatarCornerRadius;
        if (r === undefined) r = src.avatarCornerRadius;
        if (r === undefined) r = src.cornerRadius;
        r = parseInt(r, 10);
        if (isNaN(r)) r = 8;

        chatAvatarSettings.size = size;
        chatAvatarSettings.myShape = myShape;
        chatAvatarSettings.partnerShape = partnerShape;
        chatAvatarSettings.cornerRadius = r;

        return Promise.resolve(chatAvatarSettings);
    }

    function getMomentAvatarStyle(publisher) {
        var shape = publisher === 'me' ? chatAvatarSettings.myShape : chatAvatarSettings.partnerShape;
        var borderRadius = shape === 'circle' ? '50%' : (chatAvatarSettings.cornerRadius + 'px');
        return {
            width: chatAvatarSettings.size + 'px',
            height: chatAvatarSettings.size + 'px',
            borderRadius: borderRadius,
        };
    }

    // ==================== 数据持久化 ====================
    function saveMoments() { return localforage.setItem('moments', moments); }
    function currentMomentUserName() {
        return window.settings?.myName || localStorage.getItem('myName') || '我';
    }

    function currentMomentPartnerName() {
        return window.settings?.partnerName || localStorage.getItem('partnerName') || '梦角';
    }

    function momentPartnerDisplayName(roleId, savedName) {
        const conversations = window.XavierConversations;
        if (!roleId || roleId === conversations?.primaryId()) return currentMomentPartnerName();
        const name = conversations?.profile(roleId)?.name;
        if (name) return name;
        return conversations?.profiles().length === 1 ? currentMomentPartnerName() : savedName || currentMomentPartnerName();
    }

    function momentCommentDisplayName(comment) {
        if (comment.sender === 'me') return currentMomentUserName();
        if (comment.sender === 'partner' || comment.partnerId || comment.isAutoReply) {
            return momentPartnerDisplayName(comment.partnerId, comment.senderName);
        }
        return comment.senderName || comment.sender || currentMomentPartnerName();
    }

    function backfillMomentInteractionRoles() {
        const conversations = window.XavierConversations;
        const rolesByName = new Map();
        const rememberRole = (name, id) => {
            if (!name || !id) return;
            if (!rolesByName.has(name)) rolesByName.set(name, new Set());
            rolesByName.get(name).add(id);
        };
        for (const role of conversations?.profiles() || []) rememberRole(role.name, role.id);
        for (const moment of moments) {
            if (moment.publisher === 'partner') rememberRole(moment.publisherName, moment.partnerId);
            for (const comment of moment.comments || []) {
                if (comment.sender !== 'me') rememberRole(comment.senderName || comment.sender, comment.partnerId);
            }
        }
        let changed = false;
        for (const moment of moments) {
            for (const comment of moment.comments || []) {
                if (comment.sender === 'me' || comment.partnerId) continue;
                const roles = rolesByName.get(comment.senderName || comment.sender);
                if (roles?.size !== 1) continue;
                comment.partnerId = roles.values().next().value;
                changed = true;
            }
            if (!moment.likes) continue;
            moment.likes = moment.likes.map(like => {
                if (typeof like !== 'string' || like === 'me' || like === 'partner') return like;
                const roles = rolesByName.get(like);
                if (roles?.size !== 1) return like;
                changed = true;
                return { roleId: roles.values().next().value, name: like };
            });
        }
        return changed;
    }

    function momentLikeName(like) {
        if (like === 'me') return currentMomentUserName();
        if (like === 'partner') return currentMomentPartnerName();
        if (typeof like === 'string') return like;
        return like?.roleId ? momentPartnerDisplayName(like.roleId, like.name) : like?.name;
    }

    async function loadMoments() {
        moments = (await localforage.getItem('moments')) || [];
        let migrated = false;
        for (const moment of moments) {
            if (!Object.hasOwn(moment, 'isFavorited')) continue;
            moment.isPinned ??= Boolean(moment.isFavorited);
            delete moment.isFavorited;
            delete moment.favoritedAt;
            migrated = true;
        }
        if (backfillMomentInteractionRoles() || migrated) {
            try { await saveMoments(); }
            catch (error) { console.warn('[朋友圈] 点赞角色保存失败', error); }
        }
        return moments;
    }
    function savePendingTasks() { return localforage.setItem('pendingTasks', pendingTasks); }
    function loadPendingTasks() { return localforage.getItem('pendingTasks').then(function(data) { pendingTasks = data || []; return pendingTasks; }); }
    function saveRedDot() { return localforage.setItem('momentRedDot', redDot); }
    function loadRedDot() { return localforage.getItem('momentRedDot').then(function(data) { redDot = !!data; return redDot; }); }

    function saveScheduledMoments() {
        var plain = scheduledMoments.map(function(t) {
            return {
                id: t.id,
                momentData: t.momentData,
                publishAt: t.publishAt,
            };
        });
        return localforage.setItem('scheduledMoments', plain);
    }
    function loadScheduledMoments() {
        return localforage.getItem('scheduledMoments').then(function(data) {
            scheduledMoments = (data || []).map(function(t) {
                t._timeoutId = null;
                return t;
            });
            return scheduledMoments;
        });
    }

    // ==================== 排序 ====================
    function getSortedMoments() {
        return moments.filter(moment => !moment.deleted).reverse().sort((a, b) =>
            b.timestamp - a.timestamp ||
            (b.createdAt ?? b.timestamp) - (a.createdAt ?? a.timestamp));
    }
    function getFilteredMoments() {
        var sorted = getSortedMoments();
        if (currentFilter === 'me') return sorted.filter(function(m) { return m.publisher === 'me'; });
        if (currentFilter === 'partner') return sorted.filter(function(m) { return m.publisher === 'partner'; });
        return sorted;
    }

    // ==================== 渲染卡片 ====================
    function escapeMomentText(text) {
        return String(text ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;', "'":'&#39;'}[character]));
    }

    function commentComposer(placeholder, hidden) {
        return '<div class="moment-comment-input"' + (hidden ? ' hidden' : '') + '>' +
            '<div class="moment-comment-controls">' +
                '<textarea class="comment-input-field" rows="3" aria-label="' + placeholder + '" placeholder="' + placeholder + '"></textarea>' +
                '<button type="button" class="moment-sticker-toggle" aria-label="表情包" aria-expanded="false">' +
                    '<i class="far fa-smile" aria-hidden="true"></i></button>' +
                '<button type="button" class="comment-send-btn" disabled>发送</button>' +
            '</div>' +
            '<div class="moment-sticker-selection" hidden><img alt="已选表情包">' +
                '<button type="button" class="moment-sticker-remove" aria-label="移除已选表情包">×</button></div>' +
            '<div class="moment-sticker-panel" hidden></div>' +
        '</div>';
    }

    function commentStickerLibrary(tab, roleId) {
        if (tab === 'mine') return window.myStickerLibrary || [];
        return window.StickerAssets?.available(roleId) || getStickerLibrary();
    }

    function renderStickerPicker(area, tab) {
        const moment = moments.find(m => m.id === area.closest('.moment-card').dataset.momentId);
        const parent = moment?.comments?.find(c => c.id === area._commentAction?.commentId);
        const library = commentStickerLibrary(tab, parent?.partnerId || moment?.partnerId);
        area._stickerTab = tab;
        area._stickerChoices = library;
        area.querySelector('.moment-sticker-panel').innerHTML = '<div class="moment-sticker-tabs">' +
            '<button type="button" data-sticker-tab="mine" aria-pressed="' + (tab === 'mine') + '">我的</button>' +
            '<button type="button" data-sticker-tab="partner" aria-pressed="' + (tab === 'partner') + '">对方的</button>' +
            '</div>' +
            (library.length ? '<div class="moment-sticker-grid">' + library.map(function(src, index) {
                return '<button type="button" data-sticker-index="' + index + '" aria-pressed="' +
                    (src === area._selectedSticker) + '" aria-label="选择表情包 ' + (index + 1) + '">' +
                    '<img alt="" loading="lazy" src="' + escapeMomentText(src) + '"></button>';
            }).join('') + '</div>' : '<p>这个表情库还是空的</p>');
    }

    function updateCommentComposer(area) {
        const selected = area._selectedSticker;
        const preview = area.querySelector('.moment-sticker-selection');
        preview.hidden = !selected;
        const img = preview.querySelector('img');
        if (selected) {
            if (img.getAttribute('src') !== selected) img.src = selected;
        } else {
            img.removeAttribute('src');
        }
        area.querySelector('.comment-send-btn').disabled =
            area._sending || (!selected && !area.querySelector('textarea').value.trim());
    }

    function toggleStickerPicker(area, open) {
        const panel = area.querySelector('.moment-sticker-panel');
        panel.hidden = !open;
        area.querySelector('.moment-sticker-toggle').setAttribute('aria-expanded', String(open));
        if (open) renderStickerPicker(area, area._stickerTab || 'mine');
        else panel.replaceChildren();
    }

    function closeCommentComposer(area) {
        if (area._commentAction) {
            area.previousElementSibling.hidden = false;
            area.remove();
            return;
        }
        area.hidden = true;
        area.querySelector('textarea').value = '';
        area._selectedSticker = null;
        toggleStickerPicker(area, false);
        updateCommentComposer(area);
    }

    function renderMomentCard(moment, detail = false, viewer) {
        var avStyle = getMomentAvatarStyle(moment.publisher);
        var isMe = moment.publisher === 'me';
        const owner = momentOwner(moment);
        const author = viewer?.profile(owner) || albumProfile(owner);
        const name = author.name;
        const avatarUrl = author.avatar;
        const recoveredOnAnotherDay = moment.isGenerated && moment.createdAt &&
            new Date(moment.createdAt).toDateString() !== new Date(moment.timestamp).toDateString();
        const timeStr = recoveredOnAnotherDay ? formatDateTime(moment.timestamp) : formatTime(moment.timestamp);

        var likes = moment.likes || [];
        var isLiked = viewer ? phoneLiked(moment,viewer.id) : likes.indexOf('me') > -1;
        var comments = moment.comments || [];

        var isDark = false;
        try {
            var bg = window.getComputedStyle(document.body).backgroundColor;
            var rgb = bg.match(/\d+/g);
            if (rgb && rgb.length >= 3) {
                isDark = (parseInt(rgb[0]) + parseInt(rgb[1]) + parseInt(rgb[2]) < 384);
            }
        } catch (e) {}

        var interactionBg = isDark ? 'rgba(255, 255, 255, 0.08)' : '#F7F7F7';
        var nameColor = isDark ? '#7d90b8' : '#576b95';
        var interactionNameColor = isDark ? nameColor : '#41577f';
        var textColor = isDark ? '#d1d1d1' : 'var(--text-primary)';

        // 1. 点赞
        var likesHtml = '';
        if (likes.length > 0) {
            var names = [...new Set(likes.map(like => viewer && like === 'me' ? viewer.profile('me').name : momentLikeName(like)).filter(Boolean))];
            likesHtml = '<div class="moment-likes-row' + (detail ? ' moment-detail-likes' : '') + '" style="display:flex;align-items:center;padding:0;font-size:13px;line-height:1.6;">' +
                '<i class="far fa-heart" style="color:' + interactionNameColor + ';margin-right:4px;font-size:13px;"></i>' +
                '<span style="color:' + interactionNameColor + ';font-weight:700;">' + (detail ? detailLikeAvatars(likes) : names.map(escapeMomentText).join('、')) + '</span>' +
                '</div>';
        }

        // 2. 操作菜单
        var actionMenuHtml =
            '<div class="moment-action-menu">' +
                '<button type="button" class="moment-menu-trigger" aria-label="点赞和评论" aria-expanded="false">' +
                    '<span aria-hidden="true">··</span></button>' +
                '<div class="moment-menu-popup" hidden>' +
                    '<button type="button" class="menu-action-like" data-moment-id="' + moment.id + '">' +
                        '<i class="' + (isLiked ? 'fas' : 'far') + ' fa-heart" aria-hidden="true"></i>' + (isLiked ? '取消' : '赞') +
                    '</button>' +
                    '<button type="button" class="menu-action-comment" data-moment-id="' + moment.id + '">' +
                        '<i class="far fa-comment" aria-hidden="true"></i>评论' +
                    '</button>' +
                '</div>' +
            '</div>';

        // 3. 图片
        var imagesHtml = '';
        if (moment.images && moment.images.length) {
            var count = moment.images.length;
            if (count === 1) {
                var src = moment.images[0];
                imagesHtml = '<div class="moment-single-image" style="margin-top:8px;border-radius:6px;overflow:hidden;display:inline-block;">' +
                    '<img src="' + src + '" style="max-width:180px;max-height:240px;width:auto;height:auto;display:block;cursor:pointer;" data-src="' + src + '" loading="lazy">' +
                    '</div>';
            } else {
                var gridClass = 'moment-grid-' + ((count === 2 || count === 4) ? '2' : '3');
                imagesHtml = '<div class="moment-images ' + gridClass + '" style="max-width:200px;margin-top:8px;">';
                moment.images.forEach(function(img) {
                    imagesHtml += '<div class="moment-image" data-src="' + img + '"><img src="' + img + '" loading="lazy" style="cursor:pointer;"></div>';
                });
                imagesHtml += '</div>';
            }
        }

        // 4. 评论
        var commentsHtml = '';
        if (comments.length > 0) {
            var escapeText = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
            var nameHtml = name => '<span style="color:' + interactionNameColor + ';font-weight:700;">' + escapeText(name) + '</span>';
            commentsHtml = '<div class="moment-comments" style="margin-top:0;">';
            comments.forEach(function(comment) {
                var cName = viewer && comment.sender === 'me' ? viewer.profile('me').name : momentCommentDisplayName(comment);
                var replyName = '';
                if (comment.replyToCommentId) {
                    var parent = comments.find(function(c) { return c.id === comment.replyToCommentId; });
                    if (parent) replyName = viewer && parent.sender === 'me' ? viewer.profile('me').name : momentCommentDisplayName(parent);
                }
                var prefix = replyName
                    ? nameHtml(cName) + ' 回复 ' + nameHtml(replyName) + '：'
                    : nameHtml(cName + '：');

                commentsHtml += '<div class="moment-comment" data-comment-id="' + comment.id + '" style="display:flex;align-items:flex-start;padding:6px 0 2px 0;font-size:13px;line-height:1.5;">' +
                    '<div class="moment-comment-trigger" tabindex="0" role="button" aria-haspopup="dialog" style="flex:1;min-width:0;color:' + textColor + ';overflow-wrap:anywhere;touch-action:manipulation;cursor:pointer;">' +
                        prefix + '<span style="white-space:pre-wrap;">' + escapeText(comment.text) + '</span>' +
                        (comment.sticker ? '<img class="moment-comment-sticker" src="' + escapeMomentText(comment.sticker) + '" alt="表情包" loading="lazy">' : '') +
                    '</div>' +
                    '</div>';
            });
            commentsHtml += '</div>';
        }

        var interactionHtml = likes.length || comments.length
            ? '<div class="moment-interaction moment-interaction-box" style="background:' + interactionBg + '">' +
                likesHtml + commentsHtml + '</div>'
            : '';

        return '<article class="moment-card' + (detail ? ' moment-detail-card' : '') + '" tabindex="0" aria-label="' + escapeMomentText(name + '的动态') +
            '" aria-haspopup="dialog" data-moment-id="' + escapeMomentText(moment.id) + '">' +
            '<button type="button" class="moment-author-avatar" aria-label="' + escapeMomentText(name + '的主页') +
                '"><img class="moment-avatar" alt="" src="' + escapeMomentText(avatarUrl) +
                '" style="width:' + avStyle.width + ';height:' + avStyle.height + ';border-radius:' + avStyle.borderRadius + ';"></button>' +
            '<button type="button" class="moment-name moment-author-name" style="color:' + nameColor + ';">' + escapeMomentText(name) + '</button>' +
            (moment.content ? '<div class="moment-copy' + (detail ? ' moment-copy-expanded' : '') + (moment.images?.length ? ' moment-copy-with-images' : '') + '">' +
                '<div class="moment-content" style="color:' + textColor + ';">' + escapeMomentText(moment.content) + '</div>' +
                '<button type="button" class="moment-expand-text" aria-expanded="false" style="color:' + nameColor + ';" hidden>全文</button></div>' : '') +
            imagesHtml +
            '<div class="moment-meta"><span class="moment-time">' + timeStr + '</span>' + (detail && moment.isPinned ? pinIcon() : '') + actionMenuHtml + '</div>' +
            interactionHtml +
            (viewer ? '' : commentComposer('写评论…', true)) +
            '</article>';
    }

    // ==================== 图片预览 ====================
    function showImagePreview(src) {
        var existing = document.querySelector('.moments-image-preview-overlay');
        if (existing) {
            document.body.removeChild(existing);
            var eImg = existing.querySelector('img');
            if (eImg && eImg.src === src) return;
        }

        var overlay = document.createElement('div');
        overlay.className = 'moments-image-preview-overlay';
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0);z-index:99999;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background 0.3s ease;';

        var img = document.createElement('img');
        img.src = src;
        img.style.cssText = 'max-width:95vw;max-height:95vh;object-fit:contain;border-radius:6px;box-shadow:0 8px 48px rgba(0,0,0,0.6);opacity:0;transform:scale(0.92);transition:opacity 0.3s ease,transform 0.3s ease;';
        img.onclick = function(e) { e.stopPropagation(); };

        var closeBtn = document.createElement('button');
        closeBtn.innerHTML = '✕';
        closeBtn.style.cssText = 'position:absolute;top:20px;right:24px;width:40px;height:40px;border:none;border-radius:50%;background:rgba(0,0,0,0.5);color:#fff;font-size:20px;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:100000;';
        closeBtn.onclick = function(e) { e.stopPropagation(); if (document.body.contains(overlay)) document.body.removeChild(overlay); };

        overlay.appendChild(img);
        overlay.appendChild(closeBtn);
        document.body.appendChild(overlay);

        requestAnimationFrame(function() {
            overlay.style.background = 'rgba(0,0,0,0.85)';
            img.style.opacity = '1';
            img.style.transform = 'scale(1)';
        });

        overlay.onclick = function(e) {
            if (e.target === overlay && document.body.contains(overlay)) {
                document.body.removeChild(overlay);
            }
        };
        var keyHandler = function(e) {
            if (e.key === 'Escape' && document.body.contains(overlay)) {
                document.body.removeChild(overlay);
                document.removeEventListener('keydown', keyHandler);
            }
        };
        document.addEventListener('keydown', keyHandler);
    }

    // ==================== 渲染入口 ====================
    const renderedParts = new WeakMap();
    let textMeasureFrame;
    let modalVisibilityObserver;

    function setMomentTextExpanded(copy, expanded) {
        const button = copy.querySelector('.moment-expand-text');
        copy.classList.toggle('moment-copy-expanded', expanded);
        button.setAttribute('aria-expanded', String(expanded));
        button.textContent = expanded ? '收起' : '全文';
    }

    function bindMomentModalVisibility(modal) {
        modalVisibilityObserver?.disconnect();
        if (!modal) return;
        modalVisibilityObserver = new MutationObserver(() => {
            if (modal.style.display !== 'none') return;
            dom.list?.querySelectorAll('.moment-copy-expanded').forEach(copy => setMomentTextExpanded(copy, false));
            if (album.root) resetAlbum();
            feedLimit = 20;
        });
        modalVisibilityObserver.observe(modal, { attributes: true, attributeFilter: ['style'] });
    }

    function measureMomentText(copy) {
        const text = copy.querySelector('.moment-content');
        const button = copy.querySelector('.moment-expand-text');
        button.hidden = button.getAttribute('aria-expanded') !== 'true' && text.scrollHeight <= text.clientHeight;
    }

    function queueMomentTextMeasure() {
        if (textMeasureFrame != null) return;
        textMeasureFrame = requestAnimationFrame(() => {
            textMeasureFrame = null;
            dom.list?.querySelectorAll('.moment-copy').forEach(measureMomentText);
        });
    }

    function setReactionMenu(popup, open) {
        popup.hidden = !open;
        popup.parentElement.querySelector('.moment-menu-trigger').setAttribute('aria-expanded', String(open));
    }

    function syncMomentChildren(parent, next) {
        const key = element => element.dataset.commentId || element.classList[0];
        const existing = new Map(Array.from(parent.children, child => [key(child), child]));
        const wanted = new Set(Array.from(next.children, key));
        for (const [id, child] of existing) {
            if (!wanted.has(id)) child.remove();
        }
        let position = parent.firstElementChild;
        for (const candidate of Array.from(next.children)) {
            const previous = existing.get(key(candidate));
            let current = previous;
            if (previous?.matches('.moment-interaction, .moment-comments')) {
                if (previous.className !== candidate.className) previous.className = candidate.className;
                if (previous.hidden !== candidate.hidden) previous.hidden = candidate.hidden;
                if (previous.style.cssText !== candidate.style.cssText) previous.style.cssText = candidate.style.cssText;
                syncMomentChildren(previous, candidate);
            } else if (!previous?.matches('.moment-comment-input') && !previous?.querySelector('.moment-comment-input')) {
                const markup = candidate.outerHTML;
                if (!previous || (renderedParts.get(previous) || previous.outerHTML) !== markup) {
                    current = candidate;
                    if (previous) {
                        if (position === previous) position = candidate;
                        previous.replaceWith(candidate);
                    }
                }
                renderedParts.set(current, markup);
            }
            if (current !== position) parent.insertBefore(current, position);
            position = current.nextElementSibling;
        }
    }

    function updateMomentCard(moment, existing, detail = false) {
        const template = document.createElement('template');
        template.innerHTML = renderMomentCard(moment, detail);
        const next = template.content.firstElementChild;
        if (!existing) {
            Array.from(next.children).forEach(child => renderedParts.set(child, child.outerHTML));
            return next;
        }
        if (existing.style.cssText !== next.style.cssText) existing.style.cssText = next.style.cssText;
        syncMomentChildren(existing, next);
        return existing;
    }

    function refreshMomentCard(moment) {
        renderInteractionMessages();
        const page = album.stack.at(-1);
        if (page?.type === 'detail' && page.id === String(moment.id)) renderAlbum();
        const card = Array.from(dom.list?.children || []).find(el => el.dataset.momentId === moment.id);
        if (card) {
            updateMomentCard(moment, card);
            queueMomentTextMeasure();
        }
    }

    const album = { stack: [], root: null, body: null, title: null, coverClick: null };
    const albumCovers = new Map();
    let coverPickerOwner = 'me';
    let momentProfileSignatures;
    let signatureLoad;
    let signatureWrite = Promise.resolve();
    let feedLimit = 20;

    function momentOwner(moment) {
        if (moment.publisher === 'me') return 'me';
        const conversations = window.XavierConversations;
        if (moment.partnerId && (!conversations?.primaryId() || conversations.profile(moment.partnerId))) return moment.partnerId;
        return conversations?.primaryId() || 'partner';
    }

    function albumProfile(owner) {
        const cover = dom.coverImg?.getAttribute('src');
        if (owner === 'me') return { name: currentMomentUserName(), avatar: getAvatar('me'), cover };
        const role = window.XavierConversations?.profile(owner);
        const primary = owner === window.XavierConversations?.primaryId();
        return {
            name: primary ? currentMomentPartnerName() : role?.name || currentMomentPartnerName(),
            avatar: primary ? getAvatar('partner') : role?.avatar || getAvatar('partner'),
            cover: albumCovers.get(owner) || cover
        };
    }

    function loadProfileSignatures() {
        return signatureLoad ??= localforage.getItem('momentProfileSignatures')
            .then(saved => { momentProfileSignatures = saved || {}; })
            .catch(error => {
                momentProfileSignatures = {};
                console.error('朋友圈个签加载失败:', error);
            });
    }

    function saveProfileSignatures() {
        const snapshot = { ...momentProfileSignatures };
        signatureWrite = signatureWrite.catch(() => {}).then(() => localforage.setItem('momentProfileSignatures', snapshot));
        return signatureWrite;
    }

    function profileSignature(owner) {
        return momentProfileSignatures?.[owner]?.text || '';
    }

    function refreshPartnerSignatures() {
        if (!momentProfileSignatures || typeof customMottos === 'undefined' || !Array.isArray(customMottos)) return;
        const pool = [...new Set(customMottos.filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean))];
        if (!pool.length) return;
        const week = getWeekKey();
        let changed = false;
        for (const role of window.XavierConversations?.profiles() || []) {
            if (window.GameQuiet?.isPartner(role.id)) continue;
            const previous = momentProfileSignatures[role.id];
            if (previous?.week === week) continue;
            const text = previous?.text || '';
            const choices = pool.filter(value => value !== text);
            const next = Math.random() < .5 && choices.length ? choices[Math.floor(Math.random() * choices.length)] : text;
            momentProfileSignatures[role.id] = { text: next, week };
            changed = true;
        }
        if (!changed) return;
        saveProfileSignatures().catch(error => console.error('朋友圈个签保存失败:', error));
        if (album.stack.at(-1)?.type === 'profile') renderAlbum();
    }

    function showAlbumProfileMenu() {
        showContextMenu([
            { label: '编辑个签', action: () => {
                const roles = window.XavierConversations?.profiles() || [];
                showContextMenu([
                    ...roles.map(role => ({ label: role.name + '的个签', action: () => editProfileSignature(role.id) })),
                    { label: '我的个签', action: () => editProfileSignature('me') }
                ]);
            } },
            { label: '全部互动消息', action: () => openInteractionView('history') }
        ]);
    }

    async function editProfileSignature(owner) {
        await loadProfileSignatures();
        const name = owner === 'me' ? '我' : albumProfile(owner).name;
        if (document.querySelector('.moment-signature-dialog[open]')) return;
        const dialog = document.createElement('dialog');
        dialog.className = 'moment-signature-dialog';
        dialog.setAttribute('aria-labelledby', 'moment-signature-title');
        dialog.innerHTML = '<form><h2 id="moment-signature-title"></h2>' +
            '<textarea aria-labelledby="moment-signature-title" rows="3" placeholder="留空可清除"></textarea>' +
            '<div class="moment-signature-actions"><button type="button" class="modal-btn modal-btn-secondary">取消</button>' +
            '<button type="submit" class="modal-btn modal-btn-primary">保存</button></div></form>';
        dialog.querySelector('h2').textContent = owner === 'me' ? '我的个签' : name + '的个签';
        const input = dialog.querySelector('textarea');
        input.value = profileSignature(owner);
        const submit = dialog.querySelector('[type=submit]');
        dialog.querySelector('[type=button]').onclick = () => dialog.close();
        dialog.querySelector('form').onsubmit = async event => {
            event.preventDefault();
            if (submit.disabled) return;
            submit.disabled = true;
            const previous = momentProfileSignatures[owner];
            momentProfileSignatures[owner] = { text: input.value.trim(), week: getWeekKey() };
            try {
                await saveProfileSignatures();
                if (album.stack.at(-1)?.owner === owner) renderAlbum();
                dialog.close();
            } catch (error) {
                if (previous) momentProfileSignatures[owner] = previous;
                else delete momentProfileSignatures[owner];
                submit.disabled = false;
                console.warn('[朋友圈] 个签保存失败', error);
                showToast('个签保存失败，请重试');
            }
        };
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
    }

    function albumCoverKey(owner) {
        return owner === 'me' ? 'momentsCover' : 'momentsCover:' + owner;
    }

    function loadAlbumCover(owner) {
        if (owner === 'me' || albumCovers.has(owner)) return;
        albumCovers.set(owner, null);
        phoneCoverSource(owner).then(cover => {
            if (albumCovers.get(owner) || !cover) return;
            albumCovers.set(owner, cover);
            const current = album.stack.at(-1);
            if (current?.type === 'profile' && current.owner === owner) renderAlbum();
        }).catch(() => albumCovers.delete(owner));
    }

    function openAlbumCoverPicker(owner) {
        const input = document.getElementById('moments-cover-input');
        if (!input) return;
        coverPickerOwner = owner;
        input.value = '';
        input.click();
    }

    function pinIcon() {
        return '<i class="fas fa-arrow-up moment-pin-icon" role="img" aria-label="已置顶" title="已置顶"></i>';
    }

    function detailLikeAvatars(likes) {
        const seen = new Set();
        return likes.map(like => {
            const name = momentLikeName(like);
            if (!name) return '';
            const owner = like === 'me' ? 'me' : like?.roleId ||
                (like === 'partner' ? window.XavierConversations?.primaryId() || 'partner' : null);
            const id = owner || name;
            if (seen.has(id)) return '';
            seen.add(id);
            const avatar = owner ? albumProfile(owner).avatar : '';
            return avatar
                ? '<img class="moment-like-avatar" src="' + escapeMomentText(avatar) + '" title="' + escapeMomentText(name) +
                    '" alt="' + escapeMomentText(name) + '" loading="lazy">'
                : '<span class="moment-like-avatar" role="img" aria-label="' + escapeMomentText(name) + '">' +
                    escapeMomentText(Array.from(name)[0]) + '</span>';
        }).join('');
    }

    function albumPictureRows(count) {
        return ({ 1: [1], 2: [2], 3: [1, 2], 4: [2, 2], 5: [2, 3],
            6: [3, 3], 7: [3, 2, 2], 8: [3, 3, 2], 9: [3, 3, 3] })[count] || [];
    }

    function albumMosaic(images) {
        const count = Math.min(images.length, 9);
        const img = url => '<img src="' + escapeMomentText(url) + '" alt="" loading="lazy" decoding="async">';
        let tiles;
        if (count === 3) {
            tiles = img(images[0]) + '<span class="moment-album-photo-stack">' + img(images[1]) + img(images[2]) + '</span>';
        } else {
            let index = 0;
            tiles = albumPictureRows(count).map(size => {
                const row = images.slice(index, index + size).map(img).join('');
                index += size;
                return '<span class="moment-album-photo-row">' + row + '</span>';
            }).join('');
        }
        return '<span class="moment-album-mosaic moment-album-mosaic-' + count + '">' + tiles + '</span>';
    }

    function albumTile(moment, compact = false) {
        const images = moment.images || [];
        const text = (moment.content || '').trim();
        const caption = text ? '<span class="moment-album-caption">' + escapeMomentText(text) + '</span>' : '';
        const media = images.length ? '<span class="moment-album-thumb">' + albumMosaic(images) + '</span>' : '';
        return '<button type="button" class="moment-album-tile' + (compact ? ' is-compact' : '') +
            (images.length ? ' has-photos' : ' is-text') + '" data-album-moment="' + escapeMomentText(moment.id) +
            '" aria-label="' + escapeMomentText(text || '查看图片动态') + '">' + media +
            (compact && images.length ? '' : caption) + '</button>';
    }

    function albumDateBuckets(posts) {
        const buckets = [];
        for (const moment of posts) {
            const date = new Date(moment.timestamp);
            const key = date.toDateString();
            let bucket = buckets[buckets.length - 1];
            if (bucket?.key !== key) {
                bucket = { key, date, posts: [] };
                buckets.push(bucket);
            }
            bucket.posts.push(moment);
        }
        return buckets;
    }

    function albumDayRows(posts) {
        let rows = '';
        let singles = [];
        const flush = () => {
            if (!singles.length) return;
            rows += '<div class="moment-album-image-row">' + singles.map(post => albumTile(post, true)).join('') + '</div>';
            singles = [];
        };
        for (const post of posts) {
            if (post.images?.length === 1 && !(post.content || '').trim()) {
                singles.push(post);
                if (singles.length === 3) flush();
            } else {
                flush();
                rows += albumTile(post);
            }
        }
        flush();
        return rows;
    }

    function renderAlbumTimeline(posts, pinnedOnly, canPublish = false) {
        const today = new Date();
        const todayKey = today.toDateString();
        const yesterday = new Date();
        yesterday.setDate(today.getDate() - 1);
        let year = today.getFullYear();
        const days = albumDateBuckets(posts);
        const publish = '<button class="moment-album-publish" type="button" data-album-post>' +
            '<i class="fas fa-camera" aria-hidden="true"></i><span>发表</span></button>';
        if (canPublish && days[0]?.key !== todayKey) days.unshift({ date: today, key: todayKey, posts: [] });
        return days.map(({date, key, posts}) => {
            const changedYear = date.getFullYear() !== year;
            year = date.getFullYear();
            const label = !pinnedOnly && key === todayKey ? '今天'
                : !pinnedOnly && key === yesterday.toDateString() ? '昨天'
                : '<strong>' + date.getDate() + '</strong><small>' + (date.getMonth() + 1) + '月</small>';
            return (changedYear ? '<h3 class="moment-album-year">' + year + '年</h3>' : '') +
                '<section class="moment-album-day"><h3>' + label + '</h3><div class="moment-album-day-posts">' +
                (canPublish && key === todayKey ? publish : '') + albumDayRows(posts) + '</div></section>';
        }).join('');
    }

    function syncAlbumHeader(root,body) {
        const opacity = Math.max(0, Math.min(1, (body.scrollTop - 65) / 120));
        root.style.setProperty('--moment-profile-title-opacity', opacity);
        root.classList.toggle('has-profile-title', opacity >= .5);
    }

    function syncAlbumProfileHeader() {
        if (album.stack.at(-1)?.type === 'profile') syncAlbumHeader(album.root,album.body);
    }

    function createAlbumShell() {
        const root = document.createElement('section');
        root.className = 'moment-album';
        root.setAttribute('aria-label', '朋友圈相册');
        root.innerHTML = '<header class="moment-album-nav"><button type="button" class="moments-back-control" data-album-back aria-label="返回">' +
            '<i class="fas fa-chevron-left" aria-hidden="true"></i></button><h2 tabindex="-1"></h2>' +
            '<button type="button" class="moments-cover-menu" data-album-menu aria-label="动态选项" hidden><i class="fas fa-ellipsis-h" aria-hidden="true"></i></button></header>' +
            '<div class="moment-album-body"><div class="moment-album-content"></div></div>';
        return root;
    }

    function ensureAlbum() {
        if (album.root) return;
        const root = createAlbumShell();
        root.hidden = true;
        dom.modal.append(root);
        album.root = root;
        album.title = root.querySelector('h2');
        album.body = root.querySelector('.moment-album-body');
        album.content = root.querySelector('.moment-album-content');
        album.body.addEventListener('scroll', syncAlbumProfileHeader, { passive: true });
        bindCardEvents(album.content);
        root.addEventListener('click', event => {
            const target = event.target;
            const page = album.stack.at(-1);
            if (!page) return;
            if (page.type === 'profile' && target.closest('.moment-album-cover') &&
                !target.closest('.moment-album-identity')) {
                const previous = album.coverClick;
                if (previous?.page === page && event.timeStamp - previous.time < 400 &&
                    Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 32) {
                    album.coverClick = null;
                    openAlbumCoverPicker(page.owner);
                } else {
                    album.coverClick = { page, time: event.timeStamp, x: event.clientX, y: event.clientY };
                }
                return;
            }
            album.coverClick = null;
            if (target.closest('[data-album-back]')) closeAlbumPage();
            else if (target.closest('[data-album-menu]')) {
                if (page.type === 'detail') showMomentMenu(page.id);
                else if (page.type === 'profile' && page.owner === 'me') showAlbumProfileMenu();
            }
            else if (target.closest('[data-album-pins]')) showAlbumPage({ owner: page.owner, type: 'pins' });
            else if (target.closest('[data-album-post]')) openEditor();
            else if (target.closest('[data-album-more]')) {
                page.limit += 20;
                renderAlbum();
            } else {
                const tile = target.closest('[data-album-moment]');
                if (tile) showAlbumPage({ id: tile.dataset.albumMoment, type: 'detail' });
            }
        });
    }

    function showAlbumPage(page) {
        if (!dom.modal) return;
        ensureAlbum();
        album.coverClick = null;
        const previous = album.stack.at(-1);
        if (previous) previous.scroll = album.body.scrollTop;
        if (page.type === 'profile') {
            album.stack.length = 0;
            loadAlbumCover(page.owner);
            refreshPartnerSignatures();
        }
        if (page.type === 'detail') {
            const moment = moments.find(item => String(item.id) === page.id);
            if (!moment) return;
            page.owner = momentOwner(moment);
        }
        album.stack.push({ limit: 20, scroll: 0, ...page });
        album.root.hidden = false;
        renderAlbum();
        album.body.scrollTop = 0;
        syncAlbumProfileHeader();
        album.title.focus({ preventScroll: true });
    }

    function resetAlbum() {
        album.coverClick = null;
        album.stack.length = 0;
        album.root.hidden = true;
        album.content.replaceChildren();
    }

    function closeAlbumPage() {
        album.coverClick = null;
        const closed = album.stack.pop();
        if (!closed || closed.type === 'profile') {
            resetAlbum();
            return;
        }
        let page = album.stack.at(-1);
        if (closed.type === 'detail') {
            page = album.stack.findLast(view => view.type === 'profile' && view.owner === closed.owner)
                || { owner: closed.owner, type: 'profile', limit: 20, scroll: 0 };
            album.stack.splice(0, album.stack.length, page);
        }
        if (!page) { resetAlbum(); return; }
        renderAlbum();
        album.body.scrollTop = page.scroll;
        syncAlbumProfileHeader();
        album.title.focus({ preventScroll: true });
    }

    function albumPinnedPreview(pinned) {
        if (!pinned.length) return '';
        return '<section class="moment-album-pinned"><button type="button" data-album-pins aria-label="查看全部置顶">' +
            '<strong>置顶</strong></button>' +
            '<div class="moment-album-pinned-tiles">' + pinned.slice(0, 3).map(post => albumTile(post, true)).join('') + '</div>' +
            '<button type="button" class="moment-album-pins-arrow" data-album-pins aria-label="查看全部置顶">' +
            '<i class="fas fa-chevron-right" aria-hidden="true"></i></button></section>';
    }

    function renderAlbumProfile(person,posts,isPinnedPage,canPublish,limit) {
        const pinned = posts.filter(moment => moment.isPinned);
        const hero = isPinnedPage ? '' : '<div class="moment-album-cover">' +
            (person.cover ? '<img class="moment-album-cover-image" src="' + escapeMomentText(person.cover) + '" alt="">' : '') +
            '<div class="moment-album-identity moments-cover-identity"><strong class="moments-cover-name">' + escapeMomentText(person.name) +
            '</strong><img alt="" src="' + escapeMomentText(person.avatar) + '"></div></div>';
        const signatureText = isPinnedPage ? '' : person.signature;
        const signature = signatureText ? '<p class="moment-album-signature">' + escapeMomentText(signatureText) + '</p>' : '';
        const preview = isPinnedPage ? '' : albumPinnedPreview(pinned);
        const timeline = isPinnedPage ? pinned : posts;
        return hero + signature + preview + '<div class="moment-album-timeline">' +
            (timeline.length || canPublish ? renderAlbumTimeline(timeline.slice(0, limit), isPinnedPage, canPublish) : '<div class="moments-empty">暂无动态</div>') +
            (timeline.length > limit ? '<button class="moment-album-more" type="button" data-album-more>加载更多</button>' : '') + '</div>';
    }

    function renderAlbum() {
        const page = album.stack.at(-1);
        if (!page) return;
        album.root.classList.toggle('is-profile', page.type === 'profile');
        const menu = album.root.querySelector('[data-album-menu]');
        const canPublish = page.type === 'profile' && page.owner === 'me';
        menu.hidden = page.type !== 'detail' && !canPublish;
        menu.setAttribute('aria-label', page.type === 'profile' ? '主页选项' : '动态选项');
        if (page.type === 'detail') {
            const moment = moments.find(item => String(item.id) === page.id && !item.deleted);
            if (!moment) { closeAlbumPage(); return; }
            album.title.textContent = '详情';
            const current = album.content.firstElementChild;
            const existing = current?.matches('.moment-detail-card') && current.dataset.momentId === page.id ? current : null;
            const card = updateMomentCard(moment, existing, true);
            if (!existing) album.content.replaceChildren(card);
            return;
        }
        const person = albumProfile(page.owner);
        const posts = getSortedMoments().filter(moment => momentOwner(moment) === page.owner);
        const isPinnedPage = page.type === 'pins';
        album.title.textContent = isPinnedPage ? (page.owner === 'me' ? '我的置顶' : person.name + '的置顶') : person.name;
        album.content.innerHTML = renderAlbumProfile({...person,signature:profileSignature(page.owner)},
            posts,isPinnedPage,canPublish,page.limit);
        syncAlbumProfileHeader();
    }

    function renderMoments() {
        renderInteractionMessages();
        if (album.stack.length) renderAlbum();
        if (dom.userName) dom.userName.textContent = currentMomentUserName();
        var myAvatar = localStorage.getItem('myAvatar') || '';
        var partnerAvatar = localStorage.getItem('partnerAvatar') || '';
        if (window.settings) {
            if (myAvatar) window.settings.myAvatar = myAvatar;
            if (partnerAvatar) window.settings.partnerAvatar = partnerAvatar;
        }

        if (!dom.list) return;
        const allPosts = getFilteredMoments();
        const filtered = allPosts.slice(0, feedLimit);
        dom.list.querySelector('.moment-feed-more')?.remove();
        const current = new Map(Array.from(dom.list.children, card => [card.dataset.momentId, card]));
        if (!filtered.length) {
            if (!dom.list.querySelector('.moments-empty')) dom.list.innerHTML = '<div class="moments-empty">✦ 暂无动态，发布第一条吧 ✦</div>';
            return;
        }
        const ids = new Set(filtered.map(moment => moment.id));
        for (const [id, card] of current) {
            if (!ids.has(id)) card.remove();
        }
        let position = dom.list.firstElementChild;
        for (const moment of filtered) {
            const card = updateMomentCard(moment, current.get(moment.id));
            if (card !== position) dom.list.insertBefore(card, position);
            position = card.nextElementSibling;
        }
        if (allPosts.length > feedLimit) {
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'moment-album-more moment-feed-more';
            more.textContent = '加载更多';
            more.onclick = () => { feedLimit += 20; renderMoments(); };
            dom.list.append(more);
        }
        bindCardEvents();
        queueMomentTextMeasure();
    }

    // ==================== 事件绑定 ====================
    function bindCardEvents(container = dom.list) {
        if (!container || container._momentsListener) return;

        var lastCommentClick;
        let lastPostClick;
        const postControl = 'button,input,textarea,a,img,.moment-interaction,.moment-comment-input';
        container._momentsListener = function(e) {
            var target = e.target;
            var area = target.closest('.moment-comment-input');
            if (area) {
                if (area._sending) return;
                if (e.type === 'keydown') {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        if (!area.querySelector('.moment-sticker-panel').hidden) toggleStickerPicker(area, false);
                        else closeCommentComposer(area);
                    } else if (target.matches('textarea') && e.key === 'Enter' && !e.shiftKey &&
                               !e.isComposing && e.keyCode !== 229 &&
                               (!area._commentAction || e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        area.querySelector('.comment-send-btn').click();
                    }
                    return;
                }
                if (target.closest('.moment-sticker-toggle')) {
                    toggleStickerPicker(area, area.querySelector('.moment-sticker-panel').hidden);
                } else if (target.closest('[data-sticker-tab]')) {
                    renderStickerPicker(area, target.closest('[data-sticker-tab]').dataset.stickerTab);
                } else if (target.closest('[data-sticker-index]')) {
                    area._selectedSticker = area._stickerChoices[Number(target.closest('[data-sticker-index]').dataset.stickerIndex)];
                    toggleStickerPicker(area, false);
                    updateCommentComposer(area);
                    area.querySelector('.comment-send-btn').focus({ preventScroll: true });
                } else if (target.closest('.moment-sticker-remove')) {
                    area._selectedSticker = null;
                    updateCommentComposer(area);
                    if (!area.querySelector('.moment-sticker-panel').hidden) renderStickerPicker(area, area._stickerTab);
                } else if (target.closest('.comment-send-btn')) {
                    sendCommentComposer(area);
                }
                return;
            }
            var commentTrigger = target.closest('.moment-comment-trigger');
            const card = target.closest('.moment-card');
            if (e.type === 'click' && card && target.closest('.moment-author-avatar,.moment-author-name')) {
                const moment = moments.find(item => String(item.id) === card.dataset.momentId);
                if (moment) showAlbumPage({ owner: momentOwner(moment), type: 'profile' });
                return;
            }
            if (e.type === 'keydown' && !commentTrigger) {
                if (target === card && !card.classList.contains('moment-detail-card') &&
                    !e.repeat && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    showMomentMenu(card.dataset.momentId);
                }
                return;
            }
            if (e.type === 'click' && target.matches('.moment-comment-sticker')) {
                lastCommentClick = null;
                showImagePreview(target.getAttribute('src'));
                return;
            }
            if (commentTrigger) {
                var comment = commentTrigger.closest('.moment-comment');
                var momentId = comment.closest('.moment-card')?.dataset.momentId;
                var commentId = comment.dataset.commentId;
                if (!momentId || !commentId) return;

                if (e.type === 'click') {
                    if (e.button !== 0) return;
                    var previous = lastCommentClick;
                    lastCommentClick = { momentId, commentId, time: e.timeStamp, x: e.clientX, y: e.clientY };
                    if (!previous || previous.momentId !== momentId || previous.commentId !== commentId ||
                        e.timeStamp - previous.time > 500 ||
                        Math.hypot(e.clientX - previous.x, e.clientY - previous.y) > 32) return;
                } else if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) {
                    return;
                }
                lastCommentClick = null;
                e.preventDefault();
                e.stopPropagation();
                var selection = window.getSelection();
                if (selection?.anchorNode && commentTrigger.contains(selection.anchorNode)) selection.removeAllRanges();
                showCommentMenu(momentId, commentId);
                return;
            }

            const expand = target.closest('.moment-expand-text');
            if (expand) {
                const expanded = expand.getAttribute('aria-expanded') !== 'true';
                const copy = expand.closest('.moment-copy');
                setMomentTextExpanded(copy, expanded);
                measureMomentText(copy);
                return;
            }

            var trigger = target.closest('.moment-menu-trigger');
            if (trigger) {
                var popup = trigger.parentElement.querySelector('.moment-menu-popup');
                const open = popup.hidden;
                container.querySelectorAll('.moment-menu-popup:not([hidden])').forEach(p => setReactionMenu(p, false));
                if (open) setReactionMenu(popup, true);
                return;
            }

            var likeBtn = target.closest('.menu-action-like');
            if (likeBtn) {
                e.stopPropagation();
                var id = likeBtn.dataset.momentId;
                if (id) toggleLike(id);
                var popup = likeBtn.closest('.moment-menu-popup');
                if (popup) setReactionMenu(popup, false);
                return;
            }

            var commentBtn = target.closest('.menu-action-comment');
            if (commentBtn) {
                e.stopPropagation();
                var id = commentBtn.dataset.momentId;
                if (id) {
                    var inputArea = commentBtn.closest('.moment-card').querySelector(':scope > .moment-comment-input');
                    inputArea.hidden = false;
                    inputArea.querySelector('textarea').focus({ preventScroll: true });
                    var popup = commentBtn.closest('.moment-menu-popup');
                    if (popup) setReactionMenu(popup, false);
                }
                return;
            }

            var img = target.closest('.moment-image img');
            if (img) {
                var cImg = img.closest('.moment-image');
                var src = cImg ? cImg.getAttribute('data-src') || img.src : img.src;
                if (src) showImagePreview(src);
                return;
            }
            var singleImg = target.closest('.moment-single-image img');
            if (singleImg) {
                var src2 = singleImg.getAttribute('data-src') || singleImg.src;
                if (src2) showImagePreview(src2);
                return;
            }

            if (!card || card.classList.contains('moment-detail-card') || e.button !== 0 || target.closest(postControl)) return;
            const previousPost = lastPostClick;
            lastPostClick = { id: card.dataset.momentId, time: e.timeStamp, x: e.clientX, y: e.clientY };
            if (previousPost?.id !== card.dataset.momentId || e.timeStamp - previousPost.time > 450 ||
                Math.hypot(e.clientX - previousPost.x, e.clientY - previousPost.y) > 32) return;
            lastPostClick = null;
            showMomentMenu(card.dataset.momentId);
        };

        container._momentsLeaveListener = function(e) {
            if (!e.target.closest('.moment-comment-trigger')) lastCommentClick = null;
            if (!e.target.closest('.moment-card') || e.target.closest(postControl)) lastPostClick = null;
            container.querySelectorAll('.moment-comment-input:not([hidden])').forEach(function(area) {
                if (area._sending || area.contains(e.target)) return;
                if (!area.querySelector('.moment-sticker-panel').hidden) toggleStickerPicker(area, false);
                if (!area.querySelector('textarea').value.trim() && !area._selectedSticker) closeCommentComposer(area);
            });
            var popup = e.target.closest('.moment-menu-popup');
            var trigger = e.target.closest('.moment-menu-trigger');
            if (!popup && !trigger) {
                container.querySelectorAll('.moment-menu-popup:not([hidden])').forEach(p => setReactionMenu(p, false));
            }
        };

        container.addEventListener('click', container._momentsListener);
        container.addEventListener('keydown', container._momentsListener);
        container.addEventListener('input', function(e) {
            if (e.target.matches('.comment-input-field')) updateCommentComposer(e.target.closest('.moment-comment-input'));
        });
        document.addEventListener('click', container._momentsLeaveListener, true);
        window.addEventListener('resize', queueMomentTextMeasure);
        document.fonts?.addEventListener('loadingdone', queueMomentTextMeasure);
    }

    // ==================== 核心操作 ====================

    /**
     * 发布朋友圈
     * - 过去/现在：立即发布
     * - 未来：进入定时队列，到点发布
     */
    function publishMoment(data) {
        return new Promise(function(resolve, reject) {
            var timestamp = data.timestamp || Date.now();
            var now = Date.now();
            var isFuture = timestamp > now;

            var publisher = data.publisher || 'me';
            const owner = momentOwner({ publisher, partnerId: data.person?.id || data.partnerId });
            const author = albumProfile(owner);
            const publisherName = author.name;

            var newMoment = {
                id: generateId(),
                publisher: publisher,
                publisherName: publisherName,
                partnerId: publisher === 'me' ? undefined : owner,
                partnerAvatar: publisher === 'me' ? undefined : author.avatar,
                content: data.content || '',
                images: data.images || [],
                timestamp: timestamp,
                createdAt: now,
                likes: [],
                comments: [],
                isGenerated: false,
                isPinned: false,
                isEdited: false,
                deleted: false,
                autoReplyCount: 0,
                pendingAutoReply: 0,
                isScheduled: isFuture,
            };

            if (isFuture) {
                // ===== 定时发布 =====
                var delay = timestamp - now;
                var task = {
                    id: generateScheduledId(),
                    momentData: newMoment,
                    publishAt: timestamp,
                    _timeoutId: null,
                };
                scheduledMoments.push(task);

                saveScheduledMoments().then(function() {
                    if (delay > 0) {
                        var tid = setTimeout(function() {
                            executeScheduledMoment(task);
                        }, delay);
                        task._timeoutId = tid;
                    }
                    showToast('已定时，将在 ' + formatDateTime(timestamp) + ' 发布 ✦');
                    resolve(newMoment);
                }).catch(function(err) {
                    console.error('定时保存失败:', err);
                    reject(err);
                });
            } else {
                // ===== 立即发布 =====
                moments.push(newMoment);
                planPartnerAutoPin(newMoment);
                if (newMoment.publisher === 'partner') setRedDot(true);
                saveMoments().then(function() {
                    if (newMoment.publisher === 'me') {
                        schedulePartnerReplyToMoment(newMoment.id);
                    }
                    enforceLimits();
                    renderMoments();
                    showToast('发布成功 ✦');
                    resolve(newMoment);
                }).catch(function(err) {
                    console.error('发布失败:', err);
                    reject(err);
                });
            }
        });
    }

    function executeScheduledMoment(task) {
        var momentData = task.momentData;
        if (momentData.publisher === 'partner' && window.GameQuiet?.holds(momentData.partnerId)) {
            clearTimeout(task._timeoutId);
            task._timeoutId = setTimeout(() => executeScheduledMoment(task), 15_000);
            return;
        }

        if (moments.some(function(m) { return m.id === momentData.id; })) {
            removeScheduledTask(task.id);
            return;
        }

        momentData.timestamp = task.publishAt;
        momentData.createdAt = Date.now();
        momentData.isScheduled = false;

        moments.push(momentData);
        planPartnerAutoPin(momentData);

        if (momentData.publisher === 'me') {
            schedulePartnerReplyToMoment(momentData.id);
        } else if (momentData.publisher === 'partner') {
            setRedDot(true);
        }

        saveMoments().then(function() {
            removeScheduledTask(task.id);
            enforceLimits();
            renderMoments();
            showToast('定时朋友圈已发布 ✦');
        });
    }

    function removeScheduledTask(taskId) {
        scheduledMoments = scheduledMoments.filter(function(t) {
            if (t.id === taskId) {
                if (t._timeoutId) clearTimeout(t._timeoutId);
                return false;
            }
            return true;
        });
        saveScheduledMoments();
    }

    function processScheduledMomentsNow() {
        var now = Date.now();
        var due = scheduledMoments.filter(function(t) { return t.publishAt <= now; });
        due.forEach(function(t) { executeScheduledMoment(t); });

        scheduledMoments.forEach(function(t) {
            if (t.publishAt > now) {
                var delay = t.publishAt - now;
                if (!t._timeoutId) {
                    t._timeoutId = setTimeout(function() { executeScheduledMoment(t); }, delay);
                }
            }
        });
    }

    function toggleLike(momentId) {
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;
        var idx = moment.likes.indexOf('me');
        if (idx > -1) moment.likes.splice(idx, 1);
        else moment.likes.push('me');
        saveMoments().then(function() { refreshMomentCard(moment); });
    }

    async function addComment(momentId, text, replyToCommentId, sticker) {
        replyToCommentId = replyToCommentId || null;
        if (!String(text ?? '').trim() && !sticker) return;
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;
        var comment = {
            id: generateCommentId(),
            sender: 'me',
            senderName: currentMomentUserName(),
            text: text || '',
            ...(sticker ? { sticker } : {}),
            timestamp: Date.now(),
            replyToCommentId: replyToCommentId,
            isAutoReply: false,
        };
        moment.comments.push(comment);
        try {
            await saveMoments();
        } catch (error) {
            moment.comments = moment.comments.filter(item => item !== comment);
            refreshMomentCard(moment);
            throw error;
        }
        refreshMomentCard(moment);
        schedulePartnerReplyToComment(momentId, comment.id);
    }

    function deleteMoment(momentId) {
        var idx = moments.findIndex(function(m) { return m.id === momentId; });
        if (idx === -1) return;
        cancelTasksForMoment(momentId);
        moments.splice(idx, 1);
        saveMoments().then(function() {
            renderMoments();
            showToast('已删除');
        });
    }

    function editMoment(momentId, newData) {
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;
        if (newData.content !== undefined) moment.content = newData.content;
        if (newData.images !== undefined) moment.images = newData.images;
        if (newData.timestamp) moment.timestamp = newData.timestamp;
        moment.isEdited = true;
        saveMoments().then(function() {
            renderMoments();
            showToast('已更新');
        });
    }

    let partnerAutoPinTimer;

    function olderPartnerPinCandidates(origin) {
        const owner = momentOwner(origin);
        return getSortedMoments().filter(moment => moment.publisher === 'partner' &&
            momentOwner(moment) === owner && moment.timestamp < origin.timestamp &&
            !moment.isPinned && !moment.skipAutoPin);
    }

    function planPartnerAutoPin(moment) {
        if (moment.publisher !== 'partner' || Math.random() >= CONFIG.PARTNER_AUTO_PIN_CHANCE) return;
        moment.autoPinOlder = olderPartnerPinCandidates(moment).length > 0 && Math.random() < .35;
        moment.autoPinAt = Date.now() + (moment.autoPinOlder ? randomInt(120, 1440) * 60000 : randomInt(15, 600) * 1000);
        armPartnerAutoPins();
    }

    function armPartnerAutoPins() {
        clearTimeout(partnerAutoPinTimer);
        const next = moments.reduce((due, moment) =>
            !moment.deleted && !window.GameQuiet?.holds(moment.partnerId) && Number.isFinite(moment.autoPinAt) ? Math.min(due, moment.autoPinAt) : due, Infinity);
        if (Number.isFinite(next)) {
            partnerAutoPinTimer = setTimeout(runPartnerAutoPins, Math.max(0, Math.min(next - Date.now(), 2147483647)));
        }
    }

    function runPartnerAutoPins() {
        const now = Date.now();
        let changed = false;
        for (const origin of moments) {
            if (origin.deleted || !Number.isFinite(origin.autoPinAt) || origin.autoPinAt > now) continue;
            if (window.GameQuiet?.holds(origin.partnerId)) continue;
            const older = origin.autoPinOlder;
            delete origin.autoPinAt;
            delete origin.autoPinOlder;
            changed = true;
            if (origin.publisher !== 'partner') continue;
            const owner = momentOwner(origin);
            const count = moments.filter(moment => moment.isPinned && !moment.deleted && momentOwner(moment) === owner).length;
            if (count >= CONFIG.MAX_PINNED) continue;
            const candidates = older ? olderPartnerPinCandidates(origin) : [origin];
            const picked = candidates[Math.floor(Math.random() * candidates.length)];
            if (picked && !picked.isPinned && !picked.skipAutoPin) {
                picked.isPinned = true;
                picked.pinnedAt = now;
            }
        }
        armPartnerAutoPins();
        if (changed) {
            saveMoments().then(renderMoments).catch(error => console.error('朋友圈自动置顶保存失败:', error));
        }
    }

    function togglePinned(momentId) {
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;
        if (moment.isPinned) {
            moment.isPinned = false;
            moment.skipAutoPin = true;
            delete moment.pinnedAt;
        } else {
            const owner = momentOwner(moment);
            const pinnedCount = moments.filter(m => m.isPinned && !m.deleted && momentOwner(m) === owner).length;
            if (pinnedCount >= CONFIG.MAX_PINNED) {
                showToast('置顶已达上限（' + CONFIG.MAX_PINNED + '条），请先取消部分置顶');
                return;
            }
            moment.isPinned = true;
            moment.pinnedAt = Date.now();
        }
        saveMoments().then(function() {
            renderMoments();
            showToast(moment.isPinned ? '已置顶' : '已取消置顶');
        });
    }

    function deleteComment(momentId, commentId) {
        const moment = moments.find(m => m.id === momentId);
        const index = moment?.comments.findIndex(c => c.id === commentId) ?? -1;
        if (index < 0) return;
        if (moment.comments[index].sender === 'me') {
            for (const reply of moment.comments) {
                if (reply.sender === 'partner' && reply.replyToCommentId === commentId) reply.interactionReplyToMe = true;
            }
        }
        moment.comments.splice(index, 1);
        saveMoments().then(function() { refreshMomentCard(moment); });
    }

    async function editComment(momentId, commentId, newText, sticker) {
        const moment = moments.find(m => m.id === momentId);
        const index = moment?.comments.findIndex(c => c.id === commentId) ?? -1;
        if (index < 0) return;
        const original = moment.comments[index];
        const selected = sticker === undefined ? original.sticker : sticker;
        if (!String(newText ?? '').trim() && !selected) return;
        if (newText === original.text && (selected || null) === (original.sticker || null)) return;
        const updated = { ...original, text: newText || '', interactionAt: interactionTime(original), timestamp: Date.now(), isEdited: true };
        if (selected) updated.sticker = selected;
        else delete updated.sticker;
        moment.comments[index] = updated;
        try {
            await saveMoments();
        } catch (error) {
            const updatedIndex = moment.comments.indexOf(updated);
            if (updatedIndex >= 0) moment.comments[updatedIndex] = original;
            throw error;
        }
        refreshMomentCard(moment);
    }

    function replyToComment(momentId, replyToCommentId, text, sticker) {
        return addComment(momentId, text, replyToCommentId, sticker);
    }

    // ==================== 延迟回复 / 延迟点赞 ====================

    function schedulePartnerReplyToMoment(momentId) {
        const roles = window.XavierConversations?.profiles() || [];
        for (const role of (roles.length ? roles : [null])) {
            if (role && roles.length > 1 && Math.random() >= 0.75) continue;
            queueMomentReply(momentId, role);
        }
    }

    function queueMomentReply(momentId, person) {
        if (window.GameQuiet?.holds(person?.id)) return;
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;
        if (!getReplyLibrary().length && !commentStickerLibrary('partner', person?.id).length) return;
        var autoReplyCount = moment.autoReplyCount || 0;
        var pendingAutoReply = moment.pendingAutoReply || 0;
        if (autoReplyCount + pendingAutoReply >= Math.max(CONFIG.MAX_AUTO_REPLY_ROUNDS, window.XavierConversations?.profiles().length || 1)) return;

        var delay = randomInt(CONFIG.REPLY_DELAY_MIN, CONFIG.REPLY_DELAY_MAX);
        var scheduledAt = Date.now() + delay;
        var task = {
            id: generateTaskId(),
            type: 'partner_action',
            triggerType: 'moment',
            partnerId: person?.id,
            partnerName: person?.name,
            momentId: momentId,
            replyToCommentId: null,
            scheduledAt: scheduledAt,
            shouldLike: true,
        };
        pendingTasks.push(task);
        moment.pendingAutoReply = pendingAutoReply + 1;
        saveMoments();
        savePendingTasks().then(function() {
            var timeoutId = setTimeout(function() { executePartnerActionTask(task); }, delay);
            task._timeoutId = timeoutId;
            console.log('[朋友圈] 已排期对方点赞+评论 →',
                new Date(scheduledAt).toLocaleTimeString(),
                '(' + Math.round(delay / 60000) + ' 分钟后)');
        });
    }

    function schedulePartnerReplyToComment(momentId, commentId) {
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;
        const parent = moment.comments.find(comment => comment.id === commentId);
        const repliedTo = moment.comments.find(comment => comment.id === parent?.replyToCommentId);
        const roleId = repliedTo?.partnerId || moment.partnerId ||
            window.XavierConversations?.primaryId();
        if (window.GameQuiet?.holds(roleId)) return;
        const role = window.XavierConversations?.profile(roleId);
        if (!getReplyLibrary().length && !commentStickerLibrary('partner', roleId).length) return;

        var autoReplyCount = moment.autoReplyCount || 0;
        var pendingAutoReply = moment.pendingAutoReply || 0;
        if (autoReplyCount + pendingAutoReply >= CONFIG.MAX_AUTO_REPLY_ROUNDS) {
            console.log('[朋友圈] 已达 ' + CONFIG.MAX_AUTO_REPLY_ROUNDS + ' 轮上限，不再自动回复');
            return;
        }

        var delay = randomInt(CONFIG.REPLY_DELAY_MIN, CONFIG.REPLY_DELAY_MAX);
        var scheduledAt = Date.now() + delay;
        var task = {
            id: generateTaskId(),
            type: 'partner_action',
            triggerType: 'comment',
            partnerId: role?.id,
            partnerName: role?.name,
            momentId: momentId,
            replyToCommentId: commentId,
            scheduledAt: scheduledAt,
            shouldLike: false,
        };
        pendingTasks.push(task);
        moment.pendingAutoReply = pendingAutoReply + 1;
        saveMoments();
        savePendingTasks().then(function() {
            var timeoutId = setTimeout(function() { executePartnerActionTask(task); }, delay);
            task._timeoutId = timeoutId;
            console.log('[朋友圈] 已排期对方回复评论 →',
                new Date(scheduledAt).toLocaleTimeString(),
                '(' + Math.round(delay / 60000) + ' 分钟后)');
        });
    }

    function executePartnerActionTask(task) {
        if (window.GameQuiet?.holds(task.partnerId)) {
            clearTimeout(task._timeoutId);
            task._timeoutId = setTimeout(() => executePartnerActionTask(task), 15_000);
            return;
        }
        var moment = moments.find(function(m) { return m.id === task.momentId; });
        if (!moment || moment.deleted) { removeTask(task.id); return; }
        const parent = task.replyToCommentId ? moment.comments?.find(comment => comment.id === task.replyToCommentId) : null;
        const taskOwner = task.partnerId || window.XavierConversations?.primaryId();
        const answeredInPhone = moment.comments?.some(note => note.phoneReply &&
            phoneCommentOwner(note) === taskOwner && (note.replyToCommentId || null) === (task.replyToCommentId || null));
        if ((task.replyToCommentId && !parent) || answeredInPhone) {
            moment.pendingAutoReply = Math.max(0, (moment.pendingAutoReply || 0) - 1);
            saveMoments();
            removeTask(task.id);
            return;
        }

        const author = task.partnerId ? window.XavierConversations?.profile(task.partnerId) : null;
        if (task.partnerId && !author) {
            moment.pendingAutoReply = Math.max(0, (moment.pendingAutoReply || 0) - 1);
            saveMoments();
            removeTask(task.id);
            return;
        }
        const primaryId = window.XavierConversations?.primaryId();
        if (task.shouldLike) {
            const likes = moment.likes ||= [];
            const hasLiked = likes.some(like => author
                ? like?.roleId === author.id || (author.id === primaryId && like === 'partner')
                : like === 'partner' || (primaryId && like?.roleId === primaryId));
            if (!hasLiked) likes.push(author ? { roleId: author.id, name: author.name } : 'partner');
        }

        const roleId = author?.id || moment.partnerId || primaryId;
        const lastReply = moments.flatMap(item => item.comments || []).reduce(function(latest, comment) {
            if (!comment.isAutoReply || comment.sender !== 'partner' ||
                (comment.partnerId || primaryId) !== roleId) return latest;
            const time = comment.sentAt || comment.timestamp;
            return !latest || time >= (latest.sentAt || latest.timestamp) ? comment : latest;
        }, null);
        let replyText = getRandomReplyCards(randomInt(1, 5)).join(' ');
        const sticker = !lastReply?.sticker && Math.random() < 0.15 ? getRandomSticker(roleId) : null;
        if (sticker && Math.random() < 0.35) replyText = '';
        if (replyText || sticker) {
            const replyToMe = parent?.sender === 'me';
            moment.comments.push({
                id: generateCommentId(),
                sender: 'partner',
                senderName: author?.name || task.partnerName || moment.publisherName || (window.settings && window.settings.partnerName) || '梦角',
                ...(roleId ? { partnerId: roleId } : {}),
                text: replyText,
                ...(sticker ? { sticker } : {}),
                timestamp: task.scheduledAt || Date.now(),
                sentAt: Date.now(),
                replyToCommentId: task.replyToCommentId || null,
                interactionReplyToMe: replyToMe,
                interactionUnread: replyToMe || (!parent && moment.publisher === 'me'),
                isAutoReply: true,
            });
            setRedDot(true);
            renderInteractionMessages();
        }

        moment.autoReplyCount = (moment.autoReplyCount || 0) + 1;
        moment.pendingAutoReply = Math.max(0, (moment.pendingAutoReply || 0) - 1);

        saveMoments().then(function() {
            removeTask(task.id);
            refreshMomentCard(moment);
        });
    }

    function removeTask(taskId) {
        pendingTasks = pendingTasks.filter(function(t) { return t.id !== taskId; });
        savePendingTasks();
    }

    function cancelTasksForMoment(momentId) {
        pendingTasks.forEach(function(task) {
            if (task.momentId === momentId && task._timeoutId) clearTimeout(task._timeoutId);
        });
        pendingTasks = pendingTasks.filter(function(t) { return t.momentId !== momentId; });
        savePendingTasks();
    }

    function processPendingTasksNow() {
        var now = Date.now();
        var toExecute = pendingTasks.filter(function(t) { return t.scheduledAt <= now; });
        toExecute.forEach(function(task) { executePartnerActionTask(task); });
        pendingTasks = pendingTasks.filter(function(t) { return t.scheduledAt > now; });
        pendingTasks.forEach(function(task) {
            var delay = task.scheduledAt - now;
            if (delay > 0) {
                var tid = setTimeout(function() { executePartnerActionTask(task); }, delay);
                task._timeoutId = tid;
            } else {
                executePartnerActionTask(task);
            }
        });
        savePendingTasks();
    }

    // ==================== 自动发帖（周计划版） ====================

    /**
     * 生成一条对方动态
     * @param {number} ts 发布时刻，默认当前时间；补发时使用计划中的历史时间
     */
    async function generatePartnerMoment(ts, roleId, isCurrent = () => true) {
        const account = getStorageKey('momentAutoPublish');
        const roles = window.XavierConversations?.profiles() || [];
        const available = roles.filter(role => !window.GameQuiet?.isPartner(role.id));
        const author = roleId ? available.find(role => role.id === roleId) : available[Math.floor(Math.random() * available.length)];
        if (!author && (roles.length || window.GameQuiet?.holds())) return null;
        if (roleId && !author) return null;
        ts = ts || Date.now();

        if (getReplyLibrary().length === 0) return null;

        var cardCount = randomInt(1, 5);
        var cards = getRandomReplyCards(cardCount);
        if (cards.length === 0) return null;
        var content = cards.join(' ');

        var images = [];
        if (Math.random() < CONFIG.STICKER_RATIO) {
            const partnerId = author?.id || window.XavierConversations?.primaryId();
            const sticker = Math.random() < 0.7 ? getRandomSticker(partnerId) : null;
            let image = sticker;
            if (!image) {
                try { image = await window.PartnerPhotos?.randomMomentPhoto(partnerId); }
                catch (error) { console.warn('读取朋友圈照片失败', error); }
                if (account !== getStorageKey('momentAutoPublish') || !isCurrent()) return null;
                image ||= getRandomSticker(partnerId);
            }
            if (image) images.push(image);
        }
        if (!isCurrent() || (author && (window.GameQuiet?.isPartner(author.id) ||
            !window.XavierConversations?.profiles().some(role => role.id === author.id)))) return null;

        var initialLikes = Math.random() < CONFIG.PARTNER_SELF_LIKE_RATIO
            ? [author ? { roleId: author.id, name: author.name } : 'partner'] : [];

        var newMoment = {
            id: generateId(),
            publisher: 'partner',
            publisherName: author?.name || (window.settings && window.settings.partnerName) || '梦角',
            partnerId: author?.id || window.XavierConversations?.primaryId(),
            partnerAvatar: author?.avatar,
            content: content,
            images: images,
            timestamp: ts,
            createdAt: Date.now(),
            likes: initialLikes,
            comments: [],
            isGenerated: true,
            isPinned: false,
            isEdited: false,
            deleted: false,
            autoReplyCount: 0,
            pendingAutoReply: 0,
        };
        moments.push(newMoment);
        planPartnerAutoPin(newMoment);
        setRedDot(true);
        return newMoment;
    }

    /**
     * 检查本周计划，到点就发
     */
    let weeklyPublish;

    function checkWeeklyPlan() {
        const account = getStorageKey('momentAutoPublish');
        if (weeklyPublish?.account === account) return weeklyPublish.task;
        const run = {account};
        weeklyPublish = run;
        run.task = publishWeeklyPlan(run).catch(error => {
            console.warn('朋友圈计划发布失败', error);
        }).finally(() => {
            if (weeklyPublish === run) weeklyPublish = null;
        });
        return run.task;
    }

    async function publishWeeklyPlan(run) {
        const activeRun = () => weeklyPublish === run && run.account === getStorageKey('momentAutoPublish');
        if (getReplyLibrary().length === 0) return false;

        if (!weeklyPlan || !Array.isArray(weeklyPlan.days)) return false;

        var now = Date.now();
        const historyStart = weeklyPlan.startedAt ?? (typeof appHistoryStart === 'function' ? appHistoryStart() : null);
        var currentWeek = getWeekStartDate(now);
        // 最多回溯 16 周，足以覆盖原有 30 条保留上限，避免多年离线时卡顿。
        var oldestWeek = new Date(currentWeek);
        oldestWeek.setDate(oldestWeek.getDate() - 16 * 7);
        var anchor = weeklyPlan.weekStart ||
            (weeklyPlan.days.length ? weeklyPlan.days[0].time : now);
        var planWeek = getWeekStartDate(anchor);
        var published = false;
        var planChanged = false;

        if (planWeek < oldestWeek) {
            planWeek = oldestWeek;
            weeklyPlan = { ...buildWeeklyPlan(getWeekKey(planWeek), planWeek, historyStart), startedAt: historyStart };
            planChanged = true;
        }

        while (planWeek <= currentWeek) {
            const plan = weeklyPlan;
            const isCurrent = () => activeRun() && weeklyPlan === plan;
            for (const day of plan.days) {
                if (!day.published && historyStart !== null && day.time < historyStart) {
                    day.published = true;
                    planChanged = true;
                } else if (!day.published && now >= day.time) {
                    // 使用原定时刻，离线补发也会落在各自的历史日期。
                    const post = await generatePartnerMoment(day.time, undefined, isCurrent);
                    if (!isCurrent()) return false;
                    if (post) {
                        day.published = true;
                        published = true;
                        planChanged = true;
                    }
                }
            }
            if (planWeek.getTime() === currentWeek.getTime()) break;
            planWeek.setDate(planWeek.getDate() + 7);
            weeklyPlan = { ...buildWeeklyPlan(getWeekKey(planWeek), planWeek, historyStart), startedAt: historyStart };
            planChanged = true;
        }

        const savedPlan = planChanged ? saveWeeklyPlan() : null;
        const savedMoments = published ? (enforceLimits(), saveMoments()) : null;
        await Promise.all([savedPlan, savedMoments]);
        if (published && activeRun()) renderMoments();
        return published;
    }

    window.addEventListener('game-quiet-change', () => {
        if (!window.GameQuiet?.active() && partnerAutoPinTimer !== undefined) armPartnerAutoPins();
    });

    window.addEventListener('partner-phone-close', () => {
        if (autoCheckTimer) checkWeeklyPlan();
    });

    function publishAfterReturn() {
        if (autoCheckTimer && !document.hidden) checkWeeklyPlan();
    }
    document.addEventListener('visibilitychange', publishAfterReturn);
    window.addEventListener('pageshow', publishAfterReturn);

    function startAutoPublishScheduler() {
        if (autoCheckTimer) clearInterval(autoCheckTimer);
        checkWeeklyPlan();
        refreshRoleMomentBackgrounds();
        autoCheckTimer = setInterval(function() {
            checkWeeklyPlan();
            refreshPartnerSignatures();
            refreshRoleMomentBackgrounds();
        }, CONFIG.AUTO_CHECK_INTERVAL);
        console.log('[朋友圈] 周计划发帖调度器已启动');
    }

    // ==================== 清理限制 ====================
    function enforceLimits() {
        const normal = getSortedMoments().filter(moment => !moment.isPinned);
        if (normal.length > CONFIG.MAX_MOMENTS) {
            const toRemove = normal.slice(CONFIG.MAX_MOMENTS);
            toRemove.forEach(function(m) {
                var idx = moments.indexOf(m);
                if (idx > -1) {
                    moments.splice(idx, 1);
                    cancelTasksForMoment(m.id);
                }
            });
            showToast('已自动清理最早的朋友圈以腾出空间');
            saveMoments();
        }

    }

    // ==================== 红点 ====================
    function setRedDot(value) {
        if (redDot !== value) {
            redDot = value;
            saveRedDot().catch(error => console.error('朋友圈未读状态保存失败:', error));
        }
        updateRedDotUI();
    }

    function updateRedDotUI() {
        for (const entry of [dom.entryBtn, document.getElementById('hs-moments-entry')]) {
            if (!entry) continue;
            entry.toggleAttribute('data-entry-unread', redDot);
            if (redDot) entry.setAttribute('aria-label', '朋友圈，有新消息');
            else entry.removeAttribute('aria-label');
        }
    }

    function interactionTime(comment) {
        const time = comment.interactionAt ?? comment.timestamp ?? comment.sentAt ?? 0;
        return Number.isFinite(Number(time)) ? Number(time) : Date.parse(time) || 0;
    }

    function getInteractionMessages() {
        const messages = [];
        for (const moment of moments) {
            if (moment.deleted) continue;
            const comments = moment.comments || [];
            const myComments = new Set(comments.filter(comment => comment.sender === 'me').map(comment => comment.id));
            for (const comment of comments) {
                if (comment.sender !== 'partner') continue;
                const replyToMe = comment.interactionReplyToMe || myComments.has(comment.replyToCommentId);
                if (replyToMe || (!comment.replyToCommentId && moment.publisher === 'me')) {
                    messages.push({ moment, comment, replyToMe });
                }
            }
        }
        return messages;
    }

    function formatInteractionTime(timestamp, now) {
        const date = new Date(timestamp);
        const today = new Date(now);
        const startOfToday = today.setHours(0, 0, 0, 0);
        const startOfYesterday = today.setDate(today.getDate() - 1);
        const clock = [date.getHours(), date.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');
        if (timestamp >= startOfToday) {
            const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
            if (minutes === 0) return '刚刚';
            return minutes < 60 ? minutes + '分钟前' : clock;
        }
        return timestamp >= startOfYesterday ? '昨天 ' + clock
            : (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + clock;
    }

    function interactionAvatar(comment) {
        return window.XavierConversations?.profile(comment.partnerId)?.avatar || getAvatar('partner');
    }

    function interactionPreview(moment) {
        if (moment.images?.[0]) {
            return '<img class="moments-activity-preview" src="' + escapeMomentText(moment.images[0])
                + '" loading="lazy" alt="朋友圈首图">';
        }
        const text = String(moment.content || '').replace(/\s+/g, ' ').trim();
        const characters = interactionSegmenter
            ? Array.from(interactionSegmenter.segment(text), item => item.segment).slice(0, 20)
            : Array.from(text).slice(0, 20);
        let lines = '';
        for (let index = 0; index < characters.length; index += 5) {
            lines += '<span>' + escapeMomentText(characters.slice(index, index + 5).join('')) + '</span>';
        }
        return '<span class="moments-activity-preview moments-activity-preview-text">' + lines + '</span>';
    }

    function renderInteractionRow(message, now, viewer) {
        const { moment, comment, replyToMe } = message;
        const avatar = escapeMomentText(viewer?.avatar || interactionAvatar(comment));
        const radius = getMomentAvatarStyle(viewer ? 'me' : 'partner').borderRadius;
        const name = escapeMomentText(viewer?.name || momentCommentDisplayName(comment));
        const recipient = replyToMe
            ? '回复 <span class="moments-activity-recipient">' + escapeMomentText(viewer?.recipient || currentMomentUserName()) + '</span>：'
            : '';
        const sticker = comment.sticker
            ? '<img class="moments-activity-sticker" src="' + escapeMomentText(comment.sticker) + '" loading="lazy" alt="表情包">'
            : '';
        return '<button type="button" class="moments-activity-row" data-moment-id="' + escapeMomentText(moment.id)
            + '" data-comment-id="' + escapeMomentText(comment.id) + '">'
            + '<img class="moments-activity-avatar" alt="" src="' + avatar + '" style="border-radius:' + radius + '">'
            + '<span class="moments-activity-details"><span class="moments-activity-name">' + name + '</span>'
            + '<span class="moments-activity-message">' + recipient + escapeMomentText(comment.text) + sticker + '</span>'
            + '<span class="moments-activity-time">' + formatInteractionTime(interactionTime(comment), now) + '</span></span>'
            + interactionPreview(moment) + '</button>';
    }

    function renderInteractionMessages() {
        if (!dom.unreadBanner || !interactionDOM.page) return;
        const messages = getInteractionMessages();
        const unread = messages.filter(message => message.comment.interactionUnread === true);
        dom.unreadBanner.parentElement.hidden = unread.length === 0;
        if (unread.length) {
            const newest = unread.reduce((last, message) =>
                interactionTime(last.comment) > interactionTime(message.comment) ? last : message);
            const avatar = dom.unreadBanner.querySelector('img');
            avatar.src = interactionAvatar(newest.comment);
            avatar.style.borderRadius = getMomentAvatarStyle('partner').borderRadius;
            dom.unreadBanner.querySelector('span').textContent = unread.length + '条新消息';
        }
        if (interactionView === 'feed') return;
        const isHistory = interactionView === 'history';
        const list = isHistory ? messages : unread;
        list.sort((first, second) => interactionTime(second.comment) - interactionTime(first.comment));
        const now = Date.now();
        const html = list.length ? list.map(message => renderInteractionRow(message, now)).join('')
            : '<p class="moments-activity-empty">' + (isHistory ? '暂无互动消息' : '暂无新消息') + '</p>';
        if (interactionDOM.list.innerHTML !== html) interactionDOM.list.innerHTML = html;
    }

    function interactionScroller() {
        return interactionView === 'feed' ? interactionDOM.feed : interactionDOM.content;
    }

    function showInteractionView(view, scrollTop) {
        if (!interactionDOM.page) return;
        interactionView = view;
        const isFeed = view === 'feed';
        interactionDOM.nav.hidden = !isFeed;
        interactionDOM.feed.hidden = !isFeed;
        interactionDOM.page.hidden = isFeed;
        if (album.root) album.root.hidden = !isFeed || !album.stack.length;
        if (!isFeed) {
            interactionDOM.title.textContent = view === 'history' ? '全部互动消息' : '与我的互动消息';
            interactionDOM.all.hidden = view === 'history';
            interactionDOM.title.focus({ preventScroll: true });
        }
        renderInteractionMessages();
        interactionScroller().scrollTop = scrollTop;
        if (isFeed) interactionDOM.nav.classList.toggle('scrolled', scrollTop > 100);
    }

    let viewedUnreadInteractions = null;

    function markViewedInteractionsRead(selectedComment) {
        const viewed = viewedUnreadInteractions;
        viewedUnreadInteractions = null;
        let changed = false;
        for (const { moment, comment } of getInteractionMessages()) {
            if (comment.interactionUnread === true &&
                (comment === selectedComment || viewed?.has(JSON.stringify([moment.id, comment.id])))) {
                comment.interactionUnread = false;
                changed = true;
            }
        }
        if (changed) saveMoments().catch(error => console.error('朋友圈互动已读状态保存失败:', error));
    }

    function openInteractionView(view) {
        if (view === 'unread') {
            viewedUnreadInteractions = new Set(getInteractionMessages()
                .filter(({ comment }) => comment.interactionUnread === true)
                .map(({ moment, comment }) => JSON.stringify([moment.id, comment.id])));
        }
        interactionStack.push({ view: interactionView, scrollTop: interactionScroller().scrollTop });
        showInteractionView(view, 0);
    }

    function backFromInteractionView() {
        const previous = interactionStack.pop();
        if (interactionView === 'unread') markViewedInteractionsRead();
        if (previous) {
            showInteractionView(previous.view, previous.scrollTop);
        } else {
            hideModal(dom.modal);
            window.HomeShell?.navigate?.('home');
        }
    }

    function openInteractionMessage(row) {
        const message = getInteractionMessages().find(({ moment, comment }) =>
            moment.id === row.dataset.momentId && comment.id === row.dataset.commentId);
        if (!message) return;
        const { moment, comment } = message;
        markViewedInteractionsRead(comment);
        interactionStack.length = 0;
        if (album.root) resetAlbum();
        showInteractionView('feed', 0);
        currentFilter = 'all';
        feedLimit = Math.max(feedLimit, getFilteredMoments().findIndex(item => item.id === moment.id) + 1);
        renderMoments();
        const card = Array.from(dom.list.children).find(element => element.dataset.momentId === moment.id);
        const target = Array.from(card?.querySelectorAll('.moment-comment') || [])
            .find(element => element.dataset.commentId === comment.id);
        if (!target) return;
        target.scrollIntoView({ block: 'center' });
        target.querySelector('.moment-comment-trigger')?.focus({ preventScroll: true });
        target.classList.add('moments-activity-target');
        clearTimeout(target.interactionHighlightTimer);
        target.interactionHighlightTimer = setTimeout(() => target.classList.remove('moments-activity-target'), 1800);
    }

    function bindInteractionMessages() {
        const get = id => document.getElementById(id);
        const back = get('moments-feed-back');
        if (back) back.onclick = backFromInteractionView;
        interactionDOM.page = get('moments-activity-page');
        if (!interactionDOM.page) return;
        interactionDOM.nav = get('momentsNav');
        interactionDOM.feed = get('momentsContainer');
        interactionDOM.content = get('moments-activity-content');
        interactionDOM.title = get('moments-activity-title');
        interactionDOM.list = get('moments-activity-list');
        interactionDOM.all = get('moments-activity-all');
        dom.unreadBanner.onclick = () => openInteractionView('unread');
        get('moments-interaction-history').onclick = interactionDOM.all.onclick = () => openInteractionView('history');
        get('moments-activity-back').onclick = backFromInteractionView;
        interactionDOM.list.onclick = event => {
            const row = event.target.closest('.moments-activity-row');
            if (row) openInteractionMessage(row);
        };
    }

    // ==================== 进入朋友圈 ====================
    function onEnterMoments() {
        interactionStack.length = 0;
        viewedUnreadInteractions = null;
        loadProfileSignatures().then(refreshPartnerSignatures);
        feedLimit = 20;
        showInteractionView('feed', 0);
        var myAvatar = localStorage.getItem('myAvatar');
        var partnerAvatar = localStorage.getItem('partnerAvatar');
        if (myAvatar && window.settings) window.settings.myAvatar = myAvatar;
        if (partnerAvatar && window.settings) window.settings.partnerAvatar = partnerAvatar;

        ensureWeeklyPlan();
        checkWeeklyPlan();
        setRedDot(false);

        renderMoments();
        loadChatAvatarSettings().then(function() {
            renderMoments();
        });

        initMomentsScrollEffect();
    }

    // ==================== 滚动效果 ====================
    function syncMomentsNav(container,nav) {
        nav.classList.toggle('scrolled',container.scrollTop > 100);
    }

    function initMomentsScrollEffect() {
        var container = document.getElementById('momentsContainer');
        var nav = document.getElementById('momentsNav');
        if (!container || !nav) return;

        container.scrollTop = 0;
        nav.classList.remove('scrolled');

        const update = () => syncMomentsNav(container,nav);
        container.onscroll = update;
        update();
    }

    // ==================== 菜单 ====================
    function showCommentMenu(momentId, commentId) {
        var items = [
            { label: '编辑', action: function() { inlineCommentAction(momentId, commentId, 'edit'); }},
            { label: '删除', action: function() { if (confirm('确定删除这条评论吗？')) deleteComment(momentId, commentId); }},
            { label: '回复', action: function() { inlineCommentAction(momentId, commentId, 'reply'); }}
        ];
        showContextMenu(items);
    }

    function inlineCommentAction(momentId, commentId, mode) {
        const moment = moments.find(m => m.id === momentId);
        const comment = moment?.comments.find(c => c.id === commentId);
        const card = Array.from(dom.list.children).find(el => el.dataset.momentId === momentId);
        const row = Array.from(card?.querySelectorAll('.moment-comment') || []).find(el => el.dataset.commentId === commentId);
        if (!row || !comment) return;
        let area = row.querySelector('.moment-comment-input');
        if (!area) {
            row.insertAdjacentHTML('beforeend', commentComposer(mode === 'edit' ? '编辑评论…' : '回复评论…', false));
            row.firstElementChild.hidden = true;
            area = row.lastElementChild;
            area._commentAction = { mode, commentId };
            if (mode === 'edit') {
                area.querySelector('textarea').value = comment.text || '';
                area._selectedSticker = comment.sticker || null;
            }
            updateCommentComposer(area);
        }
        area.querySelector('textarea').focus({ preventScroll: true });
    }

    async function sendCommentComposer(area) {
        if (area._sending) return;
        const field = area.querySelector('textarea');
        const text = field.value.trim();
        const sticker = area._selectedSticker || null;
        if (!text && !sticker) return;
        const id = area.closest('.moment-card').dataset.momentId;
        const action = area._commentAction;
        area._sending = true;
        area.querySelector('.comment-send-btn').disabled = true;
        field.readOnly = true;
        try {
            if (action?.mode === 'edit') await editComment(id, action.commentId, text, sticker);
            else await addComment(id, text, action?.commentId, sticker);
            closeCommentComposer(area);
            if (action?.mode === 'edit') {
                const moment = moments.find(m => m.id === id);
                if (moment) refreshMomentCard(moment);
            }
        } catch (error) {
            console.error('[朋友圈] 评论保存失败', error);
            showToast('评论保存失败，请重试');
        } finally {
            area._sending = false;
            field.readOnly = false;
            updateCommentComposer(area);
        }
    }

    function showContextMenu(items, host = document.body) {
        var modal = document.createElement('div');
        modal.className = 'moments-menu-modal';
        modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.4);z-index:9999;display:flex;align-items:center;justify-content:center;';
        var menu = document.createElement('div');
        menu.style.cssText = 'box-sizing:border-box;background:var(--secondary-bg);border-radius:12px;padding:16px;min-width:min(200px,90vw);max-width:90vw;max-height:80dvh;overflow:auto;font-family:var(--font-family,inherit);';
        items.forEach(function(item) {
            var btn = document.createElement('button');
            btn.textContent = item.label;
            btn.style.cssText = 'display:block;width:100%;padding:10px;border:none;background:transparent;text-align:left;font:inherit;font-size:14px;cursor:pointer;border-bottom:1px solid var(--border-color);color:var(--text-primary);overflow-wrap:anywhere;';
            btn.onclick = function() {
                modal.remove();
                item.action();
            };
            menu.appendChild(btn);
        });
        var cancel = document.createElement('button');
        cancel.textContent = '取消';
        cancel.style.cssText = 'display:block;width:100%;padding:10px;border:none;background:transparent;text-align:center;font:inherit;font-size:14px;cursor:pointer;margin-top:8px;color:var(--text-secondary);';
        cancel.onclick = () => modal.remove();
        menu.appendChild(cancel);
        modal.appendChild(menu);
        host.appendChild(modal);
        modal.onclick = event => { if (event.target === modal) modal.remove(); };
    }

    function showMomentMenu(momentId) {
        var moment = moments.find(function(m) { return m.id === momentId; });
        if (!moment) return;

        var items = [];

        items.push({
            label: moment.isPinned ? '取消置顶' : '置顶',
            action: function() { togglePinned(momentId); }
        });

        // 不分身份，都能编辑
        items.push({
            label: '编辑',
            action: function() { openEditor(momentId); }
        });

        items.push({
            label: '删除',
            action: function() {
                if (confirm('确定删除这条动态吗？')) deleteMoment(momentId);
            }
        });

        showContextMenu(items);
    }

    // ==================== 编辑器 ====================
    let imageUploadSession = 0;
    let imageUploadRunning = false;

    function openEditor(momentId) {
        imageUploadSession++;
        imageUploadRunning = false;
        momentId = momentId || null;
        var modal = dom.editorModal;
        if (!modal) { console.error('编辑器模态框未找到'); return; }
        editingMomentId = momentId;
        var isEdit = !!momentId;
        var moment = isEdit ? moments.find(function(m) { return m.id === momentId; }) : null;
        var titleEl = modal.querySelector('.editor-title');
        if (titleEl) titleEl.textContent = isEdit ? '编辑动态' : '发布动态';
        const identityList = modal.querySelector('.editor-identity-list');
        if (identityList) {
            const roles = window.XavierConversations?.profiles() || [];
            const authors = [{ id: 'me', name: currentMomentUserName() }, ...roles];
            const identity = isEdit ? momentOwner(moment) : 'me';
            const choices = isEdit ? [{ id: identity, name: albumProfile(identity).name }] : authors;
            identityList.replaceChildren(...choices.map(author => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'editor-identity-btn';
                button.dataset.identity = author.id;
                button.textContent = author.name;
                button.onclick = () => window.switchEditorIdentity(author.id);
                return button;
            }));
            window.switchEditorIdentity(identity);
        }

        var contentEl = modal.querySelector('#editor-content');
        if (contentEl) contentEl.value = isEdit ? moment.content : '';

        var previewContainer = modal.querySelector('#editor-image-preview');
        if (previewContainer) {
            previewContainer.innerHTML = '';
            if (isEdit && moment.images && moment.images.length) {
                moment.images.forEach(function(img) { addImagePreview(img); });
            }
        }
        var ts = isEdit ? moment.timestamp : Date.now();
        var date = new Date(ts);
        var local = new Date(ts - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        var timestampEl = modal.querySelector('#editor-timestamp');
        if (timestampEl) {
            timestampEl.value = local;
            timestampEl.dataset.initialValue = local;
            updateScheduleHint(modal, ts);
        }
        modal.style.display = 'block';
    }

    function updateScheduleHint(modal, ts) {
        var hint = modal.querySelector('#editor-schedule-hint');
        if (!hint) return;
        if (ts > Date.now()) {
            hint.style.display = 'block';
            hint.textContent = '⏰ 将定时到 ' + formatDateTime(ts) + ' 发布，不会立刻出现在朋友圈';
        } else {
            hint.style.display = 'none';
            hint.textContent = '';
        }
    }

    function closeEditor() {
        imageUploadSession++;
        imageUploadRunning = false;
        if (dom.editorModal) dom.editorModal.style.display = 'none';
        editingMomentId = null;
        var previewContainer = dom.editorModal ? dom.editorModal.querySelector('#editor-image-preview') : null;
        if (previewContainer) previewContainer.innerHTML = '';
        var contentEl = dom.editorModal ? dom.editorModal.querySelector('#editor-content') : null;
        if (contentEl) contentEl.value = '';
        var timestampEl = dom.editorModal ? dom.editorModal.querySelector('#editor-timestamp') : null;
        if (timestampEl) timestampEl.value = '';
        var hint = dom.editorModal ? dom.editorModal.querySelector('#editor-schedule-hint') : null;
        if (hint) hint.style.display = 'none';
    }

    window.switchEditorIdentity = function(identity) {
        var modal = dom.editorModal;
        if (!modal) return;
        modal.querySelectorAll('.editor-identity-btn').forEach(function(btn) {
            const selected = btn.dataset.identity === identity;
            btn.classList.toggle('active', selected);
            btn.setAttribute('aria-pressed', selected);
        });
    };

    async function submitMoment() {
        if (imageUploadRunning) { showToast('图片正在处理，请稍等'); return; }
        var modal = dom.editorModal;
        if (!modal) return;
        var contentEl = modal.querySelector('#editor-content');
        var previewContainer = modal.querySelector('#editor-image-preview');
        var timestampEl = modal.querySelector('#editor-timestamp');
        var content = contentEl ? contentEl.value.trim() : '';
        var images = [];
        if (previewContainer) {
            previewContainer.querySelectorAll('.editor-image-wrapper img').forEach(function(img) {
                images.push(img.src);
            });
        }
        const usesDefaultTime = !timestampEl?.value || timestampEl.value === timestampEl.dataset.initialValue;
        const timestamp = usesDefaultTime
            ? moments.find(moment => moment.id === editingMomentId)?.timestamp ?? Date.now()
            : new Date(timestampEl.value).getTime();
        var activeIdentityBtn = modal.querySelector('.editor-identity-btn.active');
        var identity = activeIdentityBtn ? activeIdentityBtn.dataset.identity : 'me';
        if (!content && images.length === 0) {
            showToast('请填写内容或添加图片');
            return;
        }

        if (editingMomentId) {
            if (timestamp > Date.now()) {
                showToast('编辑动态不支持改成未来时间');
                return;
            }
            editMoment(editingMomentId, { content: content, images: images, timestamp: timestamp });
            closeEditor();
            return;
        }

        const person = identity === 'me' ? null : window.XavierConversations?.profile(identity);
        if (identity !== 'me' && !person) {
            showToast('该梦角已不存在，请重新选择');
            return;
        }
        const submit = modal.querySelector('#editor-submit-btn');
        if (submit?.disabled) return;
        if (submit) submit.disabled = true;
        try {
            await publishMoment({
                publisher: person ? 'partner' : 'me', person, content, images,
                timestamp: usesDefaultTime ? Date.now() : timestamp
            });
            closeEditor();
        } catch (error) {
            console.warn('[朋友圈] 发布失败', error);
            showToast('发布失败，请重试');
        } finally {
            if (submit) submit.disabled = false;
        }
    }

    function addImagePreview(src) {
        var modal = dom.editorModal;
        if (!modal) return;
        var container = modal.querySelector('#editor-image-preview');
        if (!container) return;

        enableImageDragSort(container);

        var wrapper = document.createElement('div');
        wrapper.className = 'editor-image-wrapper';
        wrapper.setAttribute('draggable', 'true');
        wrapper.style.cssText =
            'position:relative;display:inline-block;margin:4px;cursor:grab;' +
            'touch-action:none;-webkit-user-select:none;user-select:none;' +
            'transition:opacity 0.15s ease;';

        var img = document.createElement('img');
        img.src = src;
        img.style.cssText =
            'width:80px;height:80px;object-fit:cover;border-radius:6px;' +
            'border:1px solid var(--border-color);pointer-events:none;display:block;';
        img.draggable = false;

        var del = document.createElement('button');
        del.textContent = '×';
        del.style.cssText =
            'position:absolute;top:-6px;right:-6px;width:20px;height:20px;' +
            'border-radius:50%;background:var(--accent-color);color:#fff;' +
            'border:none;font-size:14px;line-height:20px;text-align:center;' +
            'cursor:pointer;padding:0;';
        del.onclick = function(e) {
            e.stopPropagation();
            wrapper.remove();
        };

        wrapper.appendChild(img);
        wrapper.appendChild(del);
        container.appendChild(wrapper);
    }

    window.handleImageUpload = async function(files) {
        const container = dom.editorModal?.querySelector('#editor-image-preview');
        if (!container) return;
        if (imageUploadRunning) { showToast('上一批图片正在处理'); return; }
        const available = CONFIG.MAX_IMAGES - container.children.length;
        if (files.length > available) { showToast('最多上传 ' + CONFIG.MAX_IMAGES + ' 张图片'); return; }
        const session = imageUploadSession;
        imageUploadRunning = true;
        try {
            for (const file of Array.from(files)) {
                try {
                    const compressed = await compressImage(file, CONFIG.IMAGE_MAX_WIDTH, CONFIG.IMAGE_QUALITY);
                    if (session !== imageUploadSession) return;
                    addImagePreview(compressed);
                } catch (error) {
                    if (session !== imageUploadSession) return;
                    showToast('无法处理这张图片，请换一张');
                }
            }
        } finally {
            if (session === imageUploadSession) imageUploadRunning = false;
        }
    };

    function enableImageDragSort(container) {
        if (!container || container._dragSortEnabled) return;
        container._dragSortEnabled = true;

        var dragEl = null;

        container.addEventListener('dragstart', function(e) {
            var wrapper = e.target.closest('.editor-image-wrapper');
            if (!wrapper) return;
            dragEl = wrapper;
            wrapper.style.opacity = '0.4';
            wrapper.style.cursor = 'grabbing';
            try {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', '');
            } catch (err) {}
        });

        container.addEventListener('dragover', function(e) {
            e.preventDefault();
            if (!dragEl) return;
            var target = e.target.closest('.editor-image-wrapper');
            if (!target || target === dragEl) return;
            var rect = target.getBoundingClientRect();
            var after = (e.clientX - rect.left) > rect.width / 2;
            if (after) container.insertBefore(dragEl, target.nextSibling);
            else container.insertBefore(dragEl, target);
        });

        container.addEventListener('drop', function(e) { e.preventDefault(); });

        container.addEventListener('dragend', function() {
            if (dragEl) {
                dragEl.style.opacity = '1';
                dragEl.style.cursor = 'grab';
                dragEl = null;
            }
        });

        container.addEventListener('pointerdown', function(e) {
            if (e.pointerType === 'mouse') return;
            var wrapper = e.target.closest('.editor-image-wrapper');
            if (!wrapper) return;
            dragEl = wrapper;
            wrapper.style.opacity = '0.5';
            wrapper.style.transform = 'scale(1.08)';
            wrapper.style.zIndex = '1000';
            wrapper.style.transition = 'transform 0.15s ease';
            try { wrapper.setPointerCapture(e.pointerId); } catch (err) {}
        });

        container.addEventListener('pointermove', function(e) {
            if (!dragEl || e.pointerType === 'mouse') return;
            e.preventDefault();
            var el = document.elementFromPoint(e.clientX, e.clientY);
            var target = el && el.closest ? el.closest('.editor-image-wrapper') : null;
            if (target && target !== dragEl && target.parentNode === container) {
                var rect = target.getBoundingClientRect();
                var centerX = rect.left + rect.width / 2;
                if (e.clientX < centerX) {
                    container.insertBefore(dragEl, target);
                } else {
                    container.insertBefore(dragEl, target.nextSibling);
                }
            }
        }, { passive: false });

        function endTouchDrag() {
            if (!dragEl) return;
            dragEl.style.opacity = '1';
            dragEl.style.transform = '';
            dragEl.style.zIndex = '';
            dragEl = null;
        }
        container.addEventListener('pointerup', endTouchDrag);
        container.addEventListener('pointercancel', endTouchDrag);
        container.addEventListener('pointerleave', endTouchDrag);
    }

    function compressImage(file, maxEdge, quality) {
        return new Promise((resolve, reject) => {
            const src = URL.createObjectURL(file);
            const image = new Image();
            image.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    let scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
                    let result;
                    for (let attempt = 0; attempt < 4; attempt++) {
                        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
                        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
                        const context = canvas.getContext('2d');
                        context.fillStyle = '#fff';
                        context.fillRect(0, 0, canvas.width, canvas.height);
                        context.drawImage(image, 0, 0, canvas.width, canvas.height);
                        result = canvas.toDataURL('image/jpeg', quality);
                        if (result.length * .75 <= CONFIG.IMAGE_TARGET_SIZE) break;
                        scale *= .82;
                        quality = Math.max(.5, quality - .07);
                    }
                    resolve(result);
                } catch (error) {
                    reject(error);
                } finally {
                    URL.revokeObjectURL(src);
                }
            };
            image.onerror = () => {
                URL.revokeObjectURL(src);
                reject(new Error('无法解码图片'));
            };
            image.src = src;
        });
    }

    // ==================== 封面 ====================
    function updateCover() {
        if (dom.userAvatar) {
            var avatar = localStorage.getItem('myAvatar') || (window.settings ? window.settings.myAvatar : '') || '';
            const source = avatar || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'%23ccc\'%3E%3Ccircle cx=\'12\' cy=\'12\' r=\'10\'/%3E%3C/svg%3E';
            if (dom.userAvatar.getAttribute('src') !== source) dom.userAvatar.src = source;
        }
        if (dom.userName) {
            dom.userName.textContent = currentMomentUserName();
        }
        if (dom.coverImg) {
            return localforage.getItem('momentsCover').then(function(cover) {
                if (cover) {
                    if (dom.coverImg.getAttribute('src') !== cover) dom.coverImg.src = cover;
                }
            }).catch(function(err) {
                console.warn('读取封面失败', err);
            });
        }
        return Promise.resolve();
    }

    // ==================== 初始化 ====================
    function initMoments() {
        dom.modal = document.getElementById('moments-modal');
        dom.list = document.getElementById('moments-list');
        dom.unreadBanner = document.getElementById('moments-unread-banner');
        dom.entryBtn = document.getElementById('moments-entry-btn');
        dom.coverImg = document.getElementById('moments-cover-img');
        dom.userAvatar = document.getElementById('moments-user-avatar');
        dom.userName = document.getElementById('moments-user-name');
        dom.editorModal = document.getElementById('moments-editor-modal');
        bindMomentModalVisibility(dom.modal);
        bindInteractionMessages();

        return Promise.all([
            loadMoments(),
            loadPendingTasks(),
            loadRedDot(),
            loadScheduledMoments(),
            loadWeeklyPlan(),
            loadProfileSignatures()
        ]).then(function() {
            getReplyLibrary();
            getStickerLibrary();
            return Promise.all([
                loadLibsFromStorage(),
                loadChatAvatarSettings()
            ]);
        }).then(function() {
            getReplyLibrary();
            getStickerLibrary();
            console.log('[朋友圈] 字卡库加载完成，共', getReplyLibrary().length, '条');
            console.log('[朋友圈] 对方表情库加载完成，共', getStickerLibrary().length, '条');

            refreshPartnerSignatures();
            processPendingTasksNow();
            processScheduledMomentsNow();
            runPartnerAutoPins();
            enforceLimits();
            updateRedDotUI();
            renderInteractionMessages();
            updateCover();
            if (dom.modal && dom.modal.style.display !== 'none') {
                renderMoments();
            }
            startAutoPublishScheduler();
        }).catch(function(err) {
            console.error('朋友圈初始化失败:', err);
            startAutoPublishScheduler();
        });
    }

    // ==================== DOM 设置 ====================
    function setDom(refs) {
        for (var key in refs) {
            if (refs.hasOwnProperty(key)) dom[key] = refs[key];
        }
        if (dom.editorModal) {
            var closeBtn = dom.editorModal.querySelector('.editor-close-btn');
            if (closeBtn) closeBtn.onclick = closeEditor;
            var imageInput = dom.editorModal.querySelector('#editor-image-input');
            if (imageInput) {
                imageInput.onchange = function() {
                    if (this.files) window.handleImageUpload(this.files);
                    this.value = '';
                };
            }
            var submitBtn = dom.editorModal.querySelector('#editor-submit-btn');
            if (submitBtn) submitBtn.onclick = submitMoment;


            var timestampEl = dom.editorModal.querySelector('#editor-timestamp');
            if (timestampEl && !timestampEl._boundHint) {
                timestampEl._boundHint = true;
                timestampEl.addEventListener('input', function() {
                    var ts = this.value ? new Date(this.value).getTime() : 0;
                    updateScheduleHint(dom.editorModal, ts);
                });
            }
        }
        var coverInput = document.getElementById('moments-cover-input');
        if (coverInput) {
            coverInput.onchange = function() {
                var file = this.files[0];
                const owner = coverPickerOwner;
                if (file) {
                    if (file.size > CONFIG.COVER_MAX_SIZE) {
                        showToast('图片过大，请选择 5MB 以下的图片');
                        this.value = '';
                        return;
                    }
                    var reader = new FileReader();
                    reader.onload = function(e) {
                        var dataUrl = e.target.result;
                        localforage.setItem(albumCoverKey(owner), dataUrl).then(function() {
                            if (owner === 'me') {
                                if (dom.coverImg) dom.coverImg.src = dataUrl;
                            } else albumCovers.set(owner, dataUrl);
                            const current = album.stack.at(-1);
                            if (current?.type === 'profile' && current.owner === owner) renderAlbum();
                            showToast('封面更新成功');
                        }).catch(function(err) {
                            console.error('保存封面失败:', err);
                            showToast('保存失败，请尝试使用更小的图片');
                        });
                    };
                    reader.onerror = () => showToast('封面读取失败');
                    reader.readAsDataURL(file);
                }
                this.value = '';
            };
        }
        var filterBtns = document.querySelectorAll('.moments-filter-btn');
        filterBtns.forEach(function(btn) {
            btn.onclick = function() {
                var filter = this.dataset.filter;
                filterBtns.forEach(function(b) { b.classList.remove('active'); });
                this.classList.add('active');
                window.moments.setFilter(filter);
            };
        });
        var cameraBtn = document.getElementById('moments-camera-btn');
        for (const element of [dom.userName, dom.userAvatar]) {
            if (!element) continue;
            element.tabIndex = 0;
            element.setAttribute('role', 'button');
            element.onclick = () => showAlbumPage({ owner: 'me', type: 'profile' });
            element.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); element.click(); } };
        }
        if (cameraBtn) {
            cameraBtn.onclick = function() { window.moments.showEditor(); };
        }
    }

    // ==================== 强制刷新 ====================
    function forceRender() {
        var localMy = localStorage.getItem('myAvatar');
        var localPartner = localStorage.getItem('partnerAvatar');
        if (localMy && window.settings) window.settings.myAvatar = localMy;
        if (localPartner && window.settings) window.settings.partnerAvatar = localPartner;

        renderMoments();
        if (dom.userAvatar) {
            var avatar = localStorage.getItem('myAvatar') || (window.settings ? window.settings.myAvatar : '') || '';
            const source = avatar || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'%23ccc\'%3E%3Ccircle cx=\'12\' cy=\'12\' r=\'10\'/%3E%3C/svg%3E';
            if (dom.userAvatar.getAttribute('src') !== source) dom.userAvatar.src = source;
        }
        console.log('✅ 朋友圈强制刷新完成');
    }

    const phoneCommentOwner = comment => comment.sender === 'me' ? 'me' :
        (comment.partnerId || window.XavierConversations?.primaryId());
    const phonePost = (postId) => moments.find(post => post.id === postId && !post.deleted && !post.isScheduled &&
        post.timestamp <= Date.now());
    const phoneRole = id => Boolean(id && window.XavierConversations?.profile(id));
    const phoneLiked = (post, id) => (post.likes || []).some(like => like?.roleId === id ||
        (like === 'partner' && id === window.XavierConversations?.primaryId()));

    function phoneFeed(id, owner) {
        if (!phoneRole(id)) return [];
        const posts = getSortedMoments().filter(post => !post.deleted && !post.isScheduled && post.timestamp <= Date.now() &&
            (!owner || momentOwner(post) === owner));
        return owner ? posts.sort((a,b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned))) : posts;
    }

    function phoneHasUnansweredPosts(id) {
        return phoneFeed(id,'me').some(post =>
            !(post.comments || []).some(note => note.sender === 'partner' && phoneCommentOwner(note) === id));
    }

    function phoneNeedsReply(id) {
        return phoneHasUnansweredPosts(id) || phoneActivity(id).some(item => item.pending);
    }

    function phoneProfile(owner) { return {...albumProfile(owner), signature: profileSignature(owner)}; }

    async function phoneCoverSource(owner) {
        const rotating = owner !== 'me' && await window.PartnerPhotos?.momentBackground?.(owner);
        return rotating || await localforage.getItem(albumCoverKey(owner));
    }

    function phoneActivity(id) {
        const items = [];
        for (const post of phoneFeed(id)) {
            const comments = post.comments || [];
            const roleComments = comments.filter(note => note.sender === 'partner' && phoneCommentOwner(note) === id);
            const ownCommentIds = new Set(roleComments.map(note => note.id));
            const answered = new Set(roleComments.map(note => note.replyToCommentId));
            for (const note of comments) {
                if (note.sender !== 'me') continue;
                const replyToMe = Boolean(note.replyToCommentId) && ownCommentIds.has(note.replyToCommentId);
                const commentOnMyPost = !note.replyToCommentId && momentOwner(post) === id;
                if (!replyToMe && !commentOnMyPost) continue;
                items.push({key:'comment:' + post.id + ':' + note.id,post,comment:note,
                    at:interactionTime(note),replyToMe,pending:!answered.has(note.id)});
            }
        }
        return items.sort((a,b) => b.at - a.at);
    }

    const backgroundChecks = new Map();

    function refreshRoleMomentBackgrounds() {
        if (!window.PartnerPhotos?.momentBackground) return;
        const account = getStorageKey('momentBackgroundCheck');
        const now = Date.now();
        for (const role of window.XavierConversations?.profiles() || []) {
            if (window.GameQuiet?.holds(role.id)) continue;
            const key = account + ':' + role.id;
            if ((backgroundChecks.get(key) || 0) > now) continue;
            backgroundChecks.set(key,now + 30 * 60000);
            phoneCoverSource(role.id).then(cover => {
                if (account !== getStorageKey('momentBackgroundCheck') ||
                    window.GameQuiet?.holds(role.id) || albumCovers.get(role.id) === (cover || null)) return;
                albumCovers.set(role.id,cover || null);
                if (album.stack.at(-1)?.owner === role.id) renderAlbum();
            }).catch(error => {
                backgroundChecks.delete(key);
                console.warn('朋友圈背景轮换检查失败',error);
            });
        }
    }

    async function phoneLoadProfile(owner) {
        await loadProfileSignatures();
        const cover = await phoneCoverSource(owner);
        if (owner !== 'me') albumCovers.set(owner,cover || null);
        return {...phoneProfile(owner), ...(cover ? {cover} : {})};
    }

    async function phoneSignature(id,text) {
        if (!phoneRole(id)) return;
        await loadProfileSignatures();
        const previous = momentProfileSignatures[id];
        momentProfileSignatures[id] = {text,week:getWeekKey()};
        try { await saveProfileSignatures(); }
        catch (error) {
            if (previous) momentProfileSignatures[id] = previous;
            else delete momentProfileSignatures[id];
            throw error;
        }
        if (album.stack.at(-1)?.owner === id) renderAlbum();
    }

    async function phoneCover(id,source) {
        if (!phoneRole(id)) return;
        const picked = await window.PartnerPhotos.momentBackground(id,source);
        if (!picked) throw new Error('照片已从背景相簿移除');
        albumCovers.set(id,picked);
        if (album.stack.at(-1)?.owner === id) renderAlbum();
    }

    async function phoneUpdate(postId,id,change,ownerOnly = false) {
        const post = phonePost(postId);
        if (!phoneRole(id) || !post || (ownerOnly && momentOwner(post) !== id)) return;
        const fields = change(post);
        const before = Object.fromEntries(Object.keys(fields).map(key => [key,post[key]]));
        Object.assign(post,fields);
        try { await saveMoments(); }
        catch (error) {
            for (const key of Object.keys(fields)) if (post[key] === fields[key]) post[key] = before[key];
            throw error;
        }
        renderMoments();
        if (album.stack.length) renderAlbum();
    }

    function phoneComment(postId,id,text,parentId) {
        return phoneUpdate(postId,id,post => {
            const comments = post.comments || [];
            const parent = comments.find(comment => comment.id === parentId);
            const replyToMe = parent?.sender === 'me';
            const now = Date.now();
            return {comments:[...comments,{id:generateCommentId(),sender:'partner',
                senderName:albumProfile(id).name,partnerId:id,text,timestamp:now,sentAt:now,
                replyToCommentId:parent?.id || null,interactionReplyToMe:replyToMe,
                interactionUnread:replyToMe || (!parent && post.publisher === 'me'),isAutoReply:false,phoneReply:true}]};
        }).then(() => {
            const post = phonePost(postId);
            if (post?.publisher === 'me' || post?.comments.some(comment => comment.id === parentId && comment.sender === 'me')) {
                setRedDot(true);
                renderInteractionMessages();
            }
        });
    }

    function phoneLike(postId,id) {
        return phoneUpdate(postId,id,post => {
            const likes = post.likes || [];
            return {likes:phoneLiked(post,id) ? likes.filter(like => like?.roleId !== id &&
                !(like === 'partner' && id === window.XavierConversations?.primaryId())) :
                [...likes,{roleId:id,name:albumProfile(id).name}]};
        });
    }

    // ==================== 对外 API ====================
    const phoneShells = {"nav": "<div class=\"moments-nav\" data-original=\"momentsNav\">\n                <div class=\"moments-nav-left\">\n                    <button type=\"button\" class=\"moments-nav-btn moments-back-control\" data-original=\"moments-feed-back\" aria-label=\"返回\">\n                        <i class=\"fas fa-chevron-left\"></i>\n                    </button>\n                </div>\n                <span class=\"moments-nav-title\" data-original=\"momentsNavTitle\">朋友圈</span>\n                <div class=\"moments-nav-right\">\n                    <button type=\"button\" class=\"moments-nav-btn\" data-original=\"moments-camera-btn\" aria-label=\"发布朋友圈\">\n                        <i class=\"fas fa-camera\" aria-hidden=\"true\"></i>\n                    </button>\n                    <button type=\"button\" class=\"moments-nav-btn moments-cover-menu\" data-original=\"moments-interaction-history\" aria-label=\"全部互动消息\">\n                        <i class=\"fas fa-ellipsis-h\" aria-hidden=\"true\"></i>\n                    </button>\n                </div>\n            </div>", "cover": "<div class=\"moments-cover\" data-original=\"momentsCover\" style=\"position:relative;height:280px;background:var(--accent-color);overflow:visible;flex-shrink:0;\">\n                    <img data-original=\"moments-cover-img\" src=\"\" style=\"width:100%;height:100%;object-fit:cover;display:block;\">\n\n                    <input type=\"file\" data-original=\"moments-cover-input\" accept=\"image/*\" style=\"position:absolute; opacity:0; width:0; height:0; pointer-events:none;\">\n\n                    \n                    <div class=\"moments-profile moments-cover-identity\">\n                        <span class=\"moments-cover-name\" data-original=\"moments-user-name\"></span>\n                        <img data-original=\"moments-user-avatar\" src=\"\" alt=\"\">\n                    </div>\n                </div>", "banner": "<div class=\"moments-activity-banner\" hidden>\n                    <button type=\"button\" data-original=\"moments-unread-banner\">\n                        <img class=\"moments-activity-avatar\" alt=\"\">\n                        <span aria-live=\"polite\"></span>\n                    </button>\n                </div>", "list": "<div data-original=\"moments-list\" style=\"min-height:calc(100% - 280px);padding:35px 0 100px;background:var(--primary-bg);\">\n                    \n                </div>", "activity": "<section class=\"moments-activity-page\" data-original=\"moments-activity-page\" hidden>\n                <header class=\"moments-activity-header\">\n                    <button type=\"button\" class=\"moments-back-control\" data-original=\"moments-activity-back\" aria-label=\"返回\">\n                        <i class=\"fas fa-chevron-left\" aria-hidden=\"true\"></i>\n                    </button>\n                    <h2 data-original=\"moments-activity-title\" tabindex=\"-1\">与我的互动消息</h2>\n                </header>\n                <div class=\"moments-activity-content\" data-original=\"moments-activity-content\">\n                    <div data-original=\"moments-activity-list\"></div>\n                    <button type=\"button\" data-original=\"moments-activity-all\">全部互动消息</button>\n                </div>\n            </section>"};

    function phoneShell(key) {
        const template = document.createElement('template');
        template.innerHTML = phoneShells[key];
        return template.content.firstElementChild;
    }
    function phoneFeedShell() {
        const nav = phoneShell('nav');
        nav.querySelector('[data-original="moments-feed-back"]').remove();
        const cover = phoneShell('cover');
        cover.querySelector('input').remove();
        const banner = phoneShell('banner');
        return {nav,cover,banner,list:phoneShell('list'),
            identity:cover.querySelector('.moments-cover-identity'),
            coverPhoto:cover.querySelector('[data-original="moments-cover-img"]'),
            name:cover.querySelector('[data-original="moments-user-name"]'),
            portrait:cover.querySelector('[data-original="moments-user-avatar"]'),
            publish:nav.querySelector('[data-original="moments-camera-btn"]'),
            history:nav.querySelector('[data-original="moments-interaction-history"]'),
            unread:banner.querySelector('button')};
    }
    function phoneActivityShell() {
        const page = phoneShell('activity');
        for (const [id,cl] of [['list','pw-original-activity-list'],['all','pw-original-activity-all']]) {
            page.querySelector('[data-original="moments-activity-' + id + '"]').classList.add(cl);
        }
        page.hidden = false;
        return page;
    }
    function phoneActivityRow(item,viewer) {
        return renderInteractionRow({moment:item.post,comment:item.comment,replyToMe:item.replyToMe},Date.now(),viewer);
    }

    window.moments = {
        phoneAlbumShell:createAlbumShell, phoneAlbumContent:renderAlbumProfile, phoneSyncAlbumHeader:syncAlbumHeader,
        phoneFeedShell, phoneActivityShell, phoneActivityRow,
        phoneFeed, phoneNeedsReply, phoneHasUnansweredPosts, phoneProfile, phoneLoadProfile, phoneSignature, phoneCover,
        phoneCard: (post,id,profile,detail) => renderMomentCard(post,detail,{id,profile}),
        phoneActivity, phonePinnedPreview:albumPinnedPreview, phoneAlbumTimeline:renderAlbumTimeline,
        phoneSyncNav:syncMomentsNav, phoneMenu:showContextMenu,
        phoneEditComment: (postId,id,commentId,text) => phoneUpdate(postId,id,post => ({
            comments:(post.comments || []).map(note => note.id === commentId && phoneCommentOwner(note) === id
                ? {...note,text} : note),
        })),
        phoneOwner: momentOwner, phoneCommentName: momentCommentDisplayName, phoneCommentOwner, phoneLiked, phoneLike, phoneComment,
        phoneDelete: (postId,id) => phoneUpdate(postId,id,() => ({deleted:true}),true),
        phonePin: (postId,id) => phoneUpdate(postId,id,post => ({isPinned:!post.isPinned}),true),
        phoneEdit: (postId,id,text,images) => phoneUpdate(postId,id,() => ({content:text,images:[...images],isEdited:true}),true),
        phoneDeleteComment: (postId,id,commentId) => phoneUpdate(postId,id,post => ({
            comments:(post.comments || []).filter(note => note.id !== commentId || phoneCommentOwner(note) !== id)
        })),
        init: initMoments,
        setDom: setDom,
        render: renderMoments,
        onEnter: onEnterMoments,
        updateRedDotUI: updateRedDotUI,
        publish: publishMoment,
        toggleLike: toggleLike,
        addComment: addComment,
        togglePinned: togglePinned,
        deleteMoment: deleteMoment,
        editMoment: editMoment,
        deleteComment: deleteComment,
        editComment: editComment,
        replyToComment: replyToComment,
        setFilter: function(filter) { currentFilter = filter; feedLimit = 20; renderMoments(); },
        getMoments: function() { return moments; },
        scheduledPostTimes: () => (weeklyPlan?.days || []).map(day => day.time).concat(
            moments.filter(moment => moment.publisher === 'partner' && moment.isGenerated).map(moment => moment.timestamp)),
        getPendingTasks: function() { return pendingTasks; },
        getScheduledMoments: function() { return scheduledMoments; },
        showEditor: openEditor,
        closeEditor: closeEditor,
        forceRender: forceRender,
        refresh: function() { this.forceRender(); },
        previewImage: showImagePreview,

        reloadAvatarSettings: function() {
            return loadChatAvatarSettings().then(function() {
                renderMoments();
                console.log('[朋友圈] 头像设置已重新加载');
            });
        },

        // 🆕 手动触发一条对方动态（用当前时间）
        triggerAutoPublishNow: async function(roleId) {
            if (getReplyLibrary().length === 0) {
                console.warn('[朋友圈] 字卡库为空，无法发布');
                return Promise.resolve(false);
            }
            if (!await generatePartnerMoment(Date.now(), roleId)) {
                console.warn('[朋友圈] 找不到指定梦角，未发布', roleId);
                return Promise.resolve(false);
            }
            enforceLimits();
            return saveMoments().then(function() {
                renderMoments();
                console.log('✅ 已手动触发一条对方动态');
                return true;
            });
        },

        triggerPartnerReplyNow: function(momentId, commentId) {
            var moment = moments.find(function(m) { return m.id === momentId; });
            if (!moment) { console.warn('[朋友圈] 未找到该动态'); return; }
            var task = {
                id: generateTaskId(),
                type: 'partner_action',
                triggerType: commentId ? 'comment' : 'moment',
                momentId: momentId,
                replyToCommentId: commentId || null,
                scheduledAt: Date.now(),
                shouldLike: !commentId,
            };
            executePartnerActionTask(task);
            console.log('✅ 已手动触发对方动作');
        },

        // 🆕 查看本周计划
        getWeeklyPlan: function() {
            ensureWeeklyPlan();
            return weeklyPlan;
        },

        // 🆕 手动重新生成本周计划
        regenerateWeeklyPlan: function() {
            const startedAt = Date.now();
            weeklyPlan = { ...buildWeeklyPlan(getWeekKey(startedAt), startedAt, startedAt + 1), startedAt };
            saveWeeklyPlan();
            console.log('[朋友圈] 已重新生成本周计划:', weeklyPlan.days);
            return weeklyPlan;
        },

        debugAutoPublish: function() {
            ensureWeeklyPlan();
            var lib = getStickerLibrary();
            console.log('====== 朋友圈周计划状态 ======');
            console.log('字卡库数量:', getReplyLibrary().length);
            console.log('对方表情库数量:', lib.length);
            console.log('本周Key:', weeklyPlan.weekKey);
            console.log('本周计划:');
            weeklyPlan.days.forEach(function(d) {
                console.log('  ' + (d.published ? '✅' : '⏰') + ' ' +
                    d.date + ' ' + formatDateTime(d.time) +
                    (d.published ? ' (已发)' : ''));
            });
            console.log('调度器状态:', autoCheckTimer ? '运行中' : '未启动');
            console.log('待执行回复任务:', pendingTasks.length);
            console.log('定时发布队列:', scheduledMoments.length);
            return {
                weekKey: weeklyPlan.weekKey,
                days: weeklyPlan.days,
                replyLib: getReplyLibrary().length,
                partnerStickerLib: lib.length,
                pendingTasks: pendingTasks.length,
                scheduledMoments: scheduledMoments.length,
            };
        },

        reloadLibs: function() {
            return loadLibsFromStorage().then(function() {
                getReplyLibrary();
                getStickerLibrary();
                console.log('字卡库:', getReplyLibrary().length, '对方表情库:', getStickerLibrary().length);
            });
        }
    };
})();
