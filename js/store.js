/* ===== 健康中心 health-center · 数据存储层 =====
 * localStorage 即时写兜底；宿主模式（window.XJ 存在，../../js/sync.js 提供 XJSync）
 * seq 分区协议同步三分区：health.reports（报告）/ health.indicators（指标明细）/ health.std（标准化配置）。
 * 独立运行（直接打开模块页）为纯 localStorage，无服务器配置。
 * 设计文档：.doc/家当管理与健康中心设计方案.md 第 3.5 节。
 * 数据模型：
 *   report = { id, member, date:'YYYY-MM-DD', hospital, kind:'体检'|'门诊'|'病历'|'用药',
 *              note, photos:[dataURL ≤2 张（canvas 压缩）], ocr:'none'(预留), review:0|1(报告级，随指标重算),
 *              deviceId, ts, del, delTs }
 *   ind    = { id, reportId, member, year:Number(从 date 派生可手改), name(原始名), stdCode(空=未匹配),
 *              value:Number|null, textValue(文本结果如阴性), unit, refText, lo, hi,
 *              abn:0|1|2(0正常1偏低2偏高), cat, review:0|1, deviceId, ts, del, delTs }
 *   std    = { id=code, code, name, alias[], unit, cat, ref:[lo,hi]|null,
 *              conv:{旧单位:系数}（数值×系数→标准单位）, sort, on:1, ts, deviceId, del, delTs }
 * OCR 预留：本轮手动录入，review=1（人工确认）后才进趋势/对比统计。
 * 敏感数据加密：本轮仅文档预留（阶段五 WebCrypto AES-GCM 方案），存储仍为明文。
 * 删除：逻辑删除（del/delTs），合并时删除态胜出，防多端"复活"；删除报告级联删除其指标。
 */
window.HC = window.HC || {};
window.HC.version = '1.0.1';

