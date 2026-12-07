/* edit-my-video explainer: "Talking head + graphics".
 * The speaker sits in the bottom half, a designed panel fills the top half for each line they say,
 * moves land on the spoken word, short captions sit just above the speaker (never on the face).
 * Between panels the speaker is full screen again. Shared by the picker page and the render.
 * Deterministic: no clocks, no randomness.
 */
(function (global) {
  "use strict";

  var JOIN_GAP = 1.2; // panels closer than this run back to back
  var DEFAULT_LEN = 2.8;
  var MIN_LEN = 0.7;
  var HEAD_MARGIN = 70; // pixels kept above the head in the bottom half

  function wordIndex(words) {
    var list = words.map(function (w) { return { n: Number(String(w.id).slice(1)), w: w }; });
    return function (id, edge) {
      if (id === "start") return 0;
      var n = Number(String(id).slice(1));
      for (var i = 0; i < list.length; i++) if (list[i].n >= n) return edge === "end" ? list[i].w.end : list[i].w.start;
      return null;
    };
  }

  function isActive(moments) { return (moments || []).some(function (m) { return m.type === "panel" && !m.off; }); }

  /** Panels with times: [{ m, i, t0, t1 }], never overlapping. */
  function schedule(moments, words, duration) {
    var at = wordIndex(words || []);
    var list = (moments || []).filter(function (m) { return m.type === "panel" && !m.off; }).map(function (m) {
      var t0 = at(m.at || "start");
      var end = m.until ? at(m.until, "end") : null;
      return t0 == null ? null : { m: m, t0: t0 < 0.9 ? 0 : t0, end: end };
    }).filter(Boolean).sort(function (a, b) { return a.t0 - b.t0; });
    var kept = [];
    list.forEach(function (p) { if (!kept.length || p.t0 - kept[kept.length - 1].t0 >= MIN_LEN) kept.push(p); });
    return kept.map(function (p, i) {
      var next = kept[i + 1] ? kept[i + 1].t0 : duration;
      var t1 = p.end == null ? p.t0 + DEFAULT_LEN : p.end + 0.2;
      if (next - t1 < JOIN_GAP) t1 = next;
      return { m: p.m, i: i, t0: p.t0, t1: Math.min(next, duration, Math.max(t1, p.t0 + MIN_LEN)) };
    });
  }

  /** Where to crop the footage so the whole head shows in the bottom half: pixels from the top. */
  function cropFor(track, t0, t1, headTop, H, view) {
    var tops = (track || []).filter(function (s) { return s.t >= t0 && s.t <= t1 && s.top != null; })
      .map(function (s) { return s.top; }).sort(function (a, b) { return a - b; });
    var top = tops.length ? tops[Math.floor(tops.length * 0.1)] : headTop == null ? 0.2 : headTop;
    return Math.round(Math.max(0, Math.min(H - view, top * H - HEAD_MARGIN)));
  }

  /** Caption height when the speaker is full screen: under the chin, else above the head. */
  function faceCaptionTop(track, t0, t1, H) {
    var s = (track || []).filter(function (p) { return p.t >= t0 - 0.2 && p.t <= t1 + 0.2 && p.hb != null; });
    if (!s.length) return Math.round(H * 0.69);
    var chin = Math.max.apply(null, s.map(function (p) { return p.hb; })) * H;
    var top = Math.min.apply(null, s.map(function (p) { return p.top == null ? p.hb - 0.25 : p.top; })) * H;
    if (chin + 40 <= H * 0.69) return Math.round(Math.max(H * 0.6, chin + 40));
    return Math.round(Math.max(230, top - 150));
  }

  function fixed(w, fixes, replace) {
    var t = (fixes && fixes[w.id]) || w.text;
    (replace || []).forEach(function (r) {
      if (t.replace(/[^\w']/g, "").toLowerCase() === String(r[0]).toLowerCase()) t = t.replace(new RegExp(String(r[0]).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), r[1]);
    });
    return t.replace(/[,.]+$/, "");
  }

  /** Up to three words a line, split at pauses and punctuation. */
  function captionGroups(words, textOf) {
    var groups = [], cur = [];
    var flush = function () { if (cur.length) groups.push(cur); cur = []; };
    words.forEach(function (w, i) {
      var prev = words[i - 1];
      var len = cur.reduce(function (n, x) { return n + textOf(x).length + 1; }, 0);
      if (prev && (w.start - prev.end > 0.35 || len + textOf(w).length > 20)) flush();
      cur.push(w);
      if (cur.length >= 3 || /[.,!?]$/.test(w.text)) flush();
    });
    flush();
    return groups;
  }

  // ---- animation -------------------------------------------------------------

  /** A hand-drawn loop sized to the element, a little wider than it. */
  function addLoop(el) {
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
    var w = el.offsetWidth * 1.14, h = el.offsetHeight * 1.28;
    var P = function (x, y) { return (x / 100 * w).toFixed(1) + " " + (y / 100 * h).toFixed(1); };
    svg.setAttribute("class", "xp-loop");
    svg.setAttribute("width", w.toFixed(1)); svg.setAttribute("height", h.toFixed(1));
    path.setAttribute("d", "M" + P(12, 22) + " C" + P(40, -2) + " " + P(96, 8) + " " + P(97, 48) + " C" + P(98, 90) + " " + P(38, 103) + " " + P(12, 84) + " C" + P(-4, 70) + " " + P(0, 30) + " " + P(30, 14));
    path.setAttribute("pathLength", "1");
    path.style.strokeDasharray = "1 1"; path.style.strokeDashoffset = "1"; path.style.opacity = "0";
    svg.appendChild(path); el.appendChild(svg);
    return path;
  }

  /** A figure that counts up from zero. Written into `jobs`, which run on every seek (callbacks would not). */
  function countUp(jobs, el, t) {
    var m = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/.exec(el.textContent);
    if (!m) return;
    var target = Number(m[2].replace(/,/g, "")), dec = (m[2].split(".")[1] || "").length, commas = m[2].indexOf(",") >= 0;
    if (!isFinite(target)) return;
    var holder = document.createTextNode("");
    el.textContent = ""; el.appendChild(holder);
    jobs.push(function (now) {
      var u = Math.max(0, Math.min(1, (now - t) / 0.7)), s = (target * (1 - Math.pow(1 - u, 3))).toFixed(dec);
      if (commas) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      holder.nodeValue = m[1] + s + m[3];
    });
  }

  /**
   * The scene's CSS @keyframes, re-made on the video's own clock: an element's animation starts when its panel does,
   * or at the word named by data-at on it (or a parent). The CSS originals are switched off so nothing else drives them.
   */
  function adoptAnimations(jobs, node, start) {
    var found = node.getAnimations ? node.getAnimations({ subtree: true }).map(function (a) {
      var fx = a.effect;
      return { el: fx.target, pseudo: fx.pseudoElement, frames: fx.getKeyframes(), timing: fx.getTiming() };
    }) : [];
    found.forEach(function (f) { if (!f.pseudo) f.el.style.animation = "none"; });
    found.filter(function (f) { return !f.pseudo; }).forEach(function (f) {
      var frames = f.frames.map(function (k) { var c = Object.assign({}, k); delete c.computedOffset; return c; });
      var timing = Object.assign({}, f.timing, { delay: start(f.el) * 1000 + (f.timing.delay || 0), fill: "both" });
      var anim = f.el.animate(frames, timing);
      anim.pause();
      jobs.push(function (now) { anim.currentTime = now * 1000; });
    });
  }

  function animate(tl, jobs, node, p, at) {
    var when = function (id, fallback) {
      var t = id ? at(id) : null;
      return Math.max(p.t0 + 0.02, Math.min(p.t1 - 0.25, t == null ? p.t0 + fallback : t));
    };
    var each = function (attr, fn) {
      Array.prototype.forEach.call(node.querySelectorAll("[data-" + attr + "]"), function (el) { fn(el, el.getAttribute("data-" + attr)); });
    };
    adoptAnimations(jobs, node, function (el) {
      var host = el.closest("[data-at]");
      return host ? when(host.getAttribute("data-at"), 0) : p.t0;
    });
    each("in", function (el, id) {
      tl.fromTo(el, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.24, ease: "power3.out" }, when(id, 0.2));
    });
    each("mark", function (el, id) {
      tl.fromTo(el, { backgroundSize: "0% 100%" }, { backgroundSize: "100% 100%", duration: 0.35, ease: "power2.inOut" }, when(id, 0.3));
      tl.to(el, { color: "#14161a", duration: 0.2 }, when(id, 0.3));
    });
    each("count", function (el, id) { countUp(jobs, el, when(id, 0.1)); });
    each("strike", function (el, id) {
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      var line = document.createElement("span");
      line.className = "xp-line"; el.appendChild(line);
      tl.fromTo(line, { scaleX: 0 }, { scaleX: 1, duration: 0.25, ease: "power2.inOut" }, when(id, 0.6));
    });
    each("circle", function (el, id) {
      var path = addLoop(el), t = when(id, 0.6);
      tl.set(path, { opacity: 1 }, t);
      tl.fromTo(path, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.45, ease: "power2.inOut" }, t);
    });
  }

  function addPanel(o, jobs, p, at) {
    var full = p.m.size === "full";
    var node = document.createElement("div");
    node.className = "xp " + global.EMVPanels.toneOf(p.m, p.i) + (full ? " full" : "");
    node.style.height = (full ? o.H : Math.round(o.H / 2)) + "px";
    if (/^#[0-9a-fA-F]{6}$/.test(o.accent || "")) node.style.setProperty("--xp-accent", o.accent);
    node.innerHTML = '<div class="xp-in">' + global.EMVPanels.html(p.m, { iconBase: o.iconBase, photoBase: o.photoBase }) + "</div>";
    o.els.front.appendChild(node);
    animate(o.tl, jobs, node, p, at);
    o.tl.set(node, { visibility: "visible" }, p.t0);
    if (p.t1 < o.duration - 0.01) o.tl.set(node, { visibility: "hidden" }, p.t1);
  }

  /** Captions: just above the speaker under a panel; clear of the face otherwise. */
  function addCaptions(o, plan) {
    var H = o.H, tl = o.tl;
    var textOf = function (w) { return fixed(w, o.fixes, o.replace); };
    var groups = captionGroups(o.words, textOf);
    groups.forEach(function (g, i) {
      var t0 = g[0].start;
      var t1 = Math.min(groups[i + 1] ? groups[i + 1][0].start : o.duration, g[g.length - 1].end + 0.6);
      // A caption never straddles a layout change: it is placed again on each side of it.
      var edges = [t0, t1];
      plan.forEach(function (p) { [p.t0, p.t1].forEach(function (t) { if (t > t0 + 0.05 && t < t1 - 0.05) edges.push(t); }); });
      edges.sort(function (a, b) { return a - b; });
      edges.slice(0, -1).forEach(function (a, k) {
        var b = edges[k + 1], mid = (a + b) / 2;
        var panel = plan.filter(function (p) { return mid >= p.t0 && mid < p.t1; })[0];
        var node = document.createElement("div");
        node.className = "xp-cap";
        node.style.top = (panel ? (panel.m.size === "full" ? Math.round(H * 0.69) : Math.round(H / 2) - 118) : faceCaptionTop(o.track, a, b, H)) + "px";
        var line = document.createElement("p");
        g.forEach(function (w) {
          var span = document.createElement("span");
          span.textContent = textOf(w) + " ";
          line.appendChild(span);
          var on = Math.max(a, w.start), off = Math.max(a, w.end + 0.08);
          if (on < b) tl.set(span, { color: "#ffe14d" }, on);
          if (off < b) tl.set(span, { color: "#ffffff" }, off);
        });
        node.appendChild(line);
        o.els.caps.appendChild(node);
        tl.set(node, { visibility: "visible" }, a);
        tl.set(node, { visibility: "hidden" }, b);
      });
    });
  }

  /**
   * o: { tl, H, duration, words, moments, captions, fixes, replace, accent, track, headTop, iconBase, photoBase,
   *      pos: "x% y%", els: { frame, front, caps }, videos: [video elements] }
   */
  function build(o) {
    var H = o.H, half = Math.round(H / 2), view = H - half;
    var plan = schedule(o.moments, o.words, o.duration);
    var at = wordIndex(o.words);
    var posX = String(o.pos || "50% 50%").split(" ")[0];

    // Speaker: bottom half under a split panel, full screen otherwise.
    var place = function (t, split, crop) {
      o.tl.set(o.els.frame, { top: split ? half : 0, height: split ? view : H }, t);
      var y = split ? (crop / (H - view)) * 100 : 50;
      o.videos.forEach(function (v) { o.tl.set(v, { objectPosition: posX + " " + y.toFixed(2) + "%" }, t); });
    };
    // Only when no panel opens the video: two layouts set at the same instant leave the wrong one on screen.
    if (!plan.length || plan[0].t0 > 0) place(0, false, 0);

    var jobs = [];
    plan.forEach(function (p) {
      addPanel(o, jobs, p, at);
      place(p.t0, p.m.size !== "full", cropFor(o.track, p.t0, p.t1, o.headTop, H, view));
      var next = plan[p.i + 1];
      if ((!next || next.t0 - p.t1 >= 0.01) && p.t1 < o.duration - 0.01) place(p.t1, false, 0);
    });
    if (o.captions !== false) addCaptions(o, plan);
    // One clock for everything a timeline tween cannot express. A setter is called on every seek, forwards or back.
    var now = 0;
    var clock = { get t() { return now; }, set t(v) { now = v; jobs.forEach(function (j) { j(v); }); } };
    clock.t = 0;
    o.tl.fromTo(clock, { t: 0 }, { t: o.duration, duration: o.duration, ease: "none" }, 0);
  }

  /** Sound effects: one per scene, plus one on each marked move. */
  function cues(o) {
    var at = wordIndex(o.words), list = [];
    var SOUND = { circle: "click", strike: "click", mark: "click-soft", at: "pop", in: "pop" };
    schedule(o.moments, o.words, o.duration).forEach(function (p) {
      var first = p.i === 0 ? "impact-bass-1" : p.m.size === "full" ? "whoosh" : p.i % 2 ? "pop" : "whoosh-short";
      list.push({ t: p.t0, name: first, vol: first === "impact-bass-1" ? 0.35 : 0.3, key: true }); // every graphic keeps its sound
      var re = /data-(circle|strike|mark|at|in)="(w\d+)"/g, m;
      while ((m = re.exec(p.m.html || ""))) {
        var t = at(m[2]);
        if (t != null && t > p.t0 + 0.25 && t < p.t1) list.push({ t: t, name: SOUND[m[1]], vol: 0.28 });
      }
    });
    return list;
  }

  global.EMVExplainer = { isActive: isActive, schedule: schedule, build: build, cues: cues, cropFor: cropFor, faceCaptionTop: faceCaptionTop, captionGroups: captionGroups };
})(typeof window !== "undefined" ? window : globalThis);
