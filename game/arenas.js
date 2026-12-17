/* Built-in arenas. Same data shape as a custom arena: {id, name, w, h, rows[], spectator}. Rows: # wall, . floor, ~ hazard, o spawn, a/b/c/d team spawn. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PvpArenas = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function grid(w, h) {
    var g = [];
    for (var y = 0; y < h; y++) { var r = []; for (var x = 0; x < w; x++) r.push((x === 0 || y === 0 || x === w - 1 || y === h - 1) ? '#' : '.'); g.push(r); }
    return g;
  }
  function rect(g, x0, y0, x1, y1, c) { for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) g[y][x] = c; }
  // mirror a cell horizontally and vertically so every arena is fair to all sides
  function sym(g, x, y, c) { var w = g[0].length, h = g.length; g[y][x] = c; g[y][w - 1 - x] = c; g[h - 1 - y][x] = c; g[h - 1 - y][w - 1 - x] = c; }
  function rows(g) { return g.map(function (r) { return r.join(''); }); }

  function dojo() {                                    // 22 x 14: open floor, four pillars, spawns in the corners
    var w = 22, h = 14, g = grid(w, h);
    sym(g, 6, 4, '#'); sym(g, 7, 4, '#'); sym(g, 6, 5, '#'); sym(g, 10, 6, '#');
    g[6][11] = '#';
    sym(g, 2, 2, 'o'); sym(g, 10, 1, 'o');
    return { id: 'dojo', name: 'Dojo', w: w, h: h, rows: rows(g), spectator: { tx: 11, ty: 7 } };
  }
  function crossroads() {                              // 28 x 20: walls make a cross of corridors, team spawns left (a) and right (b)
    var w = 28, h = 20, g = grid(w, h);
    rect(g, 5, 4, 9, 7, '#'); rect(g, 18, 4, 22, 7, '#'); rect(g, 5, 12, 9, 15, '#'); rect(g, 18, 12, 22, 15, '#');
    rect(g, 12, 8, 15, 11, '#');
    for (var i = 0; i < 2; i++) {
      g[3 + i * 6][2] = 'a'; g[4 + i * 6][2] = 'a'; g[h - 4 - i * 6][2] = 'a';
      g[3 + i * 6][w - 3] = 'b'; g[4 + i * 6][w - 3] = 'b'; g[h - 4 - i * 6][w - 3] = 'b';
    }
    return { id: 'crossroads', name: 'Crossroads', w: w, h: h, rows: rows(g), spectator: { tx: 14, ty: 10 } };
  }
  function pits() {                                    // 24 x 16: a hazard field in the middle, cover blocks around it
    var w = 24, h = 16, g = grid(w, h);
    rect(g, 9, 6, 14, 9, '~');
    sym(g, 5, 3, '#'); sym(g, 6, 3, '#'); sym(g, 5, 4, '#'); sym(g, 11, 2, '#');
    sym(g, 2, 2, 'o'); sym(g, 4, 7, 'o');
    return { id: 'pits', name: 'The Pits', w: w, h: h, rows: rows(g), spectator: { tx: 12, ty: 8 } };
  }

  var ARENAS = [dojo(), crossroads(), pits()];
  function byId(id) { for (var i = 0; i < ARENAS.length; i++) if (ARENAS[i].id === id) return ARENAS[i]; return null; }
  return { list: ARENAS, byId: byId };
});
