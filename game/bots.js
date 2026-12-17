/*
 * PvP Arena bots. Depends on engine.js (PvpEngine). No DOM, no network, no Date, no Math.random.
 * Bots read the match only through perceive(): a field of view with radius, angle and line of sight, plus short memory. They never
 * read hidden enemies. Decisions run on a schedule (not every frame), share a per-tick budget through the director, and paths are
 * cached. Every random choice comes from a per-bot seeded generator, so a bot match is reproducible from the match seed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../engine/engine.js'));
  else root.PvpBots = factory(root.PvpEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  var U = E.U;
  var policy = null;                                      // set by models.js: {observe, infer, decode, toInput, usable}
  function registerPolicy(p) { policy = p; }

  // Difficulty is data. Every field changes behaviour; the evaluation harness checks they produce ordered results.
  var DIFFICULTY = {
    easy:   { reaction: 14, interval: 8, aimErr: 34, turn: 5,  viewTiles: 6,  fov: 40, memory: 40,  attackProb: 55, tol: 26, blockProb: 0,  strafeProb: 5,  repath: 60, closeAware: 1.5 },
    normal: { reaction: 8,  interval: 5, aimErr: 20, turn: 9,  viewTiles: 9,  fov: 52, memory: 80,  attackProb: 80, tol: 20, blockProb: 15, strafeProb: 30, repath: 40, closeAware: 2.5 },
    hard:   { reaction: 4,  interval: 3, aimErr: 9,  turn: 16, viewTiles: 12, fov: 64, memory: 120, attackProb: 95, tol: 12, blockProb: 40, strafeProb: 55, repath: 25, closeAware: 3.5 },
    expert: { reaction: 2,  interval: 2, aimErr: 3,  turn: 32, viewTiles: 15, fov: 80, memory: 160, attackProb: 100, tol: 6, blockProb: 65, strafeProb: 75, repath: 15, closeAware: 4.5 }
  };
  var DIFFICULTY_ORDER = ['easy', 'normal', 'hard', 'expert'];
  // Custom profiles may override these fields, each inside a hard range. Anything else is ignored.
  var OVERRIDE_RANGES = { reaction: [1, 30], interval: [1, 20], aimErr: [0, 45], turn: [2, 40], viewTiles: [3, 20], fov: [20, 127], memory: [20, 300],
    attackProb: [0, 100], tol: [2, 40], blockProb: [0, 100], strafeProb: [0, 100], repath: [10, 120], closeAware: [0.5, 6] };
  /** d is a difficulty name or {difficulty, overrides}. Returns a fresh, clamped parameter object (never throws on bad input). */
  function resolveParams(d) {
    var name = typeof d === 'string' ? d : (d && typeof d === 'object' ? d.difficulty : null), base = DIFFICULTY[name] || DIFFICULTY.normal, out = {}, k;
    for (k in base) out[k] = base[k];
    var ov = d && typeof d === 'object' && d.overrides && typeof d.overrides === 'object' ? d.overrides : null;
    if (ov) for (k in OVERRIDE_RANGES) {
      if (!Object.prototype.hasOwnProperty.call(ov, k)) continue;
      var v = ov[k]; if (typeof v !== 'number' || !isFinite(v)) continue;
      out[k] = Math.min(OVERRIDE_RANGES[k][1], Math.max(OVERRIDE_RANGES[k][0], v));
    }
    out.name = DIFFICULTY[name] ? name : 'normal';
    return out;
  }

  // ------------------------------------------------------------------------------------------ perception
  /** What bot e can see right now. Returns [{id, team, x, y, angle, hp, blocking, swing}]; walls and the field of view hide everyone else. */
  function perceive(st, e, p) {
    var out = [], es = st.entities, vr = p.viewTiles * U, vr2 = vr * vr, near = Math.floor(p.closeAware * U), near2 = near * near;
    for (var i = 0; i < es.length; i++) {
      var o = es[i];
      if (o === e || !o.alive) continue;
      var dx = o.x - e.x, dy = o.y - e.y, d2 = dx * dx + dy * dy;
      if (d2 > vr2) continue;
      var inFov = Math.abs(E.angleDiff(E.angleTo(dx, dy), e.angle)) <= p.fov;
      if (!inFov && d2 > near2) continue;                       // behind the bot: only very close enemies are noticed
      if (!clearLine(st.arena, e.x, e.y, o.x, o.y)) continue;
      out.push({ id: o.id, team: o.team, x: o.x, y: o.y, angle: o.angle, hp: o.hp, blocking: o.blocking, swing: o.cooldownUntil - st.tick });
    }
    return out;
  }
  /** Line of sight that also accounts for the bot's width (centre line plus two side lines). */
  function clearLine(arena, x0, y0, x1, y1) {
    if (!E.lineOfSight(arena, x0, y0, x1, y1)) return false;
    var dx = x1 - x0, dy = y1 - y0, d = E.isqrt(dx * dx + dy * dy);
    if (d < 64) return true;
    var s = Math.trunc(-dy * 300 / d), c = Math.trunc(dx * 300 / d);
    return E.lineOfSight(arena, x0 + s, y0 + c, x1 + s, y1 + c) && E.lineOfSight(arena, x0 - s, y0 - c, x1 - s, y1 - c);
  }

  /** True when the sampled line crosses no hazard tile. */
  function lineSafe(arena, x0, y0, x1, y1) {
    var dx = x1 - x0, dy = y1 - y0, n = Math.floor(Math.max(Math.abs(dx), Math.abs(dy)) / 256) + 1;
    for (var i = 0; i <= n; i++) if (E.tileAt(arena, Math.floor((x0 + Math.trunc(dx * i / n)) / U), Math.floor((y0 + Math.trunc(dy * i / n)) / U)) === 2) return false;
    return true;
  }
  /** Last line of defence: never step from safe ground onto a hazard tile (look ahead about half a tile). */
  function avoidHazard(st, e, mx, my) {
    if (!mx && !my) return [mx, my];
    var a = st.arena;
    function bad(ax, ay) { return E.tileAt(a, Math.floor((e.x + ax * 520) / U), Math.floor((e.y + ay * 520) / U)) === 2; }
    if (!bad(mx, my)) return [mx, my];
    if (mx && !bad(mx, 0)) return [mx, 0];
    if (my && !bad(0, my)) return [0, my];
    return [0, 0];
  }

  // ------------------------------------------------------------------------------------------ navigation (bounded A* on the tile grid)
  function Nav(arena) {
    this.arena = arena; this.w = arena.w; this.h = arena.h; var n = arena.w * arena.h;
    this.g = new Int32Array(n); this.from = new Int32Array(n); this.mark = new Int32Array(n); this.stamp = 0;
    this.heap = new Int32Array(n * 4 + 8); this.hk = new Int32Array(n * 4 + 8); this.hn = 0;
    this.expansions = 0; this.searches = 0; this.allowHazard = false;
  }
  Nav.prototype.walkable = function (tx, ty) { var t = E.tileAt(this.arena, tx, ty); return t !== 1 && (this.allowHazard || t !== 2); };
  Nav.prototype.cost = function (tx, ty) { return E.tileAt(this.arena, tx, ty) === 2 ? 10 : 1; };
  Nav.prototype.push = function (node, key) {
    var i = this.hn++, h = this.heap, k = this.hk;
    while (i > 0) { var p = (i - 1) >> 1; if (k[p] <= key) break; h[i] = h[p]; k[i] = k[p]; i = p; }
    h[i] = node; k[i] = key;
  };
  Nav.prototype.pop = function () {
    var h = this.heap, k = this.hk, top = h[0], node = h[--this.hn], key = k[this.hn], n = this.hn, i = 0;
    while (true) {
      var c = i * 2 + 1; if (c >= n) break;
      if (c + 1 < n && k[c + 1] < k[c]) c++;
      if (k[c] >= key) break;
      h[i] = h[c]; k[i] = k[c]; i = c;
    }
    h[i] = node; k[i] = key; return top;
  };
  /** Path as a list of [tx, ty] from start to goal (excluding start), or null. maxExp bounds the work; returns the best partial path if cut off. */
  Nav.prototype.find = function (sx, sy, gx, gy, maxExp) {
    var w = this.w; this.searches++;
    if (!this.walkable(gx, gy)) { var n = this.nearest(gx, gy); if (!n) return null; gx = n[0]; gy = n[1]; }
    var start = sy * w + sx, goal = gy * w + gx;
    var savedHazard = this.allowHazard;
    if (E.tileAt(this.arena, sx, sy) === 2) this.allowHazard = true;      // standing in hazard: the way out may have to cross more of it
    if (start === goal) { this.allowHazard = savedHazard; var z = []; z.complete = true; return z; }
    this.stamp++; this.hn = 0;
    var stamp = this.stamp, g = this.g, from = this.from, mark = this.mark, exp = 0, best = start, bestH = 1e9;
    mark[start] = stamp; g[start] = 0; from[start] = -1; this.push(start, 0);
    var dirs = [1, 0, -1, 0, 0, 1, 0, -1, 1, 1, 1, -1, -1, 1, -1, -1];
    while (this.hn > 0) {
      var cur = this.pop(), cx = cur % w, cy = (cur / w) | 0;
      if (cur === goal) { best = goal; break; }
      if (++exp > maxExp) break;
      for (var d = 0; d < 16; d += 2) {
        var dx = dirs[d], dy = dirs[d + 1], nx = cx + dx, ny = cy + dy;
        if (!this.walkable(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!this.walkable(cx + dx, cy) || !this.walkable(cx, cy + dy))) continue;   // no corner cutting
        var ni = ny * w + nx, ng = g[cur] + (dx !== 0 && dy !== 0 ? 14 : 10) * this.cost(nx, ny);
        if (mark[ni] === stamp && g[ni] <= ng) continue;
        mark[ni] = stamp; g[ni] = ng; from[ni] = cur;
        var ax = Math.abs(gx - nx), ay = Math.abs(gy - ny), hh = 10 * (ax + ay) - 6 * Math.min(ax, ay);
        if (hh < bestH) { bestH = hh; best = ni; }
        this.push(ni, ng + hh);
      }
    }
    this.expansions += exp;
    this.allowHazard = savedHazard;
    var path = [], c = best;
    while (c !== start && c >= 0) { path.push([c % w, (c / w) | 0]); c = from[c]; }
    path.reverse(); path.complete = best === goal;
    return path;
  };
  Nav.prototype.nearest = function (tx, ty) {
    for (var r = 1; r < 6; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) if (this.walkable(tx + dx, ty + dy)) return [tx + dx, ty + dy];
    return null;
  };

  // ------------------------------------------------------------------------------------------ bot state and behaviour
  function tileOf(v) { return Math.floor(v / U); }
  function createBot(st, e, difficulty, opts) {
    var params = resolveParams(difficulty), mult = (opts && opts.intervalMult) || 1;
    params.baseInterval = params.interval; params.interval = Math.max(1, Math.round(params.interval * mult));
    return {
      id: e.id, difficulty: params.name, p: params, rng: { s: E.mixSeed(st.seed, 1000 + e.id) },
      nextDecision: e.id % params.interval, mem: {}, seenSince: {}, lastSeenTick: {}, target: 0, path: null, pathGoal: null, pathTick: -999,
      cmd: { mode: 'wander', gx: e.x, gy: e.y, tx: 0, ty: 0, targetId: 0, strafe: 0, strafeUntil: 0, block: false, attack: false, aim: e.angle, aimNoise: 0 },
      lastPos: { x: e.x, y: e.y, tick: 0 }, stuck: 0, unstick: 0, unstickDir: [0, 0], stuckEvents: 0, wanderGoal: null, wanderTick: 0,
      decisions: 0, decisionNs: 0, maxDecisionNs: 0, model: (difficulty && typeof difficulty === 'object' && difficulty.model) || null, modelOk: false, pmem: {}, lastInput: null
    };
  }
  function chance(rng, pct) { return E.rngInt(rng, 100) < pct; }

  /** Full decision: look, remember, choose a target and a plan. Cost is bounded and counted. */
  function decide(st, bot, e, nav, budget) {
    var p = bot.p, rng = bot.rng, seen = perceive(st, e, p), tick = st.tick, i, cmd = bot.cmd;
    bot.decisions++;
    for (i = 0; i < seen.length; i++) {
      var s = seen[i];
      if (bot.seenSince[s.id] === undefined || tick - bot.lastSeenTick[s.id] > 10) bot.seenSince[s.id] = tick;
      bot.lastSeenTick[s.id] = tick; bot.mem[s.id] = { x: s.x, y: s.y, tick: tick, team: s.team, hp: s.hp, angle: s.angle, swing: s.swing, blocking: s.blocking };
    }
    // candidates: enemies the bot has noticed for long enough (reaction time), seen now or remembered recently
    var best = null, bestScore = 1e18, visibleNow = false, ids = Object.keys(bot.mem);
    for (i = 0; i < ids.length; i++) {
      var id = +ids[i], m = bot.mem[id], age = tick - m.tick;
      if (st.rules.teams && m.team === e.team) continue;
      if (age > p.memory) { delete bot.mem[id]; continue; }
      if (age > 0 && Math.abs(m.x - e.x) < 1.2 * U && Math.abs(m.y - e.y) < 1.2 * U) { delete bot.mem[id]; continue; }   // went there, nobody home
      if (tick - bot.seenSince[id] < p.reaction && age === 0) continue;
      var dx = m.x - e.x, dy = m.y - e.y, d = E.isqrt(dx * dx + dy * dy), score = d / 100 + m.hp / 4 + age * 3;
      if (bot.target === id) score -= 25;                        // hysteresis: do not flip between targets
      if (st.rules.teams) score -= teammatesNear(st, e, m) * 12;   // team focus: finish what the team already engages
      if (score < bestScore) { bestScore = score; best = { id: id, m: m, age: age, d: d }; }
    }
    if (best) { bot.target = best.id; visibleNow = best.age === 0; } else bot.target = 0;
    // choose a plan
    cmd.block = false; cmd.attack = false;
    if (bot.unstick > 0) { cmd.mode = 'unstick'; }
    else if (best && visibleNow) {
      var m2 = best.m, rng2 = st.rules.meleeRange;
      cmd.mode = 'engage'; cmd.targetId = best.id; cmd.tx = m2.x; cmd.ty = m2.y;
      if (bot.aimTick !== tick) { cmd.aimNoise = E.rngInt(rng, 2 * p.aimErr + 1) - p.aimErr; bot.aimTick = tick; }
      var facingUs = Math.abs(E.angleDiff(E.angleTo(e.x - m2.x, e.y - m2.y), m2.angle)) <= 40;
      var threatened = facingUs && best.d < rng2 * 1.5;
      if (threatened && e.cooldownUntil > tick + 1 && chance(rng, p.blockProb)) cmd.block = true;
      else if (threatened && p.blockProb >= 60 && chance(rng, 25)) cmd.block = true;
      if (tick >= cmd.strafeUntil) {                              // strafe around the target to dodge and to force it to turn
        cmd.strafe = chance(rng, p.strafeProb) ? (chance(rng, 50) ? 1 : -1) : 0;
        cmd.strafeUntil = tick + 15 + E.rngInt(rng, 25);
      }
      cmd.attack = best.d <= rng2 * 0.98 && chance(rng, p.attackProb);
      cmd.direct = clearLine(st.arena, e.x, e.y, m2.x, m2.y) && lineSafe(st.arena, e.x, e.y, m2.x, m2.y);
      if (!cmd.direct) setGoal(st, bot, e, nav, tileOf(m2.x), tileOf(m2.y), budget);   // body-width line is blocked: take a real route
    } else if (best) {                                              // remembered enemy: go and look where it was
      cmd.mode = 'chase'; cmd.targetId = best.id; cmd.tx = best.m.x; cmd.ty = best.m.y; cmd.strafe = 0;
      setGoal(st, bot, e, nav, tileOf(best.m.x), tileOf(best.m.y), budget);
    } else {                                                        // nothing known: patrol
      cmd.mode = 'wander'; cmd.targetId = 0; cmd.strafe = 0;
      var wg = bot.wanderGoal, tx = tileOf(e.x), ty = tileOf(e.y);
      if (!wg || (Math.abs(wg[0] - tx) <= 1 && Math.abs(wg[1] - ty) <= 1) || tick - bot.wanderTick > 200) {
        for (var tries = 0; tries < 12; tries++) {
          var gx = 1 + E.rngInt(rng, st.arena.w - 2), gy = 1 + E.rngInt(rng, st.arena.h - 2);
          if (E.tileAt(st.arena, gx, gy) === 0 && Math.abs(gx - tx) + Math.abs(gy - ty) > 6) { wg = [gx, gy]; break; }
        }
        bot.wanderGoal = wg; bot.wanderTick = tick;
      }
      if (wg) setGoal(st, bot, e, nav, wg[0], wg[1], budget);
    }
    return best;
  }
  function findEntity(st, id) { for (var i = 0; i < st.entities.length; i++) if (st.entities[i].id === id) return st.entities[i]; return null; }
  function teammatesNear(st, e, m) {
    var n = 0;
    for (var i = 0; i < st.entities.length; i++) {
      var o = st.entities[i];
      if (o === e || !o.alive || o.team !== e.team) continue;
      var dx = o.x - m.x, dy = o.y - m.y; if (dx * dx + dy * dy < 16 * U * U) n++;
    }
    return n;
  }
  /** Reuse the cached route while it is young and still ends near the goal; otherwise search (bounded). */
  function setGoal(st, bot, e, nav, gx, gy, budget) {
    var tick = st.tick, pg = bot.pathGoal, reuse = bot.path && bot.path.length && pg && Math.abs(pg[0] - gx) + Math.abs(pg[1] - gy) <= 2 && tick - bot.pathTick < bot.p.repath;
    if (reuse) return;
    if (budget && budget.paths <= 0) return;                         // shared per-tick path budget: keep the old route
    if (budget) budget.paths--;
    var exp = budget ? budget.expand : 600, path = nav.find(tileOf(e.x), tileOf(e.y), gx, gy, exp);
    bot.hazardOk = false;
    if (!path || !path.complete) {                                  // no hazard-free route: only then accept one across hazard tiles
      nav.allowHazard = true; var p2 = nav.find(tileOf(e.x), tileOf(e.y), gx, gy, exp); nav.allowHazard = false;
      if (p2 && p2.complete) { path = p2; bot.hazardOk = true; }
    }
    bot.path = path;
    bot.pathGoal = [gx, gy]; bot.pathTick = tick;
  }
  function steer(dx, dy) {
    // both axes whenever they are outside a small dead-zone: lateral offsets get corrected, so a bot never stalls on a wall corner
    return [dx > 90 ? 1 : dx < -90 ? -1 : 0, dy > 90 ? 1 : dy < -90 ? -1 : 0];
  }

  /** Follow the cached route: skip reached waypoints, cut corners when the body-width line is clear. Returns [mx, my, aimAngle]. */
  function follow(st, bot, e) {
    var path = bot.path, tx = path[0][0] * U + (U >> 1), ty = path[0][1] * U + (U >> 1);
    while (path.length > 1 && Math.abs(tx - e.x) < 300 && Math.abs(ty - e.y) < 300) { path.shift(); tx = path[0][0] * U + (U >> 1); ty = path[0][1] * U + (U >> 1); }
    for (var k = Math.min(path.length - 1, 5); k > 0; k--) {
      var wx = path[k][0] * U + (U >> 1), wy = path[k][1] * U + (U >> 1);
      if (clearLine(st.arena, e.x, e.y, wx, wy) && (bot.hazardOk || lineSafe(st.arena, e.x, e.y, wx, wy))) { path.splice(0, k); tx = wx; ty = wy; break; }
    }
    var sv = steer(tx - e.x, ty - e.y), aim = E.angleTo(tx - e.x, ty - e.y);
    if (path.length === 1 && Math.abs(tx - e.x) < 300 && Math.abs(ty - e.y) < 300) bot.path = null;
    return [sv[0], sv[1], aim];
  }

  /** Cheap per-tick part: turn, follow the route, attack. No searching, no scanning. Returns an engine input. */
  function act(st, bot, e) {
    var p = bot.p, cmd = bot.cmd, tick = st.tick, mx = 0, my = 0, aimTo = e.angle, attack = false, block = cmd.block;
    // stuck monitor every 10 ticks
    if (tick - bot.lastPos.tick >= 10) {
      var mdx = e.x - bot.lastPos.x, mdy = e.y - bot.lastPos.y, moved = mdx * mdx + mdy * mdy;
      if (bot.wantsMove && moved < 250 * 250 && bot.unstick <= 0) {
        if (++bot.stuck >= 2) {
          bot.stuck = 0; bot.stuckEvents++; bot.unstick = 14; bot.path = null; bot.pathGoal = null; bot.wanderGoal = null;
          var r = E.rngInt(bot.rng, 8); bot.unstickDir = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]][r];
        }
      } else if (moved >= 250 * 250) bot.stuck = 0;
      bot.lastPos = { x: e.x, y: e.y, tick: tick };
    }
    bot.wantsMove = false;
    if (bot.path && bot.path.length) {                                       // a route whose next step is far away is stale (respawn, shove)
      var w0 = bot.path[0];
      if (Math.abs(w0[0] - tileOf(e.x)) > 3 || Math.abs(w0[1] - tileOf(e.y)) > 3) { bot.path = null; bot.pathGoal = null; bot.nextDecision = tick; }
    }
    if (bot.unstick > 0) {
      bot.unstick--; mx = bot.unstickDir[0]; my = bot.unstickDir[1]; bot.wantsMove = true;
    } else if (cmd.mode === 'engage') {
      var dx = cmd.tx - e.x, dy = cmd.ty - e.y, d = E.isqrt(dx * dx + dy * dy), range = st.rules.meleeRange;
      aimTo = (E.angleTo(dx, dy) + cmd.aimNoise) & 255;
      if (d > range * 0.8 && !cmd.direct && bot.path && bot.path.length) {       // blocked line: follow the route toward the target
        var f = follow(st, bot, e); mx = f[0]; my = f[1]; bot.wantsMove = mx !== 0 || my !== 0;
      } else if (d > range * 0.8 || !cmd.direct) {                                  // close the distance
        var s = steer(dx, dy); mx = s[0]; my = s[1]; bot.wantsMove = true;
      } else if (cmd.strafe !== 0) {                                         // circle the target
        var side = cmd.strafe, px = Math.trunc(-dy * side * 256 / (d || 1)), py = Math.trunc(dx * side * 256 / (d || 1));
        var s2 = steer(px, py); mx = s2[0]; my = s2[1];
      } else if (d < range * 0.35) { var s3 = steer(-dx, -dy); mx = s3[0]; my = s3[1]; }
      attack = cmd.attack && Math.abs(E.angleDiff(e.angle, E.angleTo(dx, dy))) <= p.tol + p.aimErr / 2 && d <= range;
      if (block && tick < e.cooldownUntil) attack = false;
    } else if (bot.path && bot.path.length) {
      var f2 = follow(st, bot, e); mx = f2[0]; my = f2[1]; aimTo = f2[2]; bot.wantsMove = mx !== 0 || my !== 0;
    } else {
      aimTo = (e.angle + 6) & 255;                                           // look around while idle
    }
    // turning is rate limited (a slow bot cannot snap onto a target)
    var diff = E.angleDiff(aimTo, e.angle), step = Math.max(-p.turn, Math.min(p.turn, diff)), aim = (e.angle + step) & 255;
    if (E.tileAt(st.arena, tileOf(e.x), tileOf(e.y)) !== 2 && !bot.hazardOk) { var sf = avoidHazard(st, e, mx, my); mx = sf[0]; my = sf[1]; }
    // hazard escape overrides everything
    if (E.tileAt(st.arena, tileOf(e.x), tileOf(e.y)) === 2) { var c = nearestSafe(st, e); if (c) { var s5 = steer(c[0] - e.x, c[1] - e.y); mx = s5[0]; my = s5[1]; } }
    return { mx: mx, my: my, aim: aim, attack: attack && Math.abs(E.angleDiff(aim, E.angleTo(cmd.tx - e.x, cmd.ty - e.y))) <= E.DEFAULTS.meleeArc, block: block };
  }
  function nearestSafe(st, e) {
    var tx = tileOf(e.x), ty = tileOf(e.y);
    for (var r = 1; r < 8; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++)
      if (E.tileAt(st.arena, tx + dx, ty + dy) === 0) return [(tx + dx) * U + (U >> 1), (ty + dy) * U + (U >> 1)];
    return null;
  }

  // ------------------------------------------------------------------------------------------ director: schedule and budget for all bots
  /**
   * createDirector(st, {bots: {entityId: difficulty}}, limits)
   * limits: {intervalMult, maxDecisionsPerTick, pathsPerTick, expandPerPath, clock}
   * inputs(st) returns {entityId: input} for every bot entity; stats track decision counts, path work and (if clock given) time.
   */
  function createDirector(st, spec, limits) {
    limits = limits || {};
    var nav = new Nav(st.arena), bots = {}, list = [], stats = { inferences: 0, modelBots: 0, fallbackBots: 0, decisions: 0, deferred: 0, ticks: 0, pathSearches: 0, expansions: 0, stuckEvents: 0, decisionNs: 0, maxDecisionNs: 0 };
    var clock = limits.clock || null;
    for (var i = 0; i < st.entities.length; i++) {
      var e = st.entities[i], diff = spec.bots[e.id];
      if (diff === undefined) continue;
      var b = createBot(st, e, diff, limits); bots[e.id] = b; list.push(b);
      if (b.model) { b.modelOk = !!(policy && policy.usable(b.model)); if (b.modelOk) stats.modelBots++; else stats.fallbackBots++; }      // an unusable model plays as the rule-based bot
    }
    var maxDec = limits.maxDecisionsPerTick || 99, rot = 0;
    return {
      bots: bots, nav: nav, stats: stats,
      /** Live device-limit change (frame time monitor): scales every bot's decision interval, never below 1 tick. */
      setIntervalMult: function (m) { m = Math.max(1, Math.min(8, +m || 1)); for (var q = 0; q < list.length; q++) list[q].p.interval = Math.max(1, Math.round(list[q].p.baseInterval * m)); },
      inputs: function (state) {
        var out = {}, budget = { paths: limits.pathsPerTick || 99, expand: limits.expandPerPath || 600 }, decided = 0, n = list.length, k;
        stats.ticks++;
        for (var j = 0; j < n; j++) {                       // rotate the start so no bot is always last in line under a tight budget
          k = (j + rot) % n;
          var bot = list[k], ent = findEntity(state, bot.id);
          if (!ent || !ent.alive) { bot.dead = true; out[bot.id] = E.sanitizeInput(null); continue; }
          if (bot.dead) { bot.dead = false; resetBot(state, bot, ent); }
          if (bot.modelOk) {                                  // trained policy: bounded inference on the bot's own schedule
            if (state.tick >= bot.nextDecision) {
              var q0 = clock ? clock() : 0;
              var action = policy.decode(policy.infer(bot.model, policy.observe(state, ent, bot.pmem)));
              bot.lastInput = policy.toInput(action, ent.angle); bot.nextDecision = state.tick + bot.p.interval; stats.inferences++;
              if (clock) { var dq = clock() - q0; stats.decisionNs += dq; if (dq > stats.maxDecisionNs) stats.maxDecisionNs = dq; }
            }
            out[bot.id] = bot.lastInput ? { mx: bot.lastInput.mx, my: bot.lastInput.my, aim: bot.lastInput.aim, attack: bot.lastInput.attack, block: bot.lastInput.block } : E.sanitizeInput(null);
            continue;
          }
          if (state.tick >= bot.nextDecision) {
            if (decided < maxDec) {
              var t0 = clock ? clock() : 0;
              decide(state, bot, ent, nav, budget); decided++; stats.decisions++;
              bot.nextDecision = state.tick + bot.p.interval;
              if (clock) { var dt = clock() - t0; stats.decisionNs += dt; if (dt > stats.maxDecisionNs) stats.maxDecisionNs = dt; }
            } else stats.deferred++;                         // over budget: the old plan keeps running, the decision waits
          }
          out[bot.id] = act(state, bot, ent);
        }
        rot = (rot + 1) % Math.max(1, n);
        stats.pathSearches = nav.searches; stats.expansions = nav.expansions;
        var se = 0; for (var q = 0; q < list.length; q++) se += list[q].stuckEvents; stats.stuckEvents = se;
        return out;
      }
    };
  }

  function resetBot(st, bot, e) {                                    // back from the dead: forget routes and what was seen before
    bot.path = null; bot.pathGoal = null; bot.mem = {}; bot.seenSince = {}; bot.lastSeenTick = {}; bot.target = 0; bot.unstick = 0; bot.stuck = 0;
    bot.pmem = {}; bot.lastInput = null;
    bot.wanderGoal = null; bot.lastPos = { x: e.x, y: e.y, tick: st.tick }; bot.nextDecision = st.tick; bot.cmd.mode = 'wander';
  }

  /** Rule-based bot used when a model is missing or invalid. It is a behaviour bot, not a trained model. */
  var FALLBACK_DIFFICULTY = 'normal';

  return { registerPolicy: registerPolicy, DIFFICULTY: DIFFICULTY, DIFFICULTY_ORDER: DIFFICULTY_ORDER, OVERRIDE_RANGES: OVERRIDE_RANGES, resolveParams: resolveParams, FALLBACK_DIFFICULTY: FALLBACK_DIFFICULTY, perceive: perceive, clearLine: clearLine, Nav: Nav, createDirector: createDirector };
});
