/* 健康中心 → 日历 复查提醒桥接（v1.0）
 * 原理：健康中心与日历同处宿主小家庭，共享 localStorage；
 *   1) 把「已人工确认（review=1）且异常（abn!=0）且未删除」的指标对账写入 calendar-notes-v1，
 *      事项 id 固定为 hcc-<指标id>，refId 固定为 hc:<指标id> —— 更新覆盖、删除撤销、幂等可重跑；
 *   2) 改写后把 calendar-meta-v1 标 dirty 并 XJSync.markDirty('cal.notes')，由宿主同步引擎推送；
 *   3) 独立运行（无宿主）时仅本地生效，日历模块打开后可见。
 * 提醒日期 = 报告日期 + 30 天（异常指标按惯例一个月内复查）——锚定报告日期完全固定，
 *   不随打开日期滑动（2026-12-31 体检修正）；指标恢复正常（abn=0）或被删除后，事项自动撤销。
 * 注意：在日历里勾选完成不会反向修改指标状态；下次对账会按签名决定是否重建。
 */
window.HCC = window.HCC || {};

(function () {
  'use strict';

  var NOTES_KEY = 'calendar-notes-v1';
  var META_KEY = 'calendar-meta-v1';
  var REF_PREFIX = 'hc:';   // 健康中心生成事项的 refId 前缀
  var ID_PREFIX = 'hcc-';   // 健康中心生成事项的固定 id 前缀

  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ''); }
  function pad2(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
  function todayStr() {
    var n = new Date();
    return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
  }
  function addDays(dateStr, n) {
    var p = dateStr.split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function genVer() {
    var n = new Date();
    return 'v' + n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate()) +
      pad2(n.getHours()) + pad2(n.getMinutes()) + pad2(n.getSeconds()) +
      Math.random().toString(36).slice(2, 6);
  }

  function readNotes() {
    try {
      var o = JSON.parse(localStorage.getItem(NOTES_KEY));
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  }
  function writeNotes(data) {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(data)); } catch (e) { /* 配额满：忽略 */ }
  }
  function markCalDirty() {
    try {
      localStorage.setItem(META_KEY, JSON.stringify({ ver: genVer(), ts: Date.now(), dirty: true }));
    } catch (e) { /* 忽略 */ }
    if (window.XJSync) window.XJSync.markDirty('cal.notes');
  }

  // 上次对账签名：异常指标相关字段没变就跳过重活（避免每次渲染都全量解析日历数据）
  var lastSig = null;
  function signature(inds) {
    return inds.map(function (i) {
      return i.id + '|' + i.abn + '|' + i.del + '|' + i.review + '|' + i.name + '|' + i.member + '|' + i.remindDate;
    }).join('\n');
  }

  /* 提醒日期 = 报告日期 + 30 天（异常指标一个月内复查）；报告缺失/悬空时退化为今天+30。
   * 2026-12-31 体检修正：旧实现「min(今天+30, 报告+365)」对旧报告每天滑动一天 →
   * 签名每天变化 → 每天重写日历数据并标脏推送，且提醒永远「30 天后」永不到期。
   * 改为锚定报告日期后完全固定；旧报告的提醒日落在过去，日历按「已过期」提示复查，合理。 */
  function remindDate(ind, rep) {
    if (rep && isDate(rep.date)) return addDays(rep.date, 30);
    return addDays(todayStr(), 30);
  }

  /* 全量对账：把异常指标复查映射为日历事项（幂等）；返回期望事项数 */
  function sync(force) {
    var store = window.HC && window.HC.store;
    if (!store) return 0;
    var inds = store.liveInds().filter(function (i) {
      return !i.del && i.review === 1 && i.abn !== 0;
    }).map(function (i) {
      var o = {};
      for (var k in i) o[k] = i[k];
      o.remindDate = remindDate(i, store.report(i.reportId));
      return o;
    });
    var sig = signature(inds);
    if (!force && sig === lastSig) return inds.length;
    lastSig = sig;

    // 期望集合：date -> {refId -> entry}
    var want = {};
    inds.forEach(function (i) {
      var ref = REF_PREFIX + i.id;
      if (!want[i.remindDate]) want[i.remindDate] = {};
      var head = i.member ? i.member + ' ' : '';
      want[i.remindDate][ref] = { id: ID_PREFIX + i.id, text: '🩺 ' + head + i.name + ' 复查', refId: ref };
    });

    var notes = readNotes();
    var changed = false;
    var have = {}; // ref -> date（清理/挪窝后仍存在的复查事项）

    // 1) 清理失效与挪窝事项；在期望位置的事项强制刷新文本（名称/成员变更同步）
    Object.keys(notes).forEach(function (ds) {
      var list = notes[ds];
      if (!Array.isArray(list)) return;
      var kept = list.filter(function (e) {
        if (!(e && typeof e.refId === 'string' && e.refId.indexOf(REF_PREFIX) === 0)) return true;
        var w = want[ds] && want[ds][e.refId];
        if (!w) return false; // 已恢复 normal / 已删除 / 改期：旧位置移除
        if (e.text !== w.text) { e.text = w.text; changed = true; }
        have[e.refId] = ds;
        return true;
      });
      if (kept.length !== list.length) changed = true;
      if (kept.length) notes[ds] = kept; else delete notes[ds];
    });

    // 2) 补缺失事项
    Object.keys(want).forEach(function (ds) {
      Object.keys(want[ds]).forEach(function (ref) {
        if (have[ref] === ds) return;
        if (!notes[ds]) notes[ds] = [];
        notes[ds].push(want[ds][ref]);
        changed = true;
      });
    });

    if (changed) {
      writeNotes(notes);
      markCalDirty();
    }
    return inds.length;
  }

  window.HCC.syncCalendar = function () { return sync(false); };
  window.HCC.syncCalendarForce = function () { return sync(true); };
})();
