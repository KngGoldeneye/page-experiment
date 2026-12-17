/* PvP Arena: storage, device tier and validation of everything that is stored or imported. No network. */
(function (root) {
  'use strict';
  var E = root.PvpEngine, B = root.PvpBots, A = root.PvpArenas;
  var NS = 'pvp.v1.', MAX_JSON = 64 * 1024;

  function crc32(str) {
    var c, crc = 0xFFFFFFFF, i, k;
    if (!crc32.t) { crc32.t = []; for (i = 0; i < 256; i++) { c = i; for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); crc32.t[i] = c >>> 0; } }
    for (i = 0; i < str.length; i++) crc = crc32.t[(crc ^ str.charCodeAt(i)) & 255] ^ (crc >>> 8);
    return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16);
  }

  // ------------------------------------------------------------------------------------------ Store: checksummed, with a last-good backup
  var Store = {
    mem: null,
    ls: function () { try { return root.localStorage; } catch (e) { return null; } },
    unwrap: function (raw) {
      if (!raw || raw.length > 4 * MAX_JSON) return undefined;
      try { var o = JSON.parse(raw); if (o && typeof o.s === 'string' && o.s === crc32(JSON.stringify(o.d))) return o.d; } catch (e) {}
      return undefined;
    },
    /** Returns the stored value, the backup if the main copy is damaged, or def. */
    read: function (key, def) {
      var ls = this.ls(); if (!ls) return this.mem && this.mem[key] !== undefined ? this.mem[key] : def;
      var v = this.unwrap(ls.getItem(NS + key));
      if (v === undefined) v = this.unwrap(ls.getItem(NS + key + '.bak'));
      return v === undefined ? def : v;
    },
    /** Verified write: the previous good copy becomes the backup, the new copy is read back before success is reported. */
    write: function (key, data) {
      var ls = this.ls(), js, rec;
      try { js = JSON.stringify(data); } catch (e) { return { ok: false, error: 'cannot serialise' }; }
      if (js.length > 4 * MAX_JSON) return { ok: false, error: 'too large' };
      rec = JSON.stringify({ s: crc32(js), d: data });
      if (!ls) { (this.mem = this.mem || {})[key] = data; return { ok: true, volatile: true }; }
      try {
        var prev = ls.getItem(NS + key);
        if (prev && this.unwrap(prev) !== undefined) ls.setItem(NS + key + '.bak', prev);
        ls.setItem(NS + key, rec);
        if (ls.getItem(NS + key) !== rec) throw new Error('read-back mismatch');
        return { ok: true };
      } catch (e) {
        try { if (prev !== undefined && prev !== null) ls.setItem(NS + key, prev); } catch (e2) {}     // put the old copy back
        return { ok: false, error: String(e && e.name === 'QuotaExceededError' ? 'storage full' : (e && e.message) || e) };
      }
    },
    remove: function (key) { var ls = this.ls(); if (ls) { ls.removeItem(NS + key); ls.removeItem(NS + key + '.bak'); } else if (this.mem) delete this.mem[key]; },
    /** Bytes used by this game's keys only (never touches other games' data). */
    usage: function () {
      var ls = this.ls(), out = { total: 0, keys: {} }; if (!ls) return out;
      for (var i = 0; i < ls.length; i++) { var k = ls.key(i); if (k && k.indexOf(NS) === 0) { var n = (ls.getItem(k) || '').length * 2; out.keys[k.slice(NS.length)] = n; out.total += n; } }
      return out;
    },
    clearAll: function () { var ls = this.ls(); if (!ls) { this.mem = null; return 0; } var del = [], i; for (i = 0; i < ls.length; i++) { var k = ls.key(i); if (k && k.indexOf(NS) === 0) del.push(k); } del.forEach(function (k) { ls.removeItem(k); }); return del.length; }
  };

  // ------------------------------------------------------------------------------------------ Device tier and limits
  var Device = {
    info: null, tier: 'mid', limits: null, reasons: [],
    detect: function () {
      var mem = 0, cores = 0, lowPower = false, host = null, reasons = [];
      try { mem = Number(root.navigator.deviceMemory) || 0; cores = Number(root.navigator.hardwareConcurrency) || 0; } catch (e) {}
      try { if (root.LiquidHost && root.LiquidHost.lowPower) lowPower = !!root.LiquidHost.lowPower(); } catch (e) {}
      try { if (root.LiquidHost && root.LiquidHost.deviceInfo) { var h = JSON.parse(root.LiquidHost.deviceInfo()); if (h && typeof h === 'object') host = h; } } catch (e) {}
      var totalMb = host && Number(host.totalMemMb) > 0 ? Number(host.totalMemMb) : (mem ? mem * 1024 : 0);
      var tier = 'high';
      if ((totalMb && totalMb <= 4500) || (cores && cores <= 4)) tier = 'mid';
      if (totalMb && totalMb <= 1600) { tier = 'low'; reasons.push('about ' + Math.round(totalMb) + ' MB of memory'); }
      if (host && host.lowRamDevice) { tier = 'low'; reasons.push('the phone reports low-RAM mode'); }
      if (host && host.lowMemory) { tier = 'low'; reasons.push('memory is low right now'); }
      if (lowPower) { tier = 'low'; reasons.push('battery saver is on'); }
      if (cores && cores <= 2) { tier = 'low'; reasons.push(cores + ' processor cores'); }
      if (tier === 'mid' && !reasons.length) reasons.push('a mid-range phone');
      if (tier === 'high' && !reasons.length) reasons.push(totalMb ? 'plenty of memory' : 'no limits reported, assuming a capable phone');
      this.info = { mem: mem, cores: cores, lowPower: lowPower, host: host, totalMb: totalMb };
      this.tier = tier; this.reasons = reasons; this.limits = Device.limitsFor(tier);
      return this;
    },
    limitsFor: function (tier) {
      if (tier === 'low') return { maxParticipants: 3, intervalMult: 2, fpsCap: 30, effects: false, names: false, speeds: [1, 2], evalMatches: 4, watchMax: 3 };
      if (tier === 'mid') return { maxParticipants: 5, intervalMult: 1, fpsCap: 60, effects: true, names: true, speeds: [1, 2, 4], evalMatches: 8, watchMax: 5 };
      return { maxParticipants: 8, intervalMult: 1, fpsCap: 60, effects: true, names: true, speeds: [1, 2, 4], evalMatches: 12, watchMax: 8 };
    },
    degrade: function () {                       // one step down while playing: effects first, then slower decisions
      var l = this.limits;
      if (l.effects) { l.effects = false; l.names = false; return 'Effects turned off to keep the game smooth.'; }
      if (l.intervalMult < 4) { l.intervalMult *= 2; return 'Bots now think less often to keep the game smooth.'; }
      return null;
    }
  };

  // ------------------------------------------------------------------------------------------ sanitisers (stored and imported data are untrusted)
  var ID_RE = /^[a-z0-9-]{1,40}$/;
  function cleanName(s, max) {
    if (typeof s !== 'string') return null;
    s = s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
    return s.length >= 1 && s.length <= (max || 24) ? s : null;
  }
  function newId(prefix) { return prefix + '-' + Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 1679616).toString(36).padStart(4, '0'); }

  function sanitizeProfile(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, error: 'not a profile' };
    var name = cleanName(o.name, 24); if (!name) return { ok: false, error: 'name must be 1 to 24 characters' };
    var diff = B.DIFFICULTY_ORDER.indexOf(o.difficulty) >= 0 ? o.difficulty : null; if (!diff) return { ok: false, error: 'base behaviour must be easy, normal, hard or expert' };
    var id = typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : newId('bot');
    var ov = {};
    if (o.overrides !== undefined) {
      if (!o.overrides || typeof o.overrides !== 'object' || Array.isArray(o.overrides)) return { ok: false, error: 'overrides must be an object' };
      for (var k in o.overrides) {
        if (!Object.prototype.hasOwnProperty.call(B.OVERRIDE_RANGES, k)) return { ok: false, error: 'unknown setting ' + String(k).slice(0, 20) };
        var v = o.overrides[k], r = B.OVERRIDE_RANGES[k];
        if (typeof v !== 'number' || !isFinite(v) || v < r[0] || v > r[1]) return { ok: false, error: k + ' must be between ' + r[0] + ' and ' + r[1] };
        ov[k] = v;
      }
    }
    var out = { id: id, name: name, difficulty: diff, overrides: ov };
    if (o.model !== undefined && o.model !== null) {
      if (!root.PvpModels) return { ok: false, error: 'models are not supported here' };
      var m = root.PvpModels.validate(o.model); if (!m.ok) return { ok: false, error: 'model rejected: ' + m.error };
      out.model = m.model;
    }
    return { ok: true, value: out };
  }

  var MODE_LIST = ['duel', 'ffa', 'tdm', 'botvbot', 'practice', 'spectator', 'custom'];
  function sanitizeRoster(list) {
    if (!Array.isArray(list) || list.length < 2 || list.length > 8) return null;
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i]; if (!p || typeof p !== 'object') return null;
      var kind = p.kind === 'human' ? 'human' : p.kind === 'bot' ? 'bot' : null; if (!kind) return null;
      var name = cleanName(p.name, 24); if (!name) return null;
      var entry = { kind: kind, name: name, team: Number.isInteger(p.team) && p.team >= 1 && p.team <= 4 ? p.team : (i % 2) + 1 };
      if (kind === 'bot') {
        if (typeof p.profile === 'string' && ID_RE.test(p.profile)) entry.profile = p.profile;
        entry.difficulty = B.DIFFICULTY_ORDER.indexOf(p.difficulty) >= 0 ? p.difficulty : 'normal';
        if (p.dummy === true) entry.dummy = true;
      }
      out.push(entry);
    }
    return out;
  }
  var RULE_KEYS = { fragLimit: [0, 100], timeSec: [0, 1800], lives: [0, 20], respawnSec: [0, 30] };
  function sanitizeRules(r) {
    var out = {}; if (!r || typeof r !== 'object' || Array.isArray(r)) return out;
    for (var k in RULE_KEYS) if (Number.isInteger(r[k]) && r[k] >= RULE_KEYS[k][0] && r[k] <= RULE_KEYS[k][1]) out[k] = r[k];
    if (typeof r.friendlyFire === 'boolean') out.friendlyFire = r.friendlyFire;
    return out;
  }
  /** A saved "PvP world": a named match set-up (arena + mode + roster + rules). */
  function sanitizeWorld(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, error: 'not a world' };
    var name = cleanName(o.name, 32); if (!name) return { ok: false, error: 'name must be 1 to 32 characters' };
    if (MODE_LIST.indexOf(o.mode) < 0) return { ok: false, error: 'unknown mode' };
    if (typeof o.arena !== 'string' || !/^[a-z0-9-]{1,40}$/.test(o.arena)) return { ok: false, error: 'bad arena id' };
    var roster = sanitizeRoster(o.roster); if (!roster) return { ok: false, error: 'bad roster' };
    return { ok: true, value: { id: typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : newId('world'), name: name, mode: o.mode, arena: o.arena, roster: roster, rules: sanitizeRules(o.rules), created: Number.isFinite(o.created) ? o.created : 0, played: Number.isFinite(o.played) ? o.played : 0 } };
  }
  function sanitizeArena(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, error: 'not an arena' };
    if (!Number.isInteger(o.w) || !Number.isInteger(o.h) || o.w > 40 || o.h > 30) return { ok: false, error: 'custom arenas are at most 40 x 30' };
    var name = cleanName(o.name, 32); if (!name) return { ok: false, error: 'name must be 1 to 32 characters' };
    var def = { id: typeof o.id === 'string' && /^c-[a-z0-9-]{1,36}$/.test(o.id) ? o.id : newId('c'), name: name, w: o.w, h: o.h, rows: o.rows };
    if (o.spectator && Number.isInteger(o.spectator.tx) && Number.isInteger(o.spectator.ty)) def.spectator = { tx: o.spectator.tx, ty: o.spectator.ty };
    var problems = E.validateArena(def); if (problems.length) return { ok: false, error: problems[0] };
    return { ok: true, value: def };
  }

  // ------------------------------------------------------------------------------------------ typed collections
  function listOf(key, sanitizer, max) {
    var raw = Store.read(key, []), out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < max; i++) { var r = sanitizer(raw[i]); if (r.ok) out.push(r.value); }
    return out;
  }
  var Data = {
    MAX: { profiles: 12, worlds: 12, arenas: 8, history: 40 },
    profiles: function () { return listOf('profiles', sanitizeProfile, Data.MAX.profiles); },
    worlds: function () { return listOf('worlds', sanitizeWorld, Data.MAX.worlds); },
    arenas: function () { return listOf('arenas', sanitizeArena, Data.MAX.arenas); },
    history: function () { var h = Store.read('history', []); return Array.isArray(h) ? h.filter(function (x) { return x && typeof x === 'object' && typeof x.mode === 'string'; }).slice(0, Data.MAX.history) : []; },
    save: function (key, list) { return Store.write(key, list.slice(0, Data.MAX[key])); },
    addHistory: function (rec) { var h = Data.history(); h.unshift(rec); return Store.write('history', h.slice(0, Data.MAX.history)); },
    settings: function () { var s = Store.read('settings', {}); return s && typeof s === 'object' ? s : {}; },
    saveSettings: function (s) { return Store.write('settings', s); },
    allArenas: function () { var c = Data.arenas(); return A.list.concat(c); },
    arenaById: function (id) { var l = Data.allArenas(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  };

  root.PvpStore = { Store: Store, Device: Device, Data: Data, crc32: crc32, cleanName: cleanName, newId: newId, sanitizeProfile: sanitizeProfile, sanitizeWorld: sanitizeWorld, sanitizeArena: sanitizeArena, sanitizeRoster: sanitizeRoster, sanitizeRules: sanitizeRules, MODE_LIST: MODE_LIST, MAX_JSON: MAX_JSON };
  if (typeof module === 'object' && module.exports) module.exports = root.PvpStore;
})(typeof self !== 'undefined' ? self : this);
