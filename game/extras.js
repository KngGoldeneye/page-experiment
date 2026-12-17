/* PvP Arena extras: arena editor, custom bot profiles, bounded on-device comparison matches. */
(function (root) {
  'use strict';
  var E = root.PvpEngine, B = root.PvpBots, S = root.PvpStore, Data = S.Data, Device = S.Device, App = root.PvpApp, h = App.h, btn = App.btn;
  var show = App.show, toast = App.toast;

  // ------------------------------------------------------------------------------------------ arena editor
  var TOOLS = [['#', 'Wall'], ['.', 'Floor'], ['~', 'Hazard'], ['o', 'Spawn'], ['a', 'Team 1'], ['b', 'Team 2']], TCOL = { '#': '#5c6590', '.': '#1b2340', '~': '#c4411f', o: '#ffffff', a: '#4da3ff', b: '#ff6b5e' };
  App.editArena = function (def) { App.edit = { id: def && def.id || null, name: def ? def.name : 'My arena', w: def ? def.w : 24, h: def ? def.h : 16, tool: '#',
    cells: (def ? def.rows : blank(24, 16)).map(function (r) { return r.split(''); }) }; show('editor'); };
  function blank(w, h2) { var rows = []; for (var y = 0; y < h2; y++) { var r = ''; for (var x = 0; x < w; x++) r += (x === 0 || y === 0 || x === w - 1 || y === h2 - 1) ? '#' : '.'; rows.push(r); } rows[2] = rows[2].slice(0, 2) + 'o' + rows[2].slice(3); rows[h2 - 3] = rows[h2 - 3].slice(0, w - 3) + 'o' + rows[h2 - 3].slice(w - 2); return rows; }
  function resizeCells(ed, w, h2) { var rows = blank(w, h2), old = ed.cells; ed.w = w; ed.h = h2; ed.cells = rows.map(function (r, y) { return r.split('').map(function (c, x) { var inner = x > 0 && y > 0 && x < w - 1 && y < h2 - 1; return inner && old[y] && old[y][x] && x < old[0].length - 1 && y < old.length - 1 ? old[y][x] : c; }); }); }
  function edRows(ed) { return ed.cells.map(function (r, y) { return r.map(function (c, x) { return (x === 0 || y === 0 || x === ed.w - 1 || y === ed.h - 1) ? '#' : c; }).join(''); }); }
  App.screens.editor = function () {
    var ed = App.edit, cv = h('canvas', { id: 'editorCv' }), msg = h('div', { class: 'small', style: 'min-height:2.6em' });
    function paint() {
      var box = cv.parentNode; var W = Math.max(120, (box && box.clientWidth) || 400), Hh = Math.max(120, (box && box.clientHeight) || 220), s = Math.max(6, Math.floor(Math.min(W / ed.w, Hh / ed.h)));
      cv.width = ed.w * s; cv.height = ed.h * s; cv.style.width = cv.width + 'px'; cv.style.height = cv.height + 'px'; cv._s = s; var g = cv.getContext('2d');
      for (var y = 0; y < ed.h; y++) for (var x = 0; x < ed.w; x++) { g.fillStyle = TCOL[ed.cells[y][x]] || '#1b2340'; g.fillRect(x * s, y * s, s - 1, s - 1); }
    }
    function cell(ev) { var r = cv.getBoundingClientRect(), s = cv._s, x = Math.floor((ev.clientX - r.left) / s * (cv.width / r.width)), y = Math.floor((ev.clientY - r.top) / s * (cv.height / r.height)); return [x, y]; }
    var drawing = false;
    function put(ev) { var c = cell(ev), x = c[0], y = c[1]; if (x < 1 || y < 1 || x >= ed.w - 1 || y >= ed.h - 1) return; if (ed.cells[y][x] !== ed.tool) { ed.cells[y][x] = ed.tool; paint(); } }
    cv.addEventListener('pointerdown', function (ev) { drawing = true; try { cv.setPointerCapture(ev.pointerId); } catch (e) {} put(ev); ev.preventDefault(); });
    cv.addEventListener('pointermove', function (ev) { if (drawing) { put(ev); ev.preventDefault(); } });
    cv.addEventListener('pointerup', function () { drawing = false; }); cv.addEventListener('pointercancel', function () { drawing = false; });
    var nameIn = h('input', { type: 'text', maxlength: '32', value: ed.name });
    function build() { return { id: ed.id || undefined, name: nameIn.value, w: ed.w, h: ed.h, rows: edRows(ed) }; }
    function validate(report) { var d = build(); d.name = S.cleanName(d.name, 32) || 'x'; var pr = E.validateArena(Object.assign({}, d, { id: 'check' })); msg.textContent = pr.length ? 'Problem: ' + pr[0] + '.' : 'Arena is valid.'; msg.style.color = pr.length ? 'var(--bad)' : 'var(--good)'; return !pr.length; }
    var tools = h('div', { class: 'row', style: 'flex-wrap:wrap' }, TOOLS.map(function (t) { return btn(t[1], function () { ed.tool = t[0]; show('editor'); }, 'chip' + (ed.tool === t[0] ? ' sel' : ''), { style: 'border-left:8px solid ' + TCOL[t[0]] }); }));
    var sizes = h('div', { class: 'row', style: 'flex-wrap:wrap' }, [[20, 12], [24, 16], [28, 20], [32, 22]].map(function (z) { return btn(z[0] + '×' + z[1], function () { ed.name = nameIn.value; resizeCells(ed, z[0], z[1]); show('editor'); }, 'chip' + (ed.w === z[0] && ed.h === z[1] ? ' sel' : '')); }));
    var wrap = h('div', { class: 'grow', style: 'display:flex;align-items:center;justify-content:center;min-height:0' }, cv);
    var scr = h('div', null, App.header('Arena builder', function () { show('worlds', 'arenas'); }), h('div', { class: 'row' }, nameIn), tools, sizes, wrap, msg,
      h('div', { class: 'row' }, btn('Check', function () { validate(); }), btn('Test it', function () {
        if (!validate()) return; var d = build(); d.id = 'c-test'; var su = App.newSetup('practice'); su.arena = 'c-test'; su.roster = [{ kind: 'human', name: 'You', team: 1 }, { kind: 'bot', name: 'Bot 1', difficulty: 'easy', team: 2 }];
        App.testArena = d; var orig = Data.arenaById; Data.arenaById = function (id) { return id === 'c-test' ? App.testArena : orig(id); }; App.launch(su);
      }), h('span', { class: 'grow' }), btn('Save', function () {
        if (!validate()) return; var d = build(), list = Data.arenas(), r = S.sanitizeArena(d); if (!r.ok) { toast(r.error); return; }
        var i = list.findIndex(function (x) { return x.id === r.value.id; }); if (i >= 0) list[i] = r.value; else if (list.length >= Data.MAX.arenas) { toast('Arena limit reached.'); return; } else list.push(r.value);
        if (App.saveCheck(Data.save('arenas', list), 'the arena')) { toast('Arena saved.'); show('worlds', 'arenas'); }
      }, 'pri')));
    setTimeout(function () { paint(); validate(); }, 30); return scr;
  };

  // ------------------------------------------------------------------------------------------ bots screen
  var SLIDERS = [['reaction', 'Reaction time (ticks)', 1, 30, 1, true], ['aimErr', 'Aim error', 0, 45, 1, true], ['attackProb', 'Aggression', 0, 100, 5, false], ['blockProb', 'Blocking', 0, 100, 5, false], ['strafeProb', 'Dodging', 0, 100, 5, false], ['viewTiles', 'Sight range (tiles)', 3, 20, 1, false], ['interval', 'Think interval (ticks)', 1, 20, 1, true]];
  function profileSummary(p) { var n = Object.keys(p.overrides || {}).length; return B.DIFFICULTY_ORDER.indexOf(p.difficulty) >= 0 ? App.DIFF_LABEL[p.difficulty] + ' base' + (n ? ' · ' + n + ' tweak' + (n > 1 ? 's' : '') : '') + (p.model ? ' · trained model' : '') : ''; }
  App.screens.bots = function () {
    var list = Data.profiles(), body = h('div', { class: 'grow scroll col' });
    body.appendChild(h('div', { class: 'dim small', text: 'Built-in bots: Easy, Normal, Hard, Expert. Custom bots start from one of them and change how it behaves.' }));
    if (!list.length) body.appendChild(h('div', { class: 'panel dim', text: 'No custom bots yet.' }));
    list.forEach(function (p) {
      body.appendChild(h('div', { class: 'panel row', style: 'flex-wrap:wrap' }, h('div', { class: 'grow' }, h('b', { text: p.name }), h('div', { class: 'dim small', text: profileSummary(p) })),
        btn('Edit', function () { App.editProfile(p); }), btn('Compare', function () { compare(p); }), btn('Export', function () { exportProfile(p); }),
        btn('Copy', function () { if (list.length >= Data.MAX.profiles) { toast('Bot limit reached.'); return; } var c = JSON.parse(JSON.stringify(p)); c.id = S.newId('bot'); c.name = S.cleanName(p.name + ' 2', 24) || p.name; list.push(c); App.saveCheck(Data.save('profiles', list), 'the copy'); show('bots'); }),
        btn('Delete', function () { App.confirm('Delete "' + p.name + '"?', 'Saved worlds that use it will fall back to a Normal bot.', 'Delete', function () { Data.save('profiles', list.filter(function (x) { return x.id !== p.id; })); show('bots'); }, true); }, 'danger')));
    });
    return h('div', null, App.header('My Bots (' + list.length + '/' + Data.MAX.profiles + ')', function () { show('home'); }, h('div', { class: 'row' }, btn('Import', importProfile), btn('+ New bot', function () { if (list.length >= Data.MAX.profiles) { toast('Bot limit reached (' + Data.MAX.profiles + ').'); return; } App.editProfile(null); }, 'pri'))), body);
  };
  /** Model section of the bot editor. A model is numbers only; it is validated before it is attached and is never run as code. */
  App.modelPanel = function (p) {
    var M = root.PvpModels, box = h('div', { class: 'panel col' }, h('h3', { text: 'Trained model (optional)' }));
    if (!M) { box.appendChild(h('div', { class: 'dim small', text: 'Models are not supported on this build.' })); return box; }
    if (p.model) {
      var v = M.validate(p.model), meta = p.model.meta || {}, trained = typeof meta.baseline === 'string' && typeof meta.winRate === 'number' && typeof meta.games === 'number';
      box.appendChild(h('div', { class: 'small', text: p.model.name + ' · ' + (v.ok ? v.params + ' numbers, ' + Math.round(M.toJSON(p.model).length / 1024 * 10) / 10 + ' KB' : 'invalid') }));
      box.appendChild(h('div', { class: 'small', style: 'color:' + (trained ? 'var(--good)' : 'var(--warn)'), text: trained ? 'Trained off-device. In ' + meta.games + ' unseen test games it beat the ' + meta.baseline + ' bot ' + Math.round(meta.winRate * 100) + '% of the time.' : 'Imported model with no test results. It plays by its numbers; nothing says it is any good.' }));
      box.appendChild(h('div', { class: 'row', style: 'flex-wrap:wrap' }, btn('Remove model', function () { delete p.model; show('profile'); }, 'danger')));
    } else box.appendChild(h('div', { class: 'dim small', text: 'Without a model this bot uses the behaviour settings above. If a model is invalid it is rejected and the bot keeps those settings; it never pretends to be trained.' }));
    box.appendChild(h('div', { class: 'row', style: 'flex-wrap:wrap' }, btn(p.model ? 'Replace model' : 'Import model', function () {
      var ta = h('textarea', { placeholder: 'Paste a .model.json here' });
      App.dialog('Import a model', h('div', { class: 'col' }, h('div', { class: 'dim small', text: 'Up to ' + Math.round(M.MAX_BYTES / 1024) + ' KB of numbers. Anything else is rejected.' }), ta), [{ label: 'Cancel' }, { label: 'Import', cls: 'pri', fn: function () {
        var r = M.validateText(ta.value || ''); if (!r.ok) { toast('Model rejected: ' + r.error + '.', 4800); return; }
        p.model = r.model; toast('Model accepted.'); show('profile');
      } }]);
    })));
    return box;
  };
  App.editProfile = function (p) { App.pe = p ? JSON.parse(JSON.stringify(p)) : { id: null, name: 'My bot', difficulty: 'normal', overrides: {} }; show('profile'); };
  App.screens.profile = function () {
    var p = App.pe, base = B.DIFFICULTY[p.difficulty], nameIn = h('input', { type: 'text', maxlength: '24', value: p.name }), sl = [];
    SLIDERS.forEach(function (d) {
      var key = d[0], cur = p.overrides[key] !== undefined ? p.overrides[key] : base[key], out = h('b', { text: String(cur) });
      var inp = h('input', { type: 'range', min: String(d[2]), max: String(d[3]), step: String(d[4]), value: String(cur), 'aria-label': d[1] });
      inp.addEventListener('input', function () { var v = Number(inp.value); out.textContent = String(v); if (v === base[key]) delete p.overrides[key]; else p.overrides[key] = v; });
      sl.push(h('div', { class: 'col', style: 'gap:0' }, h('div', { class: 'row' }, h('span', { class: 'grow small', text: d[1] + (d[5] ? ' (lower = better)' : '') }), out), h('div', { class: 'range' }, inp)));
    });
    var scr = h('div', null, App.header(p.id ? 'Edit bot' : 'New bot', function () { show('bots'); }),
      h('div', { class: 'grow scroll col' }, h('div', { class: 'row' }, nameIn), h('div', { class: 'row', style: 'flex-wrap:wrap' }, h('span', { class: 'dim small', text: 'Base behaviour' }), B.DIFFICULTY_ORDER.map(function (d) { return btn(App.DIFF_LABEL[d], function () { p.name = nameIn.value; p.difficulty = d; p.overrides = {}; show('profile'); }, 'chip' + (p.difficulty === d ? ' sel' : '')); })),
        h('div', { class: 'panel col' }, h('h3', { text: 'Behaviour (changes only what you move)' }), sl), App.modelPanel ? App.modelPanel(p) : null),
      h('div', { class: 'row' }, h('span', { class: 'grow' }), btn('Save bot', function () {
        var r = S.sanitizeProfile({ id: p.id || undefined, name: nameIn.value, difficulty: p.difficulty, overrides: p.overrides, model: p.model }); if (!r.ok) { toast(r.error + '.', 3600); return; }
        var list = Data.profiles(), i = list.findIndex(function (x) { return x.id === r.value.id; }); if (i >= 0) list[i] = r.value; else list.push(r.value);
        if (App.saveCheck(Data.save('profiles', list), 'the bot')) { toast('Saved.'); show('bots'); }
      }, 'pri')));
    return scr;
  };
  function exportProfile(p) {
    var text = JSON.stringify({ pvpBot: 1, id: p.id, name: p.name, difficulty: p.difficulty, overrides: p.overrides, model: p.model });
    var ta = h('textarea', { readonly: true }); ta.value = text;
    App.dialog('Export "' + p.name + '"', h('div', { class: 'col' }, h('div', { class: 'dim small', text: 'Copy this text. Anyone can paste it into Import on their phone.' }), ta), [{ label: 'Copy', cls: 'pri', fn: function () { try { ta.select(); document.execCommand('copy'); toast('Copied.'); } catch (e) { toast('Select the text and copy it by hand.'); } } }, { label: 'Close' }]);
    setTimeout(function () { try { ta.focus(); ta.select(); } catch (e) {} }, 60);
  }
  function importProfile() {
    var ta = h('textarea', { placeholder: 'Paste a bot here' });
    App.dialog('Import a bot', h('div', { class: 'col' }, h('div', { class: 'dim small', text: 'Only bot settings (and a validated model) are accepted. Nothing is run.' }), ta), [{ label: 'Cancel' }, { label: 'Import', cls: 'pri', fn: function () {
      var raw = ta.value || '';
      if (raw.length > (root.PvpModels ? root.PvpModels.MAX_BYTES : S.MAX_JSON)) { toast('That is too large to be a bot.', 3600); return; }
      var o; try { o = JSON.parse(raw); } catch (e) { toast('That is not valid bot text.', 3600); return; }
      if (!o || o.pvpBot !== 1) { toast('That is not a PvP Arena bot.', 3600); return; }
      delete o.id; var r = S.sanitizeProfile(o); if (!r.ok) { toast('Rejected: ' + r.error + '.', 4200); return; }
      var list = Data.profiles(); if (list.length >= Data.MAX.profiles) { toast('Bot limit reached.'); return; }
      list.push(r.value); if (App.saveCheck(Data.save('profiles', list), 'the bot')) { toast('Imported "' + r.value.name + '".'); show('bots'); }
    } }]);
  }

  // ------------------------------------------------------------------------------------------ bounded comparison: profile vs each built-in level
  function compare(p) {
    var per = Math.max(2, Math.floor(Device.limits.evalMatches / 2)), arenas = ['dojo', 'crossroads', 'pits'], jobs = [], total;
    B.DIFFICULTY_ORDER.forEach(function (d) { for (var i = 0; i < per; i++) jobs.push({ d: d, i: i }); });
    total = jobs.length; var results = {}; B.DIFFICULTY_ORDER.forEach(function (d) { results[d] = { w: 0, l: 0, dr: 0 }; });
    var prog = h('div', { class: 'dim', text: 'Running 0 / ' + total + ' test matches…' }), cancelled = false, closeDlg;
    closeDlg = App.dialog('Comparing "' + p.name + '"', h('div', { class: 'col' }, prog, h('div', { class: 'dim small', text: 'Short practice matches against each built-in level, run in small pieces so the game stays responsive.' })), [{ label: 'Cancel', fn: function () { cancelled = true; } }]);
    var idx = 0;
    function runJob() {
      if (cancelled) return; if (idx >= jobs.length) { closeDlg(); report(); return; }
      var job = jobs[idx], swap = job.i % 2 === 1, arena = Data.arenaById(arenas[job.i % 3]);
      var spec = { bots: {} }, mine = { difficulty: p.difficulty, overrides: p.overrides }; spec.bots[swap ? 2 : 1] = mine; spec.bots[swap ? 1 : 2] = job.d;
      var cfg = { mode: 'duel', arena: arena.id, seed: 9000 + idx * 31, participants: [{ id: 1, name: 'A', kind: 'bot', team: 1 }, { id: 2, name: 'B', kind: 'bot', team: 2 }], rules: { timeSec: 90 } };
      var st = E.createMatch(cfg, arena); E.start(st); var dir = B.createDirector(st, spec, { intervalMult: Device.limits.intervalMult }), t0 = Date.now();
      (function slice() {
        if (cancelled) return; var until = Date.now() + 8;
        while (st.status !== 'ended' && Date.now() < until) E.step(st, st.status === 'running' ? dir.inputs(st) : null);
        if (st.status !== 'ended') { setTimeout(slice, 0); return; }
        var w = st.result.winner, mineId = swap ? 2 : 1, r = results[job.d]; if (!w) r.dr++; else if (w.id === mineId) r.w++; else r.l++;
        idx++; prog.textContent = 'Running ' + idx + ' / ' + total + ' test matches…'; setTimeout(runJob, 0);
      })();
    }
    function report() {
      var rows = B.DIFFICULTY_ORDER.map(function (d) { var r = results[d]; return h('tr', null, h('td', { text: App.DIFF_LABEL[d] }), h('td', { text: r.w + ' – ' + r.l + (r.dr ? ' (' + r.dr + ' draws)' : '') }), h('td', { text: r.w + r.l ? Math.round(100 * r.w / (r.w + r.l)) + '%' : '–' })); });
      App.dialog('"' + p.name + '" results', h('div', { class: 'col' }, h('table', null, h('tr', null, h('th', { text: 'vs' }), h('th', { text: 'W – L' }), h('th', { text: 'Win rate' })), rows),
        h('div', { class: 'dim small', text: 'Small samples (' + per + ' matches each) are noisy. These are practice matches on this phone, not rankings.' })));
    }
    setTimeout(runJob, 30);
  }
  App.compareProfile = compare;
})(typeof self !== 'undefined' ? self : this);
