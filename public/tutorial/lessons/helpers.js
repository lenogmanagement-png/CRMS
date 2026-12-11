/*
 * LENOG CRM tutorial: helpers shared by the lessons in this folder.
 * Lessons register themselves with CrmsTutorial.lesson({...}); the order of
 * the script tags in index.html is the order of the lesson picker.
 */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T) return;
  var L = T.L = {};

  /** English and Bahasa Melayu text. */
  L.t = function (en, ms) { return { en: en, ms: ms }; };

  /** A save of one CRM collection: PUT /api/store/<key>. */
  L.store = function (key) { return new RegExp('^/api/store/' + key + '$'); };
  /** The collection the screen is saving, and the one it replaces. */
  L.next = function (req) {
    var v = req.body && req.body.value;
    if (typeof v !== 'string') return v;
    try { return JSON.parse(v); } catch (e) { return null; }
  };
  L.prev = function (key) { return T.storeValue(key); };

  L.norm = function (v) { return String(v == null ? '' : v).trim().replace(/\s+/g, ' ').toLowerCase(); };
  L.has = function (v, part) { return L.norm(v).indexOf(L.norm(part)) >= 0; };
  L.find = function (list, test) {
    if (!Array.isArray(list)) return null;
    for (var i = list.length - 1; i >= 0; i--) if (test(list[i])) return list[i];
    return null;
  };
  /** Field checks: each failing rule adds its message. */
  L.rules = function (rules) {
    var out = [];
    rules.forEach(function (r) { if (!r[0]) out.push(r[1]); });
    return out;
  };

  /** True when the save only adds the blank record an "Add" button creates. */
  L.onlyBlankAdded = function (key, isBlank) {
    return function (req) {
      var before = L.prev(key) || [], after = L.next(req) || [];
      if (!Array.isArray(after) || after.length <= before.length) return false;
      var known = JSON.stringify(before);
      return JSON.stringify(after.slice(0, before.length)) === known && after.slice(before.length).every(isBlank);
    };
  };

  // On screen
  L.$ = function (sel) { return document.querySelector(sel); };
  L.shown = function (sel) {
    var n = typeof sel === 'string' ? document.querySelector(sel) : sel;
    if (!n || !n.getClientRects().length) return false;
    var cs = getComputedStyle(n);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  L.open = function (sel) { var n = document.querySelector(sel); return !!(n && n.classList.contains('open')); };
  L.text = function (sel) { var n = document.querySelector(sel); return n ? n.textContent : ''; };
  L.val = function (sel) { var n = document.querySelector(sel); return n ? n.value : ''; };
  /** The CRM's own page state, kept in top level `let` variables. */
  L.view = function () { try { return curModule; } catch (e) { return null; } }; // eslint-disable-line no-undef
  L.entity = function (view) { try { return curEntity[view] || 'all'; } catch (e) { return null; } }; // eslint-disable-line no-undef
  L.overlay = function (id) { var o = document.getElementById(id); return !!(o && o.style.display && o.style.display !== 'none'); };

  /** A place that is an overlay rather than a sidebar view. */
  L.overlayPlace = function (id, openFn) {
    return {
      here: function () { return L.overlay(id); },
      go: function () { if (typeof window[openFn] === 'function') window[openFn](); }
    };
  };

  /** The usual wrap up step at the end of a lesson. */
  L.wrapUp = function (en, ms) {
    return { id: 'wrap-up', title: L.t('Lesson summary', 'Ringkasan pelajaran'), body: L.t(en, ms), check: { kind: 'next' } };
  };
})();
