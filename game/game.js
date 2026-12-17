/* PvP Arena boot. */
(function (root) {
  'use strict';
  var App = root.PvpApp, S = root.PvpStore;
  function boot() {
    App.applyDeviceMode();
    // test hooks: read-only views of the real match, used by the automated browser tests
    root.__pvp = { rt: function () { return App.rt; }, state: function () { return App.rt ? App.rt.st : null; }, device: function () { return { tier: S.Device.tier, limits: S.Device.limits, reasons: S.Device.reasons }; }, screen: function () { return App.cur; }, App: App };
    App.show('home');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(typeof self !== 'undefined' ? self : this);