(function () {
  'use strict';

  var SEC_REP = 'health.reports', SEC_IND = 'health.indicators', SEC_STD = 'health.std';
  var KEY_REP = 'hc_reports_v1', KEY_IND = 'hc_indicators_v1', KEY_STD = 'hc_std_v1';
  var KEY_MR = 'hc_meta_reports_v1', KEY_MI = 'hc_meta_indicators_v1', KEY_MS = 'hc_meta_std_v1';
  var KEY_DEV = 'xj_device';

  var KINDS = ['体检', '门诊', '病历', '用药'];
  var CATS = ['血糖', '血脂', '肝功能', '肾功能', '血常规', '尿常规', '血压', '影像', '其他'];

  /* ---------- 内置标准化预置表（首次加载写入，id=code；≥20 条） ---------- */
  var DEFAULT_STD = [
    { code: 'BLD-SYS', name: '收缩压',       alias: ['血压收缩压', '高压', 'SBP'],                 unit: 'mmHg',   cat: '血压',   ref: [90, 140] },
    { code: 'BLD-DIA', name: '舒张压',       alias: ['血压舒张压', '低压', 'DBP'],                 unit: 'mmHg',   cat: '血压',   ref: [60, 90] },
    { code: 'GLU-F',   name: '空腹血糖',     alias: ['葡萄糖', '血糖', '空腹葡萄糖', 'GLU'],        unit: 'mmol/L', cat: '血糖',   ref: [3.9, 6.1], conv: { 'mg/dL': 0.0555 } },
    { code: 'HBA1C',   name: '糖化血红蛋白', alias: ['糖化血红蛋白HbA1c', 'HbA1c'],                unit: '%',      cat: '血糖',   ref: [4.0, 6.0] },
    { code: 'CHOL',    name: '总胆固醇',     alias: ['胆固醇', 'TC', 'CHO'],                       unit: 'mmol/L', cat: '血脂',   ref: [3.1, 5.7] },
    { code: 'TG',      name: '甘油三酯',     alias: ['三酰甘油', '甘油三脂'],                       unit: 'mmol/L', cat: '血脂',   ref: [0.56, 1.7], conv: { 'mg/dL': 0.0113 } },
    { code: 'HDL',     name: '高密度脂蛋白', alias: ['高密度脂蛋白胆固醇', 'HDL-C', '高密度'],      unit: 'mmol/L', cat: '血脂',   ref: [1.16, 1.42] },
    { code: 'LDL',     name: '低密度脂蛋白', alias: ['低密度脂蛋白胆固醇', 'LDL-C', '低密度'],      unit: 'mmol/L', cat: '血脂',   ref: [2.07, 3.1] },
    { code: 'UA',      name: '尿酸',         alias: ['血尿酸', 'UA'],                              unit: 'μmol/L', cat: '肾功能', ref: [208, 428], conv: { 'mg/dL': 59.48 } },
    { code: 'CR',      name: '肌酐',         alias: ['血肌酐', '肌酸酐', 'CRE'],                    unit: 'μmol/L', cat: '肾功能', ref: [59, 104] },
    { code: 'BUN',     name: '尿素氮',       alias: ['尿素', 'BUN'],                               unit: 'mmol/L', cat: '肾功能', ref: [2.9, 8.2] },
    { code: 'ALT',     name: '谷丙转氨酶',   alias: ['丙氨酸氨基转移酶', 'ALT', 'GPT'],             unit: 'U/L',    cat: '肝功能', ref: [9, 50] },
    { code: 'AST',     name: '谷草转氨酶',   alias: ['天门冬氨酸氨基转移酶', 'AST', 'GOT'],          unit: 'U/L',    cat: '肝功能', ref: [15, 40] },
    { code: 'WBC',     name: '白细胞',       alias: ['白细胞计数', 'WBC'],                          unit: '10^9/L', cat: '血常规', ref: [3.5, 9.5] },
    { code: 'RBC',     name: '红细胞',       alias: ['红细胞计数', 'RBC'],                          unit: '10^12/L', cat: '血常规', ref: [3.8, 5.8] },
    { code: 'HGB',     name: '血红蛋白',     alias: ['血色素', 'HGB', 'Hb'],                       unit: 'g/L',    cat: '血常规', ref: [115, 175] },
    { code: 'PLT',     name: '血小板',       alias: ['血小板计数', 'PLT'],                          unit: '10^9/L', cat: '血常规', ref: [125, 350] },
    { code: 'U-Pro',   name: '尿蛋白',       alias: ['尿蛋白质', 'PRO'],                            unit: '',       cat: '尿常规', ref: null },
    { code: 'BMI',     name: 'BMI',          alias: ['体质指数', '体脂指数'],                       unit: 'kg/m²',  cat: '其他',   ref: [18.5, 23.9] },
    { code: 'WEIGHT',  name: '体重',         alias: ['重量', '体重kg'],                             unit: 'kg',     cat: '其他',   ref: null }
  ];

  function emptyMeta() { return { ver: '', ts: 0, dirty: false }; }

  function loadJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (raw != null) return JSON.parse(raw);
    } catch (e) { /* 忽略损坏数据 */ }
    return fallback;
  }
  function saveJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) { if (store.onQuota) store.onQuota(); }
  }
  function genVer() {
    var n = new Date();
    function p(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
    return 'v' + n.getFullYear() + p(n.getMonth() + 1) + p(n.getDate()) +
      p(n.getHours()) + p(n.getMinutes()) + p(n.getSeconds()) +
      Math.random().toString(36).slice(2, 6);
  }
  function newId(p) {
    return (p || 'h') + Date.now().toString(36) + Math.floor(Math.random() * 1e12).toString(36);
  }
  function deviceId() {
    try {
      var v = localStorage.getItem(KEY_DEV);
      if (!v) { v = 'dev-' + Math.random().toString(36).slice(2, 8); localStorage.setItem(KEY_DEV, v); }
      return v;
    } catch (e) { return 'dev-unknown'; }
  }
  function pad2(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
  function todayStr() {
    var n = new Date();
    return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
  }
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function num(x) { // 数字或 null（空串/非数一律 null；保留 4 位小数避免浮点噪音）
    if (x === '' || x === null || x === undefined || isNaN(+x)) return null;
    return Math.round(+x * 10000) / 10000;
  }
  /* 异常判定：value<lo→1 偏低，>hi→2 偏高；无数值（文本结果）保留手选/缺省 */
  function judgeAbn(v, lo, hi, preset) {
    var p = Math.max(0, Math.min(2, Math.round(+preset || 0)));
    if (v === null || v === undefined || isNaN(v)) return p;
    if (lo !== null && v < lo) return 1;
    if (hi !== null && v > hi) return 2;
    return 0;
  }

  /* ---------- 规范化 ---------- */
  function normRep(r) {
    r = r || {};
    var photos = (Array.isArray(r.photos) ? r.photos : [])
      .filter(function (p) { return typeof p === 'string' && p.indexOf('data:image') === 0; })
      .slice(0, 2);
    var ocr = (r.ocr === 'done' || r.ocr === 'fail') ? r.ocr : 'none';
    return {
      id: String(r.id || ''),
      member: String(r.member || '').trim().slice(0, 20),
      date: isDate(r.date) ? r.date : todayStr(),
      hospital: String(r.hospital || '').trim().slice(0, 30),
      kind: KINDS.indexOf(r.kind) >= 0 ? r.kind : '体检',
      note: String(r.note || '').slice(0, 200),
      photos: photos,
      ocr: ocr,
      review: r.review ? 1 : 0,
      deviceId: String(r.deviceId || ''),
      ts: +r.ts || 0,
      del: r.del ? 1 : 0,
      delTs: +r.delTs || 0
    };
  }
  // keepAbn：表单显式指定 abn（手改结果）时保留手选值，不再按 lo/hi 重判
  function normInd(i, keepAbn) {
    i = i || {};
    var year = Math.round(+i.year || 0);
    if (!year && isDate(i.date)) year = +i.date.slice(0, 4);
    if (!year || year < 1900 || year > 2999) year = new Date().getFullYear();
    var value = num(i.value);
    var lo = num(i.lo), hi = num(i.hi);
    return {
      id: String(i.id || ''),
      reportId: String(i.reportId || ''),
      member: String(i.member || '').trim().slice(0, 20),
      year: year,
      name: String(i.name || '').trim().slice(0, 30) || '未命名',
      stdCode: String(i.stdCode || '').trim().slice(0, 20),
      value: value,
      textValue: String(i.textValue || '').trim().slice(0, 20),
      unit: String(i.unit || '').trim().slice(0, 20),
      refText: String(i.refText || '').trim().slice(0, 30),
      lo: lo, hi: hi,
      abn: keepAbn ? Math.max(0, Math.min(2, Math.round(+i.abn || 0))) : judgeAbn(value, lo, hi, i.abn),
      cat: String(i.cat || '').trim().slice(0, 10) || '其他',
      // 人工确认标记：手动录入缺省=已确认（review=1），OCR/导入来源未确认需显式置 0
      review: i.review === undefined ? 1 : (i.review ? 1 : 0),
      deviceId: String(i.deviceId || ''),
      ts: +i.ts || 0,
      del: i.del ? 1 : 0,
      delTs: +i.delTs || 0
    };
  }
  function normStd(s) {
    s = s || {};
    var code = String(s.code || s.id || '').trim().slice(0, 20);
    var ref = (Array.isArray(s.ref) && s.ref.length >= 2 && !isNaN(+s.ref[0]) && !isNaN(+s.ref[1]))
      ? [num(s.ref[0]), num(s.ref[1])] : null;
    var conv = {};
    if (s.conv && typeof s.conv === 'object' && !Array.isArray(s.conv)) {
      Object.keys(s.conv).forEach(function (k) {
        var f = +s.conv[k];
        k = String(k).trim();
        if (k && f > 0) conv[k] = f;
      });
    }
    return {
      id: code, code: code,
      name: String(s.name || '').trim().slice(0, 30) || code || '未命名',
      alias: (Array.isArray(s.alias) ? s.alias : [])
        .map(function (a) { return String(a).trim().slice(0, 30); }).filter(Boolean),
      unit: String(s.unit || '').trim().slice(0, 20),
      cat: String(s.cat || '').trim().slice(0, 10) || '其他',
      ref: ref, conv: conv,
      sort: Math.round(+s.sort || 99),
      on: s.on === 0 ? 0 : 1,
      ts: +s.ts || 0,
      deviceId: String(s.deviceId || ''),
      del: s.del ? 1 : 0,
      delTs: +s.delTs || 0
    };
  }

  /* ---------- 主体 ---------- */
  var store = {
    reports: [], inds: [], std: [],
    metaRep: emptyMeta(), metaInd: emptyMeta(), metaStd: emptyMeta(),
    onChange: null, onQuota: null,
    KINDS: KINDS, CATS: CATS,
    todayStr: todayStr, genVer: genVer, newId: newId, deviceId: deviceId
  };
  window.HC.store = store;

  function persistRep() { saveJSON(KEY_REP, store.reports); saveJSON(KEY_MR, store.metaRep); }
  function persistInd() { saveJSON(KEY_IND, store.inds); saveJSON(KEY_MI, store.metaInd); }
  function persistStd() { saveJSON(KEY_STD, store.std); saveJSON(KEY_MS, store.metaStd); }

  function bump(which) {
    var meta = { ver: genVer(), ts: Date.now(), dirty: true };
    if (which === 'reports') { store.metaRep = meta; persistRep(); }
    else if (which === 'indicators') { store.metaInd = meta; persistInd(); }
    else { store.metaStd = meta; persistStd(); }
    if (window.XJSync) {
      window.XJSync.markDirty(which === 'reports' ? SEC_REP : which === 'indicators' ? SEC_IND : SEC_STD);
    }
    if (store.onChange) store.onChange();
  }

  function adoptRep(data, ts, ver) {
    store.reports = (Array.isArray(data) ? data : []).map(normRep).filter(function (r) { return r.id; });
    store.metaRep = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistRep();
    if (store.onChange) store.onChange();
  }
  function adoptInd(data, ts, ver) {
    store.inds = (Array.isArray(data) ? data : []).map(normInd).filter(function (r) { return r.id; });
    store.metaInd = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistInd();
    if (store.onChange) store.onChange();
  }
  function adoptStd(data, ts, ver) {
    store.std = (Array.isArray(data) ? data : []).map(normStd).filter(function (r) { return r.code; });
    store.metaStd = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistStd();
    if (store.onChange) store.onChange();
  }

  function defaultStd() {
    var now = Date.now(), dev = deviceId();
    return DEFAULT_STD.map(function (s, i) {
      return normStd(Object.assign({ sort: i + 1, on: 1, ts: now, deviceId: dev }, s));
    });
  }

  store.load = function () {
    var rr = loadJSON(KEY_REP, []);
    store.reports = (Array.isArray(rr) ? rr : []).map(normRep).filter(function (r) { return r.id; });
    var mr = loadJSON(KEY_MR, null);
    store.metaRep = (mr && typeof mr.ts === 'number') ? mr : emptyMeta();
    if (store.metaRep.dirty === undefined) store.metaRep.dirty = false;
    if (!store.metaRep.ver) { store.metaRep = { ver: genVer(), ts: Date.now(), dirty: store.reports.length > 0 }; persistRep(); }

    var ri = loadJSON(KEY_IND, []);
    store.inds = (Array.isArray(ri) ? ri : []).map(normInd).filter(function (r) { return r.id; });
    var mi = loadJSON(KEY_MI, null);
    store.metaInd = (mi && typeof mi.ts === 'number') ? mi : emptyMeta();
    if (store.metaInd.dirty === undefined) store.metaInd.dirty = false;
    if (!store.metaInd.ver) { store.metaInd = { ver: genVer(), ts: Date.now(), dirty: store.inds.length > 0 }; persistInd(); }

    var rs = loadJSON(KEY_STD, []);
    if (Array.isArray(rs) && rs.length) {
      store.std = rs.map(normStd).filter(function (r) { return r.code; });
    } else {
      store.std = defaultStd(); // 首次加载：写入内置预置表
    }
    var ms = loadJSON(KEY_MS, null);
    store.metaStd = (ms && typeof ms.ts === 'number') ? ms : emptyMeta();
    if (store.metaStd.dirty === undefined) store.metaStd.dirty = false;
    if (!store.metaStd.ver) { store.metaStd = { ver: genVer(), ts: Date.now(), dirty: true }; persistStd(); }
  };

  /* ---------- 合并（删除态胜出的 unionById，参照 belonging-mgr） ---------- */
  function unionDelWin(localArr, remoteArr, norm) {
    var L = (Array.isArray(localArr) ? localArr : []).map(norm);
    var R = (Array.isArray(remoteArr) ? remoteArr : []).map(norm);
    var idx = {};
    L.forEach(function (x, i) { if (x.id) idx[x.id] = i; });
    var out = L.slice();
    R.forEach(function (r) {
      if (!r.id) return;
      var i = idx[r.id];
      if (i === undefined) { idx[r.id] = out.length; out.push(r); return; }
      var l = out[i];
      // 删除态胜出：一方已逻辑删除则保留删除侧（防旧端复活）
      if ((l.del ? 1 : 0) !== (r.del ? 1 : 0)) { out[i] = l.del ? l : r; return; }
      out[i] = l; // 本地优先（其余冲突维持 unionById 语义）
    });
    return out;
  }
  function mergeRep(remote) { return unionDelWin(store.reports, remote, normRep); }
  function mergeInd(remote) { return unionDelWin(store.inds, remote, normInd); }
  function mergeStd(remote) { return unionDelWin(store.std, remote, normStd); }

  /* ---------- 报告 CRUD ---------- */
  store.report = function (id) {
    for (var i = 0; i < store.reports.length; i++) if (store.reports[i].id === id) return store.reports[i];
    return null;
  };
  store.liveReports = function () {
    return store.reports.filter(function (r) { return !r.del; });
  };
  store.reportAdd = function (patch) {
    var now = Date.now();
    var r = normRep(Object.assign({}, patch, { id: newId('r'), ts: now, deviceId: deviceId() }));
    store.reports.push(r);
    bump('reports');
    return r.id;
  };
  store.reportUpdate = function (id, patch) {
    var r = store.report(id);
    if (!r) return;
    var merged = normRep(Object.assign({}, r, patch, { ts: Date.now() }));
    store.reports[store.reports.indexOf(r)] = merged;
    bump('reports');
  };
  // 逻辑删除报告并级联逻辑删除其指标（delTs 相同，保证各端一致撤销复查提醒）
  store.reportRemove = function (id) {
    var r = store.report(id);
    if (!r) return;
    var now = Date.now();
    r.del = 1; r.delTs = now; r.ts = now;
    store.inds.forEach(function (i) {
      if (i.reportId === id && !i.del) { i.del = 1; i.delTs = now; i.ts = now; }
    });
    bump('reports');
    bump('indicators');
  };

  /* ---------- 指标 CRUD ---------- */
  store.ind = function (id) {
    for (var i = 0; i < store.inds.length; i++) if (store.inds[i].id === id) return store.inds[i];
    return null;
  };
  store.liveInds = function () {
    return store.inds.filter(function (i) { return !i.del; });
  };
  store.indByReport = function (reportId) {
    return store.liveInds().filter(function (i) { return i.reportId === reportId; })
      .sort(function (a, b) { return a.ts - b.ts; });
  };
  // 报告卡统计：指标数 / 异常数（仅未删除指标）
  store.indStats = function (reportId) {
    var n = 0, abn = 0;
    store.liveInds().forEach(function (i) {
      if (i.reportId !== reportId) return;
      n++;
      if (i.abn !== 0) abn++;
    });
    return { n: n, abn: abn };
  };
  // 报告级 review 重算：全部（未删除）指标均确认 → 报告 review=1
  function syncReportReview(reportId) {
    var rep = store.report(reportId);
    if (!rep) return;
    var inds = store.liveInds().filter(function (i) { return i.reportId === reportId; });
    if (!inds.length) return; // 无指标维持原状
    var all = inds.every(function (i) { return i.review ? 1 : 0; }) ? 1 : 0;
    if (rep.review !== all) { rep.review = all; rep.ts = Date.now(); bump('reports'); }
  }
  store.indAdd = function (patch) {
    var p = Object.assign({}, patch);
    var rep = store.report(p.reportId);
    // member 缺省随报告；year 缺省从报告日期派生（patch 自带 date/year 时不覆盖）
    if (rep) {
      if (!String(p.member || '').trim()) p.member = rep.member;
      if (!+p.year && !isDate(p.date) && isDate(rep.date)) p.year = +rep.date.slice(0, 4);
    }
    var now = Date.now();
    var i = normInd(Object.assign({}, p, { id: newId('i'), ts: now, deviceId: deviceId() }), p.abn !== undefined);
    store.inds.push(i);
    bump('indicators');
    syncReportReview(i.reportId);
    return i.id;
  };
  store.indUpdate = function (id, patch) {
    var i = store.ind(id);
    if (!i) return;
    var merged = normInd(Object.assign({}, i, patch, { ts: Date.now() }), patch.abn !== undefined);
    store.inds[store.inds.indexOf(i)] = merged;
    bump('indicators');
    syncReportReview(merged.reportId);
  };
  // 逻辑删除指标（恢复 normal 后日历事项由对账撤销）
  store.indRemove = function (id) {
    var i = store.ind(id);
    if (!i) return;
    i.del = 1; i.delTs = Date.now(); i.ts = Date.now();
    bump('indicators');
    syncReportReview(i.reportId);
  };
  // 筛选：indicatorsOf({member?, cat?, abn?, year?})（均仅未删除指标）
  store.indicatorsOf = function (f) {
    f = f || {};
    return store.liveInds().filter(function (i) {
      if (f.member && i.member !== f.member) return false;
      if (f.cat && i.cat !== f.cat) return false;
      if (f.abn && i.abn === 0) return false;
      if (f.year && i.year !== +f.year) return false;
      return true;
    }).sort(function (a, b) { return b.year - a.year || b.ts - a.ts; });
  };

  /* ---------- 标准化配置 ---------- */
  store.stdAll = function () {
    return store.std.filter(function (s) { return !s.del && s.on; })
      .sort(function (a, b) { return a.sort - b.sort || a.name.localeCompare(b.name); });
  };
  store.stdGet = function (code) {
    code = String(code || '').trim();
    for (var i = 0; i < store.std.length; i++) {
      var s = store.std[i];
      if (!s.del && (s.code === code || s.id === code)) return s;
    }
    return null;
  };
  // 名称匹配：精确（名称/别名/code，忽略大小写）→ 包含匹配（优先名称命中且名短者）；无命中返回 ''
  store.stdMatch = function (name) {
    var q = String(name || '').trim().toLowerCase();
    if (!q) return '';
    var pool = store.std.filter(function (s) { return !s.del && s.on; })
      .sort(function (a, b) { return a.sort - b.sort; });
    var i, s;
    for (i = 0; i < pool.length; i++) {
      s = pool[i];
      if (s.code.toLowerCase() === q || s.name.toLowerCase() === q) return s.code;
      for (var j = 0; j < s.alias.length; j++) {
        if (s.alias[j].toLowerCase() === q) return s.code;
      }
    }
    var best = '';
    for (i = 0; i < pool.length; i++) {
      s = pool[i];
      var names = [s.name.toLowerCase()].concat(s.alias.map(function (a) { return a.toLowerCase(); }));
      for (var k = 0; k < names.length; k++) {
        if (names[k].indexOf(q) >= 0 || q.indexOf(names[k]) >= 0) {
          if (!best || names[k].length < store.stdGet(best).name.toLowerCase().length) best = s.code;
          break;
        }
      }
    }
    return best;
  };
  // 新增/更新标准化项（id=code）
  store.stdSave = function (rec) {
    var s = normStd(rec);
    if (!s.code) return false;
    var cur = null;
    for (var i = 0; i < store.std.length; i++) if (store.std[i].code === s.code) { cur = store.std[i]; break; }
    if (cur) {
      store.std[store.std.indexOf(cur)] = normStd(Object.assign({}, cur, s, { ts: Date.now() }));
    } else {
      s.ts = Date.now(); s.deviceId = s.deviceId || deviceId();
      store.std.push(s);
    }
    bump('std');
    return true;
  };

  /* ---------- 单位折算辅助（趋势/对比共用） ---------- */
  // 返回 { value, unit, converted, unitMix }：不同单位有 conv → 折算到标准单位并标 converted；
  // 不同单位无 conv → 保留原值并标 unitMix（不可比，统计侧跳过 delta/rate）
  function normalizeValue(v, unit, std) {
    var stdUnit = std ? std.unit : '';
    if (!stdUnit || !unit || unit === stdUnit) return { value: v, unit: unit || stdUnit, converted: 0, unitMix: 0 };
    var factor = std.conv && std.conv[unit];
    if (factor > 0) return { value: Math.round(v * factor * 1000) / 1000, unit: stdUnit, converted: 1, unitMix: 0 };
    return { value: v, unit: unit, converted: 0, unitMix: 1 };
  }

  /* ---------- 趋势 ----------
   * trend(member, stdCode, opts{years})：只取 review=1 且 del=0 且 value!=null（文本结果不进趋势）；
   * 按 year 升序（同年多值取 ts 最新）；单位不同先按 std.conv 折算到 std.unit 并标 converted；
   * 返回 points[{year,value,unit,abn,refText,converted,unitMix,delta,rate}] 与 first/last。
   * rate 为百分数（12.3 表示 +12.3%），基数为 0 时 rate=null。
   */
  store.trend = function (member, stdCode, opts) {
    opts = opts || {};
    var std = store.stdGet(stdCode);
    var pts = store.liveInds().filter(function (i) {
      return i.review === 1 && !i.del && i.member === member && i.stdCode === stdCode &&
        i.value !== null && (!opts.years || opts.years.indexOf(i.year) >= 0);
    });
    var byYear = {};
    pts.forEach(function (i) {
      var cur = byYear[i.year];
      if (!cur || i.ts >= cur.ts) byYear[i.year] = i;
    });
    var years = Object.keys(byYear).map(Number).sort(function (a, b) { return a - b; });
    var points = years.map(function (y) {
      var i = byYear[y];
      var nz = normalizeValue(i.value, i.unit, std);
      return {
        year: y, value: nz.value, unit: nz.unit, abn: i.abn, refText: i.refText,
        reportId: i.reportId, ts: i.ts, converted: nz.converted, unitMix: nz.unitMix,
        delta: null, rate: null
      };
    });
    for (var k = 0; k < points.length; k++) {
      if (k === 0 || points[k].unitMix || points[k - 1].unitMix) continue;
      var d = Math.round((points[k].value - points[k - 1].value) * 1000) / 1000;
      points[k].delta = d;
      points[k].rate = points[k - 1].value !== 0
        ? Math.round(d / Math.abs(points[k - 1].value) * 1000) / 10 : null;
    }
    var first = points.length ? { year: points[0].year, value: points[0].value } : null;
    var last = points.length
      ? { year: points[points.length - 1].year, value: points[points.length - 1].value } : null;
    return {
      code: stdCode,
      std: std ? { code: std.code, name: std.name, unit: std.unit, cat: std.cat, ref: std.ref } : null,
      points: points, first: first, last: last
    };
  };

  /* ---------- 年度对比 ----------
   * compareTable(member, codes[], years[])：行=指标（stdCode），列=指定年份；
   * 单元格取该年 review=1 的最新值（缺失年度 miss=1，展示「—」跳过）；
   * delta/rate 与「请求年度里上一个有数据的年度」比（缺失年度跳过，不跨单位比较）。
   */
  store.compareTable = function (member, codes, years) {
    years = (Array.isArray(years) ? years : []).slice().sort(function (a, b) { return a - b; });
    var rows = (Array.isArray(codes) ? codes : []).map(function (code) {
      var t = store.trend(member, code);
      var map = {};
      t.points.forEach(function (p) { map[p.year] = p; });
      var cells = [];
      var prev = null;
      years.forEach(function (y) {
        var p = map[y];
        if (!p) {
          cells.push({ year: y, miss: 1, value: null, unit: '', abn: 0, converted: 0, unitMix: 0, delta: null, rate: null, refText: '' });
          return;
        }
        var d = null, r = null;
        if (prev && !p.unitMix && !prev.unitMix) {
          d = Math.round((p.value - prev.value) * 1000) / 1000;
          r = prev.value !== 0 ? Math.round(d / Math.abs(prev.value) * 1000) / 10 : null;
        }
        var cell = {
          year: y, miss: 0, value: p.value, unit: p.unit, abn: p.abn,
          converted: p.converted, unitMix: p.unitMix, delta: d, rate: r, refText: p.refText
        };
        cells.push(cell);
        prev = cell;
      });
      return {
        code: code,
        name: t.std ? t.std.name : code,
        unit: t.std ? t.std.unit : '',
        cat: t.std ? t.std.cat : '',
        ref: t.std ? t.std.ref : null,
        cells: cells
      };
    });
    return { years: years, rows: rows };
  };

  /* ---------- 汇总 ---------- */
  store.members = function () {
    var seen = {}, out = [];
    store.liveReports().forEach(function (r) {
      if (r.member && !seen[r.member]) { seen[r.member] = 1; out.push(r.member); }
    });
    store.liveInds().forEach(function (i) {
      if (i.member && !seen[i.member]) { seen[i.member] = 1; out.push(i.member); }
    });
    return out;
  };
  store.reportYears = function () {
    var seen = {}, out = [];
    store.liveReports().forEach(function (r) {
      var y = +r.date.slice(0, 4);
      if (y && !seen[y]) { seen[y] = 1; out.push(y); }
    });
    return out.sort(function (a, b) { return b - a; });
  };
  store.stats = function () {
    var st = { reports: 0, inds: 0, abn: 0, pending: 0 };
    store.liveReports().forEach(function (r) {
      st.reports++;
      if (!r.review) st.pending++;
    });
    store.liveInds().forEach(function (i) {
      st.inds++;
      if (i.abn !== 0) st.abn++;
    });
    return st;
  };

  /* ---------- 备份 / 导入 / 清空 ---------- */
  store.exportJSON = function () {
    return JSON.stringify({
      app: window.XJ ? window.XJ.APP : 'mini-family',
      type: 'health-center',
      version: window.HC.version,
      exportedAt: new Date().toISOString(),
      sections: { reports: store.reports, indicators: store.inds, std: store.std }
    }, null, 2);
  };
  store.importJSON = function (text) {
    var obj = JSON.parse(text);
    var sec = obj && obj.sections && typeof obj.sections === 'object' ? obj.sections : obj;
    if (!sec || typeof sec !== 'object') throw new Error('文件中没有健康中心数据');
    var hasAny = Array.isArray(sec.reports) || Array.isArray(sec.indicators) || Array.isArray(sec.std);
    if (!hasAny) throw new Error('文件中没有健康中心数据');
    if (Array.isArray(sec.reports)) { store.reports = mergeRep(sec.reports); bump('reports'); }
    if (Array.isArray(sec.indicators)) { store.inds = mergeInd(sec.indicators); bump('indicators'); }
    if (Array.isArray(sec.std)) { store.std = mergeStd(sec.std); bump('std'); }
    store.reports.forEach(function (r) { if (!r.del) syncReportReview(r.id); });
    return true;
  };
  store.clearAll = function () {
    store.reports = [];
    store.inds = [];
    store.std = [];
    bump('reports');
    bump('indicators');
    bump('std');
    // std 清空后下次 load 自动重种预置表（标准化配置视为内置，不算用户数据）
  };

  /* ---------- 同步接入 ---------- */
  if (window.XJSync) {
    window.XJSync.register(SEC_REP, {
      read: function () { return { ver: store.metaRep.ver, ts: store.metaRep.ts, data: store.reports }; },
      write: function (data, ts, ver) { adoptRep(data, ts, ver); },
      isDirty: function () { return store.metaRep.dirty === true; },
      setDirty: function (v) { store.metaRep.dirty = !!v; saveJSON(KEY_MR, store.metaRep); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeRep(remote); }
    });
    window.XJSync.register(SEC_IND, {
      read: function () { return { ver: store.metaInd.ver, ts: store.metaInd.ts, data: store.inds }; },
      write: function (data, ts, ver) { adoptInd(data, ts, ver); },
      isDirty: function () { return store.metaInd.dirty === true; },
      setDirty: function (v) { store.metaInd.dirty = !!v; saveJSON(KEY_MI, store.metaInd); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeInd(remote); }
    });
    window.XJSync.register(SEC_STD, {
      read: function () { return { ver: store.metaStd.ver, ts: store.metaStd.ts, data: store.std }; },
      write: function (data, ts, ver) { adoptStd(data, ts, ver); },
      isDirty: function () { return store.metaStd.dirty === true; },
      setDirty: function (v) { store.metaStd.dirty = !!v; saveJSON(KEY_MS, store.metaStd); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeStd(remote); }
    });
  }

  store.load();
})();
