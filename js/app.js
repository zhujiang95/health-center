/* ===== 健康中心 · 界面与交互 ===== */
/* 视图：报告（列表/详情/录入，OCR 预留先手动+人工确认）/ 对比（多年同项对比+复查提醒）/ 我的 */
(function () {
  'use strict';

  var S = window.HC.store;
  var VERSION = window.HC.version;
  var hosted = !!window.XJ;

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtN(v) { // 去尾零数值格式
    var n = Math.round(+v * 10000) / 10000;
    return String(n);
  }
  function signN(v) { return (v > 0 ? '+' : '') + fmtN(v); }
  var KIND_ICON = { '体检': '🩺', '门诊': '🏥', '病历': '📄', '用药': '💊' };
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }
  var modalCb = null;
  function confirmDo(title, msg, danger, cb) {
    $('modalTitle').textContent = title;
    $('modalMsg').textContent = msg;
    $('modalOk').className = danger ? 'danger' : 'primary';
    modalCb = cb;
    $('modalMask').classList.add('show');
  }
  function closeModal() { $('modalMask').classList.remove('show'); modalCb = null; }
  function openSheet(html) {
    $('sheetBody').innerHTML = html;
    $('sheetMask').classList.add('show');
    $('sheetBody').scrollTop = 0;
  }
  function closeSheet() { $('sheetMask').classList.remove('show'); }

  /* ---------- 照片压缩（dataURL ≤2 张，参照 family-recipe） ---------- */
  var PHOTO_MAX_BYTES = 8 * 1024 * 1024;
  function compressPhoto(file, cb) {
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || img.width || 1;
        var h = img.naturalHeight || img.height || 1;
        var scale = Math.min(1, 640 / Math.max(w, h));
        var cw = Math.max(1, Math.round(w * scale));
        var ch = Math.max(1, Math.round(h * scale));
        var canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
        var url = '';
        try { url = canvas.toDataURL('image/jpeg', 0.72); } catch (e) { url = ''; }
        cb(url);
      };
      img.onerror = function () { cb(''); };
      img.src = String(reader.result || '');
    };
    reader.onerror = function () { cb(''); };
    reader.readAsDataURL(file);
  }
  var photoPickerCb = null; // 表单暂存回调（sheet 重渲染安全）
  $('photoInput').addEventListener('change', function () {
    var file = this.files[0];
    this.value = '';
    if (!file || !photoPickerCb) return;
    if (file.size > PHOTO_MAX_BYTES) { toast('照片超过 8MB，请换一张小一些的'); return; }
    compressPhoto(file, photoPickerCb);
  });

  /* ---------- 统一图片预览：整组报告照片 + 起始下标（../../js/imgviewer.js） ---------- */
  function openReportPhotos(r, start) {
    var cat = ((r.kind || '') + (r.member ? ' · ' + r.member : '') + (r.date ? ' ' + r.date : '')).trim();
    var items = (r.photos || []).map(function (u) {
      var it = { dataUrl: u, category: cat };
      if (r.note) it.note = r.note;
      return it;
    });
    XJImgViewer.open(items, start);
  }

  /* ---------- 全局状态 ---------- */
  var state = {
    tab: 'reports',
    search: '', searchOpen: false,
    fMember: '', fYear: '', fAbn: false,     // 报告筛选
    detailId: '', editRepId: null, editIndId: null,
    cmpMember: '', cmpSel: {}, cmpSpan: '3'  // 对比：成员 / 已选指标 / 年份窗口
  };

  /* ---------- 顶部栏 ---------- */
  function renderHeader() {
    var st = S.stats();
    var sub;
    if (!st.reports) sub = '体检报告 · 指标趋势 · 年度对比';
    else {
      sub = st.reports + ' 份报告 · ' + st.inds + ' 项指标';
      if (st.abn > 0) sub += ' · ' + st.abn + ' 项异常';
      if (st.pending > 0) sub += ' · ' + st.pending + ' 份待确认';
    }
    $('hdrSub').textContent = sub;
    $('btnHome').style.display = hosted ? '' : 'none';
    $('searchRow').style.display = state.searchOpen ? '' : 'none';
    $('fabCol').style.display = state.tab === 'reports' ? '' : 'none';
    if (state.searchOpen) $('searchInput').focus();
  }

  /* ---------- 报告视图 ---------- */
  function matches(rep) {
    if (state.fMember && rep.member !== state.fMember) return false;
    if (state.fYear && +rep.date.slice(0, 4) !== +state.fYear) return false;
    if (state.fAbn && S.indStats(rep.id).abn === 0) return false;
    if (state.search) {
      var q = state.search.toLowerCase();
      var hay = (rep.member + ' ' + rep.date + ' ' + rep.hospital + ' ' + rep.kind + ' ' + (rep.note || '')).toLowerCase();
      if (hay.indexOf(q) >= 0) return true;
      var hit = S.indByReport(rep.id).some(function (i) {
        return (i.name + ' ' + i.textValue).toLowerCase().indexOf(q) >= 0;
      });
      if (!hit) return false;
    }
    return true;
  }
  function reportChips() {
    var members = S.members();
    var years = S.reportYears();
    var html = '<div class="filter-chips"><button data-member="" class="' + (state.fMember === '' ? 'on' : '') + '">全部成员</button>';
    members.forEach(function (m) {
      html += '<button data-member="' + esc(m) + '" class="' + (state.fMember === m ? 'on' : '') + '">' + esc(m) + '</button>';
    });
    html += '</div><div class="filter-chips status"><button data-year="" class="' + (state.fYear === '' ? 'on' : '') + '">全部年份</button>';
    years.forEach(function (y) {
      html += '<button data-year="' + y + '" class="' + (state.fYear === String(y) ? 'on' : '') + '">' + y + '年</button>';
    });
    html += '<button data-abnchip="1" class="' + (state.fAbn ? 'on' : '') + '">⚠ 只看异常</button></div>';
    return html;
  }
  function cardHTML(rep) {
    var st = S.indStats(rep.id);
    var pending = rep.review ? '' : ' <span class="it-tag pend">待确认</span>';
    var photos = (rep.photos || []).length
      ? '<div class="hc-ph-row">' + rep.photos.map(function (p, i) { return '<img src="' + p + '" data-lph="' + i + '" alt="">'; }).join('') + '</div>' : '';
    return '<div class="item-card" data-id="' + rep.id + '">' +
      '<div class="it-top">' +
      '<span class="it-icon">' + (KIND_ICON[rep.kind] || '🩺') + '</span>' +
      '<div class="it-main"><div class="it-name">' + (rep.member ? esc(rep.member) + ' · ' : '') + esc(rep.date) + '</div>' +
      '<div class="it-sub">' + (rep.hospital ? esc(rep.hospital) + ' · ' : '') + esc(rep.kind) + '</div></div>' +
      '<div class="it-right"><div class="it-days ' + (st.abn > 0 ? 'over' : 'ok') + '">' +
      (st.abn > 0 ? st.abn + ' 项异常' : '未见异常') + '</div>' +
      '<div class="it-end">' + st.n + ' 项指标</div></div></div>' +
      '<div class="it-extra"><span class="it-cat">' + esc(rep.kind) + '</span>' +
      (rep.note ? '<span class="it-tag">' + esc(rep.note.length > 14 ? rep.note.slice(0, 14) + '…' : rep.note) + '</span>' : '') + pending + '</div>' +
      photos + '</div>';
  }
  function renderReports() {
    var wrap = $('repWrap');
    var st = S.stats();
    var html = '<div class="stat-line">' +
      '<div class="stat-box all"><b>' + st.reports + '</b><span>报告</span></div>' +
      '<div class="stat-box s30"><b>' + st.inds + '</b><span>指标</span></div>' +
      '<div class="stat-box over"><b>' + st.abn + '</b><span>异常指标</span></div>' +
      '<div class="stat-box s7"><b>' + st.pending + '</b><span>待确认</span></div></div>' +
      reportChips();
    var list = S.liveReports().filter(matches)
      .sort(function (a, b) { return b.date.localeCompare(a.date) || b.ts - a.ts; });
    if (!list.length) {
      html += '<div class="empty-tip"><div class="empty-art">🩺</div>' +
        (S.liveReports().length ? '没有符合条件的报告' : '还没有体检报告<br>点右下角「＋ 报告」录入第一份') + '</div>';
    } else {
      html += list.map(cardHTML).join('');
    }
    wrap.innerHTML = html;
  }

  /* ---------- 报告表单 ---------- */
  var pickedPhotos = [];
  function photoSlotsHTML() {
    var h = '<div class="f-photo-grid">';
    pickedPhotos.forEach(function (p, i) {
      h += '<span class="f-photo"><img src="' + p + '" width="76" height="76" style="border-radius:12px;object-fit:cover" alt="">' +
        '<button class="ph-del" data-phdel="' + i + '">✕</button></span>';
    });
    if (pickedPhotos.length < 2) h += '<button class="ph-add" data-phadd="1"><span class="plus">＋</span>照片</button>';
    return h + '</div>';
  }
  function renderPhotoSlots() {
    var el = $('f_photos');
    if (el) el.innerHTML = photoSlotsHTML();
  }
  function openReportForm(id) {
    state.editRepId = id || null;
    var r = id ? S.report(id) : null;
    if (id && !r) return;
    pickedPhotos = r ? (r.photos || []).slice() : [];
    var kind = r ? r.kind : '体检';
    var html = '<div class="f-row"><label class="f-label">成员</label>' +
      '<input id="f_member" value="' + esc(r ? r.member : '') + '" maxlength="20" placeholder="如 爸爸 / 妈妈（≤20 字）">' +
      '<div class="f-chips" id="f_memberChips">' + S.members().map(function (m) {
        return '<button data-setm="' + esc(m) + '">' + esc(m) + '</button>';
      }).join('') + '</div></div>';
    html += '<div class="f-grid"><div class="f-row"><label class="f-label">日期 *</label>' +
      '<input id="f_date" type="date" value="' + esc(r ? r.date : S.todayStr()) + '"></div>' +
      '<div class="f-row"><label class="f-label">医院 / 机构</label>' +
      '<input id="f_hosp" value="' + esc(r ? r.hospital : '') + '" maxlength="30" placeholder="≤30 字"></div></div>';
    html += '<div class="f-row"><label class="f-label">类型</label><div class="seg" id="f_kindSeg">' +
      S.KINDS.map(function (k) {
        return '<button data-k="' + k + '" class="' + (k === kind ? 'on' : '') + '">' + k + '</button>';
      }).join('') + '</div></div>';
    html += '<div class="f-row"><label class="f-label">照片（最多 2 张，自动压缩保存）</label><div id="f_photos">' + photoSlotsHTML() + '</div></div>';
    html += '<div class="f-row"><label class="f-label">备注</label>' +
      '<textarea id="f_note" maxlength="200">' + esc(r ? r.note : '') + '</textarea></div>';
    html += '<div class="sheet-actions"><button class="btn" id="fCancel">取消</button>' +
      '<button class="btn primary" id="fSave">' + (r ? '保存修改' : '添加报告') + '</button></div>';
    openSheet(html);

    var curKind = kind;
    $('sheetBody').querySelectorAll('#f_kindSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        curKind = b.getAttribute('data-k');
        $('sheetBody').querySelectorAll('#f_kindSeg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      });
    });
    $('sheetBody').querySelectorAll('#f_memberChips button').forEach(function (b) {
      b.addEventListener('click', function () { $('f_member').value = b.getAttribute('data-setm'); });
    });
    $('sheetBody').querySelectorAll('[data-phadd]').forEach(function (b) {
      b.addEventListener('click', function () { $('photoInput').click(); });
    });
    $('sheetBody').querySelectorAll('[data-phdel]').forEach(function (b) {
      b.addEventListener('click', function () {
        pickedPhotos.splice(+b.getAttribute('data-phdel'), 1);
        renderPhotoSlots();
      });
    });
    photoPickerCb = function (dataURL) {
      if (!dataURL) { toast('照片读取失败，请重试'); return; }
      if (pickedPhotos.length >= 2) { toast('最多上传 2 张照片'); return; }
      pickedPhotos.push(dataURL);
      renderPhotoSlots();
    };
    $('fCancel').addEventListener('click', function () { photoPickerCb = null; closeSheet(); });
    $('fSave').addEventListener('click', function () {
      var date = $('f_date').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('请选择日期'); return; }
      var patch = {
        member: $('f_member').value.trim(), date: date,
        hospital: $('f_hosp').value.trim(), kind: curKind,
        note: $('f_note').value.trim(), photos: pickedPhotos.slice()
      };
      if (state.editRepId) S.reportUpdate(state.editRepId, patch);
      else S.reportAdd(patch);
      photoPickerCb = null;
      closeSheet();
      toast(state.editRepId ? '已保存' : '已添加，可进入详情补录指标');
    });
  }

  /* ---------- 指标表单 ---------- */
  // 联想候选：精确（名/别名/code）→ 包含匹配，最多 6 条（与 store.stdMatch 同规则返回数组）
  function suggestList(q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return [];
    var pool = S.stdAll();
    var exact = [], part = [];
    pool.forEach(function (s) {
      var names = [s.name.toLowerCase()].concat(s.alias.map(function (a) { return a.toLowerCase(); }));
      names.push(s.code.toLowerCase());
      var hitExact = names.indexOf(q) >= 0;
      var hitPart = names.some(function (n) { return n.indexOf(q) >= 0 || q.indexOf(n) >= 0; });
      if (hitExact) exact.push(s);
      else if (hitPart) part.push(s);
    });
    return exact.concat(part).slice(0, 6);
  }
  function openIndForm(reportId, indId) {
    state.editIndId = indId || null;
    var rep = S.report(reportId);
    if (!rep) return;
    var i = indId ? S.ind(indId) : null;
    if (indId && !i) return;
    var st = i ? S.stdGet(i.stdCode) : null;
    var cur = {
      name: i ? i.name : '', stdCode: i ? i.stdCode : '',
      value: i && i.value !== null ? String(i.value) : '',
      textValue: i ? i.textValue : '', unit: i ? i.unit : '',
      refText: i ? i.refText : '',
      lo: i && i.lo !== null ? String(i.lo) : '', hi: i && i.hi !== null ? String(i.hi) : '',
      abn: i ? i.abn : 0, cat: i ? i.cat : '其他',
      review: i ? i.review : 1,
      year: i ? i.year : +rep.date.slice(0, 4)
    };
    var html = '<div class="kv" style="padding-bottom:8px"><span class="k">所属报告</span><span class="v">' +
      esc(rep.member || '未署名') + ' · ' + esc(rep.date) + (rep.hospital ? ' · ' + esc(rep.hospital) : '') + '</span></div>';
    html += '<div class="f-row"><label class="f-label">指标名称 *（输入可联想标准项）</label>' +
      '<input id="i_name" value="' + esc(cur.name) + '" maxlength="30" placeholder="如 空腹血糖 / 甘油三酯">' +
      '<div class="f-chips" id="i_sug"></div></div>';
    html += '<div class="f-grid"><div class="f-row"><label class="f-label">数值</label>' +
      '<input id="i_value" type="number" step="any" value="' + esc(cur.value) + '"></div>' +
      '<div class="f-row"><label class="f-label">文本结果（如 阴性）</label>' +
      '<input id="i_text" value="' + esc(cur.textValue) + '" maxlength="20"></div></div>';
    html += '<div class="f-grid"><div class="f-row"><label class="f-label">单位</label>' +
      '<input id="i_unit" value="' + esc(cur.unit) + '" maxlength="20" placeholder="如 mmol/L"></div>' +
      '<div class="f-row"><label class="f-label">参考范围（原文）</label>' +
      '<input id="i_ref" value="' + esc(cur.refText) + '" maxlength="30" placeholder="如 3.9-6.1"></div></div>';
    html += '<div class="f-grid"><div class="f-row"><label class="f-label">下限 lo</label>' +
      '<input id="i_lo" type="number" step="any" value="' + esc(cur.lo) + '"></div>' +
      '<div class="f-row"><label class="f-label">上限 hi</label>' +
      '<input id="i_hi" type="number" step="any" value="' + esc(cur.hi) + '"></div></div>';
    html += '<div class="f-hint" id="i_convHint"></div>';
    html += '<div class="f-row"><label class="f-label">结果（按上下限自动预判，可手改）</label>' +
      '<div class="seg" id="i_abnSeg">' +
      [[0, '正常'], [1, '偏低'], [2, '偏高']].map(function (p) {
        return '<button data-a="' + p[0] + '" class="' + (cur.abn === p[0] ? 'on' : '') + '">' + p[1] + '</button>';
      }).join('') + '</div></div>';
    html += '<div class="f-grid"><div class="f-row"><label class="f-label">年度（默认取报告日期）</label>' +
      '<input id="i_year" type="number" min="1900" max="2999" value="' + cur.year + '"></div>' +
      '<div class="f-row"><label class="f-label">分类</label><select id="i_cat">' +
      S.CATS.map(function (c) {
        return '<option' + (c === cur.cat ? ' selected' : '') + '>' + c + '</option>';
      }).join('') + '</select></div></div>';
    html += '<div class="f-row"><label class="f-label">人工确认（review=1 才进趋势与对比统计）</label>' +
      '<div class="seg" id="i_revSeg">' +
      '<button data-r="1" class="' + (cur.review ? 'on' : '') + '">已确认</button>' +
      '<button data-r="0" class="' + (cur.review ? '' : 'on') + '">未确认</button></div></div>';
    html += '<div class="sheet-actions"><button class="btn" id="iCancel">取消</button>' +
      (i && i.stdCode ? '<button class="btn" id="iTrend">📈 趋势</button>' : '') +
      '<button class="btn primary" id="iSave">' + (i ? '保存修改' : '添加指标') + '</button></div>';
    openSheet(html);

    var abnManual = false, revVal = cur.review ? 1 : 0;
    function renderSug() {
      var q = $('i_name').value;
      var list = suggestList(q);
      var el = $('i_sug');
      if (!list.length) { el.innerHTML = q.trim() ? '<span style="font-size:11px;color:var(--muted)">无标准项匹配（将按原始名统计，stdCode 留空）</span>' : ''; return; }
      el.innerHTML = list.map(function (s) {
        return '<button data-code="' + esc(s.code) + '">' + esc(s.name) + (s.unit ? '（' + esc(s.unit) + '）' : '') + '</button>';
      }).join('');
      el.querySelectorAll('button').forEach(function (b) {
        b.addEventListener('click', function () {
          var s = S.stdGet(b.getAttribute('data-code'));
          if (!s) return;
          $('i_name').value = s.name;
          $('i_unit').value = s.unit;
          $('i_ref').value = s.ref ? s.ref[0] + '-' + s.ref[1] : '';
          $('i_lo').value = s.ref ? s.ref[0] : '';
          $('i_hi').value = s.ref ? s.ref[1] : '';
          $('i_cat').value = s.cat;
          cur.stdCode = s.code;
          abnManual = false;
          autoAbn(); convHint();
        });
      });
    }
    function numVal(id) { var v = $(id).value; return v === '' || isNaN(+v) ? null : +v; }
    function autoAbn() {
      if (abnManual) return;
      var v = numVal('i_value'), lo = numVal('i_lo'), hi = numVal('i_hi');
      var a = 0;
      if (v !== null) { if (lo !== null && v < lo) a = 1; else if (hi !== null && v > hi) a = 2; }
      else a = cur.abn; // 无数值（文本结果）保留手选
      $('sheetBody').querySelectorAll('#i_abnSeg button').forEach(function (x) {
        x.classList.toggle('on', +x.getAttribute('data-a') === a);
      });
    }
    function convHint() {
      var s = cur.stdCode ? S.stdGet(cur.stdCode) : null;
      var el = $('i_convHint');
      if (!s) { el.textContent = ''; return; }
      var u = $('i_unit').value.trim();
      if (u && s.unit && u !== s.unit) {
        if (s.conv && s.conv[u]) el.textContent = '※ 单位 ' + u + ' 将按 ×' + s.conv[u] + ' 折算为 ' + s.unit + ' 参与趋势与对比';
        else el.textContent = '⚠ 单位与标准 ' + s.unit + ' 不同且无换算系数，趋势/对比将跳过该数值';
      } else el.textContent = '';
    }
    $('i_name').addEventListener('input', function () { cur.stdCode = ''; renderSug(); });
    ['i_value', 'i_lo', 'i_hi'].forEach(function (id) {
      $(id).addEventListener('input', autoAbn);
    });
    $('i_unit').addEventListener('input', convHint);
    renderSug(); convHint();
    $('sheetBody').querySelectorAll('#i_abnSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        abnManual = true;
        $('sheetBody').querySelectorAll('#i_abnSeg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      });
    });
    $('sheetBody').querySelectorAll('#i_revSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        revVal = +b.getAttribute('data-r');
        $('sheetBody').querySelectorAll('#i_revSeg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      });
    });
    $('iCancel').addEventListener('click', closeSheet);
    if ($('iTrend')) $('iTrend').addEventListener('click', function () {
      openTrend(i.member, i.stdCode);
    });
    $('iSave').addEventListener('click', function () {
      var name = $('i_name').value.trim();
      if (!name) { toast('请填写指标名称'); return; }
      if (!cur.stdCode) {
        var m = S.stdMatch(name);
        if (m) cur.stdCode = m;
      }
      var year = +$('i_year').value || +rep.date.slice(0, 4);
      var patch = {
        reportId: reportId, member: rep.member, year: year,
        name: name, stdCode: cur.stdCode,
        value: $('i_value').value === '' ? null : +$('i_value').value,
        textValue: $('i_text').value.trim(),
        unit: $('i_unit').value.trim(),
        refText: $('i_ref').value.trim(),
        lo: $('i_lo').value === '' ? null : +$('i_lo').value,
        hi: $('i_hi').value === '' ? null : +$('i_hi').value,
        abn: +($('sheetBody').querySelector('#i_abnSeg button.on').getAttribute('data-a') || 0),
        cat: $('i_cat').value, review: revVal
      };
      if (state.editIndId) S.indUpdate(state.editIndId, patch);
      else S.indAdd(patch);
      closeSheet();
      toast(state.editIndId ? '已保存' : '已添加指标');
      var after = S.report(reportId);
      if (after) openRepDetail(reportId);
    });
  }

  /* ---------- 单指标趋势（SVG 折线，参照 car-care lineChartHtml 手写风格） ---------- */
  function trendChartHtml(t) {
    var pts = t.points;
    var std = t.std;
    var head = '<div class="hc-trend-card"><div class="hc-trend-title">' + esc(std ? std.name : t.code) +
      ' · 历年趋势</div><div class="hc-trend-sub">' +
      (std ? '标准单位 ' + esc(std.unit) + (std.ref ? ' · 参考 ' + std.ref[0] + '-' + std.ref[1] : '') : '未匹配标准项') +
      ' · 共 ' + pts.length + ' 个年度 · 仅含已确认（review=1）数值</div>';
    if (!pts.length) return head + '<div class="hc-chart-empty">暂无已确认的数值型记录<br>录入指标并确认 review=1 后自动生成</div></div>';
    var W = 320, H = 170;
    var x0 = 34, x1 = 300, yTop = 18, yBot = 130, yLabel = 152;
    var vals = pts.map(function (p) { return p.value; });
    if (std && std.ref) { vals = vals.concat([std.ref[0], std.ref[1]]); }
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (max === min) { min -= 1; max += 1; }
    var pad = (max - min) * 0.08;
    min -= pad; max += pad;
    function xPos(i2) { return pts.length === 1 ? (x0 + x1) / 2 : x0 + (x1 - x0) * i2 / (pts.length - 1); }
    function yPos(v) { return yBot - (v - min) / (max - min) * (yBot - yTop); }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="指标年度趋势折线图">';
    if (std && std.ref) { // 参考带（lo-hi 半透明矩形）
      var yHi = yPos(std.ref[1]), yLo = yPos(std.ref[0]);
      svg += '<rect x="' + x0 + '" y="' + yHi.toFixed(1) + '" width="' + (x1 - x0) + '" height="' + Math.max(2, yLo - yHi).toFixed(1) +
        '" fill="var(--primary-soft)" opacity="0.55" stroke="var(--line)" stroke-dasharray="3 3"/>';
      svg += '<text x="' + (x1 + 4) + '" y="' + (yHi + 3).toFixed(1) + '" font-size="8" fill="var(--muted)">' + fmtN(std.ref[1]) + '</text>';
      svg += '<text x="' + (x1 + 4) + '" y="' + (yLo + 3).toFixed(1) + '" font-size="8" fill="var(--muted)">' + fmtN(std.ref[0]) + '</text>';
    }
    if (pts.length > 1) {
      svg += '<polyline fill="none" stroke="var(--primary)" stroke-width="2" points="' +
        pts.map(function (p, i2) { return xPos(i2).toFixed(1) + ',' + yPos(p.value).toFixed(1); }).join(' ') + '"/>';
    }
    pts.forEach(function (p, i2) {
      var color = p.abn === 2 ? 'var(--danger)' : p.abn === 1 ? 'var(--warn)' : 'var(--primary)';
      svg += '<circle cx="' + xPos(i2).toFixed(1) + '" cy="' + yPos(p.value).toFixed(1) +
        '" r="3.4" fill="' + color + '" stroke="var(--surface)" stroke-width="1.2"/>';
      svg += '<text x="' + xPos(i2).toFixed(1) + '" y="' + (yPos(p.value) - 8).toFixed(1) +
        '" font-size="9" text-anchor="middle" fill="var(--ink)" font-weight="700">' + fmtN(p.value) + '</text>';
      svg += '<text x="' + xPos(i2).toFixed(1) + '" y="' + yLabel + '" font-size="9" text-anchor="middle" fill="var(--muted)">' + p.year + '</text>';
    });
    svg += '</svg>';
    head += svg;
    head += '<div class="hc-trend-legend">' +
      '<span><i style="background:var(--primary)"></i>正常</span>' +
      '<span><i style="background:var(--warn)"></i>偏低</span>' +
      '<span><i style="background:var(--danger)"></i>偏高</span>' +
      '<span><i style="background:var(--primary-soft);border:1px dashed var(--line)"></i>参考带</span></div>';
    head += '</div>';
    return head;
  }
  function openTrend(member, stdCode) {
    if (!stdCode) { toast('该指标未匹配标准项，无法生成趋势'); return; }
    var t = S.trend(member, stdCode);
    var html = '<div class="kv" style="padding-bottom:8px"><span class="k">成员</span><span class="v">' +
      esc(member || '未署名') + '</span></div>';
    html += trendChartHtml(t);
    if (t.points.length) {
      html += '<div class="d-sec"><div class="d-sec-t">历年明细（同比变化量 / 变化率）</div>';
      t.points.forEach(function (p) {
        var cls = p.abn === 2 ? 'hi' : p.abn === 1 ? 'lo' : '';
        html += '<div class="hc-ind-row"><div class="hc-ind-main">' +
          '<div class="hc-ind-name">' + p.year + ' 年' + (p.converted ? ' <span class="hc-cmp-conv">※已折算</span>' : '') +
          (p.unitMix ? ' <span class="hc-cmp-conv">⚠单位未折算</span>' : '') + '</div>' +
          '<div class="hc-ind-sub">' + esc(p.refText || '') + '</div></div>' +
          '<div class="hc-ind-val ' + cls + '">' + fmtN(p.value) + ' ' + esc(p.unit) +
          (p.delta !== null ? '<span class="hc-cmp-delta ' + (p.delta > 0 ? 'up' : p.delta < 0 ? 'down' : '') + '">' +
            (p.delta > 0 ? '↑' : p.delta < 0 ? '↓' : '') + ' ' + signN(p.delta) +
            (p.rate !== null ? ' / ' + signN(p.rate) + '%' : '') + '</span>' : '') +
          '</div></div>';
      });
      html += '</div>';
    }
    html += '<div class="sheet-actions"><button class="btn" id="tClose">关闭</button></div>';
    openSheet(html);
    $('tClose').addEventListener('click', closeSheet);
  }

  /* ---------- 报告详情 ---------- */
  function abnBadge(a) {
    var cls = a === 2 ? 'hi' : a === 1 ? 'lo' : 'ok';
    var txt = a === 2 ? '偏高' : a === 1 ? '偏低' : '正常';
    return '<span class="hc-abn ' + cls + '">' + txt + '</span>';
  }
  function openRepDetail(id) {
    var r = S.report(id);
    if (!r) return;
    state.detailId = id;
    var inds = S.indByReport(id);
    var st = S.indStats(id);
    var html = '<div class="d-head"><span class="it-icon">' + (KIND_ICON[r.kind] || '🩺') + '</span>' +
      '<div><div class="d-name">' + (r.member ? esc(r.member) : '未署名') + ' · ' + esc(r.date) + '</div>' +
      '<div class="d-sub">' + esc(r.kind) + (r.hospital ? ' · ' + esc(r.hospital) : '') + '</div></div>' +
      '<div class="d-days">' + abnBadge(st.n && st.abn > 0 ? (st.abn >= st.n ? 2 : 1) : 0).replace('hc-abn ', 'hc-abn ') +
      '<div class="it-end">' + (r.review ? '已确认' : '待确认') + '</div></div></div>';
    html += '<div class="d-sec">';
    function kv(k, v) {
      if (v === '' || v === null || v === undefined) return '';
      return '<div class="kv"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
    }
    html += kv('指标', st.n + ' 项（异常 ' + st.abn + ' 项）');
    html += kv('人工确认', r.review ? '已确认（进统计）' : '未确认（不进趋势/对比）');
    html += kv('OCR', r.ocr === 'none' ? '未使用（预留 PaddleOCR 接入）' : esc(r.ocr));
    html += kv('备注', esc(r.note));
    html += '</div>';
    if ((r.photos || []).length) {
      html += '<div class="d-sec"><div class="d-sec-t">报告照片（' + r.photos.length + '/2）</div><div class="hc-ph-row">' +
        r.photos.map(function (p, idx) {
          return '<img src="' + p + '" data-ph="' + idx + '" width="76" height="76" style="border-radius:12px;object-fit:cover" alt="">';
        }).join('') + '</div></div>';
    }
    html += '<div class="d-sec"><div class="d-sec-t">指标（' + inds.length + '）点数值可改，📈 看单指标趋势</div>';
    if (!inds.length) {
      html += '<div class="hc-cmp-tip">还没有指标，点「＋ 指标」录入（数值/文本结果均可）</div>';
    } else {
      inds.forEach(function (i) {
        var valCls = i.abn === 2 ? 'hi' : i.abn === 1 ? 'lo' : '';
        var valTxt = i.value !== null ? fmtN(i.value) + ' ' + esc(i.unit) : esc(i.textValue || '—');
        html += '<div class="hc-ind-row" data-ind="' + i.id + '">' +
          '<div class="hc-ind-main"><div class="hc-ind-name">' + esc(i.name) +
          (i.stdCode ? '' : ' <span class="hc-cmp-conv">未匹配</span>') +
          (i.review ? '' : ' <span class="it-tag pend">未确认</span>') + '</div>' +
          '<div class="hc-ind-sub">' + esc(i.cat) + (i.refText ? ' · 参考 ' + esc(i.refText) : '') + ' · ' + i.year + '年</div></div>' +
          '<div class="hc-ind-val ' + valCls + '">' + valTxt + '</div>' + abnBadge(i.abn) +
          '<div class="hc-ind-ops">' +
          (i.stdCode && i.value !== null ? '<button data-trend="' + i.id + '" title="趋势">📈</button>' : '') +
          '</div></div>';
      });
    }
    html += '</div>';
    html += '<div class="d-ops">' +
      '<button class="btn primary" id="dAddInd">＋ 指标</button>' +
      '<button class="btn" id="dEdit">✎ 编辑报告</button>' +
      '<button class="btn danger" id="dDel">🗑 删除</button></div>';
    openSheet(html);

    $('sheetBody').querySelectorAll('[data-ph]').forEach(function (img) {
      img.addEventListener('click', function () {
        openReportPhotos(r, parseInt(img.getAttribute('data-ph'), 10) || 0);
      });
    });
    $('sheetBody').querySelectorAll('[data-trend]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var i2 = S.ind(b.getAttribute('data-trend'));
        if (i2) openTrend(i2.member, i2.stdCode);
      });
    });
    $('sheetBody').querySelectorAll('[data-ind]').forEach(function (row) {
      row.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-trend]')) return;
        openIndForm(id, row.getAttribute('data-ind'));
      });
    });
    $('dAddInd').addEventListener('click', function () { openIndForm(id, null); });
    $('dEdit').addEventListener('click', function () { openReportForm(id); });
    $('dDel').addEventListener('click', function () {
      confirmDo('删除报告', '「' + (r.member || '未署名') + ' ' + r.date + '」及其全部指标将逻辑删除并同步，关联复查提醒自动撤销。确定？', true, function () {
        S.reportRemove(id);
        closeSheet();
        toast('已删除');
      });
    });
  }

  /* ---------- 对比视图 ---------- */
  // 成员可选指标：review=1 未删除指标按 stdCode（无则原始名）聚合，按 cat 分组
  function cmpCodesOf(member) {
    var map = {};
    S.liveInds().forEach(function (i) {
      if (!i.review || i.member !== member) return;
      var key = i.stdCode || ('raw:' + i.name);
      if (!map[key]) map[key] = { key: key, code: i.stdCode, name: i.stdCode ? (S.stdGet(i.stdCode) || {}).name || i.stdCode : i.name, cat: i.cat, n: 0 };
      map[key].n++;
    });
    var out = Object.keys(map).map(function (k) { return map[k]; });
    out.sort(function (a, b) { return a.cat.localeCompare(b.cat) || a.name.localeCompare(b.name); });
    return out;
  }
  function cmpYearsOf(member) {
    var seen = {};
    S.liveInds().forEach(function (i) {
      if (!i.review || i.member !== member || i.value === null) return;
      seen[i.year] = 1;
    });
    return Object.keys(seen).map(Number).sort(function (a, b) { return b - a; }); // 新→旧
  }
  function renderCompare() {
    var wrap = $('cmpWrap');
    var members = S.members();
    var html = '<div class="filter-chips"><button data-cmember="" class="' + (state.cmpMember === '' ? 'on' : '') + '">选择成员</button>';
    members.forEach(function (m) {
      html += '<button data-cmember="' + esc(m) + '" class="' + (state.cmpMember === m ? 'on' : '') + '">' + esc(m) + '</button>';
    });
    html += '</div>';
    if (!state.cmpMember || !members.length) {
      html += '<div class="empty-tip"><div class="empty-art">📊</div>先选择成员，再勾选指标做多年对比</div>';
      wrap.innerHTML = html;
      return;
    }
    var codes = cmpCodesOf(state.cmpMember);
    if (!codes.length) {
      html += '<div class="empty-tip"><div class="empty-art">📊</div>该成员还没有已确认的指标</div>';
      wrap.innerHTML = html;
      return;
    }
    var byCat = {};
    codes.forEach(function (c) { (byCat[c.cat] = byCat[c.cat] || []).push(c); });
    html += '<div class="sec-title" style="font-size:13px;font-weight:700;color:var(--ink-2);margin:6px 2px 2px">勾选指标（点选可多选）</div>';
    Object.keys(byCat).sort().forEach(function (cat) {
      html += '<div class="hc-cmp-cat">' + esc(cat) + '</div><div class="filter-chips">';
      byCat[cat].forEach(function (c) {
        html += '<button data-code="' + esc(c.key) + '" class="' + (state.cmpSel[c.key] ? 'on' : '') + '">' +
          esc(c.name) + ' <span style="opacity:.7">' + c.n + '</span></button>';
      });
      html += '</div>';
    });
    var yearsDesc = cmpYearsOf(state.cmpMember);
    var spanN = state.cmpSpan === 'all' ? yearsDesc.length : +state.cmpSpan;
    var years = yearsDesc.slice(0, spanN).sort(function (a, b) { return a - b; }); // 表头旧→新
    html += '<div class="filter-chips status">' +
      [['3', '近 3 年'], ['5', '近 5 年'], ['all', '全部年份']].map(function (p) {
        return '<button data-span="' + p[0] + '" class="' + (state.cmpSpan === p[0] ? 'on' : '') + '">' + p[1] + '</button>';
      }).join('') + '</div>';

    var selKeys = Object.keys(state.cmpSel).filter(function (k) { return state.cmpSel[k]; });
    if (!selKeys.length || !years.length) {
      html += '<div class="empty-tip"><div class="empty-art">📋</div>勾选至少一项指标' +
        (years.length ? '' : '（该成员还没有带数值的已确认指标）') + '</div>';
      wrap.innerHTML = html;
      return;
    }
    var tbl = S.compareTable(state.cmpMember, selKeys, years);
    html += '<div class="hc-cmp-wrap"><table class="hc-cmp-table"><tr><th>指标</th>' +
      years.map(function (y) { return '<th>' + y + '年</th>'; }).join('') + '</tr>';
    tbl.rows.forEach(function (row) {
      html += '<tr><td>' + esc(row.name) + '<span class="hc-cmp-tip" style="padding:0;display:block;font-size:10px">' +
        esc(row.unit || '') + (row.ref ? ' · ' + row.ref[0] + '-' + row.ref[1] : '') + '</span></td>';
      row.cells.forEach(function (c) {
        if (c.miss) { html += '<td><span class="hc-cmp-miss">—</span></td>'; return; }
        var cls = c.abn === 2 ? 'hi' : c.abn === 1 ? 'lo' : '';
        var deltaTxt = '';
        if (c.delta !== null) {
          deltaTxt = '<span class="hc-cmp-delta ' + (c.delta > 0 ? 'up' : c.delta < 0 ? 'down' : '') + '">' +
            (c.delta > 0 ? '↑' : c.delta < 0 ? '↓' : '') + ' ' + signN(c.delta) +
            (c.rate !== null ? ' / ' + signN(c.rate) + '%' : '') + '</span>';
        }
        html += '<td><span class="hc-cmp-num ' + cls + '">' + fmtN(c.value) +
          (c.converted ? '<span class="hc-cmp-conv" title="单位不一致，已按标准换算">※</span>' : '') +
          (c.unitMix ? '<span class="hc-cmp-conv" title="单位不一致且无换算系数">⚠</span>' : '') + '</span>' + deltaTxt + '</td>';
      });
      html += '</tr>';
    });
    html += '</table></div>';
    html += '<div class="hc-cmp-tip">※ = 单位不一致已按标准折算 · ⚠ = 无换算系数不可比 · — = 缺失年度跳过 · 红字↑偏高增大 橙字↓偏低减小 · 仅统计已确认指标</div>';
    html += '<div class="sheet-actions"><button class="btn primary" id="opSyncRemind">🔔 同步复查提醒到日历</button></div>';
    wrap.innerHTML = html;
  }

  /* ---------- 我的视图 ---------- */
  function syncText() {
    if (!window.XJSync) return '独立运行（未接入小家庭）';
    return window.XJSync.state.on ? '已连接数据中心' : '本地模式（NAS 不可达时自动降级）';
  }
  function renderMe() {
    var wrap = $('meWrap');
    var stdN = S.stdAll().length;
    var html = '<div class="me-card"><div class="me-title">数据管理</div>' +
      '<div class="me-row" id="opExport"><span class="m-ic">📤</span><span class="m-name">导出备份（JSON，含报告/指标/标准项）</span><span class="m-arrow">›</span></div>' +
      '<div class="me-row" id="opImport"><span class="m-ic">📥</span><span class="m-name">导入备份（按 ID 并集合并）</span><span class="m-arrow">›</span></div>' +
      '<div class="me-row" id="opClear"><span class="m-ic">🧹</span><span class="m-name">清空全部数据（标准项自动重置）</span><span class="m-arrow">›</span></div>' +
      '<div class="me-row" id="opSync"><span class="m-ic">☁️</span><span class="m-name">同步状态</span><span class="m-sub">' + syncText() + '</span></div></div>';
    html += '<div class="me-card"><div class="me-title">标准化指标库（内置 ' + stdN + ' 项，可 stdSave 扩展）</div>' +
      '<div class="me-about" style="padding:4px 14px 12px">' +
      S.stdAll().slice(0, 10).map(function (s) { return esc(s.name); }).join(' · ') +
      ' 等，名称联想自动带出单位/参考范围；不同单位按换算系数折算。</div></div>';
    html += '<div class="me-card"><div class="me-title">关于</div><div class="me-about" style="padding:4px 14px 14px">' +
      '健康中心 v' + VERSION + '<br>' +
      'OCR：预留 PaddleOCR（NAS 本地部署）接入，本轮手动录入 + 人工确认（review=1）后才进趋势与对比；<br>' +
      '复查提醒：异常指标自动写入时光日历（今天+30 天 / 报告日期+365 天取较近者），恢复正常或删除后自动撤销；<br>' +
      '隐私与加密：健康数据较敏感，本轮沿用本地明文存储，加密策略仅文档预留（阶段五 WebCrypto AES-GCM，NAS 只存密文）。</div></div>';
    wrap.innerHTML = html;
  }

  /* ---------- 备份 ---------- */
  function exportBackup() {
    var name = 'health-center_' + S.todayStr().replace(/-/g, '') + '_v' + VERSION + '.json';
    var json = S.exportJSON();
    if (window.AndroidBridge && window.AndroidBridge.saveBackup) {
      try {
        window.AndroidBridge.saveBackup(json, name);
        toast('已保存到 bak 目录：' + name);
        return;
      } catch (e) { /* 回退浏览器下载 */ }
    }
    var blob = new Blob([json], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    toast('已下载备份文件');
  }
  $('importInput').addEventListener('change', function () {
    var file = this.files[0];
    this.value = '';
    if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        S.importJSON(String(rd.result));
        toast('导入完成（按 ID 并集合并）');
        refresh();
      } catch (e) {
        toast('导入失败：' + (e && e.message || '文件格式不对'));
      }
    };
    rd.readAsText(file, 'utf-8');
  });

  /* ---------- 视图切换 ---------- */
  function switchTab(tab) {
    state.tab = tab;
    ['reports', 'compare', 'me'].forEach(function (t) {
      $('tab-' + t).classList.toggle('on', t === tab);
      $('view-' + t).classList.toggle('active', t === tab);
    });
    refresh();
  }

  /* ---------- 总刷新 ---------- */
  function refresh() {
    renderHeader();
    if (window.HCC.syncCalendar) window.HCC.syncCalendar(); // 异常指标 → 日历对账（签名去重）
    if (state.tab === 'reports') renderReports();
    else if (state.tab === 'compare') renderCompare();
    else renderMe();
  }

  /* ---------- 事件绑定 ---------- */
  $('tab-reports').addEventListener('click', function () { switchTab('reports'); });
  $('tab-compare').addEventListener('click', function () { switchTab('compare'); });
  $('tab-me').addEventListener('click', function () { switchTab('me'); });
  // 生长记录（平级 tab）：全屏内嵌层展示模块页（不跳出，带返回条）；关闭时复位 src 停掉页面定时器
  var growthOpen = function (open) {
    var lay = $('growthEmbed'), fr = $('geFrame');
    if (!lay || !fr) return;
    if (open) { fr.src = '../growth-tracker/index.html?embed=1'; lay.classList.add('show'); }
    else { lay.classList.remove('show'); fr.src = 'about:blank'; }
  };
  $('tab-growth').addEventListener('click', function () { growthOpen(true); });
  $('geBack').addEventListener('click', function () { growthOpen(false); });
  $('btnSearch').addEventListener('click', function () {
    state.searchOpen = !state.searchOpen;
    if (!state.searchOpen) { state.search = ''; $('searchInput').value = ''; }
    renderHeader(); refresh();
  });
  $('searchInput').addEventListener('input', function () {
    state.search = this.value.trim();
    refresh();
  });
  $('fab').addEventListener('click', function () { openReportForm(null); });
  $('btnHome').addEventListener('click', function () { location.href = '../../index.html'; });
  $('sheetMask').addEventListener('click', function (e) {
    if (e.target === this) { photoPickerCb = null; closeSheet(); }
  });
  $('modalCancel').addEventListener('click', closeModal);
  $('modalOk').addEventListener('click', function () {
    /* 2027-01-02 巡检修复：closeModal() 内部置 modalCb=null，先关窗再读恒为 null，
     * 确认回调静默不执行（与 belonging-mgr v1.8.1 同款 bug）。先暂存回调再关窗。 */
    var cb = modalCb;
    closeModal();
    if (cb) cb();
  });

  $('repWrap').addEventListener('click', function (e) {
    var t = e.target;
    var mChip = t.closest('[data-member]');
    if (mChip) { state.fMember = mChip.getAttribute('data-member') || ''; refresh(); return; }
    var yChip = t.closest('[data-year]');
    if (yChip) { state.fYear = yChip.getAttribute('data-year') || ''; refresh(); return; }
    if (t.closest('[data-abnchip]')) { state.fAbn = !state.fAbn; refresh(); return; }
    var lph = t.closest('[data-lph]'); // 列表照片：预览整组报告照片，不进详情
    if (lph) {
      var lcard = lph.closest('.item-card');
      var lrep = lcard && lcard.getAttribute('data-id') ? S.report(lcard.getAttribute('data-id')) : null;
      if (lrep) openReportPhotos(lrep, parseInt(lph.getAttribute('data-lph'), 10) || 0);
      return;
    }
    var card = t.closest('.item-card');
    if (card && card.getAttribute('data-id')) openRepDetail(card.getAttribute('data-id'));
  });

  $('cmpWrap').addEventListener('click', function (e) {
    var t = e.target;
    var mChip = t.closest('[data-cmember]');
    if (mChip) {
      state.cmpMember = mChip.getAttribute('data-cmember') || '';
      state.cmpSel = {};
      refresh(); return;
    }
    var cChip = t.closest('[data-code]');
    if (cChip) {
      var k = cChip.getAttribute('data-code');
      if (state.cmpSel[k]) delete state.cmpSel[k];
      else state.cmpSel[k] = 1;
      refresh(); return;
    }
    var sChip = t.closest('[data-span]');
    if (sChip) { state.cmpSpan = sChip.getAttribute('data-span'); refresh(); return; }
    if (t.closest('#opSyncRemind')) {
      var n = window.HCC.syncCalendarForce ? window.HCC.syncCalendarForce() : 0;
      toast(n > 0 ? '已同步 ' + n + ' 项复查提醒到日历' : '当前没有异常指标需要复查提醒');
      return;
    }
  });

  $('meWrap').addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('#opExport')) { exportBackup(); return; }
    if (t.closest('#opImport')) { $('importInput').click(); return; }
    if (t.closest('#opClear')) {
      confirmDo('清空全部数据', '将逻辑清空本机的报告/指标/标准项并同步（导出备份可找回；标准项下次打开自动重置为内置表）。确定？', true, function () {
        S.clearAll();
        toast('已清空');
      });
      return;
    }
  });

  /* ---------- 启动 ---------- */
  function boot() {
    $('dataVer').textContent = 'v' + VERSION;
    // 存储写满提示
    S.onQuota = function () { toast('存储空间不足，最新修改可能未保存'); };
    S.onChange = refresh;
    if (window.XJSync) {
      window.XJSync.init();
      window.XJSync.onChange = refresh;
    }
    if (window.HCC.syncCalendar) window.HCC.syncCalendar(); // 启动即对账一次
    switchTab('reports');
  }
  boot();
})();
