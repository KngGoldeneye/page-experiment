/* PvP Arena match runtime: fixed-step loop, input, camera, renderer, HUD, spectator controls, pause and results. */
(function (root) {
  'use strict';
  var E = root.PvpEngine, B = root.PvpBots, S = root.PvpStore, Data = S.Data, Device = S.Device, App = root.PvpApp, h = App.h, btn = App.btn;
  var TICK_MS = 1000 / E.TICK_HZ, U = E.U;
  var TEAM_NAMES = ['Blue', 'Red', 'Green', 'Yellow'];

  // ------------------------------------------------------------------------------------------ input (touch stick + buttons, keyboard for desktop)
  var input = { sx: 0, sy: 0, atk: false, blk: false, aim: 0, keys: {}, stickId: null, ox: 0, oy: 0 };
  function humanInput(rt, me) {
    var sx = input.sx, sy = input.sy, k = input.keys;
    if (k.ArrowLeft || k.a) sx = -1; if (k.ArrowRight || k.d) sx = 1; if (k.ArrowUp || k.w) sy = -1; if (k.ArrowDown || k.s) sy = 1;
    var mag = Math.sqrt(sx * sx + sy * sy), mx = 0, my = 0;
    if (mag > 0.3) { var nx = sx / mag, ny = sy / mag; mx = nx > 0.38 ? 1 : nx < -0.38 ? -1 : 0; my = ny > 0.38 ? 1 : ny < -0.38 ? -1 : 0; input.aim = E.angleTo(Math.round(sx * 1000), Math.round(sy * 1000)); }
    var atk = input.atk || !!(k.j || k[' ']), blk = input.blk || !!(k.k || k.Shift), aim = input.aim;
    if (atk && me) {                                          // aim assist: snap to the nearest enemy in reach
      var st = rt.st, best = null, bd = 1e18, reach = st.rules.meleeRange * 1.3;
      for (var i = 0; i < st.entities.length; i++) {
        var o = st.entities[i]; if (o === me || !o.alive || (st.rules.teams && o.team === me.team && !st.rules.friendlyFire)) continue;
        var dx = o.x - me.x, dy = o.y - me.y, d2 = dx * dx + dy * dy;
        if (d2 < reach * reach && d2 < bd && E.lineOfSight(st.arena, me.x, me.y, o.x, o.y)) { bd = d2; best = o; }
      }
      if (best) { aim = E.angleTo(best.x - me.x, best.y - me.y); input.aim = aim; }
    }
    return { mx: mx, my: my, aim: aim, attack: atk, block: blk };
  }

  function bindInput(rt) {
    var stickEl = document.getElementById('stick'), ring = document.getElementById('ring'), knob = document.getElementById('knob'), R = 0;
    if (!stickEl) return function () {};
    function pos(ev) { var r = stickEl.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; }
    function down(ev) {
      if (input.stickId !== null) return; input.stickId = ev.pointerId; try { stickEl.setPointerCapture(ev.pointerId); } catch (e) {}
      var p = pos(ev); input.ox = p.x; input.oy = p.y; R = ring.offsetWidth / 2 || 40;
      ring.style.display = knob.style.display = 'block'; ring.style.left = (p.x - R) + 'px'; ring.style.top = (p.y - R) + 'px'; knob.style.left = (p.x - knob.offsetWidth / 2) + 'px'; knob.style.top = (p.y - knob.offsetHeight / 2) + 'px';
      ev.preventDefault();
    }
    function move(ev) {
      if (ev.pointerId !== input.stickId) return; var p = pos(ev), dx = p.x - input.ox, dy = p.y - input.oy, d = Math.sqrt(dx * dx + dy * dy) || 1, c = Math.min(d, R);
      input.sx = (dx / d) * (c / R); input.sy = (dy / d) * (c / R);
      knob.style.left = (input.ox + (dx / d) * c - knob.offsetWidth / 2) + 'px'; knob.style.top = (input.oy + (dy / d) * c - knob.offsetHeight / 2) + 'px'; ev.preventDefault();
    }
    function up(ev) { if (ev.pointerId !== input.stickId) return; input.stickId = null; input.sx = input.sy = 0; ring.style.display = knob.style.display = 'none'; }
    stickEl.addEventListener('pointerdown', down); stickEl.addEventListener('pointermove', move); stickEl.addEventListener('pointerup', up); stickEl.addEventListener('pointercancel', up);
    function hold(id, key) {
      var el = document.getElementById(id); if (!el) return;
      el.addEventListener('pointerdown', function (ev) { input[key] = true; try { el.setPointerCapture(ev.pointerId); } catch (e) {} ev.preventDefault(); });
      var off = function () { input[key] = false; }; el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
    }
    hold('atk', 'atk'); hold('blk', 'blk');
    function kd(ev) { input.keys[ev.key.length === 1 ? ev.key.toLowerCase() : ev.key] = true; if (ev.key === 'Escape') togglePause(rt); }
    function ku(ev) { input.keys[ev.key.length === 1 ? ev.key.toLowerCase() : ev.key] = false; }
    document.addEventListener('keydown', kd); document.addEventListener('keyup', ku);
    return function () { document.removeEventListener('keydown', kd); document.removeEventListener('keyup', ku); input.sx = input.sy = 0; input.atk = input.blk = false; input.stickId = null; input.keys = {}; };
  }

  // ------------------------------------------------------------------------------------------ the match screen
  App.screens.match = function (rt) {
    var human = rt.humanId !== 0;
    var el = h('div', { id: 'match' },
      h('canvas', { id: 'cv' }),
      h('div', { id: 'hud' },
        human ? h('div', { id: 'stick' }) : null, human ? h('div', { id: 'ring' }) : null, human ? h('div', { id: 'knob' }) : null,
        human ? h('div', { id: 'hp' }, h('div', { id: 'hpf' })) : null,
        h('div', { id: 'top' }, h('b', { id: 'score', text: '' }), h('span', { class: 'dim', id: 'clock', text: '' })),
        h('button', { id: 'pauseBtn', text: 'II', 'aria-label': 'Pause', on: { click: function () { togglePause(rt); } } }),
        h('div', { id: 'feed' }),
        human ? h('div', { id: 'blk', class: 'act', text: 'BLOCK' }) : null, human ? h('div', { id: 'atk', class: 'act', text: 'ATTACK' }) : null,
        human ? null : h('div', { id: 'watch' },
          btn('◀', function () { cycleCam(rt, -1); }, '', { 'aria-label': 'Previous bot' }), h('span', { id: 'camlabel', style: 'min-width:16vmin;text-align:center', text: 'Overview' }), btn('▶', function () { cycleCam(rt, 1); }, '', { 'aria-label': 'Next bot' }),
          btn('Overview', function () { rt.cam = 'overview'; }), btn('1×', function () { var sp = Device.limits.speeds, i = sp.indexOf(rt.speed); rt.speed = sp[(i + 1) % sp.length]; this.textContent = rt.speed + '×'; }, '', { id: 'speedBtn' }),
          btn('Stop', function () { stopMatch(rt, true); }, 'danger')),
        h('div', { id: 'bigmsg' })),
      h('div', { id: 'overlay', class: 'overlay' }));
    return el;
  };

  function teamOrSolo(st, e, idx) { return st.rules.teams ? App.TEAM_COLORS[(e.team || 1) - 1] : App.SOLO_COLORS[idx % 8]; }

  // ------------------------------------------------------------------------------------------ start / stop
  App.startMatch = function (cfg, arenaDef, spec, su) {
    if (App.rt) stopMatch(App.rt, false);
    var st = E.createMatch(cfg, arenaDef); E.start(st);
    var humanEnt = st.entities.filter(function (e) { return e.kind === 'human'; })[0];
    var dir = B.createDirector(st, spec, { intervalMult: Device.limits.intervalMult, maxDecisionsPerTick: Device.tier === 'low' ? 2 : 4, pathsPerTick: Device.tier === 'low' ? 1 : 3, expandPerPath: Device.tier === 'low' ? 400 : 700 });
    var rt = { st: st, cfg: cfg, arena: arenaDef, spec: spec, su: su, dir: dir, humanId: humanEnt ? humanEnt.id : 0, speed: 1, paused: false, acc: 0, last: 0, prev: null, cam: humanEnt ? 'me' : 'overview', camId: 0,
      flash: {}, feed: [], parts: [], ended: false, raf: 0, ema: 16, slow: 0, degraded: 0, tileCv: null, tileScale: 0, W: 0, H: 0, lastDraw: 0, unbind: null, resultShown: false, hudKey: '' };
    App.rt = rt;
    var scr = App.show('match', rt); rt.cv = document.getElementById('cv'); rt.g = rt.cv.getContext('2d');
    rt.unbind = bindInput(rt); resize(rt);
    rt.onResize = function () { resize(rt); }; root.addEventListener('resize', rt.onResize);
    rt.onVis = function () { if (document.hidden && !rt.ended && !rt.paused) togglePause(rt, true); }; document.addEventListener('visibilitychange', rt.onVis);
    rt.prev = snapshotPos(st); rt.raf = root.requestAnimationFrame(function (t) { rt.last = t; frame(rt, t); });
    return rt;
  };
  function snapshotPos(st) { return st.entities.map(function (e) { return { x: e.x, y: e.y, a: e.angle }; }); }
  function stopMatch(rt, toHome) {
    if (!rt) return; rt.ended = true; root.cancelAnimationFrame(rt.raf);
    if (rt.unbind) rt.unbind(); root.removeEventListener('resize', rt.onResize); document.removeEventListener('visibilitychange', rt.onVis);
    if (App.rt === rt) App.rt = null; rt.tileCv = null;
    if (toHome) App.show('home');
  }
  App.stopMatch = stopMatch;
  function resize(rt) {
    var cv = rt.cv, dpr = Math.min(root.devicePixelRatio || 1, Device.tier === 'low' ? 1 : 2);
    rt.W = cv.clientWidth || root.innerWidth; rt.H = cv.clientHeight || root.innerHeight; cv.width = Math.round(rt.W * dpr); cv.height = Math.round(rt.H * dpr); rt.dpr = dpr; rt.tileScale = 0;
  }

  // ------------------------------------------------------------------------------------------ pause, camera
  function togglePause(rt, forceOn) {
    if (rt.ended || rt.resultShown) return;
    var ov = document.getElementById('overlay'); if (!ov) return;
    rt.paused = forceOn === true ? true : !rt.paused;
    if (rt.paused) {
      E.pause(rt.st); ov.innerHTML = ''; ov.classList.add('on');
      ov.appendChild(h('div', { class: 'card col' }, h('h2', { text: 'Paused' }), h('div', { class: 'dim small', text: 'Match saves its result when it finishes. Leaving now ends this match without a result.' }),
        btn('Resume', function () { togglePause(rt, false); }, 'pri'), btn('Restart match', function () { restart(rt); }), btn('Quit to menu', function () { stopMatch(rt, true); }, 'danger')));
    } else { E.resume(rt.st); ov.classList.remove('on'); ov.innerHTML = ''; rt.last = 0; }
  }
  function restart(rt) { var n = E.rematch(rt.st); var su = rt.su, spec = rt.spec; App.startMatch(n.config, rt.arena, spec, su); }
  function cycleCam(rt, d) {
    var ids = rt.st.entities.map(function (e) { return e.id; }), i = rt.cam === 'follow' ? ids.indexOf(rt.camId) : -1;
    i = (i + d + ids.length) % ids.length; if (i < 0) i += ids.length; rt.cam = 'follow'; rt.camId = ids[i];
  }

  // ------------------------------------------------------------------------------------------ main loop
  function frame(rt, t) {
    if (rt.ended) return;
    rt.raf = root.requestAnimationFrame(function (n) { frame(rt, n); });
    if (!rt.last) rt.last = t; var dt = Math.min(t - rt.last, 250); rt.last = t;
    var lowFps = Device.limits.fpsCap <= 30;
    if (lowFps && t - rt.lastDraw < 28) { /* skip drawing, still step */ }
    // frame-time monitor: if the phone cannot keep up, reduce optional work first, then bot thinking
    rt.ema = rt.ema * 0.95 + dt * 0.05;
    if (!rt.paused && rt.st.status === 'running') {
      if (rt.ema > 55) { if (++rt.slow > 120 && rt.degraded < 2) { var msg = Device.degrade(); rt.degraded++; rt.slow = 0; rt.dir.setIntervalMult(Device.limits.intervalMult); if (msg) App.toast(msg + ' (Phone is struggling.)', 3600); } } else if (rt.slow > 0) rt.slow--;
    }
    if (!rt.paused) {
      rt.acc += dt * rt.speed; var steps = 0, st = rt.st;
      while (rt.acc >= TICK_MS && steps < 6 && st.status !== 'ended') {
        rt.acc -= TICK_MS; steps++; rt.prev = snapshotPos(st);
        var inputs = null;
        if (st.status === 'running') { inputs = rt.dir.inputs(st); if (rt.humanId) { var me = st.entities.filter(function (e) { return e.id === rt.humanId; })[0]; inputs[rt.humanId] = humanInput(rt, me); } }
        E.step(st, inputs); onEvents(rt);
      }
      if (steps === 6) rt.acc = 0;
      if (st.status === 'ended' && !rt.resultShown) { rt.resultShown = true; setTimeout(function () { if (App.rt === rt) showResult(rt); }, 700); }
    }
    if (!lowFps || t - rt.lastDraw >= 28) { rt.lastDraw = t; draw(rt, Math.min(1, rt.acc / TICK_MS)); }
  }

  function onEvents(rt) {
    var st = rt.st, ev = st.events, i, names = {}; st.entities.forEach(function (e) { names[e.id] = e.name; });
    for (i = 0; i < ev.length; i++) {
      var x = ev[i];
      if (x.t === 'hit') { rt.flash[x.id] = st.tick + 3; if (Device.limits.effects && rt.parts.length < 40) { var v = st.entities.filter(function (e) { return e.id === x.id; })[0]; if (v) for (var k = 0; k < 4; k++) rt.parts.push({ x: v.x, y: v.y, vx: (k - 1.5) * 90, vy: ((k * 37) % 5 - 2) * 70, life: 8 }); }
        if (x.id === rt.humanId) { try { if (root.navigator.vibrate) root.navigator.vibrate(18); } catch (e) {} } }
      else if (x.t === 'kill') { rt.feed.unshift({ text: (x.by ? names[x.by] : 'Hazard') + ' ▸ ' + names[x.id], until: st.tick + 80 }); if (rt.feed.length > 4) rt.feed.pop(); }
    }
  }

  // ------------------------------------------------------------------------------------------ rendering
  function tileLayer(rt, s) {
    var a = rt.st.arena, cv = document.createElement('canvas'); cv.width = Math.ceil(a.w * s); cv.height = Math.ceil(a.h * s); var g = cv.getContext('2d');
    g.fillStyle = '#10162a'; g.fillRect(0, 0, cv.width, cv.height);
    for (var y = 0; y < a.h; y++) for (var x = 0; x < a.w; x++) {
      var t = a.tiles[y * a.w + x];
      if (t === 0) { g.fillStyle = ((x + y) & 1) ? '#182040' : '#1a2345'; g.fillRect(x * s, y * s, s + 1, s + 1); }
      else if (t === 1) { g.fillStyle = '#4b5686'; g.fillRect(x * s, y * s, s + 1, s + 1); g.fillStyle = '#656fa3'; g.fillRect(x * s, y * s, s + 1, Math.max(2, s * 0.14)); }
      else { g.fillStyle = '#7a2417'; g.fillRect(x * s, y * s, s + 1, s + 1); g.fillStyle = '#d9501f'; g.fillRect(x * s + s * .2, y * s + s * .2, s * .6, s * .6); }
    }
    a.spawns.forEach(function (p) { g.strokeStyle = p.team ? App.TEAM_COLORS[p.team - 1] : '#ffffff55'; g.lineWidth = 2; g.strokeRect(p.tx * s + 3, p.ty * s + 3, s - 6, s - 6); });
    return cv;
  }
  function ent(rt, i, alpha) {
    var e = rt.st.entities[i], p = rt.prev[i] || e, dx = e.x - p.x, dy = e.y - p.y;
    if (dx * dx + dy * dy > 4 * U * U) return { x: e.x, y: e.y };
    return { x: p.x + dx * alpha, y: p.y + dy * alpha };
  }
  function draw(rt, alpha) {
    var g = rt.g, st = rt.st, a = st.arena, W = rt.W, H = rt.H, dpr = rt.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#05070d'; g.fillRect(0, 0, W, H);
    // camera
    var overview = rt.cam === 'overview', followIdx = -1, i;
    if (rt.cam === 'me') followIdx = st.entities.findIndex(function (e) { return e.id === rt.humanId; });
    if (rt.cam === 'follow') followIdx = st.entities.findIndex(function (e) { return e.id === rt.camId; });
    if (rt.humanId && rt.cam === 'me' && st.entities[followIdx] && st.entities[followIdx].eliminated) { rt.cam = 'overview'; overview = true; }
    var s = overview || followIdx < 0 ? Math.min(W / a.w, H / a.h) * 0.96 : Math.max(24, Math.min(W / 17, H / 10.5));
    s = Math.floor(s); if (s < 8) s = 8;
    if (rt.tileScale !== s) { rt.tileCv = tileLayer(rt, s); rt.tileScale = s; }
    var cx = a.w * U / 2, cy = a.h * U / 2;
    if (!overview && followIdx >= 0) { var fp = ent(rt, followIdx, alpha); cx = fp.x; cy = fp.y; }
    var ox = Math.round(W / 2 - cx / U * s), oy = Math.round(H / 2 - cy / U * s), aw = a.w * s, ah = a.h * s;
    ox = aw <= W ? Math.round((W - aw) / 2) : Math.min(0, Math.max(W - aw, ox)); oy = ah <= H ? Math.round((H - ah) / 2) : Math.min(0, Math.max(H - ah, oy));
    g.drawImage(rt.tileCv, ox, oy);
    var rad = E.R / U * s, range = st.rules.meleeRange / U * s, arcRad = st.rules.meleeArc * 2 * Math.PI / 256;
    // entities
    for (i = 0; i < st.entities.length; i++) {
      var e = st.entities[i], p = ent(rt, i, alpha), px = ox + p.x / U * s, py = oy + p.y / U * s, col = teamOrSolo(st, e, i);
      if (!e.alive) { if (!e.eliminated) { g.strokeStyle = col + '66'; g.lineWidth = 2; g.beginPath(); g.moveTo(px - rad * .6, py - rad * .6); g.lineTo(px + rad * .6, py + rad * .6); g.moveTo(px + rad * .6, py - rad * .6); g.lineTo(px - rad * .6, py + rad * .6); g.stroke(); } continue; }
      var ang = e.angle * 2 * Math.PI / 256, swung = e.cooldownUntil - st.tick > st.rules.cooldown - 3;
      if (swung) { g.fillStyle = '#ffffff40'; g.beginPath(); g.moveTo(px, py); g.arc(px, py, range, ang - arcRad, ang + arcRad); g.closePath(); g.fill(); }
      if (e.blocking) { g.strokeStyle = '#7ec8ff'; g.lineWidth = Math.max(3, s * .12); g.beginPath(); g.arc(px, py, rad * 1.45, ang - 0.9, ang + 0.9); g.stroke(); }
      g.fillStyle = (rt.flash[e.id] || 0) > st.tick ? '#ffffff' : col; if (st.tick < e.invulnUntil) g.globalAlpha = (st.tick & 2) ? 0.45 : 0.85;
      g.beginPath(); g.arc(px, py, rad, 0, 6.2832); g.fill(); g.globalAlpha = 1;
      g.strokeStyle = e.id === rt.humanId ? '#fff' : '#000a'; g.lineWidth = e.id === rt.humanId ? 3 : 2; g.stroke();
      g.strokeStyle = '#000b'; g.lineWidth = Math.max(2, s * .1); g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(ang) * rad * 1.35, py + Math.sin(ang) * rad * 1.35); g.stroke();
      var bw = s * 1.1, by = py - rad - s * .32; g.fillStyle = '#000a'; g.fillRect(px - bw / 2, by, bw, Math.max(4, s * .13));
      var f = e.hp / st.rules.hp; g.fillStyle = f > .5 ? '#34c759' : f > .25 ? '#ff9f0a' : '#ff453a'; g.fillRect(px - bw / 2, by, bw * Math.max(0, f), Math.max(4, s * .13));
      if (Device.limits.names && e.id !== rt.humanId && s >= 20) { g.fillStyle = '#fffd'; g.font = Math.round(s * .38) + 'px sans-serif'; g.textAlign = 'center'; g.fillText(e.name, px, by - 3); }
    }
    // particles
    for (i = rt.parts.length - 1; i >= 0; i--) { var q = rt.parts[i]; q.x += q.vx * 0.016; q.y += q.vy * 0.016; if (--q.life <= 0) { rt.parts.splice(i, 1); continue; } g.fillStyle = '#ffd0c0'; g.globalAlpha = q.life / 8; g.fillRect(ox + q.x / U * s, oy + q.y / U * s, 3, 3); }
    g.globalAlpha = 1;
    hud(rt);
  }

  // ------------------------------------------------------------------------------------------ HUD (DOM writes only when text changes)
  function setText(id, t) { var e = document.getElementById(id); if (e && e.textContent !== t) e.textContent = t; }
  function hud(rt) {
    var st = rt.st, board = E.scoreboard(st), r = st.rules, secs = r.timeLimitTicks ? Math.max(0, Math.ceil((r.timeLimitTicks - st.tick) / E.TICK_HZ)) : Math.floor(st.tick / E.TICK_HZ);
    var clock = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
    var txt;
    if (r.teams) { var ts = {}; st.entities.forEach(function (e) { ts[e.team] = E.scoreOf(st, e); }); txt = Object.keys(ts).sort().map(function (k) { return TEAM_NAMES[k - 1] + ' ' + ts[k]; }).join('  –  '); }
    else if (st.entities.length === 2) txt = board.length ? st.entities.map(function (e) { return (e.id === rt.humanId ? 'You' : e.name) + ' ' + e.kills; }).join('  –  ') : '';
    else { var me = rt.humanId ? board.filter(function (b) { return b.id === rt.humanId; })[0] : null; txt = (me ? 'You ' + me.kills + ' · ' : '') + 'Top ' + board[0].name + ' ' + board[0].score; }
    if (r.fragLimit) txt += '  (to ' + r.fragLimit + ')';
    setText('score', txt); setText('clock', clock);
    var me2 = rt.humanId ? st.entities.filter(function (e) { return e.id === rt.humanId; })[0] : null;
    if (me2) { var f = document.getElementById('hpf'); if (f) f.style.width = Math.max(0, me2.hp / r.hp * 100) + '%'; }
    var big = ''; if (st.status === 'countdown') big = String(Math.max(1, Math.ceil(st.countdown / E.TICK_HZ))); else if (st.status === 'running' && st.tick < 10) big = 'GO!';
    else if (me2 && !me2.alive && !me2.eliminated && st.status === 'running') big = ''; setText('bigmsg', big);
    if (me2 && !me2.alive && st.status === 'running') { var bm = document.getElementById('bigmsg'); if (bm) { bm.style.fontSize = '2.2em'; bm.textContent = me2.eliminated ? 'Eliminated' : 'Respawning in ' + Math.max(0, Math.ceil((me2.respawnAt - st.tick) / E.TICK_HZ)); } } else { var bm2 = document.getElementById('bigmsg'); if (bm2) bm2.style.fontSize = ''; }
    var key = rt.feed.map(function (x) { return x.until > st.tick ? x.text : ''; }).join('|'); if (key !== rt.hudKey) { rt.hudKey = key; var fd = document.getElementById('feed'); if (fd) { fd.innerHTML = ''; rt.feed.forEach(function (x) { if (x.until > st.tick) fd.appendChild(h('div', { text: x.text })); }); } }
    var cl = document.getElementById('camlabel'); if (cl) { var tl = rt.cam === 'follow' ? (st.entities.filter(function (e) { return e.id === rt.camId; })[0] || {}).name || '' : 'Overview'; if (cl.textContent !== tl) cl.textContent = tl; }
  }

  // ------------------------------------------------------------------------------------------ result
  function winnerName(st) { var w = st.result.winner; if (!w) return null; if (w.type === 'team') return TEAM_NAMES[w.id - 1] + ' team'; var e = st.entities.filter(function (x) { return x.id === w.id; })[0]; return e ? e.name : null; }
  function showResult(rt) {
    var st = rt.st, res = st.result, ov = document.getElementById('overlay'); if (!ov) return;
    var me = rt.humanId ? st.entities.filter(function (e) { return e.id === rt.humanId; })[0] : null, w = res.winner, title;
    if (!w) title = res.reason === 'stopped' ? 'Match stopped' : 'Draw';
    else if (me) title = (w.type === 'team' ? w.id === me.team : w.id === me.id) ? 'Victory!' : 'Defeat'; else title = winnerName(st) + ' wins';
    var rows = res.scores.map(function (r) { var e = st.entities.filter(function (x) { return x.id === r.id; })[0]; return h('tr', { class: r.id === rt.humanId ? 'me' : '' }, h('td', { text: r.name }), h('td', { text: String(r.kills) }), h('td', { text: String(r.deaths) }), h('td', { text: String(r.assists) }), h('td', { text: String(e ? e.damage : 0) })); });
    var rec = { at: Date.now(), mode: st.mode, arena: rt.arena.name, winnerName: winnerName(st), reason: res.reason, ticks: res.ticks, scores: res.scores.map(function (r) { return { name: r.name, kills: r.kills, deaths: r.deaths }; }) };
    if (res.reason !== 'stopped') { App.saveCheck(Data.addHistory(rec), 'the result'); if (rt.su && rt.su.worldId) { var ws = Data.worlds(), w0 = ws.filter(function (x) { return x.id === rt.su.worldId; })[0]; if (w0) { w0.played = Date.now(); Data.save('worlds', ws); } } }
    ov.innerHTML = ''; ov.classList.add('on');
    ov.appendChild(h('div', { class: 'card col' }, h('h1', { text: title }), h('div', { class: 'dim small', text: res.reason === 'fraglimit' ? 'Score limit reached' : res.reason === 'timelimit' ? 'Time is up' : res.reason === 'lastStanding' ? 'Last one standing' : 'Match stopped' }),
      h('table', null, h('tr', null, h('th', { text: 'Player' }), h('th', { text: 'Kills' }), h('th', { text: 'Deaths' }), h('th', { text: 'Assists' }), h('th', { text: 'Damage' })), rows),
      h('div', { class: 'row', style: 'flex-wrap:wrap;justify-content:flex-end' }, btn('Menu', function () { stopMatch(rt, true); }), btn('Set-up', function () { stopMatch(rt, false); App.show('setup'); }), btn('Rematch', function () { restart(rt); }, 'pri'))));
  }

  App.__test = { humanInput: humanInput, input: input };
})(typeof self !== 'undefined' ? self : this);
