/**
 * EMVFeel: what each Style adds to the video itself, beyond captions and colour.
 * Pure (no DOM): the server calls it when a Style is picked. It reads the spoken words and adds graphics that
 * match the style's character (loud = big words + impact shakes, sold = a SOLD stamp, market = number cards,
 * luxury = nothing busy). Everything it adds is marked auto:true, so choosing another Style replaces only
 * those; graphics the agent or the person added are never touched or covered.
 */
(function (root) {
  var NUMBER = /^([$€£]?\d[\d,.]*\s?[kKmM%]?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|fifty|hundred|thousand|million)$/i;
  var STOP = /^(this|that|there|there's|these|those|with|will|would|could|should|have|has|had|been|being|your|you're|their|they|them|then|than|what|when|where|which|while|about|because|into|from|just|like|really|very|here|are|was|were|and|but|for|not|the|its|it's|i'm|i've|dont|don't|can't|cant|also|some|more|most|much|many)$/i;
  var PUNCH = /^(sold|new|free|never|only|best|biggest|record|reduced|price|now|wow|listed|guaranteed|offer|offers|bidding|cash|drop|dropped|hot|rare|stunning|incredible|amazing|huge|massive|fast|today|finally|before|after|upgraded|renovated|brand)$/i;

  // The six styles. Each decides how the video comes out: how many big-word moments, shakes, number cards,
  // full-screen moments, stamps/banners (only when the speaker really says it) and photos / B-roll.
  var STAMPS = [[/^sold$/i, "SOLD"], [/^(reduced|dropped|lowered)$/i, "PRICE DROP"], [/^(listed|listing)$/i, "JUST LISTED"]];
  var RECIPES = {
    explainer: { panels: true },
    simple:   {},
    bold:     { burst: 6, shake: 3, big: 1, gap: 2.2, stamps: STAMPS },
    numbers:  { stat: 4, burst: 1, big: 1, gap: 2.4, words: /^(first|second|third|tip|mistake|avoid|never|always|reduced|record)$/i },
    showcase: { burst: 3, shake: 1, gap: 2.8, stamps: STAMPS, banner: [/^open$/i, "OPEN HOUSE"], photos: "float" },
    luxury:   { photos: "backdrop" },
    tour:     { burst: 1, gap: 4, photos: "backdrop" },
  };

  var SMALLW = /^(at|for|is|of|in|on|to|a|an|it|up|by|and|or|the|was|are|as|its|with|about|over|around|only|now|just|than|from)$/i;
  var SCALE = { million: "M", thousand: "K", billion: "B", percent: "%", k: "K", m: "M" };
  /** "1.2" + "million" reads "1.2M"; "7" + "percent" reads "7%". */
  function statValue(words, i) {
    var v = clean(words[i].text), nx = words[i + 1] ? clean(words[i + 1].text).toLowerCase() : "";
    return SCALE[nx] && /\d$/.test(v) ? v + SCALE[nx] : v;
  }
  /** The nearest meaningful word before the figure ("listed", "prices"), skipping little words like "at" and "for". */
  function statLabel(words, i) {
    for (var k = i - 1; k >= Math.max(0, i - 3); k--) {
      var w = clean(words[k].text);
      if (w && !SMALLW.test(w) && !NUMBER.test(w)) return w.toUpperCase();
    }
    return "";
  }

  function clean(t) { return String(t || "").replace(/^[^\w$€£]+|[^\w%]+$/g, ""); }
  function pretty(t) { return clean(t).toUpperCase(); }

  /** Words worth a graphic, best first (numbers and punch words). */
  function candidates(words, recipe) {
    var want = recipe.words || PUNCH, out = [];
    words.forEach(function (w, i) {
      var c = clean(w.text);
      if (!c) return;
      if (recipe.stat ? NUMBER.test(c) : (want.test(c) || NUMBER.test(c))) out.push({ i: i, w: w, score: NUMBER.test(c) ? 2 : 1 });
    });
    // Nothing obvious was said? Stress the strongest content words so the style still shows.
    if (out.length < 3) {
      var taken = {};
      out.forEach(function (c) { taken[c.i] = 1; });
      words.forEach(function (w, i) {
        var c = clean(w.text);
        if (!taken[i] && c.length >= 5 && !STOP.test(c)) out.push({ i: i, w: w, score: 0 });
      });
    }
    return out;
  }

  var SMALL = { photo: 1, icon: 1, push: 1, shake: 1, mono: 1, panel: 1 }; // panels belong to their own style, so they block nothing

  function busy(existing, t0, t1, words) {
    var at = function (id) { var w = words.filter(function (x) { return x.id === id; })[0]; return w ? w.start : null; };
    return existing.some(function (m) {
      if (m.auto || m.off || SMALL[m.type]) return false; // floating photos and icons sit beside words, so they never block a graphic
      var a = at(m.at), b = m.until ? at(m.until) : (a == null ? null : a + 2);
      return a != null && b != null && a < t1 && b > t0;
    });
  }

  /** @returns {Array} the auto graphics for this style (replace every moment with auto:true by these) */
  function recipe(presetId, words, existing, photos) {
    if (!words || !words.length) return []; // silent footage: no spoken words to hang graphics on
    var r = RECIPES[presetId] || {}, out = [], used = [], n = { b: 0, s: 0, k: 0 };
    existing = (existing || []).filter(function (m) { return !m.auto; });
    if (r.panels) return []; // scenes are written from the motion library for each video, never drafted here
    var free = function (t) { return used.every(function (u) { return Math.abs(u - t) >= (r.gap || 2.6); }) && !busy(existing, t - 0.2, t + 1.8, words); };
    var take = function (t) { used.push(t); };
    var idAt = function (i) { return words[Math.min(words.length - 1, i)].id; };

    var doBig = function () {
      // full-screen moment: the strongest phrase fills the screen once, in the middle of the video
      if (r.big && words.length > 8) {
        var mid = words.length >> 1, best = -1;
        for (var d = 0; d < words.length && best < 0; d++) {
          [mid + d, mid - d].some(function (k) {
            if (k < 2 || k > words.length - 4 || !(NUMBER.test(clean(words[k].text)) || (clean(words[k].text).length >= 5 && !STOP.test(clean(words[k].text))))) return false;
            if (!free(words[k].start)) return false; best = k; return true;
          });
        }
        if (best >= 0) {
          take(words[best].start);
          out.push({ id: "auto-big", type: "big", text: "*" + pretty(words[best].text) + "*", at: words[best].id, until: idAt(best + 3), auto: true });
        }
      }
    };
    if (!r.stat) doBig(); // figures matter most in the numbers style, so its full-screen moment only takes what is left
    // one stamp or banner, only when the speaker actually says the word (never claim something untrue)
    var hi = -1, special = null;
    (r.stamps || []).concat(r.banner ? [r.banner] : []).forEach(function (sp) {
      if (hi >= 0) return;
      words.some(function (w, i) { if (sp[0].test(clean(w.text))) { hi = i; special = sp; return true; } return false; });
    });
    if (hi >= 0 && free(words[hi].start)) {
      take(words[hi].start);
      out.push(r.banner && special === r.banner ? { id: "auto-banner", type: "banner", text: special[1], at: words[hi].id, until: idAt(hi + 6), auto: true }
        : { id: "auto-stamp", type: "stamp", text: special[1], at: words[hi].id, auto: true });
    }
    candidates(words, r).sort(function (a, b) { return b.score - a.score || a.i - b.i; }).forEach(function (c) {
      var t = c.w.start;
      if (!free(t)) return;
      var num = NUMBER.test(clean(c.w.text));
      if (r.stat && num && n.s < r.stat) {
        take(t); n.s++;
        out.push({ id: "auto-stat" + n.s, type: "stat", value: statValue(words, c.i), label: statLabel(words, c.i), at: c.w.id, until: idAt(c.i + 4), auto: true });
      } else if (r.burst && n.b < r.burst) {
        take(t); n.b++;
        var prevOk = c.i > 0 && clean(words[c.i - 1].text) && t - words[c.i - 1].start < 1;
        out.push({ id: "auto-burst" + n.b, type: "burst", text: (prevOk ? "~" + clean(words[c.i - 1].text).toLowerCase() + "|" : "") + "*" + pretty(c.w.text) + "*",
          at: prevOk ? words[c.i - 1].id : c.w.id, auto: true });
        if (r.shake && n.k < r.shake) { n.k++; out.push({ id: "auto-shake" + n.k, type: "shake", at: c.w.id, auto: true }); }
      }
    });
    if (r.stat) doBig();
    // your photos / B-roll: only if there are photos and none were placed already
    if (r.photos && photos && photos.length && !existing.some(function (m) { return m.type === "photo"; })) {
      out.push({ id: "auto-photos", type: "photo", layout: r.photos, src: photos.slice(0, 4), at: words[0].id, until: words[words.length - 1].id, auto: true });
    }
    return out;
  }

  /** A plain sentence on what this style adds, shown on the Style step. */
  function describe(presetId) {
    var r = RECIPES[presetId] || {}, bits = [];
    if (r.panels) return "adds a motion graphic from your library above you on every line";
    if (r.burst) bits.push("up to " + r.burst + " big-word moment" + (r.burst > 1 ? "s" : "") + " on your key words");
    if (r.stat) bits.push("number cards on the figures you say");
    if (r.shake) bits.push("impact shakes");
    if (r.big) bits.push("one full-screen moment");
    if (r.photos) bits.push("your photos as " + (r.photos === "backdrop" ? "a backdrop" : r.photos === "cards" ? "cards" : "floating pictures") + " if you have them");
    if (r.stamps) bits.push("a SOLD / PRICE DROP / JUST LISTED stamp if you say it");
    if (r.banner) bits.push("an OPEN HOUSE banner if you say it");
    return bits.length ? "adds " + bits.join(", ") : "adds nothing but your captions";
  }

  root.EMVFeel = { recipe: recipe, describe: describe, RECIPES: RECIPES };
})(typeof window !== "undefined" ? window : globalThis);
