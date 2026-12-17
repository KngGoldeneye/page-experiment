/* PvP Arena UI core: helpers, dialogs, and the home / set-up / worlds / history / storage screens. Text is only ever set with textContent. */
(function (root) {
  'use strict';
  var E = root.PvpEngine, B = root.PvpBots, S = root.PvpStore, Data = S.Data, Device = S.Device, Store = S.Store;
  var App = root.PvpApp = { screens: {}, cur: null, setup: null, rt: null };

  // ------------------------------------------------------------------------------------------ helpers
  function h(tag, props) {
    var e = document.createElement(tag), i, c;
    if (props) for (var k in props) {
      var v = props[k];
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'on') { for (var ev in v) e.addEventListener(ev, v[ev]); }
      else if (k === 'style') e.style.cssText = v; else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (i = 2; i < arguments.length; i++) { c = arguments[i]; if (c === null || c === undefined || c === false) continue; if (Array.isArray(c)) c.forEach(function (x) { if (x) e.appendChild(x); }); else e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return e;
  }
  function btn(label, fn, cls, props) { return h('button', Object.assign({ class: cls || '', text: label, on: { click: fn } }, props || {})); }
  var app = function () { return document.getElementById('app'); };
  var DIFF_LABEL = { easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Expert' };
  var TEAM_COLORS = ['#4da3ff', '#ff6b5e', '#4cd964', '#ffcc00'], SOLO_COLORS = ['#4da3ff', '#ff6b5e', '#4cd964', '#ffcc00', '#c779ff', '#ff8fd0', '#5ee6d6', '#ff9f0a'];
  var MODES = [
    { id: 'duel', label: '1v1', desc: 'You against one bot. First to 5.' },
    { id: 'ffa', label: 'Free-for-all', desc: 'Everyone for themselves. First to 10.' },
    { id: 'tdm', label: 'Team deathmatch', desc: 'Two teams. First team to 20.' },
    { id: 'practice', label: 'Practice', desc: 'No limits, quick respawns. Train on any bot.' },
    { id: 'botvbot', label: 'Bot vs Bot', desc: 'Pick bots and watch them fight.' },
    { id: 'spectator', label: 'Spectate', desc: 'A bot free-for-all you can follow around the arena.' },
    { id: 'custom', label: 'Custom', desc: 'Set the rules yourself.' }
  ];
  var MODE_BY = {}; MODES.forEach(function (m) { MODE_BY[m.id] = m; });
  App.h = h; App.btn = btn; App.MODES = MODES; App.DIFF_LABEL = DIFF_LABEL; App.TEAM_COLORS = TEAM_COLORS; App.SOLO_COLORS = SOLO_COLORS;

  var toastTimer = 0;
  function toast(msg, ms) { var t = document.getElementById('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.style.display = 'none'; }, ms || 2600); }
  App.toast = toast;

  /** Modal dialog. buttons: [{label, cls, fn}]. content: Node or string. Returns a close() function. */
  function dialog(title, content, buttons) {
    var ov = h('div', { class: 'overlay on', style: 'z-index:30' });
    var card = h('div', { class: 'card' }, h('h2', { text: title }), typeof content === 'string' ? h('p', { class: 'dim', style: 'margin:1.4vmin 0', text: content }) : content,
      h('div', { class: 'row', style: 'margin-top:1.6vmin;justify-content:flex-end;flex-wrap:wrap' }, (buttons || [{ label: 'OK', cls: 'pri' }]).map(function (b) { return btn(b.label, function () { close(); if (b.fn) b.fn(); }, b.cls); })));
    ov.appendChild(card); document.body.appendChild(ov);
    function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
    return close;
  }
  App.dialog = dialog;
  function confirmBox(title, msg, okLabel, fn, danger) { dialog(title, msg, [{ label: 'Cancel' }, { label: okLabel, cls: danger ? 'danger' : 'pri', fn: fn }]); }
  function promptBox(title, initial, max, fn) {
    var input = h('input', { type: 'text', maxlength: String(max || 24), value: initial || '' });
    dialog(title, input, [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', fn: function () { var n = S.cleanName(input.value, max || 24); if (!n) toast('Please enter 1 to ' + (max || 24) + ' characters.'); else fn(n); } }]);
    setTimeout(function () { try { input.focus(); input.select(); } catch (e) {} }, 50);
  }
  App.confirm = confirmBox; App.prompt = promptBox;

  function show(name, arg) {
    var host = app(); host.innerHTML = '';
    document.body.classList.toggle('playing', name === 'match');
    var scr = App.screens[name](arg); scr.classList.add('screen', 'on'); host.appendChild(scr); App.cur = name; return scr;
  }
  App.show = show;
  function saveCheck(res, what) { if (!res.ok) { toast('Could not save ' + (what || 'that') + ': ' + res.error + '. Your previous data is unchanged.', 4200); return false; } if (res.volatile) toast('Saved for this session only: storage is unavailable.', 3600); return true; }
  App.saveCheck = saveCheck;
  function header(title, back, extra) { return h('div', { class: 'row' }, back ? btn('‹ Back', back, '', { 'aria-label': 'Back' }) : null, h('h2', { class: 'grow', text: title }), extra || null); }
  App.header = header;
  function tierTag() { return h('span', { class: 'tag ' + Device.tier, text: (Device.tier === 'low' ? 'Low-resource mode' : Device.tier === 'mid' ? 'Balanced' : 'Full quality') }); }

  // ------------------------------------------------------------------------------------------ set-up model
  function defaultRoster(mode) {
    var you = { kind: 'human', name: 'You', team: 1 };
    function bot(n, d, t) { return { kind: 'bot', name: 'Bot ' + n, difficulty: d || 'normal', team: t || 2 }; }
    switch (mode) {
      case 'duel': return [you, bot(1)];
      case 'ffa': return [you, bot(1), bot(2, 'normal', 3)];
      case 'tdm': return [you, bot(1, 'normal', 1), bot(2, 'normal', 2), bot(3, 'normal', 2)];
      case 'practice': return [you, bot(1, 'easy')];
      case 'botvbot': return [bot(1, 'normal', 1), bot(2, 'normal', 2)];
      case 'spectator': return [bot(1, 'normal', 1), bot(2, 'hard', 2), bot(3, 'easy', 3)];
      default: return [you, bot(1), bot(2, 'normal', 3)];
    }
  }
  function newSetup(mode) { return { mode: mode, arena: 'dojo', roster: defaultRoster(mode), rules: {}, teams: mode === 'tdm', worldId: null }; }
  App.newSetup = newSetup;
  function limitsOf(mode) { var m = E.MODES[mode], cap = Device.limits.maxParticipants; return { min: m.minP, max: Math.min(m.maxP, App.setup && App.setup.override ? 8 : Math.max(cap, m.minP)) }; }
  function normalizeRoster(su) {
    var mode = su.mode, m = E.MODES[mode], r = su.roster;
    var allBots = m.allBots; r = r.filter(function (p, i) { return allBots ? p.kind === 'bot' : true; });
    if (!allBots && !r.some(function (p) { return p.kind === 'human'; })) r.unshift({ kind: 'human', name: 'You', team: 1 });
    if (!allBots) { var seen = false; r = r.filter(function (p) { if (p.kind !== 'human') return true; if (seen) return false; seen = true; return true; }); }
    while (r.length < m.minP) r.push({ kind: 'bot', name: 'Bot ' + r.length, difficulty: 'normal', team: (r.length % 2) + 1 });
    var hardMax = Math.min(m.maxP, 8); while (r.length > hardMax) r.pop();
    su.roster = r; return su;
  }
  function modeUsesTeams(su) { return su.mode === 'tdm' || !!su.teams; }

  function buildConfig(su) {
    var profiles = Data.profiles(), pmap = {}; profiles.forEach(function (p) { pmap[p.id] = p; });
    var parts = su.roster.map(function (p, i) {
      var o = { id: i + 1, name: p.name, kind: p.kind, team: modeUsesTeams(su) ? p.team : (i % 4) + 1 };
      if (p.kind === 'bot') o.difficulty = p.difficulty;
      return o;
    });
    var cfg = { mode: su.mode, arena: su.arena, seed: (Math.floor(Math.random() * 2147483647) ^ Date.now()) | 0, participants: parts };
    var rules = Object.assign({}, su.rules);
    if (su.mode !== 'tdm' && su.teams) rules.teams = true;
    if (su.mode === 'practice') { rules.fragLimit = 0; rules.timeSec = 0; rules.respawnSec = 1; }
    if (Object.keys(rules).length) cfg.rules = rules;
    var spec = { bots: {} };
    su.roster.forEach(function (p, i) {
      if (p.kind !== 'bot') return;
      var prof = p.profile && pmap[p.profile];
      if (p.dummy) spec.bots[i + 1] = { difficulty: 'easy', overrides: { attackProb: 0, blockProb: 0, strafeProb: 0, interval: 20, reaction: 30 } };
      else if (prof) { spec.bots[i + 1] = { difficulty: prof.difficulty, overrides: prof.overrides }; if (prof.model) spec.bots[i + 1].model = prof.model; }
      else spec.bots[i + 1] = p.difficulty;
    });
    return { cfg: cfg, spec: spec };
  }
  App.buildConfig = buildConfig;

  /** Validates, applies the device limit rules, then starts the match. */
  function launch(su) {
    normalizeRoster(su);
    var arenaDef = Data.arenaById(su.arena); if (!arenaDef) { toast('That arena is not available any more. Pick another.'); return; }
    var built = buildConfig(su), v = E.validateConfig(built.cfg, function (id) { return id === arenaDef.id; });
    if (!v.ok) { toast(v.errors[0] + '.', 3600); return; }
    var n = su.roster.length, cap = Device.limits.maxParticipants;
    if (n > cap && !su.override) {
      var cut = su.roster.slice(0, Math.max(E.MODES[su.mode].minP, cap));
      dialog('This phone may struggle', 'This match has ' + n + ' players but your phone is set up for ' + cap + ' (' + Device.reasons.join(', ') + '). More bots can make the game lag. A lighter match with ' + cut.length + ' players is recommended.', [
        { label: 'Play with ' + cut.length, cls: 'pri', fn: function () { su.roster = cut; launch(su); } },
        { label: 'Play with all ' + n, fn: function () { su.override = true; launch(su); } },
        { label: 'Cancel' }]);
      return;
    }
    Store.write('lastSetup', { mode: su.mode, arena: su.arena, roster: su.roster, rules: su.rules, teams: su.teams });
    App.startMatch(built.cfg, arenaDef, built.spec, su);
  }
  App.launch = launch;

  // ------------------------------------------------------------------------------------------ home
  App.screens.home = function () {
    var last = Store.read('lastSetup', null), lastOk = S.sanitizeRoster(last && last.roster) && S.MODE_LIST.indexOf(last && last.mode) >= 0 && Data.arenaById(last && last.arena);
    function go(mode) { App.setup = newSetup(mode); show('setup'); }
    return h('div', null,
      h('div', { class: 'row' }, h('h1', { class: 'grow', text: 'PvP Arena' }), tierTag(), btn('⚙ Storage', function () { show('settings'); }, '', { 'aria-label': 'Storage and settings' })),
      h('div', { class: 'grid g4 grow scroll', style: 'align-content:start;margin-top:1vmin' },
        h('button', { class: 'big pri', on: { click: function () { var su = newSetup('duel'); su.roster[1].difficulty = 'normal'; launch(su); } } }, h('b', { text: 'Quick Match' }), h('small', { text: '1v1 vs a Normal bot' })),
        h('button', { class: 'big', on: { click: function () { go('ffa'); } } }, h('b', { text: 'Create Match' }), h('small', { text: 'Arena, mode, bots, rules' })),
        h('button', { class: 'big', on: { click: function () { go('botvbot'); } } }, h('b', { text: 'Watch Bots' }), h('small', { text: 'Bot vs Bot with spectator view' })),
        h('button', { class: 'big', on: { click: function () { go('practice'); } } }, h('b', { text: 'Practice' }), h('small', { text: 'No limits, pick your opponent' })),
        h('button', { class: 'big', on: { click: function () { show('worlds'); } } }, h('b', { text: 'Worlds & Arenas' }), h('small', { text: 'Saved set-ups, build arenas' })),
        h('button', { class: 'big', on: { click: function () { show('bots'); } } }, h('b', { text: 'My Bots' }), h('small', { text: 'Custom bots, models, compare' })),
        h('button', { class: 'big', on: { click: function () { show('history'); } } }, h('b', { text: 'History' }), h('small', { text: Data.history().length + ' recent matches' })),
        h('button', { class: 'big', disabled: !lastOk, on: { click: function () { if (!lastOk) return; App.setup = { mode: last.mode, arena: last.arena, roster: S.sanitizeRoster(last.roster), rules: S.sanitizeRules(last.rules), teams: !!last.teams }; show('setup'); } } }, h('b', { text: 'Last Set-up' }), h('small', { text: lastOk ? MODE_BY[last.mode].label : 'Nothing yet' }))),
      h('div', { class: 'dim small', text: 'Playing on ' + Device.reasons.join(', ') + ': up to ' + Device.limits.maxParticipants + ' players for smooth play.' }));
  };

  // ------------------------------------------------------------------------------------------ set-up screen
  function previewCanvas(def, size) {
    var a = E.parseArena(def), cv = document.createElement('canvas'), s = Math.max(2, Math.floor(size / Math.max(a.w, a.h)));
    cv.width = a.w * s; cv.height = a.h * s; var g = cv.getContext('2d');
    g.fillStyle = '#1b2340'; g.fillRect(0, 0, cv.width, cv.height);
    for (var y = 0; y < a.h; y++) for (var x = 0; x < a.w; x++) { var t = a.tiles[y * a.w + x]; if (t === 1) { g.fillStyle = '#5c6590'; g.fillRect(x * s, y * s, s, s); } else if (t === 2) { g.fillStyle = '#a8321f'; g.fillRect(x * s, y * s, s, s); } }
    a.spawns.forEach(function (p) { g.fillStyle = p.team ? TEAM_COLORS[p.team - 1] : '#ffffff'; g.fillRect(p.tx * s, p.ty * s, s, s); });
    cv.style.cssText = 'max-width:100%;border-radius:6px'; return cv;
  }
  App.previewCanvas = previewCanvas;

  function botChoices() {
    var list = B.DIFFICULTY_ORDER.map(function (d) { return { label: DIFF_LABEL[d], difficulty: d }; });
    Data.profiles().forEach(function (p) { list.push({ label: p.name + (p.model ? ' (trained)' : ''), difficulty: p.difficulty, profile: p.id }); });
    return list;
  }
  App.screens.setup = function () {
    var su = App.setup || (App.setup = newSetup('duel')); normalizeRoster(su);
    var m = E.MODES[su.mode], lim = limitsOf(su.mode), arenas = Data.allArenas();
    if (!Data.arenaById(su.arena)) su.arena = 'dojo';
    var teamsOn = modeUsesTeams(su), botsOnly = m.allBots;
    function rerender() { var old = document.querySelector('.setupScroll'), y = old ? old.scrollTop : 0; show('setup'); var sc = document.querySelector('.setupScroll'); if (sc) sc.scrollTop = y; }
    var modeRow = h('div', { class: 'row', style: 'flex-wrap:wrap' }, MODES.map(function (md) {
      return btn(md.label, function () { var keepArena = su.arena; App.setup = newSetup(md.id); App.setup.arena = keepArena; rerender(); }, 'chip' + (md.id === su.mode ? ' sel' : ''));
    }));
    var arenaCol = h('div', { class: 'col' }, h('h3', { text: 'Arena' }), h('div', { class: 'row', style: 'flex-wrap:wrap' }, arenas.map(function (a) {
      return h('button', { class: 'chip' + (a.id === su.arena ? ' sel' : ''), style: 'border-radius:1.4vmin;padding:1vmin;display:flex;flex-direction:column;align-items:center;gap:.6vmin', on: { click: function () { su.arena = a.id; rerender(); } } }, previewCanvas(a, 70), h('span', { class: 'small', text: a.name }));
    })));
    function cycle(p) {
      var list = botChoices(), idx = 0, i;
      for (i = 0; i < list.length; i++) if ((p.profile && list[i].profile === p.profile) || (!p.profile && !list[i].profile && list[i].difficulty === p.difficulty)) { idx = i; break; }
      var nx = list[(idx + 1) % list.length]; p.difficulty = nx.difficulty; if (nx.profile) p.profile = nx.profile; else delete p.profile; p.dummy = false; rerender();
    }
    function botLabel(p) { if (p.dummy) return 'Target dummy'; var prof = p.profile && Data.profiles().filter(function (x) { return x.id === p.profile; })[0]; return prof ? prof.name : DIFF_LABEL[p.difficulty]; }
    var rosterEls = su.roster.map(function (p, i) {
      var col = teamsOn ? TEAM_COLORS[(p.team || 1) - 1] : SOLO_COLORS[i % 8];
      var row = h('div', { class: 'roster' },
        h('button', { style: 'width:48px;min-width:48px;height:48px;padding:0;border:0;background:radial-gradient(circle,' + col + ' 0,' + col + ' 38%,#fff8 40%,#fff8 46%,transparent 48%)' + (teamsOn ? '' : ';pointer-events:none'), 'aria-label': teamsOn ? 'Switch team' : 'Player colour', on: { click: function () { p.team = (p.team % 2) + 1; rerender(); } } }),
        h('span', { class: 'grow', text: p.kind === 'human' ? 'You' : p.name }));
      if (p.kind === 'bot') {
        row.appendChild(btn(botLabel(p) + ' ▾', function () { cycle(p); }, '', { 'aria-label': 'Change bot' }));
        if (su.roster.length > lim.min) row.appendChild(btn('✕', function () { su.roster.splice(i, 1); su.roster.forEach(function (q, k) { if (q.kind === 'bot' && /^Bot \d+$/.test(q.name)) q.name = 'Bot ' + (k + (botsOnly ? 1 : 0)); }); rerender(); }, '', { 'aria-label': 'Remove bot' }));
      }
      return row;
    });
    var addBtn = btn('+ Add bot', function () {
      var cap = limitsOf(su.mode).max;
      if (su.roster.length >= E.MODES[su.mode].maxP) { toast('This mode allows up to ' + E.MODES[su.mode].maxP + ' players.'); return; }
      if (su.roster.length >= cap) {
        dialog('Phone limit reached', 'Your phone (' + Device.reasons.join(', ') + ') is set up for ' + cap + ' players so the game stays smooth. You can allow more, but bots may lag.', [{ label: 'Keep ' + cap, cls: 'pri' }, { label: 'Allow more', fn: function () { su.override = true; su.roster.push({ kind: 'bot', name: 'Bot ' + su.roster.length, difficulty: 'normal', team: (su.roster.length % 2) + 1 }); rerender(); } }]);
        return;
      }
      su.roster.push({ kind: 'bot', name: 'Bot ' + (su.roster.length + (botsOnly ? 1 : 0) - (botsOnly ? 0 : 0)), difficulty: 'normal', team: (su.roster.length % 2) + 1 }); rerender();
    });
    var rulesEls = [];
    function stepper(label, key, def, lo, hi, stepBy, fmt) {
      var cur = su.rules[key] !== undefined ? su.rules[key] : def;
      return h('div', { class: 'row' }, h('span', { class: 'grow', text: label }), h('div', { class: 'step' },
        btn('−', function () { su.rules[key] = Math.max(lo, cur - stepBy); rerender(); }, '', { 'aria-label': 'Less ' + label }), h('b', { text: fmt ? fmt(cur) : String(cur) }),
        btn('+', function () { su.rules[key] = Math.min(hi, cur + stepBy); rerender(); }, '', { 'aria-label': 'More ' + label })));
    }
    if (su.mode === 'custom' || su.mode === 'ffa' || su.mode === 'duel' || su.mode === 'tdm' || su.mode === 'botvbot' || su.mode === 'spectator') {
      rulesEls.push(stepper('Score to win', 'fragLimit', m.fragLimit, 0, 50, su.mode === 'custom' ? 1 : 5, function (v) { return v ? String(v) : 'off'; }));
      rulesEls.push(stepper('Time limit', 'timeSec', m.timeSec, 0, 900, 30, function (v) { return v ? Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0') : 'off'; }));
      rulesEls.push(stepper('Respawn delay', 'respawnSec', m.respawnSec, 0, 10, 1, function (v) { return v + ' s'; }));
    }
    if (su.mode === 'custom') {
      rulesEls.push(stepper('Lives (0 = unlimited)', 'lives', 0, 0, 10, 1));
      var ff = su.rules.friendlyFire === true;
      rulesEls.push(h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Friendly fire' }), btn(ff ? 'On' : 'Off', function () { su.rules.friendlyFire = !ff; rerender(); }, 'chip' + (ff ? ' sel' : ''))));
    }
    if (su.mode === 'custom' || su.mode === 'botvbot') {
      rulesEls.push(h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Teams' }), btn(su.teams ? 'On' : 'Off', function () { su.teams = !su.teams; if (su.teams && new Set(su.roster.map(function (p) { return p.team; })).size < 2) su.roster.forEach(function (p, i) { p.team = (i % 2) + 1; }); rerender(); }, 'chip' + (su.teams ? ' sel' : ''))));
    }
    if (su.mode === 'practice') {
      var dummy = su.roster.some(function (p) { return p.dummy; });
      rulesEls.push(h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Target dummy (bots do not fight back)' }), btn(dummy ? 'On' : 'Off', function () { su.roster.forEach(function (p) { if (p.kind === 'bot') p.dummy = !dummy; }); rerender(); }, 'chip' + (dummy ? ' sel' : ''))));
    }
    var warn = su.roster.length > Device.limits.maxParticipants && !su.override;
    return h('div', null,
      header('Set up a match', function () { show('home'); }, tierTag()),
      h('div', { class: 'grow scroll setupScroll col' }, modeRow, h('div', { class: 'dim small', text: MODE_BY[su.mode].desc }),
        h('div', { class: 'grid g2', style: 'align-items:start' }, arenaCol,
          h('div', { class: 'col' }, h('h3', { text: (botsOnly ? 'Bots' : 'Players') + ' (' + su.roster.length + '/' + lim.max + ')' }), rosterEls, addBtn, warn ? h('div', { class: 'small', style: 'color:var(--warn)', text: 'More than ' + Device.limits.maxParticipants + ' players may lag on this phone.' }) : null)),
        rulesEls.length ? h('div', { class: 'panel col' }, h('h3', { text: 'Rules' }), rulesEls) : null),
      h('div', { class: 'row' },
        btn('Save as world', function () { promptBox('Name this world', su.worldName || ('World ' + (Data.worlds().length + 1)), 32, function (n) { saveWorld(su, n); }); }),
        h('span', { class: 'grow' }), btn(botsOnly ? '▶ Watch' : '▶ Start', function () { launch(su); }, 'pri', { style: 'min-width:30vmin' })));
  };

  function saveWorld(su, name) {
    var ws = Data.worlds();
    if (ws.length >= Data.MAX.worlds) { toast('You can keep up to ' + Data.MAX.worlds + ' worlds. Delete one first.', 3600); return; }
    var r = S.sanitizeWorld({ name: name, mode: su.mode, arena: su.arena, roster: su.roster, rules: Object.assign({}, su.rules, su.teams && su.mode !== 'tdm' ? {} : {}), created: Date.now(), played: 0 });
    if (!r.ok) { toast('Cannot save: ' + r.error); return; }
    r.value.teams = !!su.teams;
    ws.push(r.value); if (saveCheck(Data.save('worlds', ws), 'the world')) toast('Saved "' + name + '".');
  }

  // ------------------------------------------------------------------------------------------ worlds & arenas
  App.screens.worlds = function (tab) {
    tab = tab || 'worlds';
    var body = h('div', { class: 'grow scroll col' });
    var tabs = h('div', { class: 'row' }, btn('Worlds', function () { show('worlds', 'worlds'); }, 'chip' + (tab === 'worlds' ? ' sel' : '')), btn('Arenas', function () { show('worlds', 'arenas'); }, 'chip' + (tab === 'arenas' ? ' sel' : '')));
    if (tab === 'worlds') {
      var ws = Data.worlds();
      body.appendChild(h('div', { class: 'dim small', text: 'A world is a saved match set-up: arena, mode, bots and rules. Deleting one never touches your Minecraft worlds.' }));
      if (!ws.length) body.appendChild(h('div', { class: 'panel dim', text: 'No saved worlds yet. Set up a match and tap "Save as world".' }));
      ws.forEach(function (w) {
        var a = Data.arenaById(w.arena), missing = !a;
        body.appendChild(h('div', { class: 'panel row' }, h('div', { class: 'grow' }, h('b', { text: w.name }), h('div', { class: 'dim small', text: MODE_BY[w.mode].label + ' · ' + (a ? a.name : 'missing arena') + ' · ' + w.roster.length + ' players' })),
          btn('Play', function () { if (missing) { toast('This world needs an arena that was deleted.'); return; } App.setup = { mode: w.mode, arena: w.arena, roster: w.roster.map(function (p) { return Object.assign({}, p); }), rules: Object.assign({}, w.rules), teams: !!w.teams, worldId: w.id }; show('setup'); }, 'pri'),
          btn('Rename', function () { promptBox('Rename world', w.name, 32, function (n) { w.name = n; saveCheck(Data.save('worlds', ws), 'the new name'); show('worlds', 'worlds'); }); }),
          btn('Copy', function () { if (ws.length >= Data.MAX.worlds) { toast('World limit reached.'); return; } var c = JSON.parse(JSON.stringify(w)); c.id = S.newId('world'); c.name = S.cleanName(w.name + ' copy', 32) || w.name; ws.push(c); saveCheck(Data.save('worlds', ws), 'the copy'); show('worlds', 'worlds'); }),
          btn('Delete', function () { confirmBox('Delete "' + w.name + '"?', 'This removes the saved set-up only. Arenas and bots stay.', 'Delete', function () { Data.save('worlds', ws.filter(function (x) { return x.id !== w.id; })); show('worlds', 'worlds'); }, true); }, 'danger')));
      });
    } else {
      var custom = Data.arenas();
      body.appendChild(h('div', { class: 'row' }, h('h3', { class: 'grow', text: 'Built-in arenas' })));
      E_each(root.PvpArenas.list, function (a) {
        body.appendChild(h('div', { class: 'panel row' }, previewCanvas(a, 60), h('div', { class: 'grow' }, h('b', { text: a.name }), h('div', { class: 'dim small', text: a.w + ' x ' + a.h + ' · ' + E.parseArena(a).spawns.length + ' spawns' })),
          btn('Copy to edit', function () { if (custom.length >= Data.MAX.arenas) { toast('Arena limit reached (' + Data.MAX.arenas + ').'); return; } App.editArena({ name: a.name + ' copy', w: a.w, h: a.h, rows: a.rows.slice() }); })));
      });
      body.appendChild(h('div', { class: 'row' }, h('h3', { class: 'grow', text: 'My arenas (' + custom.length + '/' + Data.MAX.arenas + ')' }), btn('+ New arena', function () { if (custom.length >= Data.MAX.arenas) { toast('Arena limit reached (' + Data.MAX.arenas + ').'); return; } App.editArena(null); }, 'pri')));
      if (!custom.length) body.appendChild(h('div', { class: 'panel dim', text: 'Build your own arena: paint walls, hazards and spawn points.' }));
      custom.forEach(function (a) {
        body.appendChild(h('div', { class: 'panel row' }, previewCanvas(a, 60), h('div', { class: 'grow' }, h('b', { text: a.name }), h('div', { class: 'dim small', text: a.w + ' x ' + a.h })),
          btn('Edit', function () { App.editArena(a); }),
          btn('Delete', function () { confirmBox('Delete arena "' + a.name + '"?', 'Worlds that use it will need another arena.', 'Delete', function () { Data.save('arenas', custom.filter(function (x) { return x.id !== a.id; })); show('worlds', 'arenas'); }, true); }, 'danger')));
      });
    }
    return h('div', null, header('Worlds & Arenas', function () { show('home'); }), tabs, body);
  };
  function E_each(a, f) { for (var i = 0; i < a.length; i++) f(a[i], i); }

  // ------------------------------------------------------------------------------------------ history
  App.screens.history = function () {
    var hist = Data.history(), body = h('div', { class: 'grow scroll col' });
    if (!hist.length) body.appendChild(h('div', { class: 'panel dim', text: 'No matches yet. Finished matches show up here.' }));
    hist.forEach(function (r) {
      var when = ''; try { when = new Date(r.at).toLocaleString(); } catch (e) {}
      body.appendChild(h('div', { class: 'panel' }, h('div', { class: 'row' }, h('b', { class: 'grow', text: (MODE_BY[r.mode] ? MODE_BY[r.mode].label : r.mode) + ' · ' + String(r.arena || '') }), h('span', { class: 'dim small', text: when })),
        h('div', { class: 'small', text: (r.winnerName ? 'Winner: ' + r.winnerName : 'Draw') + ' · ' + (r.reason || '') + ' · ' + Math.round((r.ticks || 0) / 20) + ' s' }),
        h('div', { class: 'dim small', text: (r.scores || []).slice(0, 4).map(function (s) { return s.name + ' ' + s.kills + '/' + s.deaths; }).join('   ') })));
    });
    return h('div', null, header('History', function () { show('home'); }, hist.length ? btn('Clear', function () { confirmBox('Clear history?', 'Removes the list of finished matches.', 'Clear', function () { Store.remove('history'); show('history'); }, true); }, 'danger') : null), body);
  };

  // ------------------------------------------------------------------------------------------ storage and settings
  function fmtBytes(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB'; }
  App.screens.settings = function () {
    var u = Store.usage(), set = Data.settings(), body = h('div', { class: 'grow scroll col' });
    var groups = { 'Worlds': ['worlds'], 'Arenas': ['arenas'], 'Bots & models': ['profiles'], 'Match history': ['history'], 'Settings & last set-up': ['settings', 'lastSetup'] };
    var rows = Object.keys(groups).map(function (g) { var n = 0; groups[g].forEach(function (k) { n += (u.keys[k] || 0) + (u.keys[k + '.bak'] || 0); }); return h('tr', null, h('td', { text: g }), h('td', { text: fmtBytes(n) })); });
    var quota = h('div', { class: 'dim small', text: 'Browser storage quota: checking…' });
    try { if (root.navigator.storage && root.navigator.storage.estimate) root.navigator.storage.estimate().then(function (e) { quota.textContent = 'Browser storage for this game: ' + fmtBytes(e.usage || 0) + ' used of about ' + fmtBytes(e.quota || 0) + '.'; }, function () { quota.textContent = 'Storage quota is not reported on this phone.'; }); else quota.textContent = 'Storage quota is not reported on this phone, so free space cannot be measured here.'; } catch (e) { quota.textContent = 'Storage quota is not reported on this phone.'; }
    var mode = set.lowMode || 'auto';
    body.appendChild(h('div', { class: 'panel col' }, h('h3', { text: 'Performance' }),
      h('div', { class: 'row' }, tierTag(), h('span', { class: 'dim small grow', text: Device.reasons.join(', ') })),
      h('div', { class: 'small', text: 'Up to ' + Device.limits.maxParticipants + ' players, bots think every ' + Math.round(100 * Device.limits.intervalMult) + '% of their normal interval, ' + Device.limits.fpsCap + ' fps drawing.' }),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, ['auto', 'on', 'off'].map(function (m) { return btn(m === 'auto' ? 'Auto' : m === 'on' ? 'Low-resource ON' : 'Low-resource OFF', function () { set.lowMode = m; saveCheck(Data.saveSettings(set), 'the setting'); App.applyDeviceMode(); show('settings'); }, 'chip' + (m === mode ? ' sel' : '')); }))));
    body.appendChild(h('div', { class: 'panel col' }, h('h3', { text: 'What PvP Arena stores' }), h('table', null, rows, h('tr', null, h('td', { text: 'Total' }), h('td', { text: fmtBytes(u.total) }))), quota,
      h('div', { class: 'dim small', text: 'Everything is kept in this game\'s own private storage. Your Minecraft worlds are stored elsewhere and cannot be changed or deleted from this screen.' })));
    body.appendChild(h('div', { class: 'panel col' }, h('h3', { text: 'Clean up' }),
      h('div', { class: 'row', style: 'flex-wrap:wrap' },
        btn('Clear match history', function () { confirmBox('Clear history?', 'Removes finished-match records only.', 'Clear', function () { Store.remove('history'); toast('History cleared.'); show('settings'); }, true); }, 'danger'),
        btn('Delete all PvP data', function () { confirmBox('Delete all PvP Arena data?', 'This removes your saved worlds, custom arenas, custom bots, history and settings from PvP Arena only. Other games and your Minecraft worlds are not touched.', 'Delete all', function () { var n = Store.clearAll(); toast('Removed ' + n + ' items.'); App.applyDeviceMode(); show('settings'); }, true); }, 'danger'))));
    return h('div', null, header('Storage & performance', function () { show('home'); }), body);
  };
  App.applyDeviceMode = function () {
    var mode = Data.settings().lowMode || 'auto'; Device.detect();
    if (mode === 'on') { Device.tier = 'low'; Device.limits = Device.limitsFor('low'); Device.reasons = ['low-resource mode is on']; }
    else if (mode === 'off' && Device.tier === 'low') { Device.tier = 'mid'; Device.limits = Device.limitsFor('mid'); Device.reasons = ['low-resource mode is off']; }
  };
})(typeof self !== 'undefined' ? self : this);
