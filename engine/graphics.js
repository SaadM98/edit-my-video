/* edit-my-video graphics engine — shared by the picker page and the render.
 *
 * Design system (editorial, over-video): one display face used as a graphic
 * element, a mono face for uppercase "chrome" labels, 1–2px hairline rules,
 * flat surfaces (no glass, no blobs, no icon-in-circle), one accent colour.
 * Motion: masked line reveals, drawn rules, count-ups; eases and speeds vary
 * per element; exits are faster than entrances.
 * Every moment is keyed to a spoken word id, so re-cutting never breaks timing.
 * Deterministic: no clocks, no randomness.
 */
(function (global) {
  "use strict";

  var THEMES = {
    editorial: { label: "Editorial", panel: "#111111", ink: "#F2EFEA", soft: "#8F8C85", accent: "#FF7A3D",
      disp: "'Barlow'", dispW: 800, hero: "'Barlow'", heroW: 900, num: "'Barlow Condensed'", numW: 900, lower: true, italic: false },
    luxury: { label: "Luxury", panel: "#0B0B0B", ink: "#F4F1EB", soft: "#8C8880", accent: "#F4F1EB",
      disp: "'Bodoni Moda'", dispW: 500, hero: "'Bodoni Moda'", heroW: 500, num: "'Bodoni Moda'", numW: 500, lower: false, italic: true },
    bold: { label: "Bold", panel: null, ink: "#0B0B0B", soft: "rgba(11,11,11,.62)", accent: "#FF7A3D",
      disp: "'Barlow Condensed'", dispW: 900, hero: "'Barlow Condensed'", heroW: 900, num: "'Barlow Condensed'", numW: 900, lower: false, upper: true, blocks: true },
  };
  THEMES.modern = THEMES.editorial; // older picks.json files

  // ---- timing ---------------------------------------------------------------
  function wordIndex(words) {
    var byNum = words.map(function (w) { return { n: Number(String(w.id).slice(1)), w: w }; });
    return function (id, edge) {
      if (id === "start") return 0;
      if (id === "end") return null;
      var n = Number(String(id).slice(1));
      for (var i = 0; i < byNum.length; i++) {
        if (byNum[i].n >= n) return edge === "end" ? byNum[i].w.end : byNum[i].w.start;
      }
      return null;
    };
  }

  var DEFAULT_LEN = { hook: 2.6, lower: 3.4, callout: 2.8, stat: 3, listing: 4.4, location: 2.8, list: 5, big: 3.4, cta: 3.6, push: 3,
    compare: 3.8, roomtag: 2.6, banner: 3.2, checklist: 4.8 };
  var TAKEOVER = { list: 1, big: 1, cta: 1 };
  var CARD = { lower: 1, callout: 1, stat: 1, listing: 1, location: 1, compare: 1, roomtag: 1, banner: 1, checklist: 1 };

  /** Resolve each moment to {t0, t1}; takeovers never overlap; cards replace each other. */
  function schedule(moments, words, duration) {
    var at = wordIndex(words);
    var out = [];
    (moments || []).forEach(function (m) {
      if (m.off) return;
      var t0 = m.at === "end" ? duration - (DEFAULT_LEN[m.type] || 3) : at(m.at || "start");
      if (t0 == null) return;
      var t1 = m.until ? at(m.until, "end") : null;
      t1 = t1 == null ? t0 + (DEFAULT_LEN[m.type] || 2.6) : t1 + 0.25;
      t1 = Math.min(t1, duration - 0.05);
      if (t1 - t0 < 0.9) t1 = Math.min(duration - 0.05, t0 + 0.9);
      var items = (m.items || []).map(function (it, i) {
        var ti = it.at ? at(it.at) : null;
        return { text: it.text, t: ti == null ? t0 + 0.7 + i * 0.45 : Math.max(ti, t0 + 0.5) };
      });
      out.push({ m: m, t0: Math.max(0, t0), t1: t1, items: items });
    });
    out.sort(function (a, b) { return a.t0 - b.t0; });
    var lastTake = -1, prevCard = null;
    var kept = out.filter(function (s) {
      if (!TAKEOVER[s.m.type]) return true;
      if (s.t0 < lastTake) return false;
      lastTake = s.t1 + 0.3;
      return true;
    });
    var takes = kept.filter(function (s) { return TAKEOVER[s.m.type]; });
    var hooks = kept.filter(function (s) { return s.m.type === "hook"; });
    takes.forEach(function (s, i) { s.index = i + 1; s.count = takes.length; });
    var n = 0;
    return kept.filter(function (s) {
      if (!CARD[s.m.type]) return true;
      // A card waits for the opening title to finish.
      hooks.forEach(function (h) { if (s.t0 < h.t1 && s.t1 > h.t0) s.t0 = Math.max(s.t0, h.t1 - 0.1); });
      for (var i = 0; i < takes.length; i++) {
        var k = takes[i];
        if (s.t0 < k.t1 && s.t1 > k.t0) { if (s.t0 >= k.t0 - 0.4) return false; s.t1 = Math.min(s.t1, k.t0 - 0.1); }
      }
      if (prevCard && prevCard.t1 > s.t0 - 0.15) prevCard.t1 = Math.max(prevCard.t0 + 0.9, s.t0 - 0.15);
      prevCard = s;
      if (s.m.type === "callout") s.index = ++n;
      return s.t1 - s.t0 >= 0.9;
    });
  }

  /** Sound cues (pure — compose.mjs uses this in Node to write <audio> tags). */
  function cues(o) {
    var list = [];
    schedule(o.moments, o.words, o.duration).forEach(function (s) {
      var type = s.m.type;
      if (type === "push" || !DEFAULT_LEN[type]) return;
      if (TAKEOVER[type]) {
        list.push({ t: s.t0, name: "whoosh-short", vol: 0.4 });
        list.push({ t: Math.max(s.t0, s.t1 - 0.6), name: "whoosh-short", vol: 0.25 });
        s.items.forEach(function (it) { list.push({ t: it.t, name: "click-soft", vol: 0.4 }); });
      } else if (type === "hook") list.push({ t: s.t0 + 0.1, name: "whoosh", vol: 0.3 });
      else if (type === "stat" || type === "listing" || type === "compare") list.push({ t: s.t0, name: "click", vol: 0.25 });
      else if (type === "banner") list.push({ t: s.t0, name: "whoosh-short", vol: 0.3 });
      else if (type === "checklist") s.items.forEach(function (it) { list.push({ t: it.t, name: "click-soft", vol: 0.3 }); });
      else list.push({ t: s.t0, name: "click-soft", vol: 0.35 });
    });
    return list.filter(function (c) { return c.t >= 0 && c.t < o.duration - 0.2; });
  }

  // ---- helpers ----------------------------------------------------------------
  function el(tag, cls, parent, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function rich(s) { return esc(s).replace(/\*([^*]+)\*/g, '<span class="g-acc">$1</span>'); }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  /** Explicit lines ("a|b") or a greedy wrap at ~maxChars. */
  function toLines(text, maxChars) {
    var s = String(text || "");
    if (s.indexOf("|") >= 0) return s.split("|");
    var words = s.split(/\s+/), lines = [], cur = "";
    words.forEach(function (w) {
      var plain = (cur + " " + w).replace(/\*/g, "").trim();
      if (cur && plain.length > maxChars) { lines.push(cur); cur = w; } else cur = cur ? cur + " " + w : w;
    });
    if (cur) lines.push(cur);
    return lines;
  }
  /** Masked lines: returns the inner (moving) nodes. */
  function maskLines(parent, lines, cls) {
    return lines.map(function (l) {
      var m = el("div", "g-mask " + (cls || ""), parent);
      return el("div", "g-line", m, rich(l));
    });
  }
  /** One font size for a block of lines so the longest fits maxW. */
  function fitBlock(nodes, maxW, start, min) {
    var size = start;
    var widest = function () { return Math.max.apply(null, nodes.map(function (n) { return n.offsetWidth; })); };
    nodes.forEach(function (n) { n.style.fontSize = size + "px"; });
    var guard = 0;
    while (widest() > maxW && size > (min || 24) && guard++ < 120) {
      size -= 3;
      nodes.forEach(function (n) { n.style.fontSize = size + "px"; });
    }
    return size;
  }
  /** "+5.4%" -> { pre:"+", n:5.4, dec:1, post:"%", comma:false } */
  function parseNum(v) {
    var m = /^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/.exec(String(v || "").trim());
    if (!m) return null;
    var raw = m[2];
    var dec = raw.indexOf(".") >= 0 ? raw.split(".")[1].length : 0;
    return { pre: m[1], n: Number(raw.replace(/,/g, "")), dec: dec, post: m[3], comma: raw.indexOf(",") >= 0 || Number(raw.replace(/,/g, "")) >= 10000 };
  }
  function fmtNum(v, p) {
    var s = Number(v).toFixed(p.dec);
    if (p.comma) { var parts = s.split("."); parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ","); s = parts.join("."); }
    return s;
  }

  // ---- build ------------------------------------------------------------------
  /**
   * o: { gsap, tl, W, H, duration, words, moments, theme, accent, brand,
   *      els: { back, frame, push, speaker, behind, front, caps:[...] }, joins, punch, hasCutout }
   */
  function build(o) {
    var tl = o.tl, W = o.W, H = o.H, E = o.els;
    var portrait = H > W, u = Math.min(W, H) / 1080;
    var themeKey = THEMES[o.theme] ? o.theme : "editorial";
    var T = THEMES[themeKey];
    var accent = themeKey === "luxury" ? T.accent : (o.accent || T.accent);
    var panelBg = T.panel || accent;
    var brand = o.brand || {};
    var root = E.front.parentNode;
    var vars = {
      "--g-acc": accent, "--g-panel": panelBg, "--g-ink": T.ink, "--g-soft": T.soft,
      "--g-disp": T.disp, "--g-dispw": T.dispW, "--g-hero": T.hero, "--g-herow": T.heroW,
      "--g-num": T.num, "--g-numw": T.numW, "--g-style": T.italic ? "italic" : "normal",
      "--g-case": T.upper ? "uppercase" : "none", "--u": u + "px",
    };
    Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); });
    ["front", "back", "behind"].forEach(function (k) { if (E[k]) E[k].classList.add("g-layer", "g-theme-" + (themeKey === "modern" ? "editorial" : themeKey)); });

    E.frame.style.transformOrigin = "0 0";
    E.push.style.transformOrigin = "50% 40%";
    if (o.punch) punchIns({ tl: tl, speaker: E.speaker, joins: o.joins, duration: o.duration });

    // Reels safe zone: clear of the top bar and the bottom caption/buttons area.
    // One safe area that works on Instagram Reels, TikTok and YouTube Shorts at once:
    // clear of the top bar, the bottom caption/username area and the right-side buttons.
    var SAFE = portrait ? { top: 250 * u, bottom: H - 480 * u, left: 72 * u, right: 150 * u } : { top: 0.08 * H, bottom: 0.9 * H, left: 0.06 * W, right: 0.06 * W };
    // Cards live in the top zone on Reels (never over the mouth/face), under a soft top shade.
    var cardY = portrait ? SAFE.top + 30 * u : 0.3 * H;
    var shade = portrait ? "top" : "left";
    var maxTextW = portrait ? W - SAFE.left - SAFE.right : W * 0.5;
    var headY = (o.headTop == null ? 0.2 : o.headTop) * H;

    function show(node, t0, t1) {
      tl.set(node, { visibility: "visible" }, t0 - 0.02);
      tl.set(node, { visibility: "hidden" }, t1);
    }
    function scrim(kind, t0, t1) {
      var s = el("div", "g-scrim g-scrim-" + kind, E.front);
      show(s, t0, t1);
      tl.fromTo(s, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "sine.out" }, t0);
      tl.to(s, { opacity: 0, duration: 0.35, ease: "sine.in" }, t1 - 0.35);
      return s;
    }
    function label(parent, text, square) {
      return el("div", "g-lab", parent, (square ? '<i class="g-sq"></i>' : "") + esc(String(text || "").toUpperCase()));
    }
    function rule(parent, cls) { return el("div", "g-rule " + (cls || ""), parent); }
    function hideCaps(t0, t1) {
      (E.caps || []).forEach(function (c) {
        tl.to(c, { opacity: 0, duration: 0.2, ease: "power2.in" }, t0);
        tl.to(c, { opacity: 1, duration: 0.3, ease: "power2.out" }, t1 - 0.15);
      });
    }
    function countUp(node, value, t, dur) {
      var p = parseNum(value);
      if (!p || !isFinite(p.n)) { node.innerHTML = esc(value); return; }
      node.innerHTML = '<span class="g-pre">' + esc(p.pre) + '</span><span class="g-n">' + fmtNum(p.n, p) + '</span><span class="g-post">' + esc(p.post) + "</span>";
      var n = node.querySelector(".g-n");
      tl.fromTo(n, { innerText: 0 }, { innerText: p.n, duration: dur || 1.2, ease: "expo.out",
        modifiers: { innerText: function (v) { return fmtNum(v, p); } } }, t);
    }

    // -- the speaker shrinks into a card; a flat designed panel sits behind ------
    function takeover(s, fill) {
      var t0 = s.t0, t1 = s.t1;
      var bw = portrait ? W * (s.m.type === "big" ? 0.36 : 0.3) : W * 0.3, bh = (bw * H) / W;
      var bx = portrait ? W - SAFE.right - bw : W - 0.05 * W - bw;
      var by = portrait ? SAFE.bottom - bh : (H - bh) / 2;
      var sc = bw / W;
      var panel = el("div", "g-panel", E.back);
      show(panel, t0, t1);
      var water = el("div", "g-water", panel, esc(String(s.m.watermark || keyWord(s.m.text || s.m.title || "")).toLowerCase()));
      tl.fromTo(water, { x: 40 * u }, { x: -80 * u, duration: t1 - t0, ease: "none" }, t0);
      // chrome header
      var head = el("div", "g-head", panel);
      head.style.left = SAFE.left + "px"; head.style.right = SAFE.right + "px";
      head.style.top = SAFE.top + "px";
      el("div", "g-lab", head, esc(String(brand.name || brand.brokerage || "").toUpperCase()));
      el("div", "g-lab", head, pad2(s.index || 1) + " / " + pad2(s.count || 1));
      var hr = rule(panel, "g-head-rule");
      hr.style.left = SAFE.left + "px"; hr.style.right = SAFE.right + "px";
      hr.style.top = SAFE.top + 56 * u + "px";
      tl.fromTo(hr, { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: "expo.inOut" }, t0 + 0.2);
      tl.fromTo(head, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: "sine.out" }, t0 + 0.35);
      // speaker → card
      var r = 22 * u / sc;
      tl.fromTo(E.frame, { x: 0, y: 0, scale: 1, borderRadius: 0, boxShadow: "0px 0px 0px 0px rgba(255,255,255,0), 0px 0px 0px 0px rgba(0,0,0,0)" },
        { x: bx, y: by, scale: sc, borderRadius: r,
          boxShadow: "0px 0px 0px " + (2 * u / sc) + "px rgba(255,255,255,0.18), 0px " + (30 * u / sc) + "px " + (70 * u / sc) + "px 0px rgba(0,0,0,0.45)",
          duration: 0.9, ease: "expo.inOut" }, t0);
      tl.to(E.frame, { x: 0, y: 0, scale: 1, borderRadius: 0, boxShadow: "0px 0px 0px 0px rgba(255,255,255,0), 0px 0px 0px 0px rgba(0,0,0,0)",
        duration: 0.7, ease: "expo.inOut" }, t1 - 0.7);
      hideCaps(t0, t1);
      var box = el("div", "g-body", panel);
      box.style.left = SAFE.left + "px";
      box.style.top = SAFE.top + 140 * u + "px";
      box.style.width = (portrait ? W - SAFE.left - SAFE.right : bx - SAFE.left - 0.05 * W) + "px";
      fill(box, t0 + 0.45, t1, parseFloat(box.style.width), portrait ? bx - SAFE.left - 40 * u : parseFloat(box.style.width));
      tl.to([box, head, hr], { opacity: 0, duration: 0.3, ease: "power2.in" }, t1 - 0.65);
    }
    /** Background word: the *accented* word if there is one, else the longest word. */
    function keyWord(s) {
      var acc = /\*([^*]+)\*/.exec(String(s));
      if (acc) return acc[1].split(/\s+/)[0];
      return String(s).replace(/[*|.,!?…]/g, " ").trim().split(/\s+/).reduce(function (a, b) { return b.length > a.length ? b : a; }, "");
    }

    function revealLines(nodes, t, t1, opts) {
      opts = opts || {};
      tl.fromTo(nodes, { yPercent: 108 }, { yPercent: 0, duration: opts.dur || 0.85, ease: opts.ease || "expo.out", stagger: opts.stagger || 0.08 }, t);
      if (t1 != null) tl.to(nodes, { yPercent: -108, duration: 0.38, ease: "expo.in", stagger: 0.03 }, t1 - 0.45);
    }

    var B = {
      hook: function (s) {
        var m = s.m, t0 = s.t0 + 0.12, t1 = s.t1;
        var layer = o.hasCutout && E.behind ? E.behind : E.front;
        var wrap = el("div", "g-hook", layer);
        wrap.style.left = SAFE.left + "px";
        wrap.style.top = (portrait ? 0.115 * H : 0.08 * H) + "px";
        show(wrap, t0, t1);
        if (m.kicker) { var k = label(wrap, m.kicker, true); tl.fromTo(k, { opacity: 0 }, { opacity: 1, duration: 0.4 }, t0); }
        var lines = maskLines(wrap, toLines(m.text, 12), "g-hook-mask");
        fitBlock(lines, W - SAFE.left - SAFE.right, 260 * u, 90 * u);
        // Sit just above the head so it only tucks behind the top of it.
        if (portrait) wrap.style.top = Math.max(180 * u, Math.min(0.24 * H, headY + 150 * u - wrap.offsetHeight)) + "px";
        hideCaps(s.t0, t1); // the title says the words; captions would repeat them
        tl.fromTo(lines, { letterSpacing: "0.03em" }, { letterSpacing: themeKey === "luxury" ? "-0.01em" : "-0.035em", duration: 1.4, ease: "expo.out" }, t0);
        revealLines(lines, t0, t1, { dur: 1.0, stagger: 0.1 });
      },
      lower: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        scrim("top", t0, t1);
        var g = el("div", "g-lower", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = SAFE.top + 10 * u + "px";
        show(g, t0, t1);
        var lab = label(g, m.sub || [brand.title, brand.brokerage].filter(Boolean).join(" · "), true);
        var nm = maskLines(g, [m.title || brand.name || ""], "g-name-mask")[0];
        var rl = rule(g, "g-name-rule");
        tl.fromTo(rl, { scaleX: 0 }, { scaleX: 1, duration: 0.8, ease: "expo.inOut" }, t0);
        tl.fromTo(nm, { xPercent: -102 }, { xPercent: 0, duration: 0.8, ease: "expo.out" }, t0 + 0.12);
        tl.fromTo(lab, { opacity: 0, letterSpacing: "0.32em" }, { opacity: 1, letterSpacing: "0.16em", duration: 0.7, ease: "power3.out" }, t0 + 0.3);
        tl.to(rl, { scaleX: 0, transformOrigin: "100% 50%", duration: 0.32, ease: "power3.in" }, t1 - 0.36);
        tl.to([nm, lab], { opacity: 0, duration: 0.24, ease: "power2.in" }, t1 - 0.3);
      },
      callout: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        if (!T.blocks) scrim(shade, t0, t1);
        var g = el("div", "g-callout", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = cardY + "px";
        g.style.width = maxTextW + "px";
        show(g, t0, t1);
        var bar = el("div", "g-bar", g);
        var lab = label(g, m.label || pad2(s.index || 1) + (m.sub ? " — " + m.sub : ""), false);
        // items: [{at, text}] -> each line lands when it is said
        var timed = s.items && s.items.length ? s.items : null;
        var lines = maskLines(g, timed ? timed.map(function (it) { return it.text; }) : toLines(m.text, T.blocks ? 13 : 15), T.blocks ? "g-block" : "g-callout-mask");
        fitBlock(lines, maxTextW - (T.blocks ? 60 * u : 0), (T.blocks ? 150 : 140) * u, 64 * u);
        tl.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: "power4.out" }, t0);
        tl.fromTo(lab, { opacity: 0, x: -14 * u }, { opacity: 1, x: 0, duration: 0.45, ease: "power2.out" }, t0 + 0.1);
        if (T.blocks) {
          var masks = lines.map(function (n) { return n.parentNode; });
          tl.fromTo(masks, { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.55, ease: "expo.inOut", stagger: 0.09 }, t0 + 0.12);
          tl.fromTo(lines, { yPercent: 60, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.5, ease: "power3.out", stagger: 0.09 }, t0 + 0.3);
        } else {
          if (timed) timed.forEach(function (it, i) {
            tl.fromTo(lines[i], { yPercent: 108 }, { yPercent: 0, duration: 0.7, ease: "power4.out" }, Math.max(t0 + 0.16, it.t - 0.05));
          });
          else revealLines(lines, t0 + 0.16, null, { dur: 0.75, ease: "power4.out", stagger: 0.07 });
        }
        tl.to(g, { opacity: 0, x: -26 * u, duration: 0.28, ease: "power2.in" }, t1 - 0.3);
      },
      stat: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        if (!T.blocks) scrim(shade, t0, t1);
        var g = el("div", "g-stat", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = cardY + "px";
        show(g, t0, t1);
        var lab = label(g, (m.trend === "down" ? "↓ " : m.trend === "up" ? "↑ " : "") + (m.label || ""), false);
        var mask = el("div", "g-mask", g);
        var num = el("div", "g-num", mask);
        countUp(num, m.value, t0 + 0.1, 1.3);
        var rl = rule(g, "g-stat-rule");
        tl.fromTo(num, { yPercent: 100 }, { yPercent: 0, duration: 0.7, ease: "expo.out" }, t0 + 0.05);
        tl.fromTo(lab, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "sine.out" }, t0 + 0.25);
        tl.fromTo(rl, { scaleX: 0 }, { scaleX: 1, duration: 1.1, ease: "expo.inOut" }, t0 + 0.15);
        tl.to(g, { opacity: 0, duration: 0.26, ease: "power2.in" }, t1 - 0.28);
      },
      listing: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        var slab = el("div", "g-slab", E.front);
        slab.style.top = SAFE.top + "px";
        slab.style.paddingLeft = SAFE.left + "px";
        show(slab, t0, t1);
        var bits = [];
        if (m.tag) bits.push(label(slab, m.tag, true));
        var price = el("div", "g-price", slab);
        if (m.price) countUp(price, m.price, t0 + 0.35, 1.4);
        bits.push(price);
        if (m.address) bits.push(el("div", "g-addr", slab, esc(m.address)));
        var specs = el("div", "g-specs", slab);
        [["Beds", m.beds], ["Baths", m.baths], ["Sq ft", m.sqft]].forEach(function (x) {
          if (x[1] == null || x[1] === "") return;
          var c = el("div", "g-spec", specs);
          label(c, x[0], false);
          el("div", "g-spec-v", c, esc(x[1]));
        });
        bits.push(specs);
        tl.fromTo(slab, { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.75, ease: "expo.inOut" }, t0);
        tl.fromTo(bits, { opacity: 0, x: -20 * u }, { opacity: 1, x: 0, duration: 0.6, ease: "power3.out", stagger: 0.08 }, t0 + 0.3);
        tl.to(slab, { clipPath: "inset(0% 0% 0% 100%)", duration: 0.42, ease: "power3.in" }, t1 - 0.42);
      },
      location: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        if (!T.blocks) scrim(shade, t0, t1);
        var g = el("div", "g-loc", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = cardY + "px";
        show(g, t0, t1);
        var row = el("div", "g-loc-row", g);
        var ping = el("div", "g-ping", row);
        var ring = el("div", "g-ring", ping);
        el("div", "g-dot", ping);
        var lab = label(row, m.label || "Location", false);
        var place = maskLines(g, [m.place || m.text || ""], "g-loc-mask");
        fitBlock(place, maxTextW, 120 * u, 60 * u);
        tl.fromTo(ring, { scale: 0.6, opacity: 0.9 }, { scale: 3.2, opacity: 0, duration: 1.3, ease: "expo.out" }, t0 + 0.05);
        tl.fromTo(lab, { opacity: 0 }, { opacity: 1, duration: 0.4 }, t0 + 0.1);
        revealLines(place, t0 + 0.12, null, { dur: 0.8, ease: "expo.out" });
        tl.to(g, { opacity: 0, y: -12 * u, duration: 0.26, ease: "power2.in" }, t1 - 0.28);
      },
      // Market updates: "this month vs last month", before and after, asking vs sold. valueA/valueB count up; change is the pill.
      compare: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        if (!T.blocks) scrim(shade, t0, t1);
        var g = el("div", "g-cmp", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = cardY + "px";
        g.style.width = maxTextW + "px";
        show(g, t0, t1);
        var row = el("div", "g-cmp-row", g);
        var cols = [[m.labelA || "Before", m.valueA, false], [m.labelB || "Now", m.valueB, true]].map(function (c) {
          var col = el("div", "g-cmp-col" + (c[2] ? " g-cmp-b" : ""), row);
          var lab = label(col, c[0], false);
          var mask = el("div", "g-mask", col);
          var num = el("div", "g-cmp-num", mask);
          return { col: col, lab: lab, mask: mask, num: num, value: c[1], b: c[2] };
        });
        el("div", "g-cmp-arrow", row, "→");
        var pill = m.change ? el("div", "g-cmp-pill" + (m.trend === "down" ? " g-down" : ""), g, esc((m.trend === "down" ? "↓ " : m.trend === "up" ? "↑ " : "") + m.change)) : null;
        cols.forEach(function (c, i) { countUp(c.num, c.value, t0 + 0.1 + i * 0.35, 1.2); });
        // Both numbers share one size that fits the width (long values like "$1,120,000" shrink).
        fitBlock(cols.map(function (c) { return c.num; }), (maxTextW - 150 * u) / 2, 190 * u, 48 * u);
        hideCaps(t0, t1); // the numbers say the words
        cols.forEach(function (c, i) {
          tl.fromTo(c.num, { yPercent: 100 }, { yPercent: 0, duration: 0.7, ease: "expo.out" }, t0 + 0.05 + i * 0.3);
          tl.fromTo(c.lab, { opacity: 0 }, { opacity: 1, duration: 0.4 }, t0 + 0.2 + i * 0.3);
        });
        if (pill) tl.fromTo(pill, { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.5, ease: "back.out(2)" }, t0 + 1.1);
        tl.to(g, { opacity: 0, duration: 0.26, ease: "power2.in" }, t1 - 0.28);
      },
      // Tours: a small room label that sweeps in ("01 · KITCHEN").
      roomtag: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        if (!T.blocks) scrim(shade, t0, t1);
        hideCaps(t0, t1); // the room name says the words
        var g = el("div", "g-room", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = cardY + "px";
        show(g, t0, t1);
        if (m.n) label(g, String(m.n).padStart(2, "0") + (m.sub ? "  ·  " + m.sub : ""), true);
        else if (m.sub) label(g, m.sub, true);
        var name = maskLines(g, [m.text || m.place || ""], "g-room-mask");
        fitBlock(name, maxTextW, 150 * u, 70 * u);
        var rl = rule(g, "g-room-rule");
        revealLines(name, t0 + 0.05, null, { dur: 0.75, ease: "expo.out" });
        tl.fromTo(rl, { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: "expo.inOut" }, t0 + 0.1);
        tl.to(g, { opacity: 0, x: -24 * u, duration: 0.28, ease: "power2.in" }, t1 - 0.3);
      },
      // "JUST LISTED", "OPEN HOUSE", "PRICE REDUCED", "SOLD" ribbon across the top, with a line under it.
      banner: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        var b = el("div", "g-banner", E.front);
        b.style.top = SAFE.top + "px";
        b.style.paddingLeft = SAFE.left + "px";
        show(b, t0, t1);
        var main = el("div", "g-banner-main", b, esc(m.text || "JUST LISTED"));
        var sub = m.sub ? el("div", "g-banner-sub", b, esc(m.sub)) : null;
        tl.fromTo(b, { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.6, ease: "expo.inOut" }, t0);
        tl.fromTo(main, { opacity: 0, x: -30 * u }, { opacity: 1, x: 0, duration: 0.5, ease: "power3.out" }, t0 + 0.25);
        if (sub) tl.fromTo(sub, { opacity: 0 }, { opacity: 1, duration: 0.5 }, t0 + 0.55);
        tl.to(b, { clipPath: "inset(0% 0% 0% 100%)", duration: 0.4, ease: "power3.in" }, t1 - 0.4);
      },
      // Features ticked off as they are said: items [{text, at}] (or evenly spaced).
      checklist: function (s) {
        var m = s.m, t0 = s.t0, t1 = s.t1;
        if (!T.blocks) scrim(shade, t0, t1);
        var g = el("div", "g-chk", E.front);
        g.style.left = SAFE.left + "px";
        g.style.top = cardY + "px";
        g.style.maxWidth = maxTextW + "px";
        show(g, t0, t1);
        hideCaps(t0, t1); // the list says the words
        var head = m.title ? label(g, m.title, true) : null;
        if (head) tl.fromTo(head, { opacity: 0 }, { opacity: 1, duration: 0.4 }, t0 + 0.1);
        s.items.forEach(function (it) {
          var row = el("div", "g-chk-row", g);
          var tick = el("div", "g-chk-tick", row, "✓");
          var tx = el("div", "g-chk-text", row, esc(it.text));
          tl.fromTo(row, { opacity: 0, x: -22 * u }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, it.t);
          tl.fromTo(tick, { scale: 0 }, { scale: 1, duration: 0.4, ease: "back.out(3)" }, it.t + 0.12);
        });
        tl.to(g, { opacity: 0, duration: 0.28, ease: "power2.in" }, t1 - 0.3);
      },
      push: function (s) {
        tl.fromTo(E.push, { scale: 1 }, { scale: 1.08, duration: Math.max(0.6, s.t1 - s.t0 - 0.4), ease: "sine.inOut" }, s.t0);
        tl.to(E.push, { scale: 1, duration: 0.4, ease: "power2.inOut" }, s.t1 - 0.4);
      },
      big: function (s) {
        var m = s.m;
        takeover(s, function (box, t, t1, w) {
          if (m.kicker) { var k = label(box, m.kicker, true); tl.fromTo(k, { opacity: 0 }, { opacity: 1, duration: 0.4 }, t); }
          var lines = maskLines(box, toLines(m.text, 11), "g-big-mask");
          fitBlock(lines, w, 190 * u, 80 * u);
          revealLines(lines, t, null, { dur: 0.9, stagger: 0.09 });
          if (m.sub) {
            var sub = el("div", "g-sub", box, rich(m.sub));
            tl.fromTo(sub, { opacity: 0, y: 18 * u }, { opacity: 1, y: 0, duration: 0.7, ease: "power3.out" }, t + 0.45);
          }
        });
      },
      list: function (s) {
        var m = s.m;
        takeover(s, function (box, t, t1, w, listW) {
          var title = maskLines(box, toLines(m.title, 12), "g-title-mask");
          fitBlock(title, w, 150 * u, 70 * u);
          revealLines(title, t, null, { dur: 0.85, stagger: 0.08 });
          var ul = el("div", "g-list", box);
          var texts = [];
          s.items.forEach(function (it, i) {
            var row = el("div", "g-item", ul);
            var idx = el("div", "g-item-i", row, pad2(i + 1));
            var mk = el("div", "g-mask g-item-mask", row);
            var tx = el("div", "g-line g-item-t", mk, rich(it.text));
            texts.push(tx);
            var rl = rule(row, "g-item-rule");
            tl.fromTo(idx, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "sine.out" }, it.t);
            tl.fromTo(tx, { yPercent: 105 }, { yPercent: 0, duration: 0.6, ease: "power4.out" }, it.t + 0.04);
            tl.fromTo(rl, { scaleX: 0 }, { scaleX: 1, duration: 0.7, ease: "expo.inOut" }, it.t);
          });
          // Keep row text clear of the speaker card in the corner.
          fitBlock(texts, listW - 90 * u, 60 * u, 36 * u);
        });
      },
      cta: function (s) {
        var m = s.m;
        takeover(s, function (box, t, t1, w) {
          var lines = maskLines(box, toLines(m.text, 10), "g-big-mask");
          fitBlock(lines, w, 210 * u, 90 * u);
          revealLines(lines, t, null, { dur: 0.95, stagger: 0.1 });
          var info = el("div", "g-cta", box);
          [m.sub, brand.phone, brand.brokerage].filter(Boolean).forEach(function (line, i) {
            var row = el("div", "g-cta-row", info, (i === 0 ? '<i class="g-sq"></i>' : "") + esc(line));
            tl.fromTo(row, { opacity: 0, x: -16 * u }, { opacity: 1, x: 0, duration: 0.55, ease: "power3.out" }, t + 0.4 + i * 0.1);
          });
        });
      },
    };

    var plan = schedule(o.moments, o.words, o.duration);
    plan.forEach(function (s) { if (B[s.m.type]) B[s.m.type](s); });
    return { plan: plan };
  }

  /** Alternate normal / zoomed at each join so jump cuts feel intentional. */
  function punchIns(o) {
    var zoom = o.zoom || 1.1, minGap = o.minGap || 1.4;
    o.speaker.style.transformOrigin = "50% 38%";
    var zoomed = false, last = -10;
    (o.joins || []).forEach(function (t) {
      if (t - last < minGap || o.duration - t < 0.8) return;
      zoomed = !zoomed;
      last = t;
      o.tl.set(o.speaker, { scale: zoomed ? zoom : 1 }, t);
    });
  }

  function css() {
    var U = "var(--u)";
    var c = function (n) { return "calc(" + U + "*" + n + ")"; };
    return [
      ".g-layer{position:absolute;inset:0;pointer-events:none}",
      ".g-acc{color:var(--g-acc)}",
      ".g-mask{overflow:hidden;padding:.04em 0 .1em;margin:-.04em 0 -.1em}",
      ".g-line{display:inline-block;white-space:nowrap}",
      ".g-lab{font-family:'IBM Plex Mono';font-weight:500;font-size:" + c(26) + ";letter-spacing:.16em;text-transform:uppercase;color:rgba(255,255,255,.86);display:flex;align-items:center;gap:" + c(14) + ";white-space:nowrap}",
      ".g-sq{display:inline-block;width:" + c(14) + ";height:" + c(14) + ";background:var(--g-acc);flex:none}",
      ".g-rule{height:" + c(2) + ";background:rgba(255,255,255,.7);transform-origin:0 50%}",
      // over-footage legibility: soft local shade, never a box
      ".g-scrim{position:absolute;visibility:hidden}",
      ".g-scrim-top{left:0;right:0;top:0;height:30%;background:linear-gradient(180deg,rgba(0,0,0,.55),rgba(0,0,0,0))}",
      ".g-scrim-left{top:0;bottom:0;left:0;width:92%;background:linear-gradient(90deg,rgba(0,0,0,.52),rgba(0,0,0,.18) 55%,rgba(0,0,0,0))}",
      ".g-theme-luxury .g-scrim-left{background:linear-gradient(90deg,rgba(0,0,0,.6),rgba(0,0,0,.2) 60%,rgba(0,0,0,0))}",
      // hook
      ".g-hook{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(10) + "}",
      ".g-hook .g-line{font-family:var(--g-hero);font-weight:var(--g-herow);font-style:var(--g-style);text-transform:var(--g-case);color:#fff;line-height:.86;text-shadow:0 " + c(4) + " " + c(40) + " rgba(0,0,0,.28)}",
      ".g-theme-editorial .g-hook .g-line{text-transform:lowercase}",
      // name tag
      ".g-lower{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(12) + "}",
      ".g-lower .g-line{font-family:'Barlow';font-weight:700;font-size:" + c(64) + ";letter-spacing:-0.02em;color:#fff;line-height:1}",
      ".g-theme-luxury .g-lower .g-line{font-family:'Bodoni Moda';font-weight:500;font-style:italic;font-size:" + c(70) + "}",
      ".g-name-rule{width:" + c(380) + "}",
      // callout
      ".g-callout{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(14) + "}",
      ".g-bar{width:" + c(76) + ";height:" + c(8) + ";background:var(--g-acc);transform-origin:0 50%;margin-bottom:" + c(6) + "}",
      ".g-callout .g-line{font-family:var(--g-disp);font-weight:var(--g-dispw);font-style:var(--g-style);text-transform:var(--g-case);color:#fff;letter-spacing:-0.025em;line-height:.98;text-shadow:0 " + c(2) + " " + c(28) + " rgba(0,0,0,.3)}",
      ".g-theme-bold .g-bar{display:none}",
      ".g-block{background:var(--g-acc);padding:" + c(10) + " " + c(26) + " " + c(16) + ";margin:0 0 " + c(8) + "}",
      ".g-theme-bold .g-callout .g-line{color:#0B0B0B;text-shadow:none;letter-spacing:-0.01em}",
      ".g-theme-bold .g-lab{background:#0B0B0B;color:#fff;padding:" + c(8) + " " + c(14) + "}",
      // stat
      ".g-stat{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(8) + "}",
      ".g-num{font-family:var(--g-num);font-weight:var(--g-numw);font-style:var(--g-style);font-size:" + c(300) + ";line-height:.84;letter-spacing:-0.03em;color:#fff;white-space:nowrap;font-variant-numeric:tabular-nums}",
      ".g-num .g-pre,.g-num .g-post{color:var(--g-acc)}",
      ".g-stat-rule{width:100%}",
      // listing slab
      ".g-slab{position:absolute;left:0;visibility:hidden;width:86%;box-sizing:border-box;padding:" + c(46) + " " + c(60) + " " + c(50) + " 0;background:rgba(15,15,15,.94);display:flex;flex-direction:column;align-items:flex-start;gap:" + c(12) + "}",
      ".g-theme-bold .g-slab{background:var(--g-acc)}",
      ".g-price{font-family:var(--g-num);font-weight:var(--g-numw);font-style:var(--g-style);font-size:" + c(170) + ";line-height:.9;letter-spacing:-0.03em;color:#fff;white-space:nowrap}",
      ".g-theme-bold .g-price,.g-theme-bold .g-addr,.g-theme-bold .g-spec-v{color:#0B0B0B}",
      ".g-theme-bold .g-slab .g-lab{color:#0B0B0B;background:none;padding:0}",
      ".g-addr{font-family:'Barlow';font-weight:500;font-size:" + c(40) + ";color:rgba(255,255,255,.72);margin-bottom:" + c(18) + "}",
      ".g-specs{display:flex;width:100%;border-top:" + c(2) + " solid rgba(255,255,255,.18)}",
      ".g-theme-bold .g-specs,.g-theme-bold .g-spec{border-color:rgba(11,11,11,.25)}",
      ".g-spec{flex:1;padding:" + c(22) + " " + c(24) + " 0 0;display:flex;flex-direction:column;gap:" + c(6) + "}",
      ".g-spec+.g-spec{border-left:" + c(2) + " solid rgba(255,255,255,.18);padding-left:" + c(26) + "}",
      ".g-spec .g-lab{font-size:" + c(22) + ";color:rgba(255,255,255,.6)}",
      ".g-spec-v{font-family:var(--g-num);font-weight:var(--g-numw);font-size:" + c(84) + ";line-height:1;color:#fff}",
      // location
      ".g-loc{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(10) + "}",
      ".g-loc-row{display:flex;align-items:center;gap:" + c(16) + "}",
      ".g-ping{position:relative;width:" + c(20) + ";height:" + c(20) + "}",
      ".g-dot,.g-ring{position:absolute;inset:0;border-radius:50%}",
      ".g-dot{background:var(--g-acc)}",
      ".g-ring{border:" + c(2) + " solid var(--g-acc)}",
      ".g-loc .g-line{font-family:var(--g-disp);font-weight:var(--g-dispw);font-style:var(--g-style);text-transform:var(--g-case);color:#fff;letter-spacing:-0.025em;line-height:.95}",
      // compare
      ".g-cmp{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(18) + "}",
      ".g-cmp-row{display:flex;align-items:flex-end;gap:" + c(28) + "}",
      ".g-cmp-col{display:flex;flex-direction:column;gap:" + c(6) + "}",
      ".g-cmp-num{font-family:var(--g-num);font-weight:var(--g-numw);font-style:var(--g-style);font-size:" + c(190) + ";line-height:.86;letter-spacing:-0.03em;color:rgba(255,255,255,.62);white-space:nowrap;font-variant-numeric:tabular-nums}",
      ".g-cmp-b .g-cmp-num{color:#fff}",
      ".g-cmp-arrow{font-family:var(--g-num);font-weight:900;font-size:" + c(110) + ";line-height:1;color:var(--g-acc);padding-bottom:" + c(14) + "}",
      ".g-cmp-pill{font-family:var(--g-num);font-weight:900;font-size:" + c(64) + ";letter-spacing:.02em;color:#0B0B0B;background:var(--g-acc);padding:" + c(6) + " " + c(24) + " " + c(10) + ";border-radius:" + c(8) + "}",
      ".g-cmp-pill.g-down{background:#FF453A;color:#fff}",
      ".g-theme-bold .g-cmp-num,.g-theme-bold .g-cmp-b .g-cmp-num{color:#0B0B0B}",
      // roomtag
      ".g-room{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(10) + "}",
      ".g-room .g-line{font-family:var(--g-disp);font-weight:var(--g-dispw);font-style:var(--g-style);text-transform:uppercase;color:#fff;letter-spacing:-0.02em;line-height:.95;text-shadow:0 " + c(2) + " " + c(24) + " rgba(0,0,0,.35)}",
      ".g-room-rule{width:" + c(360) + ";height:" + c(6) + ";background:var(--g-acc);transform-origin:0 50%}",
      ".g-theme-bold .g-room .g-line{color:#0B0B0B;text-shadow:none}",
      // banner
      ".g-banner{position:absolute;left:0;visibility:hidden;width:92%;box-sizing:border-box;padding:" + c(30) + " " + c(60) + " " + c(34) + " 0;background:var(--g-acc);display:flex;flex-direction:column;gap:" + c(6) + "}",
      ".g-banner-main{font-family:var(--g-num);font-weight:900;font-size:" + c(150) + ";line-height:.9;letter-spacing:-0.01em;text-transform:uppercase;color:#0B0B0B;white-space:nowrap}",
      ".g-banner-sub{font-family:'Barlow';font-weight:700;font-size:" + c(44) + ";letter-spacing:.04em;text-transform:uppercase;color:rgba(11,11,11,.78)}",
      ".g-theme-luxury .g-banner{background:#0B0B0B;border-top:" + c(3) + " solid #F4F1EB;border-bottom:" + c(3) + " solid #F4F1EB}",
      ".g-theme-luxury .g-banner-main{color:#F4F1EB;font-family:'Bodoni Moda';font-weight:500;font-style:italic}",
      ".g-theme-luxury .g-banner-sub{color:rgba(244,241,235,.7)}",
      // checklist
      ".g-chk{position:absolute;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:" + c(16) + "}",
      ".g-chk-row{display:flex;align-items:center;gap:" + c(22) + "}",
      ".g-chk-tick{width:" + c(64) + ";height:" + c(64) + ";border-radius:" + c(14) + ";background:var(--g-acc);color:#0B0B0B;font-weight:900;font-size:" + c(46) + ";display:flex;align-items:center;justify-content:center;flex:none}",
      ".g-chk-text{font-family:var(--g-disp);font-weight:var(--g-dispw);font-style:var(--g-style);text-transform:var(--g-case);font-size:" + c(76) + ";line-height:1;color:#fff;letter-spacing:-0.02em;text-shadow:0 " + c(2) + " " + c(24) + " rgba(0,0,0,.4)}",
      ".g-theme-bold .g-chk-text{color:#0B0B0B;text-shadow:none}",
      // takeover panel
      ".g-panel{position:absolute;inset:0;visibility:hidden;background:var(--g-panel);overflow:hidden;color:var(--g-ink)}",
      ".g-water{position:absolute;left:" + c(-30) + ";top:52%;font-family:'Barlow';font-weight:900;font-size:" + c(560) + ";line-height:.8;letter-spacing:-0.05em;color:var(--g-ink);opacity:.055;white-space:nowrap}",
      ".g-theme-luxury .g-water{font-family:'Bodoni Moda';font-weight:500;font-style:italic}",
      ".g-head{position:absolute;display:flex;justify-content:space-between}",
      ".g-panel .g-lab{color:var(--g-soft)}",
      ".g-head-rule{position:absolute;background:var(--g-ink);opacity:.25}",
      ".g-body{position:absolute;display:flex;flex-direction:column;align-items:flex-start}",
      ".g-panel .g-line{font-family:var(--g-hero);font-weight:var(--g-herow);font-style:var(--g-style);text-transform:var(--g-case);color:var(--g-ink);letter-spacing:-0.04em;line-height:.9}",
      ".g-theme-editorial .g-big-mask .g-line,.g-theme-editorial .g-title-mask .g-line{text-transform:lowercase}",
      ".g-sub{margin-top:" + c(34) + ";font-family:'Barlow';font-weight:500;font-size:" + c(44) + ";line-height:1.25;color:var(--g-soft);max-width:90%}",
      ".g-list{margin-top:" + c(56) + ";display:flex;flex-direction:column;width:100%}",
      ".g-item{position:relative;display:flex;align-items:baseline;gap:" + c(28) + ";padding:" + c(24) + " 0 " + c(26) + "}",
      ".g-item-i{font-family:'IBM Plex Mono';font-weight:500;font-size:" + c(28) + ";color:var(--g-acc);letter-spacing:.08em;flex:none}",
      ".g-theme-bold .g-item-i{color:var(--g-ink)}",
      ".g-panel .g-item-t{font-family:'Barlow';font-weight:700;font-style:normal;text-transform:none;font-size:" + c(60) + ";letter-spacing:-0.02em;line-height:1.05}",
      ".g-item-mask{flex:1}",
      ".g-item-rule{position:absolute;left:0;right:0;bottom:0;background:var(--g-ink);opacity:.2}",
      ".g-cta{margin-top:" + c(44) + ";display:flex;flex-direction:column;gap:" + c(14) + "}",
      ".g-cta-row{display:flex;align-items:center;gap:" + c(14) + ";font-family:'IBM Plex Mono';font-weight:500;font-size:" + c(38) + ";letter-spacing:.04em;color:var(--g-ink)}",
      ".g-theme-bold .g-sq{background:#0B0B0B}",
    ].join("\n");
  }

  global.EMVGraphics = {
    THEMES: { editorial: THEMES.editorial, luxury: THEMES.luxury, bold: THEMES.bold },
    build: build, cues: cues, schedule: schedule, punchIns: punchIns, css: css,
  };
})(typeof window !== "undefined" ? window : globalThis);
