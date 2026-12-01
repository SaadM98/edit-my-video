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

  /** Reel moments with times. */
  function schedule(moments, words, duration) {
    var at = idx(words);
    var out = [];
    (moments || []).forEach(function (m) {
      if (m.off || !TYPES[m.type]) return;
      var t0 = m.at === "end" ? duration - (DEFAULT_LEN[m.type] || 2) : at(m.at || "start");
      if (t0 == null) return;
      var t1 = m.until ? at(m.until, "end") : null;
      t1 = t1 == null ? t0 + (DEFAULT_LEN[m.type] || 2) : t1 + 0.2;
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

  /** Sound cues (pure; compose.mjs calls this in Node). */
  function cues(o) {
    var list = [];
    if (o.punch) frames(o.words, o.duration, o.joins, o.clipJoins, o.ramps).forEach(function (t, i) { if (i % 3 === 2 || (o.clipJoins || []).indexOf(t) >= 0) list.push({ t: t - 0.12, name: "whoosh-short", vol: 0.28 }); });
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
      frames(o.words, D, o.joins, o.clipJoins, o.ramps).forEach(function (t, i) {
        var f = FR[(i + 1) % FR.length];
        tl.set(E.speaker, { scale: f.s, xPercent: f.x }, t);
        var inPush = pushes.some(function (p) { return t > p[0] - 0.3 && t < p[1] + 0.3; });
        if ((i % 3 === 2 || (o.clipJoins || []).indexOf(t) >= 0) && !inPush) {
          tl.fromTo(E.push, { filter: "blur(0px)", scale: 1 }, { filter: "blur(18px)", scale: 1.07, duration: 0.1, ease: "power2.in" }, t - 0.1);
          tl.to(E.push, { filter: "blur(0px)", scale: 1, duration: 0.16, ease: "power2.out" }, t);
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
        wrap.style.left = (side === "left" ? SAFE.left - 20 * u : side === "right" ? W - SAFE.right - sz : (W - sz) / 2) + "px";
        // Behind: only its bottom tucks behind the head. Beside: next to the face.
        wrap.style.top = Math.round(behind ? headY + 0.2 * sz - sz : Math.max(SAFE.top, headY + 60 * u)) + "px";
        tl.fromTo(wrap, { scale: 0, rotation: -18, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.4, ease: "back.out(2.2)" }, s.t0);
        tl.fromTo(img, { y: 0 }, { y: -18 * u, duration: Math.max(0.3, (s.t1 - s.t0 - 0.5) / 2), ease: "sine.inOut", yoyo: true, repeat: 1 }, s.t0 + 0.4);
        tl.to(wrap, { scale: 0, opacity: 0, duration: 0.18, ease: "back.in(2)" }, s.t1 - 0.18);
      },
      photo: function (s) {
        var m = s.m;
        var srcs = [].concat(m.src || []);
        srcs.forEach(function (src, i) {
          var card = el("div", "r-photo", E.front);
          show(card, s.t0 + i * 0.25, s.t1);
          var img = el("img", "", card);
          img.src = (o.photoBase || "assets/") + src;
          var w = (portrait ? 560 : 420) * u;
          card.style.width = w + "px";
          card.style.left = Math.round((W - w) / 2 + (i - (srcs.length - 1) / 2) * 150 * u) + "px";
          card.style.top = Math.round(SAFE.top + i * 30 * u) + "px";
          var rot = i % 2 ? 7 : -6;
          tl.fromTo(card, { scale: 0.4, rotation: rot * 3, opacity: 0, y: 200 * u }, { scale: 1, rotation: rot, opacity: 1, y: 0, duration: 0.45, ease: "back.out(1.6)" }, s.t0 + i * 0.25);
          tl.to(card, { y: -40 * u, opacity: 0, duration: 0.2, ease: "power2.in" }, s.t1 - 0.2);
        });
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
      ".r-photo img{display:block;width:100%;border-radius:10px}",
    ].join("\n");
  }

  global.EMVReel = { TYPES: TYPES, build: build, cues: cues, schedule: schedule, frames: frames, css: css };
})(typeof window !== "undefined" ? window : globalThis);
