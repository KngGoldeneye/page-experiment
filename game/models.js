/*
 * PvP Arena models: observation/action spec, strict validation of untrusted model files, bounded MLP inference, and the policy hook for bots.
 * A model is DATA: numbers in a fixed JSON shape. Nothing in an imported file is ever executed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../engine/engine.js'), require('../bots/bots.js'));
  else root.PvpModels = factory(root.PvpEngine, root.PvpBots);
})(typeof self !== 'undefined' ? self : this, function (E, B) {
  'use strict';
  var U = E.U;
  var N_OBS = 27, N_ACT = 20, OBS_SPEC = 'obs-v1-27', ACT_SPEC = 'act-v1-20', FORMAT = 'mlp-v1';
  var MAX_BYTES = 256 * 1024, MAX_LAYERS = 4, MAX_DIM = 64, MAX_PARAMS = 20000, MAX_W = 100, MAX_MACS = 20000;
  var TURN = [-32, -16, -6, 0, 6, 16, 32];                       // heading change per decision, in byte-angles
  var ACTIVATIONS = { tanh: 1, relu: 1, linear: 1 };
  var META_KEYS = { trainer: 40, seed: 0, generations: 0, baseline: 40, winRate: 0, games: 0, scenarios: 40, engine: 0, trainedAt: 0, note: 80 };

  // ------------------------------------------------------------------------------------------ validation (the only way a model enters the game)
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fail(msg) { return { ok: false, error: msg }; }
  function onlyKeys(o, keys, what) { for (var k in o) if (keys.indexOf(k) < 0) return what + ' has an unknown field "' + String(k).slice(0, 20) + '"'; return null; }
  /** o is parsed JSON (untrusted). Returns {ok, model} with a clean copy, or {ok:false, error}. Never throws. */
  function validate(o) {
    try {
      if (!o || typeof o !== 'object' || Array.isArray(o)) return fail('not a model');
      var e = onlyKeys(o, ['pvpModel', 'format', 'name', 'engine', 'obsSpec', 'actSpec', 'layers', 'meta'], 'model'); if (e) return fail(e);
      if (o.pvpModel !== 1) return fail('unsupported model version');
      if (o.format !== FORMAT) return fail('unsupported model format');
      if (o.engine !== E.VERSION) return fail('made for a different engine version');
      if (o.obsSpec !== OBS_SPEC || o.actSpec !== ACT_SPEC) return fail('observation or action layout does not match this game');
      var name = typeof o.name === 'string' ? o.name.replace(/[\u0000-\u001f\u007f<>]/g, '').trim() : ''; if (name.length < 1 || name.length > 40) return fail('name must be 1 to 40 characters');
      if (!Array.isArray(o.layers) || o.layers.length < 1 || o.layers.length > MAX_LAYERS) return fail('1 to ' + MAX_LAYERS + ' layers are allowed');
      var params = 0, macs = 0, prev = N_OBS, layers = [];
      for (var i = 0; i < o.layers.length; i++) {
        var L = o.layers[i]; if (!L || typeof L !== 'object' || Array.isArray(L)) return fail('layer ' + i + ' is invalid');
        e = onlyKeys(L, ['in', 'out', 'act', 'w', 'b'], 'layer ' + i); if (e) return fail(e);
        if (!Number.isInteger(L.in) || !Number.isInteger(L.out) || L.in < 1 || L.out < 1 || L.in > MAX_DIM || L.out > MAX_DIM) return fail('layer ' + i + ' size must be 1 to ' + MAX_DIM);
        if (L.in !== prev) return fail('layer ' + i + ' input size does not match the previous layer');
        if (typeof L.act !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIVATIONS, L.act)) return fail('layer ' + i + ' has an unsupported activation');
        if (!Array.isArray(L.w) || L.w.length !== L.in * L.out) return fail('layer ' + i + ' weights have the wrong length');
        if (!Array.isArray(L.b) || L.b.length !== L.out) return fail('layer ' + i + ' biases have the wrong length');
        params += L.w.length + L.b.length; macs += L.w.length; if (params > MAX_PARAMS) return fail('too many parameters (limit ' + MAX_PARAMS + ')');
        var w = new Array(L.w.length), b = new Array(L.b.length), k;
        for (k = 0; k < L.w.length; k++) { var x = L.w[k]; if (!isNum(x) || x > MAX_W || x < -MAX_W) return fail('layer ' + i + ' has a weight that is not a sensible number'); w[k] = x; }
        for (k = 0; k < L.b.length; k++) { var y = L.b[k]; if (!isNum(y) || y > MAX_W || y < -MAX_W) return fail('layer ' + i + ' has a bias that is not a sensible number'); b[k] = y; }
        layers.push({ in: L.in, out: L.out, act: L.act, w: w, b: b }); prev = L.out;
      }
      if (prev !== N_ACT) return fail('the last layer must produce ' + N_ACT + ' outputs');
      if (macs > MAX_MACS) return fail('too slow for a phone (limit ' + MAX_MACS + ' multiplications per decision)');
      var meta = {};
      if (o.meta !== undefined) {
        if (!o.meta || typeof o.meta !== 'object' || Array.isArray(o.meta)) return fail('meta must be an object');
        for (var mk in o.meta) {
          if (!Object.prototype.hasOwnProperty.call(META_KEYS, mk)) return fail('meta has an unknown field');
          var mv = o.meta[mk]; if (META_KEYS[mk] === 0) { if (!isNum(mv)) return fail('meta.' + mk + ' must be a number'); meta[mk] = mv; }
          else { if (typeof mv !== 'string' || mv.length > META_KEYS[mk]) return fail('meta.' + mk + ' must be short text'); meta[mk] = mv.replace(/[\u0000-\u001f\u007f<>]/g, ''); }
        }
      }
      return { ok: true, model: { pvpModel: 1, format: FORMAT, name: name, engine: E.VERSION, obsSpec: OBS_SPEC, actSpec: ACT_SPEC, layers: layers, meta: meta }, params: params, macs: macs };
    } catch (err) { return fail('could not read the model'); }
  }
  /** Raw text from a file or paste. Size is checked before parsing. */
  function validateText(text) {
    if (typeof text !== 'string') return fail('not text');
    if (text.length > MAX_BYTES) return fail('file is larger than ' + Math.round(MAX_BYTES / 1024) + ' KB');
    var o; try { o = JSON.parse(text); } catch (err) { return fail('not valid JSON'); }
    return validate(o);
  }
  function toJSON(model) { return JSON.stringify({ pvpModel: 1, format: FORMAT, name: model.name, engine: model.engine, obsSpec: OBS_SPEC, actSpec: ACT_SPEC, layers: model.layers.map(function (L) { return { in: L.in, out: L.out, act: L.act, w: L.w.map(round4), b: L.b.map(round4) }; }), meta: model.meta || {} }); }
  function round4(x) { return Math.round(x * 10000) / 10000; }

  // ------------------------------------------------------------------------------------------ inference
  function infer(model, obs) {
    var x = obs, i, o, k;
    for (i = 0; i < model.layers.length; i++) {
      var L = model.layers[i], y = new Array(L.out), w = L.w, n = L.in;
      for (o = 0; o < L.out; o++) {
        var s = L.b[o], base = o * n;
        for (k = 0; k < n; k++) s += w[base + k] * x[k];
        y[o] = L.act === 'tanh' ? Math.tanh(s) : L.act === 'relu' ? (s > 0 ? s : 0) : s;
      }
      x = y;
    }
    return x;
  }
  function argmax(a, from, n) { var best = from, bv = a[from]; for (var i = 1; i < n; i++) if (a[from + i] > bv) { bv = a[from + i]; best = from + i; } return best - from; }
  /** Output vector (20 numbers) -> discrete action. Heads: move 9, turn 7, attack 2, block 2. */
  function decode(out) { return { move: argmax(out, 0, 9), turn: argmax(out, 9, 7), attack: argmax(out, 16, 2) === 1, block: argmax(out, 18, 2) === 1 }; }

  // ------------------------------------------------------------------------------------------ observation (what the policy is allowed to know)
  var PERCEPTION = { viewTiles: 12, fov: 80, closeAware: 4 };
  function rayDist(arena, x, y, ang) {                                   // distance to the first wall along a ray, 0..1 over 8 tiles
    var cx = E.cos(ang), cy = E.sin(ang);
    for (var d = 128; d <= 8 * U; d += 256) if (E.tileAt(arena, Math.floor((x + (cx * d >> 10)) / U), Math.floor((y + (cy * d >> 10)) / U)) === 1) return d / (8 * U);
    return 1;
  }
  function clamp1(v) { return v > 1 ? 1 : v < -1 ? -1 : v; }
  function fwdSide(e, dx, dy) { var c = E.cos(e.angle), s = E.sin(e.angle); return [((dx * c + dy * s) >> 10), ((-dx * s + dy * c) >> 10)]; }
  /** mem: {x, y, tick} last seen enemy (kept by the caller). Returns a Float array of length N_OBS. */
  function observe(st, e, mem) {
    var o = new Array(N_OBS), i, vis = B.perceive(st, e, PERCEPTION).filter(function (v) { return !(st.rules.teams && v.team === e.team); }), range = 12 * U;
    vis.sort(function (a, b) { return ((a.x - e.x) * (a.x - e.x) + (a.y - e.y) * (a.y - e.y)) - ((b.x - e.x) * (b.x - e.x) + (b.y - e.y) * (b.y - e.y)); });
    o[0] = e.hp / st.rules.hp; o[1] = Math.max(0, e.cooldownUntil - st.tick) / st.rules.cooldown; o[2] = e.blocking ? 1 : 0;
    for (i = 0; i < 8; i++) o[3 + i] = rayDist(st.arena, e.x, e.y, e.angle + i * 32);
    var a = vis[0];
    if (a) {
      var dx = a.x - e.x, dy = a.y - e.y, fs = fwdSide(e, dx, dy), d = E.isqrt(dx * dx + dy * dy), toUs = E.angleTo(-dx, -dy);
      o[11] = 1; o[12] = clamp1(fs[0] / range); o[13] = clamp1(fs[1] / range); o[14] = Math.min(1, d / range); o[15] = a.hp / st.rules.hp; o[16] = E.cos(toUs - a.angle) / 1024; o[17] = a.blocking ? 1 : 0; o[18] = a.swing > 0 ? 1 : 0;
      if (mem) { mem.x = a.x; mem.y = a.y; mem.tick = st.tick; }
    } else for (i = 11; i <= 18; i++) o[i] = 0;
    var b = vis[1];
    if (b) { var fb = fwdSide(e, b.x - e.x, b.y - e.y); o[19] = 1; o[20] = clamp1(fb[0] / range); o[21] = clamp1(fb[1] / range); } else { o[19] = 0; o[20] = 0; o[21] = 0; }
    o[22] = E.tileAt(st.arena, Math.floor(e.x / U), Math.floor(e.y / U)) === 2 ? 1 : 0;
    o[23] = E.tileAt(st.arena, Math.floor((e.x + (E.cos(e.angle) * 600 >> 10)) / U), Math.floor((e.y + (E.sin(e.angle) * 600 >> 10)) / U)) === 2 ? 1 : 0;
    if (!a && mem && mem.tick !== undefined && st.tick - mem.tick <= 100) { var fm = fwdSide(e, mem.x - e.x, mem.y - e.y); o[24] = 1; o[25] = clamp1(fm[0] / range); o[26] = clamp1(fm[1] / range); } else { o[24] = 0; o[25] = 0; o[26] = 0; }
    return o;
  }

  /** Action -> engine input, anchored to the heading at decision time. */
  function toInput(act, heading) {
    var aim = (heading + TURN[act.turn]) & 255, mx = 0, my = 0;
    if (act.move > 0) { var ang = (heading + (act.move - 1) * 32) & 255, c = E.cos(ang) / 1024, s = E.sin(ang) / 1024; mx = c > 0.38 ? 1 : c < -0.38 ? -1 : 0; my = s > 0.38 ? 1 : s < -0.38 ? -1 : 0; }
    return { mx: mx, my: my, aim: aim, attack: act.attack, block: act.block };
  }

  // ------------------------------------------------------------------------------------------ building models (used by the trainer and tests)
  /** sizes e.g. [27, 24, 24, 20]. rngNext() -> uint32. Small random weights. */
  function randomModel(sizes, rng, name) {
    var layers = [];
    for (var i = 0; i < sizes.length - 1; i++) {
      var inn = sizes[i], out = sizes[i + 1], w = [], b = [];
      for (var k = 0; k < inn * out; k++) w.push(((rng() / 4294967296) * 2 - 1) * (1 / Math.sqrt(inn)));
      for (var j = 0; j < out; j++) b.push(0);
      layers.push({ in: inn, out: out, act: i === sizes.length - 2 ? 'linear' : 'tanh', w: w, b: b });
    }
    return { pvpModel: 1, format: FORMAT, name: name || 'random', engine: E.VERSION, obsSpec: OBS_SPEC, actSpec: ACT_SPEC, layers: layers, meta: {} };
  }
  function flatten(model) { var v = []; model.layers.forEach(function (L) { for (var i = 0; i < L.w.length; i++) v.push(L.w[i]); for (var j = 0; j < L.b.length; j++) v.push(L.b[j]); }); return v; }
  function withWeights(model, vec) { var p = 0; return Object.assign({}, model, { layers: model.layers.map(function (L) { var w = vec.slice(p, p + L.w.length); p += L.w.length; var b = vec.slice(p, p + L.b.length); p += L.b.length; return { in: L.in, out: L.out, act: L.act, w: w, b: b }; }) }); }

  // The bot director calls this to run a model bot. Plain functions so bots.js stays free of model code.
  B.registerPolicy({
    observe: observe, infer: infer, decode: decode, toInput: toInput, maxMacs: MAX_MACS,
    usable: function (m) { return !!(m && m.layers && validate(m).ok); }
  });

  return { N_OBS: N_OBS, N_ACT: N_ACT, OBS_SPEC: OBS_SPEC, ACT_SPEC: ACT_SPEC, FORMAT: FORMAT, MAX_BYTES: MAX_BYTES, MAX_PARAMS: MAX_PARAMS, MAX_LAYERS: MAX_LAYERS, MAX_DIM: MAX_DIM, MAX_MACS: MAX_MACS, TURN: TURN,
    validate: validate, validateText: validateText, toJSON: toJSON, infer: infer, decode: decode, observe: observe, toInput: toInput, randomModel: randomModel, flatten: flatten, withWeights: withWeights };
});
