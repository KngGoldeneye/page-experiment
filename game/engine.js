/*
 * PvP Arena engine - deterministic, pure, no DOM, no network, no Date, no Math.random, no float trig.
 *
 * Units: positions are integers in 1/1024 tile ("units"). Angles are integers 0..255 (256 = full turn, 0 = +x, 64 = +y/down).
 * Time: a fixed 20 Hz tick. step(state, inputs) is synchronous and is the ONLY thing that changes a match.
 * The same file runs in the browser game, in bot-vs-bot simulations, in training and in the authoritative server.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PvpEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = 1;
  var U = 1024;                    // units per tile
  var TICK_HZ = 20;
  var R = 360;                     // entity half-size (about 0.35 tile)
  var MAX_ENTITIES = 16;
  var MAX_TILES = 64;
  var SINQ = [0,25,50,75,100,125,150,175,200,224,249,273,297,321,345,369,392,415,438,460,483,505,526,548,569,590,610,630,650,669,688,706,724,742,759,775,792,807,822,837,851,865,878,891,903,915,926,936,946,955,964,972,980,987,993,999,1004,1009,1013,1016,1019,1021,1023,1024,1024];
  var ATAN = [0,1,1,2,3,3,4,4,5,6,6,7,8,8,9,9,10,11,11,12,12,13,13,14,15,15,16,16,17,17,18,18,19,19,20,20,21,21,22,22,23,23,24,24,25,25,25,26,26,27,27,27,28,28,29,29,29,30,30,30,31,31,31,32,32];

  // ------------------------------------------------------------------------------------------ integer math
  function sin(a) {                // result scaled by 1024
    a &= 255;
    if (a <= 64) return SINQ[a];
    if (a <= 128) return SINQ[128 - a];
    if (a <= 192) return -SINQ[a - 128];
    return -SINQ[256 - a];
  }
  function cos(a) { return sin(a + 64); }
  function isqrt(n) {
    if (n <= 0) return 0;
    var r = Math.floor(Math.sqrt(n));
    while (r * r > n) r--;
    while ((r + 1) * (r + 1) <= n) r++;
    return r;
  }
  function angleTo(dx, dy) {
    if (dx === 0 && dy === 0) return 0;
    var ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy, base;
    if (ay <= ax) base = ATAN[Math.floor((ay * 64 + (ax >> 1)) / ax)];
    else base = 64 - ATAN[Math.floor((ax * 64 + (ay >> 1)) / ay)];
    var a;
    if (dx >= 0 && dy >= 0) a = base;
    else if (dx < 0 && dy >= 0) a = 128 - base;
    else if (dx < 0) a = 128 + base;
    else a = 256 - base;
    return a & 255;
  }
  function angleDiff(a, b) { return ((a - b + 128) & 255) - 128; }   // -128..127
  function clampInt(v, lo, hi) { v = v | 0; return v < lo ? lo : v > hi ? hi : v; }

  // ------------------------------------------------------------------------------------------ PRNG (state lives in the match)
  function rngNext(rng) {          // mulberry32 over rng.s, returns uint32
    rng.s = (rng.s + 0x6D2B79F5) | 0;
    var t = Math.imul(rng.s ^ (rng.s >>> 15), 1 | rng.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }
  function rngInt(rng, n) { return n <= 1 ? 0 : rngNext(rng) % n; }
  function mixSeed(seed, salt) {
    var h = (seed ^ Math.imul(salt | 0, 0x9E3779B1)) | 0;
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B); h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
    return (h ^ (h >>> 16)) | 0;
  }

  // ------------------------------------------------------------------------------------------ arenas
  // Rows use: '#' wall, '.' floor, '~' hazard, 'o' neutral spawn, 'a'/'b'/'c'/'d' team 1..4 spawn.
  function parseArena(def) {
    var w = def.w, h = def.h, tiles = new Uint8Array(w * h), spawns = [];
    for (var y = 0; y < h; y++) {
      var row = def.rows[y];
      for (var x = 0; x < w; x++) {
        var c = row.charAt(x), t = 0;
        if (c === '#') t = 1; else if (c === '~') t = 2;
        else if (c === 'o') spawns.push({ tx: x, ty: y, team: 0 });
        else if (c >= 'a' && c <= 'd') spawns.push({ tx: x, ty: y, team: c.charCodeAt(0) - 96 });
        tiles[y * w + x] = t;
      }
    }
    return { id: def.id, name: def.name, w: w, h: h, tiles: tiles, spawns: spawns,
      spectator: def.spectator || { tx: (w >> 1), ty: (h >> 1) } };
  }

  /** Returns a list of problems (empty = valid). Never throws on bad input. */
  function validateArena(def) {
    var e = [];
    if (!def || typeof def !== 'object') return ['arena is not an object'];
    if (typeof def.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(def.id)) e.push('bad id');
    if (typeof def.name !== 'string' || def.name.length < 1 || def.name.length > 40) e.push('bad name');
    if (!Number.isInteger(def.w) || !Number.isInteger(def.h) || def.w < 8 || def.h < 8 || def.w > MAX_TILES || def.h > MAX_TILES) e.push('size must be 8..' + MAX_TILES);
    if (!Array.isArray(def.rows) || def.rows.length !== def.h) { e.push('rows must match height'); return e; }
    if (e.length) return e;
    var spawnCount = 0, teams = {};
    for (var y = 0; y < def.h; y++) {
      var row = def.rows[y];
      if (typeof row !== 'string' || row.length !== def.w) { e.push('row ' + y + ' has wrong length'); continue; }
      for (var x = 0; x < def.w; x++) {
        var c = row.charAt(x);
        if ('#.~oabcd'.indexOf(c) < 0) e.push('bad tile at ' + x + ',' + y);
        if (c === 'o' || (c >= 'a' && c <= 'd')) { spawnCount++; teams[c] = 1; }
        var edge = x === 0 || y === 0 || x === def.w - 1 || y === def.h - 1;
        if (edge && c !== '#') e.push('border must be walls');
      }
    }
    if (e.length) return e.slice(0, 5);
    if (spawnCount < 2) return ['needs at least 2 spawns'];
    var a = parseArena(def);
    // every spawn must reach every other spawn over non-wall tiles
    var seen = new Uint8Array(a.w * a.h), q = [a.spawns[0].ty * a.w + a.spawns[0].tx], qi = 0;
    seen[q[0]] = 1;
    while (qi < q.length) {
      var p = q[qi++], px = p % a.w, py = (p / a.w) | 0, ns = [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]];
      for (var i = 0; i < 4; i++) {
        var nx = ns[i][0], ny = ns[i][1];
        if (nx < 0 || ny < 0 || nx >= a.w || ny >= a.h) continue;
        var k = ny * a.w + nx;
        if (!seen[k] && a.tiles[k] !== 1) { seen[k] = 1; q.push(k); }
      }
    }
    for (var s = 0; s < a.spawns.length; s++) if (!seen[a.spawns[s].ty * a.w + a.spawns[s].tx]) e.push('spawn ' + s + ' is walled off');
    for (var u = 0; u < a.w * a.h && e.length < 5; u++) if (a.tiles[u] !== 1 && !seen[u]) e.push('unreachable floor at ' + (u % a.w) + ',' + ((u / a.w) | 0));
    return e;
  }

  function tileAt(arena, tx, ty) { return (tx < 0 || ty < 0 || tx >= arena.w || ty >= arena.h) ? 1 : arena.tiles[ty * arena.w + tx]; }
  function boxBlocked(arena, x, y) {
    var x0 = Math.floor((x - R) / U), x1 = Math.floor((x + R - 1) / U), y0 = Math.floor((y - R) / U), y1 = Math.floor((y + R - 1) / U);
    for (var ty = y0; ty <= y1; ty++) for (var tx = x0; tx <= x1; tx++) if (tileAt(arena, tx, ty) === 1) return true;
    return false;
  }
  /** Line of sight between two unit positions: no wall tile on the sampled segment (step <= 1/4 tile). */
  function lineOfSight(arena, x0, y0, x1, y1) {
    var dx = x1 - x0, dy = y1 - y0, d = Math.max(Math.abs(dx), Math.abs(dy)), n = Math.floor(d / 256) + 1;
    for (var i = 1; i < n; i++) {
      var x = x0 + Math.trunc(dx * i / n), y = y0 + Math.trunc(dy * i / n);
      if (tileAt(arena, Math.floor(x / U), Math.floor(y / U)) === 1) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------------------------------ rules and modes
  var MODES = {
    duel:      { teams: false, minP: 2, maxP: 2,  allBots: false, fragLimit: 5,  timeSec: 180, lives: 0, friendlyFire: false, respawnSec: 2 },
    ffa:       { teams: false, minP: 3, maxP: 8,  allBots: false, fragLimit: 10, timeSec: 240, lives: 0, friendlyFire: false, respawnSec: 3 },
    tdm:       { teams: true,  minP: 4, maxP: 8,  allBots: false, fragLimit: 20, timeSec: 300, lives: 0, friendlyFire: false, respawnSec: 3 },
    botvbot:   { teams: false, minP: 2, maxP: 8,  allBots: true,  fragLimit: 10, timeSec: 180, lives: 0, friendlyFire: false, respawnSec: 2 },
    practice:  { teams: false, minP: 2, maxP: 4,  allBots: false, fragLimit: 0,  timeSec: 0,   lives: 0, friendlyFire: false, respawnSec: 1 },
    spectator: { teams: false, minP: 2, maxP: 8,  allBots: true,  fragLimit: 10, timeSec: 180, lives: 0, friendlyFire: false, respawnSec: 2 },
    custom:    { teams: false, minP: 2, maxP: 8,  allBots: false, fragLimit: 10, timeSec: 180, lives: 0, friendlyFire: false, respawnSec: 2 }
  };
  var DEFAULTS = {
    hp: 100, speed: 200, meleeRange: 1434, meleeArc: 32, damage: 20, cooldown: 8, knockback: 150, knockDecayNum: 3, knockDecayDen: 4,
    blockReduceNum: 3, blockReduceDen: 10, blockSpeedNum: 1, blockSpeedDen: 2, blockArc: 40, invuln: 20, hazardDamagePerTick: 2,
    countdown: 40, assistWindow: 100
  };

  function resolveRules(cfg) {
    var m = MODES[cfg.mode], r = {};
    var o = cfg.rules || {};
    r.teams = o.teams !== undefined ? !!o.teams : m.teams;
    r.fragLimit = o.fragLimit !== undefined ? o.fragLimit : m.fragLimit;
    r.timeLimitTicks = (o.timeSec !== undefined ? o.timeSec : m.timeSec) * TICK_HZ;
    r.lives = o.lives !== undefined ? o.lives : m.lives;
    r.friendlyFire = o.friendlyFire !== undefined ? !!o.friendlyFire : m.friendlyFire;
    r.respawnTicks = (o.respawnSec !== undefined ? o.respawnSec : m.respawnSec) * TICK_HZ;
    for (var k in DEFAULTS) r[k] = (o[k] !== undefined && typeof o[k] === 'number') ? o[k] : DEFAULTS[k];
    return r;
  }

  /** Validates untrusted configuration. Returns {ok, errors}. */
  function validateConfig(cfg, arenaLookup) {
    var e = [];
    if (!cfg || typeof cfg !== 'object') return { ok: false, errors: ['config is not an object'] };
    var m = MODES[cfg.mode];
    if (!m || !Object.prototype.hasOwnProperty.call(MODES, cfg.mode)) return { ok: false, errors: ['unknown mode'] };
    if (typeof cfg.arena !== 'string' || (arenaLookup && !arenaLookup(cfg.arena))) e.push('unknown arena');
    var ps = cfg.participants;
    if (!Array.isArray(ps)) return { ok: false, errors: e.concat(['participants must be a list']) };
    if (ps.length < m.minP || ps.length > Math.min(m.maxP, MAX_ENTITIES)) e.push('mode ' + cfg.mode + ' needs ' + m.minP + '..' + m.maxP + ' participants');
    var ids = {}, teamCount = {}, humans = 0;
    for (var i = 0; i < ps.length && i < MAX_ENTITIES + 1; i++) {
      var p = ps[i];
      if (!p || typeof p !== 'object') { e.push('participant ' + i + ' invalid'); continue; }
      if (!Number.isInteger(p.id) || p.id < 1 || p.id > 255) e.push('participant id must be 1..255');
      else if (ids[p.id]) e.push('duplicate participant id'); else ids[p.id] = 1;
      if (typeof p.name !== 'string' || p.name.length < 1 || p.name.length > 24) e.push('participant name must be 1..24 chars');
      if (p.kind !== 'human' && p.kind !== 'bot') e.push('participant kind must be human or bot');
      if (p.kind === 'human') humans++;
      if (p.kind === 'bot' && p.difficulty !== undefined && ['easy', 'normal', 'hard', 'expert'].indexOf(p.difficulty) < 0) e.push('bad difficulty');
      var teamMode = cfg.rules && cfg.rules.teams !== undefined ? !!cfg.rules.teams : m.teams;
      if (teamMode) {
        if (!Number.isInteger(p.team) || p.team < 1 || p.team > 4) e.push('team must be 1..4'); else teamCount[p.team] = (teamCount[p.team] || 0) + 1;
      }
    }
    if (m.teams || (cfg.rules && cfg.rules.teams)) { var tc = Object.keys(teamCount).length; if (tc < 2) e.push('need at least 2 teams'); }
    if (m.allBots && humans > 0) e.push('mode ' + cfg.mode + ' is bots only');
    if (cfg.rules !== undefined) {
      if (!cfg.rules || typeof cfg.rules !== 'object' || Array.isArray(cfg.rules)) e.push('rules must be an object');
      else {
        var lim = { fragLimit: [0, 100], timeSec: [0, 1800], lives: [0, 20], respawnSec: [0, 30], hp: [1, 1000], damage: [1, 200], speed: [50, 400], cooldown: [1, 100] };
        for (var k in cfg.rules) {
          if (['teams', 'friendlyFire'].indexOf(k) >= 0) { if (typeof cfg.rules[k] !== 'boolean') e.push(k + ' must be boolean'); }
          else if (lim[k]) { var v = cfg.rules[k]; if (!Number.isInteger(v) || v < lim[k][0] || v > lim[k][1]) e.push(k + ' out of range'); }
          else if (!Object.prototype.hasOwnProperty.call(DEFAULTS, k)) e.push('unknown rule ' + k);
          else if (!Number.isInteger(cfg.rules[k]) || cfg.rules[k] < 0 || cfg.rules[k] > 100000) e.push(k + ' out of range');
        }
        var fl = cfg.rules.fragLimit !== undefined ? cfg.rules.fragLimit : m.fragLimit, tl = cfg.rules.timeSec !== undefined ? cfg.rules.timeSec : m.timeSec;
        if (cfg.mode !== 'practice' && fl === 0 && tl === 0 && !(cfg.rules.lives > 0)) e.push('match needs a frag limit, a time limit or lives');
      }
    }
    if (!Number.isInteger(cfg.seed)) e.push('seed must be an integer');
    return { ok: e.length === 0, errors: e.slice(0, 8) };
  }

  // ------------------------------------------------------------------------------------------ match creation / lifecycle
  function createMatch(cfg, arenaDef) {
    var v = validateConfig(cfg, function (id) { return id === arenaDef.id; });
    if (!v.ok) throw new Error('invalid config: ' + v.errors.join('; '));
    var av = validateArena(arenaDef);
    if (av.length) throw new Error('invalid arena: ' + av.join('; '));
    var arena = parseArena(arenaDef), rules = resolveRules(cfg);
    var st = {
      v: VERSION, status: 'lobby', tick: 0, countdown: rules.countdown, seed: cfg.seed | 0, matchIndex: cfg.matchIndex | 0,
      mode: cfg.mode, arenaId: arena.id, rules: rules, rng: { s: mixSeed(cfg.seed | 0, 0x51ED) },
      entities: [], events: [], result: null, config: cfg, arena: arena
    };
    var ps = cfg.participants.slice().sort(function (a, b) { return a.id - b.id; });
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      st.entities.push({
        id: p.id, name: p.name, kind: p.kind, team: rules.teams ? p.team : p.id, difficulty: p.difficulty || null, profile: p.profile || null,
        x: 0, y: 0, kx: 0, ky: 0, angle: 0, hp: rules.hp, alive: false, lives: rules.lives, eliminated: false, respawnAt: 0,
        invulnUntil: 0, cooldownUntil: 0, blocking: false, kills: 0, deaths: 0, assists: 0, damage: 0, dmgBy: {}
      });
    }
    // initial spawns: teams use their own spawn points, otherwise neutral ones in order, rng-shuffled start index
    var used = {};
    for (var j = 0; j < st.entities.length; j++) spawnEntity(st, st.entities[j], used);
    return st;
  }

  function pickSpawn(st, e, used) {
    var sp = st.arena.spawns, best = -1, bestScore = -2, cand = [];
    for (var i = 0; i < sp.length; i++) {
      if (st.rules.teams && sp[i].team !== 0 && sp[i].team !== e.team) continue;
      cand.push(i);
    }
    if (!cand.length) for (var c = 0; c < sp.length; c++) cand.push(c);
    var start = rngInt(st.rng, cand.length);
    for (var n = 0; n < cand.length; n++) {
      var idx = cand[(start + n) % cand.length], s = sp[idx], cx = s.tx * U + (U >> 1), cy = s.ty * U + (U >> 1), score = 1 << 30;
      if (used && used[idx]) score = -1;
      for (var k = 0; k < st.entities.length; k++) {
        var o = st.entities[k];
        if (o === e || !o.alive || (st.rules.teams && o.team === e.team)) continue;
        var dx = o.x - cx, dy = o.y - cy, d2 = dx * dx + dy * dy;
        if (d2 < score) score = d2;
      }
      if (score > bestScore) { bestScore = score; best = idx; }
    }
    return best;
  }
  function spawnEntity(st, e, used) {
    var idx = pickSpawn(st, e, used), s = st.arena.spawns[idx];
    if (used) used[idx] = 1;
    e.x = s.tx * U + (U >> 1); e.y = s.ty * U + (U >> 1); e.kx = 0; e.ky = 0;
    e.hp = st.rules.hp; e.alive = true; e.blocking = false; e.invulnUntil = st.tick + st.rules.invuln; e.dmgBy = {};
    // face the arena centre so nobody spawns staring at a wall
    e.angle = angleTo(((st.arena.w * U) >> 1) - e.x, ((st.arena.h * U) >> 1) - e.y);
  }

  function start(st) { if (st.status === 'lobby') { st.status = 'countdown'; } return st; }
  function pause(st) { if (st.status === 'running' || st.status === 'countdown') { st.pausedFrom = st.status; st.status = 'paused'; } return st; }
  function resume(st) { if (st.status === 'paused') { st.status = st.pausedFrom || 'running'; delete st.pausedFrom; } return st; }
  function end(st, reason) { if (st.status !== 'ended') computeResult(st, reason || 'stopped'); return st; }
  /** New match, same configuration and arena, new deterministic seed. */
  function rematch(st) {
    var cfg = JSON.parse(JSON.stringify(st.config));
    cfg.matchIndex = (st.matchIndex | 0) + 1;
    cfg.seed = mixSeed(st.seed, cfg.matchIndex);
    var def = { id: st.arena.id, name: st.arena.name, w: st.arena.w, h: st.arena.h, rows: arenaRows(st.arena), spectator: st.arena.spectator };
    return createMatch(cfg, def);
  }
  function arenaRows(a) {
    var rows = [], sp = {};
    for (var i = 0; i < a.spawns.length; i++) sp[a.spawns[i].ty * a.w + a.spawns[i].tx] = a.spawns[i].team;
    for (var y = 0; y < a.h; y++) {
      var r = '';
      for (var x = 0; x < a.w; x++) {
        var t = a.tiles[y * a.w + x], k = y * a.w + x;
        r += t === 1 ? '#' : t === 2 ? '~' : (sp[k] !== undefined ? (sp[k] === 0 ? 'o' : String.fromCharCode(96 + sp[k])) : '.');
      }
      rows.push(r);
    }
    return rows;
  }

  // ------------------------------------------------------------------------------------------ input sanitising (server authority)
  var NO_INPUT = { mx: 0, my: 0, aim: null, attack: false, block: false };
  function sanitizeInput(raw) {
    if (!raw || typeof raw !== 'object') return NO_INPUT;
    return {
      mx: clampInt(raw.mx, -1, 1), my: clampInt(raw.my, -1, 1),
      aim: (raw.aim === null || raw.aim === undefined || !Number.isFinite(raw.aim)) ? null : (raw.aim & 255),
      attack: raw.attack === true, block: raw.block === true
    };
  }

  // ------------------------------------------------------------------------------------------ movement
  function moveAxis(arena, e, d, horiz) {
    if (d === 0) return;
    var sign = d > 0 ? 1 : -1, n = d > 0 ? d : -d;
    while (n > 0) {
      var s = n > 128 ? 128 : n; n -= s;
      var ok = 0, hi = s, nx, ny;
      nx = horiz ? e.x + sign * s : e.x; ny = horiz ? e.y : e.y + sign * s;
      if (!boxBlocked(arena, nx, ny)) { e.x = nx; e.y = ny; continue; }
      while (ok < hi) {                       // largest unblocked move in [0, s)
        var mid = (ok + hi + 1) >> 1;
        nx = horiz ? e.x + sign * mid : e.x; ny = horiz ? e.y : e.y + sign * mid;
        if (boxBlocked(arena, nx, ny)) hi = mid - 1; else ok = mid;
      }
      if (horiz) { e.x += sign * ok; e.kx = 0; } else { e.y += sign * ok; e.ky = 0; }
      return;
    }
  }
  function separate(st) {
    var es = st.entities, minD = 2 * R;
    for (var i = 0; i < es.length; i++) {
      var a = es[i]; if (!a.alive) continue;
      for (var j = i + 1; j < es.length; j++) {
        var b = es[j]; if (!b.alive) continue;
        var dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        var d = isqrt(d2);
        if (d === 0) { dx = (a.id & 1) ? 1 : -1; dy = 0; d = 1; }
        var push = ((minD - d) >> 1) + 1, px = Math.trunc(dx * push / d), py = Math.trunc(dy * push / d);
        moveAxis(st.arena, a, -px, true); moveAxis(st.arena, a, -py, false);
        moveAxis(st.arena, b, px, true); moveAxis(st.arena, b, py, false);
      }
    }
  }

  // ------------------------------------------------------------------------------------------ combat
  function isFriend(st, a, b) { return st.rules.teams && a.team === b.team; }
  function canHit(st, a, b) {
    if (a === b || !b.alive || st.tick < b.invulnUntil) return false;
    if (!st.rules.friendlyFire && isFriend(st, a, b)) return false;
    var dx = b.x - a.x, dy = b.y - a.y, r = st.rules.meleeRange;
    if (dx * dx + dy * dy > r * r) return false;
    if (Math.abs(angleDiff(angleTo(dx, dy), a.angle)) > st.rules.meleeArc) return false;
    return lineOfSight(st.arena, a.x, a.y, b.x, b.y);
  }
  function addEvent(st, ev) { if (st.events.length < 64) st.events.push(ev); }

  // ------------------------------------------------------------------------------------------ the tick
  /** Advances the match by one tick. inputs: {entityId: rawInput}. Mutates and returns st. */
  function step(st, inputs) {
    st.events = [];
    if (st.status === 'countdown') {
      st.countdown--;
      if (st.countdown <= 0) { st.status = 'running'; addEvent(st, { t: 'go' }); }
      return st;
    }
    if (st.status !== 'running') return st;
    var rules = st.rules, es = st.entities, i, e, inp;
    st.tick++;
    // respawns
    for (i = 0; i < es.length; i++) {
      e = es[i];
      if (!e.alive && !e.eliminated && st.tick >= e.respawnAt) { spawnEntity(st, e, null); addEvent(st, { t: 'spawn', id: e.id }); }
    }
    // inputs: aim, block, movement
    var attackers = [];
    for (i = 0; i < es.length; i++) {
      e = es[i]; if (!e.alive) continue;
      inp = sanitizeInput(inputs ? inputs[e.id] : null);
      if (inp.aim !== null) e.angle = inp.aim;
      e.blocking = inp.block && st.tick >= e.cooldownUntil;
      var speed = rules.speed, mx = inp.mx, my = inp.my;
      if (e.blocking) speed = Math.trunc(speed * rules.blockSpeedNum / rules.blockSpeedDen);
      var dx = mx * speed, dy = my * speed;
      if (mx !== 0 && my !== 0) { dx = Math.trunc(dx * 181 / 256); dy = Math.trunc(dy * 181 / 256); }
      moveAxis(st.arena, e, dx + e.kx, true);
      moveAxis(st.arena, e, dy + e.ky, false);
      e.kx = Math.trunc(e.kx * rules.knockDecayNum / rules.knockDecayDen);
      e.ky = Math.trunc(e.ky * rules.knockDecayNum / rules.knockDecayDen);
      if (inp.attack && !e.blocking && st.tick >= e.cooldownUntil) attackers.push(e);
    }
    separate(st);
    // attacks resolve against positions after movement, simultaneously
    var hits = [];
    for (i = 0; i < attackers.length; i++) {
      var a = attackers[i];
      a.cooldownUntil = st.tick + rules.cooldown;
      addEvent(st, { t: 'swing', id: a.id });
      for (var j = 0; j < es.length; j++) if (canHit(st, a, es[j])) hits.push([a, es[j]]);
    }
    for (i = 0; i < hits.length; i++) applyHit(st, hits[i][0], hits[i][1]);
    // hazards
    for (i = 0; i < es.length; i++) {
      e = es[i];
      if (e.alive && st.tick >= e.invulnUntil && tileAt(st.arena, Math.floor(e.x / U), Math.floor(e.y / U)) === 2) damageEntity(st, null, e, rules.hazardDamagePerTick, 0, 0);
    }
    checkEnd(st);
    return st;
  }

  function applyHit(st, a, b) {
    var rules = st.rules, dmg = rules.damage, kb = rules.knockback, dx = b.x - a.x, dy = b.y - a.y, d = isqrt(dx * dx + dy * dy) || 1;
    if (b.blocking && Math.abs(angleDiff(angleTo(a.x - b.x, a.y - b.y), b.angle)) <= rules.blockArc) {
      dmg = Math.max(1, Math.trunc(dmg * rules.blockReduceNum / rules.blockReduceDen)); kb = kb >> 2;
      addEvent(st, { t: 'block', id: b.id, by: a.id });
    }
    damageEntity(st, a, b, dmg, Math.trunc(dx * kb / d), Math.trunc(dy * kb / d));
  }
  function damageEntity(st, attacker, b, dmg, kx, ky) {
    if (!b.alive) return;
    b.hp -= dmg; b.kx += kx; b.ky += ky;
    if (attacker) { attacker.damage += dmg; b.dmgBy[attacker.id] = st.tick; }
    addEvent(st, { t: 'hit', id: b.id, by: attacker ? attacker.id : 0, dmg: dmg });
    if (b.hp > 0) return;
    b.hp = 0; b.alive = false; b.deaths++; b.blocking = false;
    b.respawnAt = st.tick + st.rules.respawnTicks;
    if (st.rules.lives > 0) { b.lives--; if (b.lives <= 0) b.eliminated = true; }
    var killer = attacker && !isFriend(st, attacker, b) ? attacker : null;
    if (killer) killer.kills++;
    for (var k = 0; k < st.entities.length; k++) {      // assists: damaged the victim recently, not the killer
      var o = st.entities[k], when = b.dmgBy[o.id];
      if (o !== killer && o !== b && when !== undefined && st.tick - when <= st.rules.assistWindow && !isFriend(st, o, b)) o.assists++;
    }
    addEvent(st, { t: 'kill', id: b.id, by: attacker ? attacker.id : 0 });
  }

  // ------------------------------------------------------------------------------------------ scores and results
  function scoreOf(st, e) {
    if (!st.rules.teams) return e.kills;
    var s = 0; for (var i = 0; i < st.entities.length; i++) if (st.entities[i].team === e.team) s += st.entities[i].kills;
    return s;
  }
  function scoreboard(st) {
    var rows = st.entities.map(function (e) { return { id: e.id, name: e.name, team: e.team, kills: e.kills, deaths: e.deaths, assists: e.assists, score: scoreOf(st, e), alive: e.alive, lives: e.lives }; });
    rows.sort(function (a, b) { return b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id; });
    return rows;
  }
  function checkEnd(st) {
    var r = st.rules, es = st.entities, i;
    if (r.fragLimit > 0) for (i = 0; i < es.length; i++) if (scoreOf(st, es[i]) >= r.fragLimit) return computeResult(st, 'fraglimit');
    if (r.lives > 0) {
      var groups = {}, n = 0;
      for (i = 0; i < es.length; i++) if (!es[i].eliminated) { var g = r.teams ? es[i].team : es[i].id; if (!groups[g]) { groups[g] = 1; n++; } }
      if (n <= 1) return computeResult(st, 'lastStanding');
    }
    if (r.timeLimitTicks > 0 && st.tick >= r.timeLimitTicks) return computeResult(st, 'timelimit');
  }
  function computeResult(st, reason) {
    var board = scoreboard(st), winner = null, top = board[0];
    if (reason === 'stopped') winner = null;
    else if (st.rules.lives > 0 && reason === 'lastStanding') {
      var alive = st.entities.filter(function (e) { return !e.eliminated; });
      if (alive.length) winner = st.rules.teams ? { type: 'team', id: alive[0].team } : { type: 'entity', id: alive[0].id };
    } else if (top && top.score > 0 || (top && st.rules.fragLimit === 0 && reason === 'timelimit' && top.score > 0)) {
      var tied = board.filter(function (b) { return b.score === top.score; });
      var distinct = {}; tied.forEach(function (b) { distinct[st.rules.teams ? b.team : b.id] = 1; });
      if (Object.keys(distinct).length === 1) winner = st.rules.teams ? { type: 'team', id: top.team } : { type: 'entity', id: top.id };
    }
    st.status = 'ended';
    st.result = { winner: winner, reason: reason, ticks: st.tick, seed: st.seed, scores: board, hash: hashState(st) };
    addEvent(st, { t: 'end', reason: reason });
  }

  // ------------------------------------------------------------------------------------------ hashing and replay
  function hashState(st) {
    var h = 0x811C9DC5 | 0;
    function mix(n) { h = Math.imul(h ^ (n | 0), 0x01000193); }
    mix(st.tick); mix(st.rng.s); mix(st.status === 'ended' ? 1 : 0);
    for (var i = 0; i < st.entities.length; i++) {
      var e = st.entities[i];
      mix(e.id); mix(e.x); mix(e.y); mix(e.angle); mix(e.hp); mix(e.alive ? 1 : 0); mix(e.kills); mix(e.deaths); mix(e.assists);
      mix(e.kx); mix(e.ky); mix(e.cooldownUntil); mix(e.lives);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  /** replay = {config, arena, inputs:[ {entityId: input}, ... one per tick after start ]}. Returns the final state. */
  function runReplay(replay, maxTicks) {
    var st = createMatch(replay.config, replay.arena);
    start(st);
    var limit = maxTicks || 1e6, i = 0;
    while (st.status !== 'ended' && i < limit) {
      step(st, st.status === 'running' ? (replay.inputs[st.tick] || null) : null);
      i++;
    }
    return st;
  }

  /** Plain-data snapshot for rendering or network (no arena tiles, no history). */
  function snapshot(st) {
    return {
      status: st.status, tick: st.tick, countdown: st.countdown, mode: st.mode, arenaId: st.arenaId, limit: st.rules.timeLimitTicks, fragLimit: st.rules.fragLimit,
      entities: st.entities.map(function (e) { return { id: e.id, team: e.team, x: e.x, y: e.y, angle: e.angle, hp: e.hp, alive: e.alive, blocking: e.blocking, kills: e.kills, deaths: e.deaths, lives: e.lives, swing: e.cooldownUntil - st.tick }; }),
      events: st.events, result: st.result
    };
  }

  return {
    VERSION: VERSION, U: U, TICK_HZ: TICK_HZ, R: R, MODES: MODES, DEFAULTS: DEFAULTS, MAX_ENTITIES: MAX_ENTITIES,
    sin: sin, cos: cos, isqrt: isqrt, angleTo: angleTo, angleDiff: angleDiff, mixSeed: mixSeed, rngNext: rngNext, rngInt: rngInt,
    parseArena: parseArena, validateArena: validateArena, validateConfig: validateConfig, tileAt: tileAt, lineOfSight: lineOfSight, boxBlocked: boxBlocked,
    createMatch: createMatch, start: start, pause: pause, resume: resume, end: end, rematch: rematch, step: step, sanitizeInput: sanitizeInput,
    scoreboard: scoreboard, scoreOf: scoreOf, hashState: hashState, runReplay: runReplay, snapshot: snapshot, resolveRules: resolveRules, arenaRows: arenaRows
  };
});
