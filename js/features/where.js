/* ============================================================
 * 你在干嘛 · 在做什么
 * 地图定位 + 每日行程 + 片段切分 + 火锅联动
 * ============================================================ */
(function () {
  'use strict';

  const { PLACES, ACTIONS, STORE_KEY, MAP_SRC, MAP_W, MAP_H, HOTPOT } = window.WydWhereConfig;

  /* ---------- 2.5 时长档位 & 通勤 & 概率 ---------- */
  const TIER_DURATION = {
    long:  [150, 240],
    mid:   [90, 150],
    short: [30, 90]
  };
  const TIER_ORDER = ['long', 'mid', 'short'];

  const NO_GOING_OUT_RATE = 0.17;
  const MID_HOME_RATE     = 0.15;
  const COMMUTE_MIN       = 15;
  const COMMUTE_MAX       = 30;

  const COMMUTE_TEXTS = [
    '在路上，耳机里放着歌',
    '车窗外的景一直往后退，没怎么看进去',
    '走过去的，路上风挺舒服',
    '打了个车，路上堵了一小会儿',
    '拐过几个街角，脑子里还在想刚才的事',
    '脚步不快，也不赶时间'
  ];


  /* ---------- 3. 行程生成 ---------- */
    const storageKeyForRole = (key, roleId) => key.startsWith('wyd_') && key !== 'wyd_fake_min'
        ? window.XavierConversations?.homeKey(key, roleId) || key : key;
    const roleStorage = {
        getItem: (key, roleId) => localStorage.getItem(storageKeyForRole(key, roleId)),
        setItem: (key, value, roleId) => localStorage.setItem(storageKeyForRole(key, roleId), value),
        removeItem: (key, roleId) => localStorage.removeItem(storageKeyForRole(key, roleId))
    };

  function todayStr(offset = 0, roleId) {
    const d = new Date(window.GameQuiet?.phoneTime(roleId) ?? Date.now());
    d.setDate(d.getDate() + offset);
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function weightedPickFrom(list) {
    const total = list.reduce((s, p) => s + (p.weight || 1), 0);
    let r = Math.random() * total;
    for (const p of list) {
      r -= (p.weight || 1);
      if (r <= 0) return p;
    }
    return list[list.length - 1];
  }

  function getSettings() {
    const s = (typeof settings !== 'undefined') ? settings : {};
    return {
      leaveMin:  s.whereLeaveTime  ?? 11 * 60,
      returnMin: s.whereReturnTime ?? 19 * 60,
      wakeMin:   s.whereWakeTime   ?? 8 * 60
    };
  }

  /* ---- 3.1 吃饭数据（带 ensure） ---- */
  function loadMealData(roleId) {
    try {
      if (window.WydMeal && typeof window.WydMeal.ensureToday === 'function') {
        return window.WydMeal.ensureToday(roleId);
      }
      return JSON.parse(roleStorage.getItem('wyd_data', roleId) || 'null');
    } catch (e) { return null; }
  }

  /* ---- 3.2 按剩余时间选择档位 ---- */
  function pickTierByRemaining(remaining) {
    const r = Math.random();
    if (remaining >= 240) {
      if (r < 0.55) return 'long';
      if (r < 0.85) return 'mid';
      return 'short';
    }
    if (remaining >= 150) {
      if (r < 0.5) return 'mid';
      return 'short';
    }
    if (remaining >= 90) {
      if (r < 0.3) return 'mid';
      return 'short';
    }
    return 'short';
  }

  function pickPlace(remaining, usedIds) {
    const tier = pickTierByRemaining(remaining);
    let pool = PLACES.filter(p => !p.isHome && !usedIds.has(p.id) && p.durationTier === tier);
    if (!pool.length) {
      for (const t of TIER_ORDER) {
        pool = PLACES.filter(p => !p.isHome && !usedIds.has(p.id) && p.durationTier === t);
        if (pool.length) break;
      }
    }
    if (!pool.length) return null;
    return weightedPickFrom(pool);
  }

  function pickShortPlace(usedIds) {
    const pool = PLACES.filter(p => !p.isHome && !usedIds.has(p.id) && p.durationTier === 'short');
    if (!pool.length) return null;
    return weightedPickFrom(pool);
  }

  /* ---- 3.3 外出行程 ---- */
  function buildOuting(home, leaveMin, returnMin) {
    const totalWindow = returnMin - leaveMin;
    const visits = [];
    const usedIds = new Set();
    let cursor = leaveMin;
    let remaining = totalWindow;
    let midHomeUsed = false;

    if (remaining < 45) return visits;

    while (remaining >= 50) {
      // 1) 每次换地点前都加通勤（含从家出门）
      const c = Math.min(randInt(COMMUTE_MIN, COMMUTE_MAX), remaining - 30);
      if (c < 10) break;
      visits.push({ placeId: null, start: cursor, end: cursor + c, phase: 'commute' });
      cursor += c;
      remaining -= c;

      // 2) 中途回家（一天最多一次）
      if (!midHomeUsed && remaining >= 120 && Math.random() < MID_HOME_RATE) {
        const maxDur = Math.min(120, remaining - 30);
        if (maxDur >= 60) {
          const dur = randInt(60, maxDur);
          visits.push({ placeId: home.id, start: cursor, end: cursor + dur, phase: 'home' });
          cursor += dur;
          remaining -= dur;
          midHomeUsed = true;
          continue;
        }
      }

      // 3) 选地点
      const place = pickPlace(remaining, usedIds);
      if (!place) break;

      const [minD, maxD] = TIER_DURATION[place.durationTier] || TIER_DURATION.short;
      const maxDur = Math.min(maxD, remaining - 20);

      if (maxDur < minD) {
        const sp = pickShortPlace(usedIds);
        if (!sp) break;
        const [sMin, sMax] = TIER_DURATION.short;
        const sMaxDur = Math.min(sMax, remaining - 20);
        if (sMaxDur < sMin) break;
        const dur = randInt(sMin, sMaxDur);
        visits.push({ placeId: sp.id, start: cursor, end: cursor + dur, phase: 'out' });
        usedIds.add(sp.id);
        cursor += dur;
        remaining -= dur;
        continue;
      }

      const dur = randInt(minD, maxDur);
      visits.push({ placeId: place.id, start: cursor, end: cursor + dur, phase: 'out' });
      usedIds.add(place.id);
      cursor += dur;
      remaining -= dur;
    }

    return visits;
  }

  /* ---- 3.4 火锅联动 ---- */
  function applyHotpotLink(visits, mealData) {
    if (!HOTPOT || !mealData?.meals) return visits;

    let result = visits.slice();

    ['lunch', 'dinner'].forEach(type => {
      const meal = mealData.meals[type];
      if (!meal || !meal.eat || meal.special !== 'hotpot') return;
      const eatT = meal.eatTime;
      if (!eatT) return;

      // 找包含 eatT 的 out visit
      let idx = -1;
      for (let i = 0; i < result.length; i++) {
        const v = result[i];
        if (v.phase !== 'out') continue;
        if (eatT >= v.start && eatT < v.end) { idx = i; break; }
      }
      if (idx < 0) return;

      const v = result[idx];
      const dur = v.end - v.start;

      if (dur <= 100) {
        result[idx] = Object.assign({}, v, {
          placeId: HOTPOT.placeId,
          hotpot: true
        });
        return;
      }

      // 切出 60 分钟
      const hotpotDur = 60;
      let hs = Math.round(eatT - hotpotDur / 2);
      let he = hs + hotpotDur;
      const minBefore = 20;
      if (hs < v.start + minBefore) { hs = v.start + minBefore; he = hs + hotpotDur; }
      if (he > v.end - minBefore)   { he = v.end - minBefore;   hs = he - hotpotDur; }

      if (hs < v.start || he > v.end) {
        result[idx] = Object.assign({}, v, {
          placeId: HOTPOT.placeId,
          hotpot: true
        });
        return;
      }

      const before = Object.assign({}, v, { end: hs });
      const hotpot = {
        placeId: HOTPOT.placeId,
        start: hs,
        end: he,
        phase: 'out',
        hotpot: true
      };
      const after = Object.assign({}, v, { start: he });

      result.splice(idx, 1, before, hotpot, after);
    });

    return result;
  }

  /* ---- 3.5 片段切分 ---- */
  function pickGroupForSegment(placeId, excludeCategory, isSleep) {
    let pool = (ACTIONS[placeId] || []).filter(g => !g.exclusive);
    if (!isSleep) pool = pool.filter(g => g.category !== '睡觉中');
    pool = pool.filter(g => g.category !== excludeCategory);
    if (!pool.length) {
      const fallback = (ACTIONS[placeId] || []).filter(g => !g.exclusive);
      return fallback.length ? pick(fallback) : null;
    }
    return pick(pool);
  }

  function pickText(pool, key, usedMap) {
    if (!usedMap[key]) usedMap[key] = [];
    const used = usedMap[key];
    const remain = pool.filter(t => !used.includes(t));
    const chosen = remain.length ? pick(remain) : pick(pool);
    used.push(chosen);
    if (used.length >= pool.length) used.length = 0;
    return chosen;
  }

  function mealKeyForMin(mid) {
    if (mid >= 7 * 60       && mid < 10 * 60 + 30) return 'breakfast';
    if (mid >= 11 * 60 + 30 && mid < 14 * 60)      return 'lunch';
    if (mid >= 17 * 60 + 30 && mid < 19 * 60)      return 'dinner';
    return null;
  }

  function splitVisitIntoSegments(visit, usedText, mealData) {
    if (visit.phase === 'sleep' || visit.phase === 'commute') return visit;

    const dur = visit.end - visit.start;
    if (dur < 60) return visit;

    const n = Math.max(2, Math.min(8, Math.round(dur / 50)));

    // 随机分段
    const durations = [];
    let remaining = dur;
    for (let i = 0; i < n - 1; i++) {
      const segsLeft = n - i;
      const avg = remaining / segsLeft;
      const target = Math.round(avg + (Math.random() - 0.5) * 24);
      const minForThis = 30;
      const maxForThis = remaining - (segsLeft - 1) * 30;
      const d = Math.max(minForThis, Math.min(maxForThis, target));
      durations.push(d);
      remaining -= d;
    }
    durations.push(remaining);

    const segments = [];
    let cursor = visit.start;
    let lastCat = null;
    const isSleep = visit.phase === 'sleep';

    // 火锅：全段吃火锅
    if (visit.hotpot) {
      for (let i = 0; i < n; i++) {
        segments.push({
          start: cursor,
          end: cursor + durations[i],
          category: '吃火锅',
          text: HOTPOT.text
        });
        cursor += durations[i];
      }
      visit.segments = segments;
      return visit;
    }

    // 普通 visit：每段独立抽
    for (let i = 0; i < n; i++) {
      const segStart = cursor;
      const segEnd = cursor + durations[i];

      let group = pickGroupForSegment(visit.placeId, lastCat, isSleep);

      if (!group) {
        segments.push({
          start: segStart,
          end: segEnd,
          category: '在忙',
          text: '在忙自己的事'
        });
        cursor = segEnd;
        continue;
      }

      // 吃饭联动：当前段落在饭点，且对应餐未吃 → 避开"吃饭中"
      const mid = (segStart + segEnd) / 2;
      const mealKey = mealKeyForMin(mid);
      if (mealKey && group.category === '吃饭中') {
        const meal = mealData?.meals?.[mealKey];
        if (meal && !meal.eat) {
          group = pickGroupForSegment(visit.placeId, '吃饭中', isSleep) || group;
        }
      }

      const textKey = visit.placeId + '::' + group.category + '@' + segStart;
      const text = pickText(group.texts, textKey, usedText);

      segments.push({
        start: segStart,
        end: segEnd,
        category: group.category,
        text: text
      });
      lastCat = group.category;
      cursor = segEnd;
    }

    visit.segments = segments;
    return visit;
  }

  /* ---- 3.6 主生成 ---- */
  function generatePlan(date = todayStr(), mealData = loadMealData()) {

    const homes = PLACES.filter(p => p.isHome);
    const home  = pick(homes);

    const cfg = getSettings();
    const wakeMin   = cfg.wakeMin   + randInt(-30, 30);
    const leaveMin  = cfg.leaveMin  + randInt(-30, 30);
    const returnMin = cfg.returnMin + randInt(-30, 30);

    const sleepHours  = randInt(8, 10);
    const rawSleepMin = wakeMin - sleepHours * 60;
    const crossNight  = rawSleepMin < 0;
    let sleepMin = crossNight ? rawSleepMin + 1440 : rawSleepMin;

    let visits = [];

    // 夜间段
    if (crossNight) {
      visits.push({ placeId: home.id, start: 0, end: wakeMin, phase: 'sleep' });
    } else {
      if (sleepMin > 0) {
        visits.push({ placeId: home.id, start: 0, end: sleepMin, phase: 'home' });
      }
      visits.push({ placeId: home.id, start: sleepMin, end: wakeMin, phase: 'sleep' });
    }

    // 白天
    const goOut = Math.random() > NO_GOING_OUT_RATE;

    if (!goOut) {
      visits.push({ placeId: home.id, start: wakeMin, end: crossNight ? sleepMin : 1440, phase: 'home' });
      if (crossNight) visits.push({ placeId: home.id, start: sleepMin, end: 1440, phase: 'sleep' });
    } else {
      if (leaveMin > wakeMin) {
        visits.push({ placeId: home.id, start: wakeMin, end: leaveMin, phase: 'home' });
      }

      const outing = buildOuting(home, leaveMin, returnMin);
      outing.forEach(v => visits.push(v));

      const lastEnd = visits.length ? visits[visits.length - 1].end : returnMin;

      if (crossNight) {
        if (lastEnd < sleepMin) {
          visits.push({ placeId: home.id, start: lastEnd, end: sleepMin, phase: 'home' });
        }
        visits.push({ placeId: home.id, start: sleepMin, end: 1440, phase: 'sleep' });
      } else {
        visits.push({ placeId: home.id, start: lastEnd, end: 1440, phase: 'home' });
      }
    }

    // 火锅联动
    visits = applyHotpotLink(visits, mealData);

    // 先给每个 visit 抽一个 fallback category/text
    const usedText = {};
    visits.forEach(v => {
      if (v.phase === 'sleep') {
        v.category = '睡觉中';
        const pool = (ACTIONS[v.placeId] || [])
          .find(a => a.category === '睡觉中')?.texts || ['在睡觉'];
        v.text = pickText(pool, 'sleep|' + v.placeId, usedText);
        return;
      }
      if (v.phase === 'commute') {
        v.category = '在路上';
        v.text = pickText(COMMUTE_TEXTS, 'commute', usedText);
        return;
      }
      if (v.hotpot) {
        v.category = '吃火锅';
        v.text = HOTPOT.text;
        return;
      }
      const pool = (ACTIONS[v.placeId] || []).filter(g => !g.exclusive && g.category !== '睡觉中');
      if (!pool.length) {
        v.category = '在忙';
        v.text = '在忙自己的事';
        return;
      }
      const group = pick(pool);
      v.category = group.category;
      v.text = pickText(
        group.texts,
        v.phase + '|' + v.placeId + '::' + group.category + '@' + v.start,
        usedText
      );
    });

    // 切片段
    visits = visits.map(v => splitVisitIntoSegments(v, usedText, mealData));

    return {
      date,
      homeId: home.id,
      leaveMin, returnMin, wakeMin, sleepMin,
      goOut,
      visits
    };
  }

  function sleepTiming(date, role, baseline) {
    const hash = seed => {
      let state = 2166136261;
      for (const character of seed) state = Math.imul(state ^ character.codePointAt(0),16777619);
      return state >>> 0;
    };
    const [year,month,day] = date.split('-').map(Number);
    const monthly = role + '|sleep|' + date.slice(0,7);
    const days = new Date(year,month,0).getDate();
    const short = hash(monthly + '|chance') % 10 === 0 && hash(monthly + '|day') % days + 1 === day;
    const wake = Math.max(30,Math.min(1410,baseline + hash(role + date + '|wake') % 61 - 30));
    const duration = short ? 310 + hash(role + date + '|short') % 50 : 480 + hash(role + date + '|regular') % 121;
    return {start:wake - duration,end:wake};
  }

  function syncPlanSleep(plan, roleId) {
    const role = storageKeyForRole(STORE_KEY,roleId);
    const baseline = Number(getSettings().wakeMin) || 480;
    const current = sleepTiming(plan.date,role,baseline);
    const [year,month,day] = plan.date.split('-').map(Number);
    const tomorrow = new Date(Date.UTC(year,month - 1,day + 1)).toISOString().slice(0,10);
    const evening = 1440 + sleepTiming(tomorrow,role,baseline).start;
    const visits = plan.visits.map(visit => ({
      ...visit,
      ...(visit.phase === 'sleep' && {phase:'home',category:'在家',text:'在家休息',segments:[]}),
      start:Math.max(current.end,visit.start),
      end:Math.min(evening,visit.end)
    })).filter(visit => visit.end > visit.start);
    const before = plan.visits
      .filter(visit => visit.phase !== 'sleep' && visit.start < current.start)
      .map(visit => ({...visit,end:Math.min(current.start,visit.end)}))
      .filter(visit => visit.end > visit.start);
    const sleep = (start,end) => ({placeId:plan.homeId,start,end,phase:'sleep',category:'睡觉中',text:'在睡觉',segments:[]});
    if (current.start > 0 && !before.length) {
      before.push({placeId:plan.homeId,start:0,end:current.start,phase:'home',category:'在家',text:'在家休息',segments:[]});
    }
    const ordered = [...before,sleep(Math.max(0,current.start),current.end),...visits,
      ...(evening < 1440 ? [sleep(evening,1440)] : [])].sort((a,b) => a.start - b.start);
    const filled = [];
    const home = (start,end) => ({placeId:plan.homeId,start,end,phase:'home',category:'在家',text:'在家休息',segments:[]});
    let cursor = 0;
    for (const item of ordered) {
      if (item.start > cursor) filled.push(home(cursor,item.start));
      const start = Math.max(cursor,item.start);
      if (item.end > start) filled.push({...item,start});
      cursor = Math.max(cursor,item.end);
    }
    if (cursor < 1440) filled.push(home(cursor,1440));
    return {...plan,sleepScheduleVersion:1,sleepStartedAt:current.start,wakeMin:current.end,sleepMin:current.start < 0 ? current.start + 1440 : current.start,
      visits:filled};
  }

  function readPlan(key, roleId) {
    try { return JSON.parse(roleStorage.getItem(key, roleId) || 'null'); }
    catch { return null; }
  }

  function loadPlan(roleId) {
    let plan = readPlan(STORE_KEY, roleId);
    const date = todayStr(0, roleId);
    if (!plan || plan.date !== date) {
      const yesterday = todayStr(-1, roleId);
      const previousKey = STORE_KEY + '_previous';
      try {
        if (plan?.date === yesterday) roleStorage.setItem(previousKey, JSON.stringify(plan), roleId);
        else if (readPlan(previousKey, roleId)?.date !== yesterday) roleStorage.removeItem(previousKey, roleId);
      } catch {}
      plan = syncPlanSleep(generatePlan(date, loadMealData(roleId)),roleId);
      try { roleStorage.setItem(STORE_KEY, JSON.stringify(plan), roleId); } catch {}
    }
    if (!plan.sleepScheduleVersion) {
      plan = syncPlanSleep(plan,roleId);
      try { roleStorage.setItem(STORE_KEY, JSON.stringify(plan), roleId); } catch {}
    }
    return plan;
  }

  function nowMin() {
    const d = new Date(window.GameQuiet?.phoneTime() ?? Date.now());
    return d.getHours() * 60 + d.getMinutes();
  }

  function fmtHM(min) {
    return String(Math.floor(min / 60)).padStart(2, '0') + ':' +
           String(min % 60).padStart(2, '0');
  }

  function currentVisit(plan) {
    const t = nowMin();
    for (const v of plan.visits) {
      if (t >= v.start && t < v.end) return v;
    }
    return plan.visits[plan.visits.length - 1];
  }

  function getPlace(id) {
    if (!id) return null;
    return PLACES.find(p => p.id === id);
  }

  function placeNameFor(visit) {
    return visit?.placeId ? (getPlace(visit.placeId)?.name || '未知') : '在路上';
  }

  function loadYesterdayPlan(roleId) {
    const date = todayStr(-1, roleId);
    const current = readPlan(STORE_KEY, roleId);
    const key = STORE_KEY + '_previous';
    const prior = current?.date === date ? current : readPlan(key, roleId);
    if (prior?.date === date && prior.visits?.length && prior.sleepScheduleVersion) return prior;
    if (prior?.date !== date && !canGenerateHistoryForDate(date)) return null;
    const plan = syncPlanSleep(prior?.date === date && prior.visits?.length
      ? prior : generatePlan(date, window.WydMeal?.ensureYesterday?.(roleId) ?? null),roleId);
    try { roleStorage.setItem(key, JSON.stringify(plan), roleId); } catch {}
    return plan;
  }

  function renderYesterday() {
    const box = document.getElementById('wyd-meals-container');
    if (!box) return;
    const prior = loadYesterdayPlan();
    box.replaceChildren();
    if (!prior) {
      const empty = document.createElement('p');
      empty.textContent = '昨天没有地点记录';
      box.append(empty);
      return;
    }
    [...prior.visits].reverse().forEach(visit => {
      const card = document.createElement('div'), title = document.createElement('div');
      card.className = 'wyd-where-past-card';
      if (visit.phase === 'commute') card.classList.add('wyd-past-commute');
      title.className = 'wyd-card-title';
      title.textContent = '📍 ' + placeNameFor(visit) + ' · ' + fmtHM(visit.start) + '–' + fmtHM(visit.end);
      card.append(title);
      const rows = document.createElement('div');
      rows.className = 'wyd-seg-list';
      rows.innerHTML = activityRows(visit.segments?.length ? visit.segments : [visit]);
      if (rows.firstElementChild) card.append(rows);
      box.append(card);
    });
  }

  function getCurrentSegment(v) {
    if (!v.segments || !v.segments.length) return v;
    const t = nowMin();
    for (const s of v.segments) {
      if (t >= s.start && t < s.end) return s;
    }
    return v.segments[v.segments.length - 1];
  }

  function getPrevSegments(v) {
    if (!v.segments || !v.segments.length) return [];
    const t = nowMin();
    return v.segments.filter(s => s.end <= t);
  }

  /* ---------- 4. 地图渲染 ---------- */
  const MAP_RATIO = MAP_W / MAP_H;

  let _mapState = {
      scale: 2.2,       // 1.35 → 2.2，默认放大
      tx: 0, ty: 0,
      minScale: 1.6,    // 1 → 1.6，防止缩太小
      maxScale: 4.0,    // 2 → 4.0，上限也放宽一点
      initialized: false
  };

  function buildMapHTML() {
    return `
    <div class="wyd-map-viewport" id="wyd-map-viewport">
      <div class="wyd-map-canvas" id="wyd-map-canvas">
        <img class="wyd-map-img" src="${MAP_SRC}" alt="map" draggable="false">
        <div class="wyd-map-pins" id="wyd-map-pins"></div>
      </div>
      <button class="wyd-map-recenter" id="wyd-map-recenter" title="回到当前位置">
        <i class="fas fa-location-crosshairs"></i>
      </button>
      <div class="wyd-map-zoom">
        <button id="wyd-map-zoom-in">+</button>
        <button id="wyd-map-zoom-out">−</button>
      </div>
    </div>
    `;
  }

  function renderMapPins(plan, currentPlaceId) {
    const pinsEl = document.getElementById('wyd-map-pins');
    if (!pinsEl) return;

    const t = nowMin();
    const seen = new Set();
    plan.visits.forEach(v => {
      if (v.placeId && v.start <= t) seen.add(v.placeId);
    });

    const cur = currentPlaceId;

    let html = '';
    PLACES.forEach(p => {
      if (!seen.has(p.id)) return;
      const isCur = p.id === cur;
      html += `<div class="wyd-map-pin ${isCur ? 'current' : ''}"
                    style="left:${p.x}%;top:${p.y}%"></div>`;
    });
    pinsEl.innerHTML = html;
  }

  function applyMapTransform() {
    const canvas = document.getElementById('wyd-map-canvas');
    if (!canvas) return;
    canvas.style.transform =
      `translate(${_mapState.tx}px, ${_mapState.ty}px) scale(${_mapState.scale})`;
  }

  function initMapTransform() {
    if (_mapState.initialized) return;
    const vp = document.getElementById('wyd-map-viewport');
    const cv = document.getElementById('wyd-map-canvas');
    if (!vp || !cv) return;

    const vw = vp.clientWidth;
    const vh = vw / MAP_RATIO;
    cv.style.width  = vw + 'px';
    cv.style.height = vh + 'px';

    _mapState.vw = vw;
    _mapState.vh = vh;
    _mapState.initialized = true;

    const scaledW = vw * _mapState.scale;
    const scaledH = vh * _mapState.scale;
    _mapState.tx = (vp.clientWidth  - scaledW) / 2;
    _mapState.ty = (vp.clientHeight - scaledH) / 2;
    applyMapTransform();
  }

  function centerOnPlace(place, animate = true) {
    const vp = document.getElementById('wyd-map-viewport');
    const cv = document.getElementById('wyd-map-canvas');
    if (!vp || !cv || !place) return;

    if (!_mapState.initialized) initMapTransform();

    const vw = _mapState.vw, vh = _mapState.vh;
    const scale = _mapState.scale;

    const px = place.x / 100 * vw * scale;
    const py = place.y / 100 * vh * scale;

    const cx = vp.clientWidth  / 2;
    const cy = vp.clientHeight / 2;

    let tx = cx - px;
    let ty = cy - py;

    const scaledW = vw * scale;
    const scaledH = vh * scale;
    const minTx = vp.clientWidth  - scaledW;
    const minTy = vp.clientHeight - scaledH;
    if (tx > 0) tx = 0;
    if (ty > 0) ty = 0;
    if (tx < minTx) tx = minTx;
    if (ty < minTy) ty = minTy;

    if (animate) {
      cv.style.transition = 'transform .42s cubic-bezier(.22,.9,.3,1)';
    } else {
      cv.style.transition = 'none';
    }

    _mapState.tx = tx;
    _mapState.ty = ty;
    applyMapTransform();

    if (animate) {
      setTimeout(() => { cv.style.transition = 'none'; }, 450);
    }

    const rec = document.getElementById('wyd-map-recenter');
    if (rec) rec.style.display = 'flex';
  }

  function bindMapEvents() {
    const vp = document.getElementById('wyd-map-viewport');
    const cv = document.getElementById('wyd-map-canvas');
    if (!vp || !cv) return;

    let dragging = false;
    let startX = 0, startY = 0, startTx = 0, startTy = 0;

    const onDown = (e) => {
      const pt = e.touches ? e.touches[0] : e;
      dragging = true;
      startX = pt.clientX; startY = pt.clientY;
      startTx = _mapState.tx; startTy = _mapState.ty;
      cv.style.transition = 'none';
    };

    const onMove = (e) => {
      if (!dragging) return;
      const pt = e.touches ? e.touches[0] : e;
      const dx = pt.clientX - startX;
      const dy = pt.clientY - startY;

      let tx = startTx + dx;
      let ty = startTy + dy;

      const scaledW = _mapState.vw * _mapState.scale;
      const scaledH = _mapState.vh * _mapState.scale;
      const minTx = vp.clientWidth  - scaledW;
      const minTy = vp.clientHeight - scaledH;

      if (tx > 0) tx = 0;
      if (ty > 0) ty = 0;
      if (tx < minTx) tx = minTx;
      if (ty < minTy) ty = minTy;

      _mapState.tx = tx;
      _mapState.ty = ty;
      applyMapTransform();
      e.preventDefault();
    };

    const onUp = () => { dragging = false; };

    vp.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    vp.addEventListener('touchstart', onDown, { passive: true });
    vp.addEventListener('touchmove', onMove, { passive: false });
    vp.addEventListener('touchend', onUp);

    document.getElementById('wyd-map-zoom-in')?.addEventListener('click', () => {
      _mapState.scale = Math.min(_mapState.maxScale, _mapState.scale + 0.2);
      applyMapTransform();
    });
    document.getElementById('wyd-map-zoom-out')?.addEventListener('click', () => {
      _mapState.scale = Math.max(_mapState.minScale, _mapState.scale - 0.2);
      applyMapTransform();
    });

    document.getElementById('wyd-map-recenter')?.addEventListener('click', () => {
      const plan = loadPlan();
      const v = currentVisit(plan);
      const p = getPlace(v.placeId);
      if (p) centerOnPlace(p, true);
    });
  }

  /* ---------- 5. 渲染 ---------- */
  function activityText(part) {
    return escapeHtmlText((part.text || '').replace(/\{user\}/g, () => getUserName()));
  }

  function activityRows(parts, showTime = false) {
    return parts.filter(part => part.category || part.text).map(part => `
      <div class="wyd-seg-row">
        ${showTime ? `<span class="wyd-card-time">${fmtHM(part.start)}–${fmtHM(part.end)}</span>` : ''}
        <span class="wyd-seg-cat">${escapeHtmlText(part.category || '')}</span>
        <span class="wyd-seg-text">${activityText(part)}</span>
      </div>`).join('');
  }

  function renderWhere() {
    const box = document.getElementById('wyd-meals-container');
    if (!box) return;

    const plan = loadPlan();
    const cur  = currentVisit(plan);

    let html = buildMapHTML();

    /* ========== 当前卡片 ========== */
    const placeName = placeNameFor(cur);
    const curSeg    = getCurrentSegment(cur);
    const prevSegs  = getPrevSegments(cur);
    const cat = escapeHtmlText(curSeg.category || cur.category || '——');
    const txt = activityText(curSeg.text ? curSeg : cur);
    const prevRows = activityRows(prevSegs, true);
    const prevHint = prevRows ? `<div class="wyd-where-prev-hint">
      <div>之前在</div><div class="wyd-seg-list">${prevRows}</div>
    </div>` : '';

    const isCurCommute  = !cur.placeId;
    const curCardClass  = isCurCommute
      ? 'wyd-where-card wyd-where-commute'
      : 'wyd-where-card wyd-where-current';

    html += `<div class="${curCardClass}">
      <div class="wyd-card-head">
        <span class="wyd-card-title">📍 ${placeName} · ${fmtHM(curSeg.start ?? cur.start)} 起</span>
      </div>
      <div class="wyd-where-category">${cat}</div>
      <div class="wyd-card-text">${txt}</div>
      ${prevHint}
    </div>`;

    /* ========== 已过去（倒序：最新在前） ========== */
    const t = nowMin();
    const passed = plan.visits.filter(v => v.end <= t && v !== cur).reverse();

    if (passed.length) {
      html += `<div class="wyd-where-timeline-title">今天去过</div>`;

      passed.forEach(v => {
        const pName = v.placeId ? (getPlace(v.placeId)?.name || '未知') : '在路上';

        const segHtml = activityRows(v.segments?.length ? v.segments : [v]);

        const isCommute = !v.placeId;
        const cardClass = isCommute
          ? 'wyd-where-past-card wyd-past-commute'
          : 'wyd-where-past-card';

        html += `<div class="${cardClass}">
          <div class="wyd-card-head">
            <span class="wyd-card-title">📍 ${pName} · ${fmtHM(v.start)}-${fmtHM(v.end)}</span>
            <span class="wyd-card-time">已过去</span>
          </div>
          <div class="wyd-seg-list">${segHtml}</div>
        </div>`;
      });
    }

    box.innerHTML = html;

    /* ========== 地图 ========== */
    requestAnimationFrame(() => {
      _mapState.initialized = false;
      initMapTransform();
      bindMapEvents();
      renderMapPins(plan, cur.placeId);

      if (cur.placeId) {
        const place = getPlace(cur.placeId);
        if (place) centerOnPlace(place, false);
      }
    });
  }

  function getUserName() {
    try {
      if (typeof settings !== 'undefined' && settings.myName) return settings.myName;
    } catch (e) {}
    return '你';
  }

  /* ---------- 7. 导出 ---------- */
  window.WydWhere = {
    render: renderWhere,
    PLACES,
    loadPlan,
    loadYesterdayPlan,
    renderYesterday,
    invalidateToday(roleId) {
      if (HOTPOT && readPlan(STORE_KEY, roleId)?.date === todayStr()) roleStorage.removeItem(STORE_KEY, roleId);
    },
    currentLocation() {
      window.WydMeal?.ensureToday?.();
      const visit = currentVisit(loadPlan());
      if (!visit) return null;
      return { label: placeNameFor(visit) };
    },
    centerOnPlace
  };

  /* ---------- 8. 样式 ---------- */
  const css = `
  .wyd-map-viewport{
    position:relative;width:100%;height:360px;border-radius:14px;overflow:hidden;
    background:var(--secondary-bg);border:1px solid var(--border-color);
    touch-action:none;user-select:none;flex-shrink:0;
  }
  .wyd-map-canvas{position:absolute;top:0;left:0;transform-origin:0 0;will-change:transform;}
  .wyd-map-img{display:block;width:100%;height:100%;-webkit-user-drag:none;user-select:none;pointer-events:none;}
  .wyd-map-pins{position:absolute;inset:0;pointer-events:none;}
  .wyd-map-pin{
    position:absolute;width:4px;height:4px;margin:-2px 0 0 -2px;border-radius:50%;
    background:var(--accent-color);
    box-shadow:0 0 0 1px rgba(255,255,255,.7),0 1px 3px rgba(0,0,0,.35);
    opacity:.4;
  }
  .wyd-map-pin.current{
    width:8px;height:8px;margin:-4px 0 0 -4px;opacity:1;
    animation:wyd-pin-pulse 1.8s ease-out infinite;
  }
  @keyframes wyd-pin-pulse{
    0%  {box-shadow:0 0 0 1px rgba(255,255,255,.7),0 0 0 0 rgba(var(--accent-color-rgb),.7);}
    70% {box-shadow:0 0 0 1px rgba(255,255,255,.7),0 0 0 10px rgba(var(--accent-color-rgb),0);}
    100%{box-shadow:0 0 0 1px rgba(255,255,255,.7),0 0 0 0 rgba(var(--accent-color-rgb),0);}
  }
  .wyd-map-recenter{
    position:absolute;right:10px;bottom:10px;width:32px;height:32px;border-radius:50%;
    border:none;background:rgba(0,0,0,.55);color:#fff;display:none;
    align-items:center;justify-content:center;font-size:13px;cursor:pointer;z-index:3;
  }
  .wyd-map-zoom{position:absolute;right:10px;bottom:50px;display:flex;flex-direction:column;gap:4px;z-index:3;}
  .wyd-map-zoom button{
    width:28px;height:28px;border-radius:50%;border:none;background:rgba(0,0,0,.5);
    color:#fff;font-size:14px;cursor:pointer;
  }

  /* ---------- 卡片基础 ---------- */
  .wyd-where-card{
    background:var(--secondary-bg);
    border:1px solid var(--border-color);
    border-radius:14px;
    padding:14px 16px;
    flex-shrink:0;
  }

  /* ---------- 当前卡片：地点（主题色提亮） ---------- */
  .wyd-where-current{
    background:rgba(var(--accent-color-rgb),.07);
    border-color:rgba(var(--accent-color-rgb),.35);
  }
  .wyd-where-current .wyd-card-title{color:var(--accent-color);}

  /* ---------- 当前卡片：通勤（白色框） ---------- */
  .wyd-where-commute{
    background:var(--primary-bg);
    border-color:var(--border-color);
  }
  .wyd-where-commute .wyd-card-title{color:var(--text-secondary);}
  .wyd-where-commute .wyd-where-category{color:var(--text-secondary);opacity:.75;}

  /* ---------- 时间线小标题 ---------- */
  .wyd-where-timeline-title{
    font-size:11px;color:var(--text-secondary);margin:10px 0 4px;
    opacity:.75;letter-spacing:.5px;
  }

  /* ---------- 过去卡片：地点（主题色） ---------- */
  .wyd-where-past-card{
    background:rgba(var(--accent-color-rgb),.04);
    border:1px solid rgba(var(--accent-color-rgb),.18);
    border-radius:14px;
    padding:12px 14px;
    flex-shrink:0;
    margin-bottom:8px;
  }
  .wyd-where-past-card .wyd-card-title{
    color:var(--accent-color);
    font-size:13px;
  }
  .wyd-where-past-card .wyd-card-text{font-size:12.5px;}
  .wyd-where-past-card .wyd-seg-cat{
    background:rgba(var(--accent-color-rgb),.1);
  }

  /* ---------- 过去卡片：通勤（白色框，压暗） ---------- */
  .wyd-where-past-card.wyd-past-commute{
    background:var(--primary-bg);
    border:1px solid var(--border-color);
    opacity:.72;
  }
  .wyd-where-past-card.wyd-past-commute .wyd-card-title{
    color:var(--text-secondary);
  }
  .wyd-where-past-card.wyd-past-commute .wyd-seg-cat{
    background:rgba(0,0,0,0.05);
    color:var(--text-secondary);
  }

  /* ---------- 通用分类标签 ---------- */
  .wyd-where-category{
    font-size:13px;font-weight:600;color:var(--accent-color);margin:6px 0 4px;
  }

  /* ---------- 当前卡片的"之前在" ---------- */
  .wyd-where-prev-hint{
    font-size:11px;color:var(--text-secondary);opacity:.7;
    margin-top:8px;padding-top:8px;
    border-top:1px dashed var(--border-color);
    letter-spacing:.3px;
  }

  /* ---------- 过去卡片里的分段列表 ---------- */
  .wyd-seg-list{
    display:flex;flex-direction:column;gap:8px;margin-top:10px;
  }
  .wyd-where-prev-hint .wyd-card-time{flex-shrink:0;padding-top:4px;}
  .wyd-seg-row{
    display:flex;gap:8px;align-items:flex-start;
    font-size:12.5px;line-height:1.55;
  }
  .wyd-seg-cat{
    flex-shrink:0;
    color:var(--accent-color);
    font-weight:600;
    opacity:.9;
    background:rgba(var(--accent-color-rgb),.08);
    padding:2px 8px;
    border-radius:8px;
    font-size:11.5px;
    white-space:nowrap;
    line-height:1.5;
  }
  .wyd-seg-text{
    color:var(--text-secondary);
    flex:1;
    min-width:0;
  }
  `;
  const styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);
})();
