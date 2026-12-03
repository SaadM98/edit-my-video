/* edit-my-video reel effects — the 2026 talking-head reel look.
 * Shared by the picker page and the HyperFrames render. Deterministic.
 *
 *  Auto camera work: a new framing every ~2–3 s at natural pauses (fakes a
 *  multi-angle shoot), zoom-blur whip on every third change.
 *  Moments (word-timed, from moments.json):
 *    burst     big stacked multi-size, multi-colour phrase; lines land as said
 *    strike    words with a red line slashing through
 *    xmark     big red X drawn on (optionally over words)
 *    circle    a hand-drawn loop draws around words
 *    stamp     rotated stamp slams in ("SOLD")
 *    icon      3D icon pops in (behind the head by default) and floats
 *    photo     the agent's own photos pop in as tilted cards
 *    blackout  black screen, big text word by word
 *    mono      black & white for the span
 *    shake     impact shake
 */
(function (global) {
  "use strict";

  var TYPES = { burst: 1, strike: 1, xmark: 1, circle: 1, stamp: 1, icon: 1, photo: 1, blackout: 1, mono: 1, shake: 1 };
  var PALETTE = ["#FF3B30", "#FF8A00", "#22D3EE", "#FACC15", "#4ADE80"];
  var DEFAULT_LEN = { burst: 2.2, strike: 2, xmark: 1.6, circle: 2, stamp: 1.6, icon: 2, photo: 2.6, blackout: 2.4, mono: 2, shake: 0.4 };

  function idx(words) {
    return function (id, edge) {
      if (id === "start") return 0;
      if (id === "end") return null;
      var n = Number(String(id).slice(1));
      for (var i = 0; i < words.length; i++) {
        if (Number(String(words[i].id).slice(1)) >= n) return edge === "end" ? words[i].end : words[i].start;
      }
      return null;
    };
  }

  /** Which look a photo moment gets: asked for, else float (1 photo) / orbit (2+). Needs the cutout unless cards/full. */
  function photoLayout(m, hasCutout) {
    var n = [].concat(m.src || []).length;
    var want = m.layout || (n > 1 ? "orbit" : "float");
    if (!hasCutout && /^(orbit|float|backdrop)$/.test(want)) return "cards";
    return want;
  }
  /** Does this moment need the speaker cut out (it sits behind them)? */
  function needsBehind(m) {
    if (m.off) return false;
    if (m.type === "burst") return Boolean(m.behind);
    if (m.type === "icon") return m.behind !== false;
    if (m.type === "photo") return /^(orbit|float|backdrop)$/.test(m.layout || ([].concat(m.src || []).length > 1 ? "orbit" : "float"));
    return false;
  }

  /** Reel moments with times. */
  function schedule(moments, words, duration) {
    var at = idx(words);
    var out = [];
    (moments || []).forEach(function (m) {
      if (m.off || !TYPES[m.type]) return;
      var t0 = m.at === "end" ? duration - (DEFAULT_LEN[m.type] || 2) : at(m.at || "start");
      if (t0 == null) return;
      var t1 = m.until ? at(m.until, "end") : null;
      var len = m.type === "photo" ? Math.min(9, Math.max(2.6, 1.7 * [].concat(m.src || []).length + 0.8)) : (DEFAULT_LEN[m.type] || 2);
      t1 = t1 == null ? t0 + len : t1 + 0.2;
      t1 = Math.min(t1, duration - 0.05);
      if (t1 - t0 < 0.4) t1 = Math.min(duration - 0.05, t0 + 0.4);
      var spoken = words.filter(function (w) { return w.start >= t0 - 0.05 && w.start <= t1; });
      out.push({ m: m, t0: Math.max(0, t0), t1: t1, spoken: spoken });
    });
    return out.sort(function (a, b) { return a.t0 - b.t0; });
  }

  /** Where the auto camera changes framing: natural pauses, every ~2.2 s or more. */
  function frames(words, duration, joins, clipJoins, ramps) {
    var c = (joins || []).slice().concat(clipJoins || []);
    words.forEach(function (w, i) {
      var p = words[i - 1];
      if (p && (w.start - p.end >= 0.12 || /[.,!?]$/.test(p.text))) c.push(w.start);
    });
    c.sort(function (a, b) { return a - b; });
    var out = [], last = 0;
    var forced = clipJoins || [];
    c = c.filter(function (t) { return !(ramps || []).some(function (r) { return t > r.start - 0.3 && t < r.end + 0.1; }); }); // no camera changes mid-ramp
    c.forEach(function (t) {
      var isClip = forced.indexOf(t) >= 0;
      if (isClip && out.length && t - out[out.length - 1] < 0.8) out.pop(); // clip join wins over a nearby change
      if ((isClip || t - last >= 2.2) && duration - t > 1) { out.push(t); last = t; }
    });
    return out;
  }

  /**
   * Which camera changes get a transition, and what kind. mode: zoom (default: a zoom-blur whip on every third change),
   * cut (hard cuts only), whip (a sideways whip on every change), flash (white flash on clip joins and every fourth change),
   * glitch (RGB-split jitter on clip joins and every third change), dip (dip to black on clip joins only).
   * Pure, so the preview, the render and the sound cues agree.
   */
  function transitions(fr0, clipJoins, mode) {
    var out = [];
    // A join between two clips always gets its transition, even where the camera frames skip it (e.g. it opens a speed ramp).
    var fr = fr0.concat((clipJoins || []).filter(function (c) { return fr0.indexOf(c) < 0; })).sort(function (a, b) { return a - b; });
    fr.forEach(function (t, i) {
      var clip = (clipJoins || []).indexOf(t) >= 0, kind = null;
      if (!mode || mode === "zoom") { if (i % 3 === 2 || clip) kind = "zoom"; }
      else if (mode === "whip") kind = "whip";
      else if (mode === "flash") { if (clip || i % 4 === 3) kind = "flash"; }
      else if (mode === "glitch") { if (clip || i % 3 === 2) kind = "glitch"; }
      else if (mode === "dip") { if (clip) kind = "dip"; }
      if (kind) out.push({ t: t, kind: kind });
    });
    return out;
  }
  var TR_SOUND = { zoom: ["whoosh-short", 0.28, -0.12], whip: ["whoosh-short", 0.28, -0.12], flash: ["whoosh", 0.3, -0.12], glitch: ["glitch-1", 0.3, 0], dip: ["whoosh-cinematic", 0.3, -0.2] };

  /** Sound cues (pure; compose.mjs calls this in Node). */
  function cues(o) {
    var list = [];
    if (o.punch) transitions(frames(o.words, o.duration, o.joins, o.clipJoins, o.ramps), o.clipJoins, o.transition).forEach(function (x) {
      var s = TR_SOUND[x.kind];
      list.push({ t: x.t + s[2], name: s[0], vol: s[1] });
    });
    // Speed ramps: a long whoosh as it takes off, a thump as it lands.
    (o.ramps || []).forEach(function (r) {
      list.push({ t: Math.max(0, r.start - 0.1), name: "whoosh-cinematic", vol: 0.42 });
      list.push({ t: Math.max(0, r.end - 0.05), name: "impact-bass-1", vol: 0.34 });
    });
    var SND = { burst: ["whoosh-short", 0.3], strike: ["click", 0.3], xmark: ["click", 0.35], circle: ["click-soft", 0.35],
      stamp: ["impact-bass-1", 0.4], icon: ["pop", 0.35], photo: ["whoosh-short", 0.3], blackout: ["impact-bass-2", 0.45], shake: ["impact-bass-1", 0.35] };
    schedule(o.moments, o.words, o.duration).forEach(function (s) {
      var c = SND[s.m.type];
      if (c) list.push({ t: s.t0, name: c[0], vol: c[1] });
    });
    return list.filter(function (c) { return c.t >= 0 && c.t < o.duration - 0.2; });
  }

  function el(tag, cls, parent, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  var tok = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9$%']/g, ""); };

  /**
   * o: { gsap, tl, W, H, duration, words, joins, moments, punch, hasCutout, headTop, pushSpans,
   *      iconBase, photoBase, els: { frame, push, speaker, behind, front, caps } }
   */
  function build(o) {
    var tl = o.tl, W = o.W, H = o.H, E = o.els, D = o.duration;
    var portrait = H > W, u = Math.min(W, H) / 1080;
    var SAFE = portrait ? { top: 250 * u, bottom: H - 480 * u, left: 72 * u, right: 150 * u } : { top: 0.08 * H, bottom: 0.9 * H, left: 0.06 * W, right: 0.06 * W };
    var safeW = W - SAFE.left - SAFE.right;
    var headY = (o.headTop == null ? 0.25 : o.headTop) * H;
    var plan = schedule(o.moments, o.words, D);
    var pushes = o.pushSpans || [];
    // Below the chin: keeps the face visible on close-ups.
    var chestY = Math.min(0.6, Math.max(0.42, (o.headTop == null ? 0.25 : o.headTop) + 0.36)) * H;
    /** Is there room above the head to tuck something of height h behind it? */
    function roomAbove(h) { return headY + 90 * u - h >= SAFE.top - 60 * u; }

    // -- auto camera ----------------------------------------------------------
    if (o.punch) {
      var FR = [{ s: 1, x: 0 }, { s: 1.16, x: -2.5 }, { s: 1.07, x: 2 }, { s: 1.26, x: 0 }, { s: 1.1, x: -1.5 }];
      E.speaker.style.transformOrigin = "50% " + Math.round(Math.min(45, Math.max(25, (headY / H) * 100 + 8))) + "%";
      var fr = frames(o.words, D, o.joins, o.clipJoins, o.ramps);
      var trAt = {};
      transitions(fr, o.clipJoins, o.transition).forEach(function (x) { trAt[x.t] = x.kind; });
      // One full-frame layer (on top of everything) for flashes and dips to black.
      var fx = null;
      if (Object.keys(trAt).some(function (k) { return trAt[k] === "flash" || trAt[k] === "dip"; })) fx = el("div", "r-fx", E.front.parentNode);
      var gseed = 11, grnd = function () { gseed = (gseed * 16807) % 2147483647; return gseed / 2147483647 - 0.5; };
      fr.forEach(function (t, i) {
        var f = FR[(i + 1) % FR.length];
        tl.set(E.speaker, { scale: f.s, xPercent: f.x }, t);
      });
      transitions(fr, o.clipJoins, o.transition).forEach(function (x) {
        var t = x.t, kind = x.kind;
        var inPush = pushes.some(function (p) { return t > p[0] - 0.3 && t < p[1] + 0.3; });
        if (inPush) return;
        if (kind === "zoom") {
          tl.fromTo(E.push, { filter: "blur(0px)", scale: 1 }, { filter: "blur(18px)", scale: 1.07, duration: 0.1, ease: "power2.in" }, t - 0.1);
          tl.to(E.push, { filter: "blur(0px)", scale: 1, duration: 0.16, ease: "power2.out" }, t);
        } else if (kind === "whip") {
          tl.fromTo(E.push, { filter: "blur(0px)", x: 0 }, { filter: "blur(26px)", x: -90 * u, duration: 0.11, ease: "power2.in" }, t - 0.11);
          tl.set(E.push, { x: 90 * u }, t);
          tl.to(E.push, { filter: "blur(0px)", x: 0, duration: 0.24, ease: "power3.out" }, t);
        } else if (kind === "flash") {
          tl.fromTo(fx, { opacity: 0, backgroundColor: "#fff" }, { opacity: 0.9, backgroundColor: "#fff", duration: 0.06, ease: "power1.in" }, t - 0.06);
          tl.to(fx, { opacity: 0, duration: 0.24, ease: "power2.out" }, t);
        } else if (kind === "dip") {
          tl.fromTo(fx, { opacity: 0, backgroundColor: "#000" }, { opacity: 1, backgroundColor: "#000", duration: 0.14, ease: "power2.in" }, t - 0.16);
          tl.to(fx, { opacity: 0, duration: 0.26, ease: "power2.out" }, t + 0.04);
        } else if (kind === "glitch") {
          // Five quick jolts: sideways jumps with a colour shift, then back to normal. Deterministic (seeded), so preview and render match.
          for (var k = 0; k < 5; k++) tl.set(E.push, { x: Math.round(grnd() * 70 * u), filter: "hue-rotate(" + (k % 2 ? 70 : -70) + "deg) saturate(1.8) contrast(1.25)" }, t - 0.1 + k * 0.045);
          tl.set(E.push, { x: 0, filter: "blur(0px)" }, t + 0.12);
        }
      });
    }

    // A speed ramp lands with a little impact.
    (o.ramps || []).forEach(function (r) { if (r.end < D - 0.4) shake(r.end - 0.02, 0.32, 16 * u); });

    function show(n, t0, t1) { tl.set(n, { visibility: "visible" }, t0 - 0.02); tl.set(n, { visibility: "hidden" }, t1); }
    function hideCaps(t0, t1) {
      (E.caps || []).forEach(function (c) {
        tl.to(c, { opacity: 0, duration: 0.1 }, t0 - 0.05);
        tl.to(c, { opacity: 1, duration: 0.15 }, t1);
      });
    }
    /** Lines -> time each line lands, by matching its first word to the spoken words. */
    function lineTimes(lines, s) {
      var p = 0, last = s.t0, out = [];
      lines.forEach(function (ln) {
        var first = tok(String(ln).replace(/[*~!]/g, "").split(/\s+/)[0]);
        var hit = -1;
        for (var i = p; i < s.spoken.length; i++) if (tok(s.spoken[i].text) === first) { hit = i; break; }
        var t = hit >= 0 ? s.spoken[hit].start : last + 0.22;
        if (hit >= 0) p = hit + 1;
        t = Math.max(t, last);
        out.push(Math.min(t, s.t1 - 0.25));
        last = t;
      });
      return out;
    }
    /** Big stacked typography (burst, blackout, strike, circle). "~line" = small. */
    function stack(parent, text, k, font, onDark) {
      var lines = String(text || "").split("|");
      var col = PALETTE[k % PALETTE.length];
      var box = el("div", "r-stack r-font-" + (font || "poppins"), parent);
      var nodes = lines.map(function (ln, i) {
        var neg = ln.charAt(0) === "!";
        if (neg) ln = ln.slice(1);
        var small = ln.charAt(0) === "~";
        var txt = small ? ln.slice(1) : ln;
        var row = el("div", "r-line " + (small ? "r-small" : "r-big") + (neg ? " r-neg" : ""), box,
          esc(txt).replace(/\*([^*]+)\*/g, '<span style="color:' + col + '">$1</span>'));
        var size = (small ? 78 : 230) * u;
        row.style.fontSize = size + "px";
        var g = 0;
        while (row.offsetWidth > safeW && size > 30 * u && g++ < 100) { size -= 4; row.style.fontSize = size + "px"; }
        if (!neg && !small && i > 0 && !/\*/.test(ln) && !onDark && i % 2 === 1) row.style.color = PALETTE[(k + 2) % PALETTE.length];
        return row;
      });
      return { box: box, nodes: nodes, lines: lines };
    }
    function shake(t, dur, amp) {
      var steps = 7, dt = dur / steps;
      for (var i = 0; i < steps; i++) {
        var k = 1 - i / steps;
        tl.set(E.push, { x: (i % 2 ? -1 : 1) * amp * k, y: (i % 3 === 0 ? 1 : -1) * amp * 0.6 * k }, t + i * dt);
      }
      tl.set(E.push, { x: 0, y: 0 }, t + dur);
    }

    var n = 0;
    var B = {
      burst: function (s) {
        var m = s.m;
        var wrap = el("div", "r-wrap", E.front);
        show(wrap, s.t0, s.t1);
        var st = stack(wrap, m.text, n++, m.font);
        var h = st.box.offsetHeight;
        var behind = m.behind && o.hasCutout && E.behind && roomAbove(h);
        if (behind) { E.behind.appendChild(wrap); wrap.style.top = Math.round(headY + 90 * u - h) + "px"; }
        else wrap.style.top = Math.round(Math.min(SAFE.bottom - h, Math.max(SAFE.top, chestY - h / 2))) + "px";
        var times = lineTimes(st.lines, s);
        st.nodes.forEach(function (row, i) {
          var big = row.classList.contains("r-big");
          tl.fromTo(row, big ? { scale: 1.5, opacity: 0, yPercent: 10 } : { yPercent: 70, opacity: 0 },
            { scale: 1, opacity: 1, yPercent: 0, duration: big ? 0.22 : 0.18, ease: big ? "expo.out" : "power3.out" }, times[i]);
        });
        tl.to(st.nodes, { opacity: 0, scale: 0.94, duration: 0.14, ease: "power2.in", stagger: 0.02 }, s.t1 - 0.18);
        hideCaps(s.t0, s.t1);
      },
      blackout: function (s) {
        var m = s.m;
        var bg = el("div", "r-black", E.front);
        show(bg, s.t0, s.t1);
        tl.fromTo(bg, { opacity: 0 }, { opacity: 1, duration: 0.06 }, s.t0);
        var st = stack(bg, m.text, n++, m.font || "condensed", true);
        st.box.style.top = Math.round((H - st.box.offsetHeight) / 2) + "px";
        var times = lineTimes(st.lines, s);
        st.nodes.forEach(function (row, i) {
          tl.fromTo(row, { opacity: 0, scale: 1.25 }, { opacity: 1, scale: 1, duration: 0.12, ease: "power4.out" }, times[i]);
        });
        tl.to(bg, { opacity: 0, duration: 0.08 }, s.t1 - 0.08);
        hideCaps(s.t0, s.t1);
      },
      strike: function (s) {
        var m = s.m;
        var wrap = el("div", "r-wrap", E.front);
        show(wrap, s.t0, s.t1);
        var st = stack(wrap, m.text, n++, m.font);
        wrap.style.top = Math.round(chestY - st.box.offsetHeight / 2) + "px";
        var line = el("div", "r-strike", st.box);
        tl.fromTo(st.nodes, { yPercent: 40, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.2, ease: "power3.out", stagger: 0.05 }, s.t0);
        var tx = s.t0 + Math.min(0.7, (s.t1 - s.t0) / 2);
        tl.fromTo(line, { scaleX: 0 }, { scaleX: 1, duration: 0.22, ease: "power3.inOut" }, tx);
        tl.to(st.nodes, { opacity: 0.55, duration: 0.2 }, tx + 0.1);
        tl.to(wrap, { opacity: 0, duration: 0.14 }, s.t1 - 0.14);
        hideCaps(s.t0, s.t1);
      },
      xmark: function (s) {
        var m = s.m;
        var wrap = el("div", "r-wrap", E.front);
        show(wrap, s.t0, s.t1);
        if (m.text) {
          var st = stack(wrap, m.text, n++, m.font);
          wrap.style.top = Math.round(chestY - st.box.offsetHeight / 2) + "px";
          tl.fromTo(st.nodes, { opacity: 0 }, { opacity: 1, duration: 0.15 }, s.t0);
          hideCaps(s.t0, s.t1);
        } else wrap.style.top = Math.round(headY - 120 * u) + "px";
        var sz = 520 * u;
        var x = el("div", "r-x", wrap, '<svg viewBox="0 0 100 100" width="' + sz + '" height="' + sz + '"><path d="M12 12 L88 88" pathLength="1"/><path d="M88 12 L12 88" pathLength="1"/></svg>');
        x.style.marginLeft = -sz / 2 + "px";
        var paths = x.querySelectorAll("path");
        tl.fromTo(paths[0], { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.18, ease: "power2.out" }, s.t0 + 0.15);
        tl.fromTo(paths[1], { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.18, ease: "power2.out" }, s.t0 + 0.3);
        tl.to(wrap, { opacity: 0, duration: 0.14 }, s.t1 - 0.14);
      },
      circle: function (s) {
        var m = s.m;
        var wrap = el("div", "r-wrap", E.front);
        show(wrap, s.t0, s.t1);
        var st = stack(wrap, m.text, n++, m.font);
        wrap.style.top = Math.round(chestY - st.box.offsetHeight / 2) + "px";
        var w = st.box.offsetWidth + 80 * u, h = st.box.offsetHeight + 60 * u;
        var ring = el("div", "r-ring", st.box, '<svg viewBox="0 0 200 100" preserveAspectRatio="none" width="' + w + '" height="' + h +
          '"><path d="M30 18 C 70 4, 170 6, 190 40 C 205 80, 120 98, 60 92 C 10 86, 2 50, 22 26 C 30 16, 44 12, 58 10" pathLength="1"/></svg>');
        ring.style.left = -40 * u + "px"; ring.style.top = -30 * u + "px";
        tl.fromTo(st.nodes, { scale: 0.8, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.2, ease: "back.out(2)" }, s.t0);
        tl.fromTo(ring.querySelector("path"), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.45, ease: "power2.inOut" }, s.t0 + 0.2);
        tl.to(wrap, { opacity: 0, duration: 0.14 }, s.t1 - 0.14);
        hideCaps(s.t0, s.t1);
      },
      stamp: function (s) {
        var m = s.m;
        var wrap = el("div", "r-wrap", E.front);
        show(wrap, s.t0, s.t1);
        var st = el("div", "r-stamp", wrap, esc(String(m.text || "SOLD").toUpperCase()));
        st.style.fontSize = 150 * u + "px";
        wrap.style.top = Math.round(0.36 * H) + "px";
        tl.fromTo(st, { scale: 2.4, opacity: 0, rotation: -24 }, { scale: 1, opacity: 1, rotation: -12, duration: 0.16, ease: "power4.in" }, s.t0);
        tl.to(st, { opacity: 0, duration: 0.15 }, s.t1 - 0.15);
        shake(s.t0 + 0.16, 0.25, 14 * u);
      },
      icon: function (s) {
        var m = s.m;
        var sz = (m.size || 360) * u;
        var behind = m.behind !== false && o.hasCutout && E.behind && roomAbove(sz * 0.8);
        var wrap = el("div", "r-icon", behind ? E.behind : E.front);
        show(wrap, s.t0, s.t1);
        if (!behind && !m.size) sz = 260 * u;
        var img = el("img", "", wrap);
        img.src = (o.iconBase || "assets/icons/") + (m.name || "sparkles") + ".png";
        img.width = img.height = Math.round(sz);
        var side = m.side || (behind ? "center" : "left");
        // Beside the face: try both sides and two heights, keep the spot that overlaps nothing already placed.
        function iconAt(sd, hi) {
          return { l: sd === "left" ? SAFE.left - 20 * u : sd === "right" ? W - SAFE.right - sz : (W - sz) / 2,
            t: behind ? headY + 0.2 * sz - sz : Math.max(SAFE.top, headY + (hi === 2 ? -1.7 * sz : hi ? -0.55 * sz : 60 * u)) };
        }
        if (!behind && o.layout) {
          var taken = o.layout.occupied(s.t0, s.t1, ["icon"]), bestC = 9, pick = { sd: side, hi: false };
          [[side, false], [side === "left" ? "right" : "left", false], [side, true], [side === "left" ? "right" : "left", true], [side, 2], [side === "left" ? "right" : "left", 2]].forEach(function (c, ci) {
            var pt = iconAt(c[0], c[1]), r = { l: pt.l, t: pt.t, r: pt.l + sz, b: pt.t + sz }, w = 0;
            taken.forEach(function (q) { var ow = Math.max(0, Math.min(r.r, q.r) - Math.max(r.l, q.l)), oh = Math.max(0, Math.min(r.b, q.b) - Math.max(r.t, q.t)); w = Math.max(w, (ow * oh) / (sz * sz)); });
            if (w + ci * 0.02 < bestC) { bestC = w + ci * 0.02; pick = { sd: c[0], hi: c[1] }; }
          });
          side = pick.sd;
          var at0 = iconAt(side, pick.hi);
          wrap.style.left = at0.l + "px"; wrap.style.top = Math.round(at0.t) + "px";
        } else {
          var at1 = iconAt(side, false);
          wrap.style.left = at1.l + "px"; wrap.style.top = Math.round(at1.t) + "px";
        }
        if (o.layout) {
          var ix = parseFloat(wrap.style.left), iy = parseFloat(wrap.style.top);
          o.layout.add("icon", s.t0, s.t1, function () { return [{ l: ix, t: iy, r: ix + sz, b: iy + sz }]; });
        }
        tl.fromTo(wrap, { scale: 0, rotation: -18, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.4, ease: "back.out(2.2)" }, s.t0);
        tl.fromTo(img, { y: 0 }, { y: -18 * u, duration: Math.max(0.3, (s.t1 - s.t0 - 0.5) / 2), ease: "sine.inOut", yoyo: true, repeat: 1 }, s.t0 + 0.4);
        tl.to(wrap, { scale: 0, opacity: 0, duration: 0.18, ease: "back.in(2)" }, s.t1 - 0.18);
      },
      /**
       * The agent's own photos. They never cut away from the agent; they live in the scene:
       *   float     cards beside the agent, bobbing, tucked behind their shoulders (default for 1 photo)
       *   orbit     cards circling the agent in 3D, passing behind them and in front (default for 2+)
       *   backdrop  the photo fills the frame BEHIND the agent (needs the cutout), slow push-in
       *   full      the photo takes the whole screen, the agent shrinks to a bubble and keeps talking
       *   cards     tilted cards popping in front (also what the others fall back to with no cutout)
       */
      photo: function (s) {
        var m = s.m, srcs = [].concat(m.src || []);
        if (!srcs.length) return;
        var layout = photoLayout(m, o.hasCutout && E.behind);
        var wantFront = layout === "cards";   // cards: beside the speaker, in front of everything (also the fallback without a cutout)
        if (wantFront) layout = "float";
        var dur = s.t1 - s.t0;
        var reg = o.layout;
        var ASPECT = 0.8;                     // a photo card is about this much taller than wide (incl. its frame)
        function overlap(a, b) {
          var w = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)), h = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
          return (w * h) / Math.max(1, (a.r - a.l) * (a.b - a.t));
        }
        function card(parent, src, w) {
          var c = el("div", "r-photo r-pcard", parent);
          var img = el("img", "", c);
          img.src = (o.photoBase || "assets/") + src;
          c.style.width = w + "px";
          return c;
        }
        // Follow the agent: call fn(t) on a steady beat and glide to what it returns.
        function follow(nodes, t0, t1, fn) {
          var step = 1 / 12, prev = fn(t0);
          tl.set(nodes, prev, t0);
          for (var ts = t0 + step; ts < t1 + step; ts += step) {
            var cur = fn(Math.min(ts, t1));
            tl.to(nodes, Object.assign({ duration: step, ease: "none" }, cur), ts - step);
          }
        }
        var A = anchorsFor();
        function anchorsFor() { return global.EMVCaptions && global.EMVCaptions.anchors ? global.EMVCaptions.anchors({ track: o.track, headTop: o.headTop }, W, H) : null; }
        function who(t) {
          var p = A ? A.at(t) : { cx: W / 2, top: headY, left: W * 0.3, right: W * 0.7, bottom: Math.min(0.9 * H, headY + 0.4 * H) };
          return { cx: p.cx, top: p.top, left: p.left, right: p.right, ph: p.bottom - p.top };
        }

        if (layout === "backdrop") {
          var wrap = el("div", "r-bd", E.behind);
          E.behind.insertBefore(wrap, E.behind.firstChild);
          show(wrap, s.t0, s.t1);
          var per = dur / srcs.length;
          srcs.forEach(function (src, i) {
            var pic = el("div", "r-bdpic", wrap);
            pic.style.backgroundImage = "url('" + (o.photoBase || "assets/") + src + "')";
            var a0 = s.t0 + i * per, a1 = i === srcs.length - 1 ? s.t1 : a0 + per + 0.25;
            tl.fromTo(pic, { opacity: 0, scale: 1.05 }, { opacity: 1, scale: 1.05, duration: 0.3, ease: "sine.out" }, a0);
            tl.fromTo(pic, { scale: 1.05, xPercent: i % 2 ? 1.5 : -1.5 }, { scale: 1.16, xPercent: i % 2 ? -1.5 : 1.5, duration: a1 - a0, ease: "none" }, a0);
            if (i < srcs.length - 1) tl.to(pic, { opacity: 0, duration: 0.25 }, a1 - 0.25);
          });
          tl.fromTo(wrap, { opacity: 0 }, { opacity: 1, duration: 0.3 }, s.t0);
          tl.to(wrap, { opacity: 0, duration: 0.3 }, s.t1 - 0.3);
          return;
        }

        if (layout === "full") {
          var fw = el("div", "r-full", E.back || E.front); // below the speaker, so their bubble stays on top
          show(fw, s.t0, s.t1);
          var fper = dur / srcs.length;
          srcs.forEach(function (src, i) {
            var pic = el("div", "r-bdpic", fw);
            pic.style.backgroundImage = "url('" + (o.photoBase || "assets/") + src + "')";
            var a0 = s.t0 + i * fper, a1 = i === srcs.length - 1 ? s.t1 : a0 + fper + 0.25;
            tl.fromTo(pic, { opacity: 0, scale: 1.08 }, { opacity: 1, scale: 1.08, duration: 0.25, ease: "sine.out" }, a0);
            tl.fromTo(pic, { scale: 1.08, yPercent: i % 2 ? 1.5 : -1.5 }, { scale: 1.2, yPercent: i % 2 ? -1.5 : 1.5, duration: a1 - a0, ease: "none" }, a0);
            if (i < srcs.length - 1) tl.to(pic, { opacity: 0, duration: 0.25 }, a1 - 0.25);
          });
          tl.fromTo(fw, { opacity: 0 }, { opacity: 1, duration: 0.3 }, s.t0);
          tl.to(fw, { opacity: 0, duration: 0.3 }, s.t1 - 0.3);
          // The agent shrinks to a bubble in the corner and keeps talking; the voice never stops.
          var bw = W * 0.34, bh = (bw * H) / W, bx = W - SAFE.right - bw, by = SAFE.bottom - bh, sc = bw / W;
          E.frame.style.transformOrigin = "0 0";
          var r = 26 * u / sc, shadow = "0px " + (26 * u / sc) + "px " + (60 * u / sc) + "px 0px rgba(0,0,0,0.5)";
          tl.fromTo(E.frame, { x: 0, y: 0, scale: 1, borderRadius: 0, boxShadow: "0px 0px 0px 0px rgba(0,0,0,0)" },
            { x: bx, y: by, scale: sc, borderRadius: r, boxShadow: shadow, duration: 0.6, ease: "expo.inOut" }, s.t0);
          tl.to(E.frame, { x: 0, y: 0, scale: 1, borderRadius: 0, boxShadow: "0px 0px 0px 0px rgba(0,0,0,0)", duration: 0.55, ease: "expo.inOut" }, s.t1 - 0.55);
          hideCaps(s.t0, s.t1);
          return;
        }

        if (layout === "orbit") {
          var n2 = Math.min(6, srcs.length), cw = (n2 > 3 ? 0.27 : 0.31) * W * (portrait ? 1 : 0.7);
          var period = Math.max(5.5, n2 * 1.9);
          srcs.slice(0, n2).forEach(function (src, i) {
            var th0 = (2 * Math.PI * i) / n2 + Math.PI / 2; // first card starts in front
            var front = card(E.front, src, cw), back = card(E.behind, src, cw);
            [front, back].forEach(function (c) { c.style.visibility = "hidden"; c.style.left = "0px"; c.style.top = "0px"; });
            function at(t) {
              var th = th0 + (2 * Math.PI * (t - s.t0)) / period, d = Math.sin(th), p = who(t);
              // Centre the ring on the body, below the face: even the cards in front pass the chest or hips, never the head.
              var headH = Math.max(0.045 * H, Math.min(0.14 * H, 0.17 * p.ph));
              var cy = Math.min(0.78 * H - 0.075 * H, Math.max(p.top + 0.6 * p.ph, p.top + 1.3 * headH + 0.55 * cw * ASPECT + 0.075 * H));
              var rx = Math.min(0.4 * W, Math.max(0.3 * W, (p.right - p.left) * 0.8)) ;
              return { d: d, x: p.cx + rx * Math.cos(th) - cw / 2, y: cy + 0.075 * H * d - (cw * 0.75) / 2, scale: 0.78 + 0.3 * (d + 1) / 2, opacity: 1,
                rotation: -Math.cos(th) * 7, rotationY: -Math.cos(th) * 30, transformPerspective: 900 };
            }
            if (reg) reg.add("photo", s.t0, s.t1, function (t) { var c = at(t), sz = cw * c.scale; return [{ l: c.x + cw / 2 - sz / 2, t: c.y + cw * ASPECT / 2 - sz * ASPECT / 2, r: c.x + cw / 2 + sz / 2, b: c.y + cw * ASPECT / 2 + sz * ASPECT / 2 }]; });
            var step = 1 / 12, side = null, popT = s.t0 + i * 0.12;
            var f0 = at(s.t0);
            [front, back].forEach(function (c) { tl.set(c, { x: f0.x, y: f0.y, scale: f0.scale, rotation: f0.rotation, rotationY: f0.rotationY, transformPerspective: 900, opacity: 0 }, s.t0 - 0.02); });
            for (var ts = s.t0; ts <= s.t1 + 1e-6; ts += step) {
              var cur = at(ts), want = cur.d >= -0.1 ? "front" : "back";
              if (want !== side) {
                tl.set(front, { visibility: want === "front" ? "visible" : "hidden" }, Math.max(0, ts - 0.01));
                tl.set(back, { visibility: want === "back" ? "visible" : "hidden" }, Math.max(0, ts - 0.01));
                side = want;
              }
              if (ts > s.t0) {
                var prevT = ts - step;
                tl.to([front, back], { x: cur.x, y: cur.y, scale: cur.scale, rotation: cur.rotation, rotationY: cur.rotationY, duration: step, ease: "none" }, prevT);
              }
            }
            // spring in, then out
            tl.to([front, back], { opacity: 1, duration: 0.2 }, popT);
            tl.to([front, back], { opacity: 0, duration: 0.2 }, s.t1 - 0.25);
            tl.set([front, back], { visibility: "hidden" }, s.t1);
          });
          return;
        }

        if (layout === "float") {
          var fcw = (portrait ? 0.3 : 0.24) * W, k = Math.min(3, srcs.length);
          var useBehind = o.hasCutout && E.behind && !wantFront;
          var iconsNow = reg ? reg.occupied(s.t0, s.t1, ["photo", "caption"]) : [];
          srcs.slice(0, k).forEach(function (src, i) {
            var c = card(useBehind ? E.behind : E.front, src, fcw);
            c.style.visibility = "hidden"; c.style.left = "0px"; c.style.top = "0px";
            var lvl = Math.floor(i / 2);
            // Left/right alternate, but a side that an icon already uses is skipped.
            function geoAt(t, sgn) {
              var p = who(t), bob = Math.sin((t - s.t0) * 2.1 + i) * 10 * u;
              var tuck = useBehind ? 0.38 : 0.5, gap = useBehind ? 0 : 0.03 * W;   // behind the speaker: tucked a little; in front: fully beside them
              var cx = sgn > 0 ? Math.min(W - SAFE.right - fcw / 2, p.right + fcw * tuck + gap) : Math.max(SAFE.left + fcw / 2, p.left - fcw * tuck - gap);
              var cy = Math.min(0.74 * H, p.top + p.ph * (0.42 + 0.28 * lvl)) + bob;   // chest height and lower: never beside the face
              return { x: cx - fcw / 2, y: Math.max(SAFE.top, cy - fcw * ASPECT / 2), rotation: sgn * 6 - lvl * 3 * sgn };
            }
            var pref = i % 2 === 0 ? 1 : -1, mid = (s.t0 + s.t1) / 2, sgn = pref;
            var clash = function (sg) { var g0 = geoAt(mid, sg), r = { l: g0.x, t: g0.y, r: g0.x + fcw, b: g0.y + fcw * ASPECT }, w = 0; iconsNow.forEach(function (q) { w = Math.max(w, overlap(r, q)); }); return w; };
            if (clash(pref) > clash(-pref) + 0.05) sgn = -pref;
            function at(t) { return geoAt(t, sgn); }
            if (reg) reg.add("photo", s.t0, s.t1, function (t) { var g1 = at(t); return [{ l: g1.x, t: g1.y, r: g1.x + fcw, b: g1.y + fcw * ASPECT }]; });
            var f0 = at(s.t0 + i * 0.18);
            tl.set(c, { visibility: "visible", x: f0.x, y: f0.y, rotation: f0.rotation, scale: 0, opacity: 0 }, s.t0 + i * 0.18);
            follow(c, s.t0 + i * 0.18, s.t1, at);
            tl.to(c, { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(1.8)" }, s.t0 + i * 0.18);
            tl.to(c, { scale: 0, opacity: 0, duration: 0.2, ease: "back.in(2)" }, s.t1 - 0.22);
            tl.set(c, { visibility: "hidden" }, s.t1);
          });
          return;
        }

      },
      mono: function (s) {
        tl.fromTo(E.frame, { filter: "grayscale(0)" }, { filter: "grayscale(1)", duration: 0.05 }, s.t0);
        tl.to(E.frame, { filter: "grayscale(0)", duration: 0.05 }, s.t1);
      },
      shake: function (s) { shake(s.t0, 0.35, 22 * u); },
    };
    plan.forEach(function (s) { if (B[s.m.type]) B[s.m.type](s); });
    return { plan: plan };
  }

  function css() {
    return [
      ".r-wrap{position:absolute;left:0;right:0;visibility:hidden;display:flex;justify-content:center}",
      ".r-stack{position:relative;display:flex;flex-direction:column;align-items:center}",
      ".r-line{display:block;white-space:nowrap;text-align:center;color:#fff;text-shadow:0 .03em .22em rgba(0,0,0,.35)}",
      ".r-font-poppins .r-big{font-family:'Poppins';font-weight:900;letter-spacing:-0.045em;line-height:.86}",
      ".r-font-poppins .r-small{font-family:'Poppins';font-weight:700;letter-spacing:-0.01em;line-height:1}",
      ".r-font-condensed .r-big{font-family:'Anton';font-weight:400;text-transform:uppercase;letter-spacing:.005em;line-height:.92}",
      ".r-font-condensed .r-small{font-family:'Poppins';font-weight:800;line-height:1}",
      ".r-font-serif .r-big{font-family:'Playfair Display';font-weight:700;letter-spacing:-0.02em;line-height:.95}",
      ".r-font-serif .r-small{font-family:'Poppins';font-weight:700;line-height:1}",
      ".r-black{position:absolute;inset:0;background:#000;visibility:hidden}",
      ".r-neg{color:#fff;mix-blend-mode:difference;text-shadow:none}",
      ".r-black .r-stack{position:absolute;left:0;right:0}",
      ".r-black .r-line{text-shadow:none}",
      ".r-strike{position:absolute;left:-6%;right:-6%;top:50%;height:.09em;min-height:10px;background:#FF2D2D;transform-origin:0 50%;rotate:-8deg;border-radius:6px}",
      ".r-x{position:absolute;left:50%;top:0}",
      ".r-x path{fill:none;stroke:#FF2D2D;stroke-width:9;stroke-linecap:round;stroke-dasharray:1;stroke-dashoffset:1}",
      ".r-ring{position:absolute;pointer-events:none}",
      ".r-ring svg{overflow:visible}",
      ".r-ring path{fill:none;stroke:#fff;stroke-width:7px;stroke-linecap:round;vector-effect:non-scaling-stroke;stroke-dasharray:1;stroke-dashoffset:1}",
      ".r-stamp{font-family:'Anton';color:#FF2D2D;border:.07em solid #FF2D2D;padding:.04em .22em;letter-spacing:.06em;line-height:1;border-radius:.08em;background:rgba(255,255,255,.08)}",
      ".r-icon{position:absolute;visibility:hidden}",
      ".r-icon img{display:block;filter:drop-shadow(0 18px 30px rgba(0,0,0,.35))}",
      ".r-photo{position:absolute;visibility:hidden;background:#fff;padding:10px;border-radius:18px;box-shadow:0 30px 60px rgba(0,0,0,.4)}",
      ".r-bd,.r-full{position:absolute;inset:0;overflow:hidden;visibility:hidden}",
      ".r-bd:after{content:'';position:absolute;inset:0;background:radial-gradient(ellipse at 50% 45%,rgba(0,0,0,0) 40%,rgba(0,0,0,.42) 100%)}",
      ".r-bdpic{position:absolute;inset:0;background-size:cover;background-position:center;opacity:0}",
      ".r-photo img{display:block;width:100%;border-radius:10px}",
      ".r-fx{position:absolute;inset:0;pointer-events:none;opacity:0}",
    ].join("\n");
  }

  global.EMVReel = { needsBehind: needsBehind, photoLayout: photoLayout, TYPES: TYPES, build: build, cues: cues, schedule: schedule, frames: frames, transitions: transitions, css: css };
})(typeof window !== "undefined" ? window : globalThis);
