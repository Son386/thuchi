/* Lớp đồng bộ: giả lập window.claude (db, user, downloads) bằng Supabase (đăng nhập email + bảng public.docs). */
(function () {
  'use strict';
  var CFG = window.THUCHI_CFG, AUTH_KEY = 'sothuchi:auth';
  var $ = function (s) { return document.querySelector(s); };

  /* ---------- phiên đăng nhập ---------- */
  var sess = null;
  try { sess = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch (e) { sess = null; }
  function saveSess(s) {
    sess = s;
    try { if (s) localStorage.setItem(AUTH_KEY, JSON.stringify(s)); else localStorage.removeItem(AUTH_KEY); } catch (e) { /* bỏ qua */ }
  }
  function toSess(r) {
    return { access: r.access_token, refresh: r.refresh_token, exp: r.expires_at || (Math.floor(Date.now() / 1000) + (r.expires_in || 3600)), uid: r.user && r.user.id, email: r.user && r.user.email };
  }
  function authCall(path, body) {
    return fetch(CFG.url + '/auth/v1/' + path, { method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.error_description || j.msg || j.message || 'auth'); e.status = r.status; e.code = j.error_code || j.error; throw e; } return j; }); });
  }
  var refreshing = null;
  function refresh() {
    if (!sess || !sess.refresh) return Promise.reject(new Error('no session'));
    if (refreshing) return refreshing;
    refreshing = authCall('token?grant_type=refresh_token', { refresh_token: sess.refresh }).then(function (j) { var old = sess; saveSess(toSess(j)); if (!sess.uid) sess.uid = old.uid; return sess; })
      .catch(function (e) {
        if (e.status === 400 || e.status === 401 || e.status === 403) { saveSess(null); showLogin(); }  // phiên hết hạn hẳn
        throw e;
      }).then(function (v) { refreshing = null; return v; }, function (e) { refreshing = null; throw e; });
    return refreshing;
  }
  function token() {
    if (!sess) return Promise.reject(new Error('chưa đăng nhập'));
    if (sess.exp - 60 > Date.now() / 1000) return Promise.resolve(sess.access);
    return refresh().then(function (s) { return s.access; });
  }
  function rest(path, opt, retried) {
    return token().then(function (t) {
      opt = opt || {}; opt.headers = Object.assign({ apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, opt.headers || {});
      return fetch(CFG.url + '/rest/v1/' + path, opt);
    }).then(function (r) {
      if (r.status === 401 && !retried) { sess.exp = 0; return rest(path, opt, true); }
      if (!r.ok) { var e = new Error('http ' + r.status); e.status = r.status; throw e; }
      return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }

  /* ---------- màn hình đăng nhập ---------- */
  var ready, resolveReady, offlineMode = false;
  ready = new Promise(function (res) { resolveReady = res; });
  function showLogin() { var el = $('#loginGate'); if (el) el.hidden = false; }
  function hideLogin() { var el = $('#loginGate'); if (el) el.hidden = true; }
  function wireLogin() {
    var f = $('#loginForm'), msg = $('#loginMsg');
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var em = $('#loginEmail').value.trim(), pw = $('#loginPass').value;
      if (!em || !pw) { msg.textContent = 'Nhập email và mật khẩu.'; return; }
      msg.textContent = 'Đang đăng nhập...'; $('#loginBtn').disabled = true;
      authCall('token?grant_type=password', { email: em, password: pw }).then(function (j) {
        saveSess(toSess(j)); $('#loginPass').value = ''; msg.textContent = ''; hideLogin();
        if (offlineMode) location.reload(); else resolveReady(sess.uid);
      }).catch(function (e) {
        msg.textContent = !navigator.onLine || e instanceof TypeError ? 'Không có mạng. Kiểm tra kết nối rồi thử lại.' : (e.status === 400 ? 'Sai email hoặc mật khẩu.' : 'Chưa đăng nhập được (' + (e.code || e.status || e.message) + ').');
      }).then(function () { $('#loginBtn').disabled = false; });
    });
    $('#loginSkip').addEventListener('click', function () { offlineMode = true; hideLogin(); resolveReady(null); });
    var lo = $('#logoutBtn');
    if (lo) lo.addEventListener('click', function () {
      if (!confirm('Đăng xuất khỏi thiết bị này? Dữ liệu trên máy chủ vẫn còn.')) return;
      var s = sess; saveSess(null);
      try { Object.keys(localStorage).filter(function (k) { return k.indexOf('sothuchi:') === 0; }).forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { /* bỏ qua */ }
      if (s) fetch(CFG.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + s.access } }).catch(function () {}).then(function () { location.reload(); }); else location.reload();
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    wireLogin();
    if (sess) { hideLogin(); resolveReady(sess.uid); } else showLogin();
  });

  function diag(t) { var el = $('#syncDiag'); if (el) el.textContent = t; }

  /* ---------- db giả lập ---------- */
  function makeCollection() {
    var listeners = [], last = null, timer = null, busy = false, started = false;
    function snapshotOf(rows) {
      return { metadata: { fromCache: false, hasPendingWrites: false }, docs: rows.map(function (r) { return { id: r.id, data: function () { return JSON.parse(JSON.stringify(r.data)); } }; }) };
    }
    function poll() {
      if (busy || !sess) return Promise.resolve();
      busy = true;
      return rest('docs?select=id,data&order=id').then(function (rows) {
        var sig = JSON.stringify(rows);
        if (sig !== last) { last = sig; var snap = snapshotOf(rows); listeners.forEach(function (l) { l.next(snap); }); }
        diag('');
      }).catch(function (e) {
        diag('Chưa đồng bộ được: ' + (e.status ? 'máy chủ trả lỗi ' + e.status + (e.status === 404 ? ' (chưa tạo bảng docs?)' : e.status === 401 || e.status === 403 ? ' (đăng nhập hoặc quyền chưa đúng)' : '') : 'không kết nối được máy chủ'));
        if (last === null) listeners.forEach(function (l) { if (l.err) l.err(e); });
      })
        .then(function () { busy = false; });
    }
    function start() {
      if (started) return; started = true;
      var tick = function () { if (!document.hidden) poll(); };
      timer = setInterval(tick, 20000);
      window.addEventListener('online', poll);
      document.addEventListener('visibilitychange', tick);
      window.addEventListener('focus', tick);
    }
    return {
      doc: function (id) {
        return {
          set: function (data) {
            return rest('docs?on_conflict=user_id,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: sess.uid, id: id, data: data, updated_at: new Date().toISOString() }) }).then(function () { last = null; });
          },
          delete: function () { return rest('docs?id=eq.' + encodeURIComponent(id), { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).then(function () { last = null; }); }
        };
      },
      onSnapshot: function (next, err) {
        listeners.push({ next: next, err: err }); start(); poll();
        return function () { listeners = listeners.filter(function (l) { return l.next !== next; }); };
      }
    };
  }

  /* ---------- tải file ---------- */
  var MIME = { csv: 'text/csv;charset=utf-8', json: 'application/json', md: 'text/markdown;charset=utf-8', pdf: 'application/pdf', zip: 'application/zip', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain;charset=utf-8' };
  function saveBlob(o) {
    return new Promise(function (res, rej) {
      try {
        var ext = (o.filename.split('.').pop() || '').toLowerCase();
        var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type: MIME[ext] || 'application/octet-stream' });
        var a = document.createElement('a'), u = URL.createObjectURL(blob);
        a.href = u; a.download = o.filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 30000); res();
      } catch (e) { rej(e); }
    });
  }

  window.claude = {
    use: function (name) {
      if (name === 'db') return Promise.resolve({ collection: function () { return makeCollection(); } });
      if (name === 'user') return Promise.resolve({ id: function () { return ready; } });
      if (name === 'downloads') return Promise.resolve({ save: saveBlob });
      return Promise.resolve(null);
    }
  };

  /* ---------- service worker (chạy offline) ---------- */
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
})();
