(function () {
  'use strict';

  const CFG_KEY = 'xavier-dreamfree-cfg';
  const DEFAULT_CFG = {
    enabled: true,
    prob: 10,
    cards: 45,
    dictionary: 35,
    sentence: 20,
    punctOn: true,
    punctPool: '。 ~ ！ ……',
    useSaved: false
  };
  const WORD_GROUPS = {
    '语气': ['有点', '好像', '其实', '果然', '还是', '算了', '偏偏', '也许', '反正', '嘿嘿', '嗯嗯', '好吧', '对哦', '那好', '应该吧', '说不准', '难怪', '真的吗', '也是哦', '没准', '大概', '差一点', '就一点', '慢一点', '轻一点', '小声点', '怎么说呢', '你猜', '我猜', '想了想', '说真的', '偷偷说', '差点忘了', '我就说嘛', '让我想想'],
    '时间': ['突然', '刚刚', '等一下', '一会儿', '今天', '明天', '今晚', '现在', '下次', '睡前', '早上', '中午', '傍晚', '半夜', '一大早', '到时候', '过一会儿', '刚才不久', '这两天', '明早', '晚一点', '过几天', '五分钟', '十分钟', '这会儿', '待会儿', '先一会儿', '马上', '还早', '来得及'],
    '动作': ['抱一下', '摸摸头', '牵手', '靠近一点', '发呆', '回头看', '等你', '找你', '陪你', '想你', '贴一下', '凑过来', '伸个懒腰', '打个哈欠', '摇摇头', '点点头', '捏捏脸', '眨眨眼', '抬头看', '拉拉袖子', '坐一会', '走两步', '揉揉眼', '盖好被子', '给你留着', '抱紧一点', '躲一下', '看一眼', '笑一下', '好好听', '拍拍背'],
    '情绪': ['开心', '心软', '有些委屈', '舍不得', '放心了', '好困', '害羞', '没精神', '偷偷高兴', '吓一跳', '忍不住', '有点慌', '很安心', '放松点', '有些期待', '有些紧张', '心里暖暖', '想撒娇', '有点累', '想笑', '有点感动', '不好意思', '好奇了', '闷闷的', '想被抱抱', '又在想你', '还有点困', '开心坏了', '好想见你'],
    '日常': ['喝点水', '吃饭了', '到家了', '早点睡', '慢慢来', '我在', '晚安', '别着急', '歇一会儿', '刚回来', '吃点东西', '喝杯热的', '关了灯', '开了窗', '下楼了', '出门了', '刚起床', '起晚了', '想喝奶茶', '饭快凉了', '记得带伞', '听首歌', '看会书', '吃口甜的', '等车呢', '走到了', '快到家了', '晒晒太阳', '缓一缓', '刚洗完澡', '还没睡', '睡醒了', '雨停了', '起风了', '路上小心'],
    '回应': ['知道了', '我听着', '记住了', '来了来了', '可以呀', '好呀', '没关系', '那就好', '辛苦了', '我也是', '我明白', '随你呀', '你慢慢说', '我陪着呢', '听你的', '说定了', '当然啦', '先这样', '没问题', '谢谢你', '不急呢', '一言为定', '回头见', '在呢在呢', '收到啦', '好好好', '我记得', '等我一下', '想听听', '再说一遍'],
    '称呼': ['小朋友', '小懒猫', '小迷糊', '小话痨', '小馋猫', '小捣蛋', '小可爱', '乖乖', '宝宝', '小脑袋', '睡神', '小夜猫', '小不点', '小坏蛋', '小同学', '搭档', '大忙人'],
    '场景': ['被窝里', '窗边', '路口', '地铁上', '沙发上', '楼下', '门口', '床头', '小桌边', '坐在这里', '月亮出来了', '阳光正好', '雨滴声', '风有点凉', '云很软', '还亮着灯', '耳机里', '淋到雨了', '夜里很静', '天快亮了'],
    '衔接': ['才发现', '又想起', '说起来', '想了半天', '顺便说', '不知怎么的', '我还以为', '让我猜猜', '说好了', '就这么定了', '对了对了', '刚想起来', '总觉得', '总算等到', '这么一说', '说到这个', '一不留神', '没想到', '原来如此', '那就先', '话说回来', '这么说来'],
    '关心': ['睡得好吗', '冷不冷', '累不累', '疼不疼', '别硬撑', '先歇歇', '多穿点', '别吹风', '先暖一暖', '喝口温水', '认真吃饭', '睡个好觉', '慢点走', '注意脚下', '记得吃早餐', '今天早点休息', '别把自己累坏', '到了说一声', '我等你消息', '先顾好自己'],
    '感官': ['暖乎乎', '凉丝丝', '软绵绵', '甜甜的', '香香的', '静悄悄', '轻飘飘', '迷迷糊糊', '眼皮打架', '手心发热', '鼻尖凉凉', '风吹过来', '眼睛发酸', '脸有点烫', '耳朵红了', '心跳好快', '说得很轻', '亮了一下', '甜到心里', '听得清清楚楚'],
    '场景补充': ['雨刚停', '夜灯还亮', '公交站', '便利店', '拐过街角', '等红灯', '走到楼下', '准备出门', '窗外下雨', '被窝好暖', '留盏灯', '天色暗了', '下班路上', '晚风吹过', '散步回来', '听完这首', '到站了', '看到月亮', '找到座位', '门快关了'],
    '态度': ['想靠一会儿', '我在这儿', '把手给我', '给你留个位置', '过来坐坐', '想多聊一会儿', '我陪你等', '不舍得挂', '再说两句', '我也在等呢', '给你个抱抱', '让我靠一下', '晚点再见', '想听你说完', '还想见你', '要记得我', '我慢慢等你', '先把灯留着', '让我听听', '别走那么快']
  };
  const DICTIONARY = [...new Set(Object.values(WORD_GROUPS).flat())];
  const MODES = ['cards', 'dictionary', 'sentence'];
  const rand = items => items[Math.floor(Math.random() * items.length)];

  function loadCfg() {
    try {
      const stored = JSON.parse(localStorage.getItem(CFG_KEY));
      const cfg = { ...DEFAULT_CFG, ...stored };
      // 从旧版默认概率迁移，保留用户选过的其他数值。
      if (!stored?.probabilityUpdated && cfg.prob === 25) cfg.prob = DEFAULT_CFG.prob;
      return cfg;
    } catch {
      return { ...DEFAULT_CFG };
    }
  }

  function saveCfg(cfg) {
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify({ ...cfg, probabilityUpdated: true }));
      return true;
    } catch {
      return false;
    }
  }

  function makePool(cards, cfg, scene) {
    const saved = cfg.useSaved ? availableReplyCards('dreamfree', scene) : [];
    return [...new Set([...cards, ...saved]
      .filter(card => typeof card === 'string' && !/^(?:data:|blob:|https?:)|\|\|\|/i.test(card))
      .map(card => card.trim())
      .filter(card => /\p{Script=Han}/u.test(card)))];
  }

  function protectedNames() {
    if (typeof settings === 'undefined') return [];
    return [settings.myName, settings.partnerName]
      .filter(name => typeof name === 'string' && Array.from(name.trim()).length >= 2)
      .map(name => name.trim());
  }

  function fragments(card, names) {
    const spans = [];
    for (const name of names) {
      for (let start = card.indexOf(name); start !== -1; start = card.indexOf(name, start + 1)) {
        spans.push([start, start + name.length]);
      }
    }
    const options = [];
    for (const run of card.matchAll(/\p{Script=Han}+/gu)) {
      let start = run.index;
      const chars = Array.from(run[0]);
      for (let i = 0; i < chars.length; i++) {
        for (const size of [2, 3]) {
          if (i + size > chars.length) continue;
          const piece = chars.slice(i, i + size).join('');
          const end = start + piece.length;
          const splitsName = spans.some(([left, right]) =>
            (start > left && start < right) || (end > left && end < right));
          if (!splitsName) options.push(piece);
        }
        start += chars[i].length;
      }
    }
    return options;
  }

  function chooseMode(cfg) {
    const weights = MODES.map(mode => Math.max(0, Number(cfg[mode]) || 0));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (!total) return rand(MODES);
    let roll = Math.random() * total;
    for (let i = 0; i < MODES.length; i++) {
      roll -= weights[i];
      if (roll < 0) return MODES[i];
    }
    return MODES[MODES.length - 1];
  }

  function withEndPunct(text, cfg) {
    if (!cfg.punctOn || /[。．！？!?~～…，、,.;；:：）)”’"]$/u.test(text)) return text;
    const pool = String(cfg.punctPool || '').split(/[\s|]+/)
      .filter(mark => /^[\p{P}\p{S}~]{1,6}$/u.test(mark));
    return text + (rand(pool) || '。');
  }

  function uniqueParts(parts) {
    return parts.every((part, index) => part && parts.slice(0, index).every(previous =>
      !previous.includes(part) && !part.includes(previous)));
  }

  function generate(pool, cfg, names) {
    const mode = chooseMode(cfg);
    for (let attempt = 0; attempt < 3; attempt++) {
      const source = rand(pool);
      const donor = rand(pool.filter(card => card !== source));
      const fragment = rand(fragments(source, names));
      const other = donor && rand(fragments(donor, names));
      let parts;
      let joiner = '';
      if (mode === 'cards') {
        parts = [fragment, other];
        if (Math.random() < 0.2) joiner = '，';
      } else if (mode === 'dictionary') {
        parts = [fragment, rand(DICTIONARY)];
        if (Math.random() < 0.25) parts.push(rand(DICTIONARY));
        if (Math.random() < 0.6) parts.reverse();
      } else {
        const ending = /[。！？!?…，、,；;：:]$/u.test(source);
        parts = [source, other];
        joiner = ending ? '' : rand(['，', '。', '……']);
      }
      if (uniqueParts(parts)) return withEndPunct(parts.join(joiner), cfg);
    }
    return null;
  }

  function build(cards, { scene = false } = {}) {
    const cfg = loadCfg();
    if (!cfg.enabled || Math.random() * 100 >= cfg.prob) return null;
    const pool = makePool(cards, cfg, scene);
    return pool.length ? generate(pool, cfg, protectedNames()) : null;
  }

  function updateProb(mode, value) {
    if (!MODES.includes(mode)) return;
    const weight = Number(value);
    if (!saveCfg({ ...loadCfg(), [mode]: weight })) return;
    const label = document.getElementById('df-prob-' + mode + '-val');
    if (label) label.textContent = weight;
  }

  window.DreamFree = { build, loadCfg, saveCfg, updateProb };

  document.addEventListener('DOMContentLoaded', () => {
    const cfg = loadCfg();
    for (const mode of MODES) {
      const slider = document.getElementById('df-prob-' + mode);
      const label = document.getElementById('df-prob-' + mode + '-val');
      if (slider) slider.value = cfg[mode];
      if (label) label.textContent = cfg[mode];
    }
  });
})();
