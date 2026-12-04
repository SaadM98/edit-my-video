/* edit-my-video caption engine.
 * One file used in two places, so the preview IS the render:
 *   - the picker page (timeline seeked to the playing video's time)
 *   - the HyperFrames composition (timeline seeked frame by frame)
 * Builds DOM + tweens on a paused GSAP timeline. Deterministic: no clocks,
 * no randomness, everything keyed to word times.
 */
(function (global) {
  "use strict";

  var FONTS = [
    ["Montserrat", 800, "normal", "Montserrat-800.woff2"],
    ["Montserrat", 900, "normal", "Montserrat-900.woff2"],
    ["Anton", 400, "normal", "Anton-400.woff2"],
    ["Inter", 500, "normal", "Inter-500.woff2"],
    ["Inter", 600, "normal", "Inter-600.woff2"],
    ["Inter", 700, "normal", "Inter-700.woff2"],
    ["Inter", 800, "normal", "Inter-800.woff2"],
    ["Playfair Display", 600, "italic", "PlayfairDisplay-600i.woff2"],
    ["Playfair Display", 700, "normal", "PlayfairDisplay-700.woff2"],
    ["Barlow", 500, "normal", "Barlow-500.woff2"],
    ["Barlow", 700, "normal", "Barlow-700.woff2"],
    ["Barlow", 800, "normal", "Barlow-800.woff2"],
    ["Barlow", 900, "normal", "Barlow-900.woff2"],
    ["Barlow Condensed", 700, "normal", "BarlowCondensed-700.woff2"],
    ["Barlow Condensed", 800, "normal", "BarlowCondensed-800.woff2"],
    ["Barlow Condensed", 900, "normal", "BarlowCondensed-900.woff2"],
    ["IBM Plex Mono", 400, "normal", "IBMPlexMono-400.woff2"],
    ["IBM Plex Mono", 500, "normal", "IBMPlexMono-500.woff2"],
    ["IBM Plex Mono", 600, "normal", "IBMPlexMono-600.woff2"],
    ["Bodoni Moda", 500, "normal", "BodoniModa-500.woff2"],
    ["Bodoni Moda", 500, "italic", "BodoniModa-500i.woff2"],
    ["Poppins", 600, "normal", "Poppins-600.woff2"],
    ["Poppins", 700, "normal", "Poppins-700.woff2"],
    ["Poppins", 800, "normal", "Poppins-800.woff2"],
    ["Poppins", 900, "normal", "Poppins-900.woff2"],
  ];

  function fontFaceCSS(base) {
    return FONTS.map(function (f) {
      return "@font-face{font-family:'" + f[0] + "';font-weight:" + f[1] + ";font-style:" + f[2] +
        ";src:url('" + base + f[3] + "') format('woff2');font-display:block}";
    }).join("\n");
  }

  var STYLES = {
    // In the scene: words sit around the speaker (tucked behind their head, beside it), follow them, and grow as they come closer
    scene: { label: "In the scene", note: "Words sit around you, tucked behind you, and move with you", maxWords: 3, maxChars: 20, accent: "#FFD60A", kinetic: "scene", behind: true },
    // Kinetic family: the 2026 reel look (one word at a time, stacked mixed sizes, colour keywords)
    kinetic: { label: "Kinetic", note: "One word at a time, clean white", maxWords: 1, maxChars: 14, accent: "#FFD60A", kinetic: "one" },
    duo: { label: "Kinetic Duo", note: "Big colour word + small words", maxWords: 3, maxChars: 22, accent: "#22D3EE", kinetic: "duo" },
    stack: { label: "Stack", note: "Stacked sizes, colour keywords", maxWords: 4, maxChars: 26, accent: "#FF3B30", kinetic: "stack" },
    negative: { label: "Negative", note: "Keywords show the video inverted", maxWords: 3, maxChars: 22, accent: "#FFFFFF", kinetic: "negative" },
    serif: { label: "Serif Mix", note: "Condensed keyword + serif words", maxWords: 3, maxChars: 22, accent: "#FACC15", kinetic: "serif" },
    pop: { label: "Bold Pop", note: "Big, punchy, word-by-word", maxWords: 3, maxChars: 18, accent: "#FFD60A" },
    highlight: { label: "Highlight", note: "Spoken word in a colour pill", maxWords: 3, maxChars: 20, accent: "#22C55E" },
    clean: { label: "Clean", note: "Calm and professional", maxWords: 6, maxChars: 34, accent: "#FFFFFF" },
    behind: { label: "Behind You", note: "Huge words behind the speaker", maxWords: 2, maxChars: 13, accent: "#FFFFFF", behind: true },
    luxury: { label: "Luxury", note: "Elegant, for high-end listings", maxWords: 5, maxChars: 30, accent: "#D6B46C" },
  };

  /** The speaker's box over time (8x a second, fractions of the frame) as a lookup in pixels. */
  function sceneAnchors(opt, w, h) {
    var tr = (opt.track || []).filter(function (p) { return p && p.cx != null; });
    var fallbackTop = opt.headTop == null ? 0.2 : opt.headTop;
    var fb = { cx: 0.5 * w, top: fallbackTop * h, left: 0.3 * w, right: 0.7 * w, bottom: Math.min(0.9, fallbackTop + 0.4) * h };
    // No tracked speaker at all: still give captions a head box to steer around (a generous estimate), so nothing crashes.
    fb.head = { l: 0.4 * w, r: 0.6 * w, t: fb.top, b: fb.top + 0.16 * h };
    function at(t) {
      if (!tr.length) return fb;
      var lo = tr[0], hi = tr[tr.length - 1];
      if (t <= lo.t) { var p0 = px(lo); if (lo.t - t > 0.3) p0.gone = true; return p0; }
      if (t >= hi.t) { var p1 = px(hi); if (t - hi.t > 0.3) p1.gone = true; return p1; }
      for (var i = 1; i < tr.length; i++) {
        if (t <= tr[i].t) {
          var a = tr[i - 1], b = tr[i];
          if (b.t - a.t > 0.5) { var near = Math.abs(t - a.t) < Math.abs(b.t - t) ? a : b, o2 = px(near); if (Math.abs(t - near.t) > 0.3) o2.gone = true; return o2; } // nobody tracked here (a clip without the speaker)
          var u = (t - a.t) / (b.t - a.t || 1), m = {};
          ["cx", "top", "left", "right", "bottom", "hl", "hr", "hb"].forEach(function (k) { if (a[k] != null && b[k] != null) m[k] = a[k] + (b[k] - a[k]) * u; });
          return px(m);
        }
      }
      return px(hi);
    }
    function px(p) {
      var out = { cx: p.cx * w, top: p.top * h, left: p.left * w, right: p.right * w, bottom: p.bottom * h };
      // The head: measured from the cut-out when the track has it, otherwise a safe (generous) estimate from the body box.
      if (p.hl != null && p.hr != null && p.hb != null) out.head = { l: p.hl * w, r: p.hr * w, t: p.top * h, b: p.hb * h };
      else {
        var ph = out.bottom - out.top, hh = Math.max(0.05 * h, Math.min(0.16 * h, 0.2 * ph)), hw = Math.max(hh * 0.95, 0.3 * (out.right - out.left));
        out.head = { l: out.cx - hw / 2, r: out.cx + hw / 2, t: out.top, b: out.top + hh };
      }
      return out;
    }
    return { at: at, has: tr.length > 0, step: tr.length > 1 ? Math.max(0.1, tr[1].t - tr[0].t) : 0.125 };
  }


  /**
   * Captions never cover the face. For one caption group (its size, where it wants to sit and how long it is on
   * screen) this checks the tracked head at every moment of the group, including the layer's own follow-the-speaker
   * movement, and if the text would touch the head it moves below or above it, and only if neither fits, shrinks
   * into the larger free space. Returns { mode: "none"|"below"|"above", y, scale } (y = the band edge in layer pixels).
   */
  function faceKeeper(o, W, H, A, portrait, SL, SR) {
    var shiftAt = o.shiftAt || function () { return { dx: 0, dy: 0 }; };
    var cx = (SL + (W - SR)) / 2, MY = 0.014 * H, MX = 0.025 * W;
    var lo = 0.07 * H, hi = (portrait ? 0.8 : 0.9) * H - 0.02 * H; // above the top edge and clear of the bottom buttons
    return function (g, top, h, w) {
      var none = { mode: "none", y: top, scale: 1 };
      if (!A.has) return none;
      var band = null;
      for (var t = g.start; t < g.end + 0.0625; t += 0.0625) {
        var tt = Math.min(t, g.end), pa = A.at(tt), hd = pa.head, sft = shiftAt(tt);
        if (pa.gone) continue; // the speaker is not on screen here, so there is no face to avoid
        var l = cx - w / 2 + sft.dx, r = cx + w / 2 + sft.dx, ct = top + sft.dy, cb = ct + h;
        if (l < hd.r + MX && r > hd.l - MX && ct < hd.b + MY && cb > hd.t - MY) {
          var bt = hd.t - MY - sft.dy, bb = hd.b + MY - sft.dy;
          band = band ? { t: Math.min(band.t, bt), b: Math.max(band.b, bb) } : { t: bt, b: bb };
        }
      }
      if (!band) return none;
      var below = band.b, above = band.t - h, okB = below + h <= hi, okA = above >= lo;
      if (okB && (!okA || Math.abs(below - top) <= Math.abs(above - top))) return { mode: "below", y: band.b, scale: 1 };
      if (okA) return { mode: "above", y: band.t, scale: 1 };
      var roomB = hi - band.b, roomA = band.t - lo, useB = roomB >= roomA;
      return { mode: useB ? "below" : "above", y: useB ? band.b : band.t, scale: Math.max(0.45, Math.min(1, Math.max(roomB, roomA) / h)) };
    };
  }
  /** Apply a faceKeeper decision: shrink the text if it had to, then return the final top. */
  function settle(fk, rows, inner, top) {
    if (fk.mode === "none") return top;
    if (fk.scale < 1) rows.forEach(function (r) { r.style.fontSize = Math.max(8, Math.round(parseFloat(r.style.fontSize) * fk.scale)) + "px"; });
    return fk.mode === "below" ? fk.y : fk.y - inner.offsetHeight;
  }

  var TRAIL = /[.,;:]+$/;
  var EMPH = /[0-9$%]/;

  function textFor(w, opts) {
    var t = (opts.fixes && opts.fixes[w.id]) || w.text;
    (opts.replace || []).forEach(function (r) {
      if (t.replace(/[^\w']/g, "").toLowerCase() === String(r[0]).toLowerCase()) {
        t = t.replace(new RegExp(r[0], "i"), r[1]);
      }
    });
    return t;
  }

  /** Split words into on-screen groups. */
  function groupWords(words, style, opts) {
    var spec = STYLES[style];
    var out = [], cur = null;
    words.forEach(function (w, i) {
      var t = textFor(w, opts || {}).replace(TRAIL, "");
      var prev = words[i - 1];
      var brk = !cur ||
        cur.words.length >= spec.maxWords ||
        cur.chars + t.length + 1 > spec.maxChars ||
        (prev && /[.!?]$/.test(prev.text)) ||
        (prev && /,$/.test(prev.text) && cur.words.length >= 2) ||
        (prev && w.start - prev.end > 0.6);
      if (brk) { cur = { words: [], chars: 0 }; out.push(cur); }
      cur.words.push(w);
      cur.chars += t.length + 1;
    });
    out.forEach(function (g) { g.start = g.words[0].start; });
    out.forEach(function (g, i) {
      var next = out[i + 1];
      var last = g.words[g.words.length - 1];
      var end = Math.max(last.end + 0.3, g.start + 0.5);
      g.end = next ? Math.min(end, next.start) : end + 0.4;
      if (g.end - g.start < 0.1) g.end = g.start + 0.1;
    });
    return out;
  }

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }

  /**
   * build({ gsap, tl, layer, words, style, W, H, accent, fixes, replace, emphasis })
   * layer: full-frame absolutely positioned element owned by the caller.
   */
  function build(o) {
    var gsap = o.gsap || global.gsap;
    var style = o.style;
    if (!STYLES[style]) return { groups: [] };
    var spec = STYLES[style];
    var W = o.W, H = o.H, base = Math.min(W, H), portrait = H > W;
    var accent = o.accent || spec.accent;
    var emphasis = o.emphasis || {};
    var tl = o.tl;
    var layer = o.layer;
    layer.classList.add("emv-cap", "emv-cap-" + style);
    layer.style.setProperty("--emv-accent", accent);

    // Reels: keep captions in the safe zone (clear of the bottom UI), lower-middle.
    var headY = o.headTop == null ? 0.2 : o.headTop;
    var L = {
      pop: { size: 0.088, y: portrait ? 0.655 : 0.80, maxW: portrait ? 0.84 : 0.88, oneLine: true },
      highlight: { size: 0.078, y: portrait ? 0.655 : 0.80, maxW: portrait ? 0.84 : 0.88, oneLine: true },
      clean: { size: 0.05, y: portrait ? 0.69 : 0.86, maxW: 0.8, oneLine: false },
      behind: { size: portrait ? 0.26 : 0.25, y: Math.min(0.42, Math.max(0.22, headY + (portrait ? 0.07 : 0.14))), maxW: 0.94, oneLine: true },
      luxury: { size: 0.064, y: portrait ? 0.69 : 0.83, maxW: 0.84, oneLine: false },
      kinetic: { size: 0.082, y: portrait ? 0.6 : 0.8, maxW: 0.84, oneLine: true },
      duo: { size: 0.13, y: portrait ? 0.6 : 0.78, maxW: 0.9, oneLine: true },
      stack: { size: 0.125, y: portrait ? 0.58 : 0.76, maxW: 0.9, oneLine: true },
      serif: { size: 0.15, y: portrait ? 0.6 : 0.78, maxW: 0.9, oneLine: true },
      negative: { size: 0.17, y: portrait ? 0.58 : 0.76, maxW: 0.92, oneLine: true },
      scene: { size: 0.19, y: 0.4, maxW: 0.9, oneLine: true },
    }[style];

    // Same safe area as the graphics (Reels, TikTok, Shorts): clear of the right-side buttons.
    var SL = portrait ? 60 * (W / 1080) : 0.04 * W, SR = portrait ? 150 * (W / 1080) : 0.04 * W;
    var safeW = W - SL - SR, capW = Math.round(safeW * Math.min(1, L.maxW + 0.1));
    var groups = groupWords(o.words, style, o);
    var pendingBehind = false;
    var keepClear = faceKeeper(o, W, H, sceneAnchors(o, W, H), portrait, SL, SR);
    if (spec.kinetic === "scene") {
      var anchors = sceneAnchors(o, W, H);
      groups.forEach(function (g, gi) { sceneGroup(g, gi, anchors); });
      return { groups: groups };
    }
    if (spec.kinetic) {
      groups.forEach(function (g, gi) { kineticGroup(g, gi); });
      return { groups: groups };
    }
    groups.forEach(function (g, gi) {
      var box = el("div", "emv-g", layer);
      box.style.cssText = "position:absolute;left:" + SL + "px;right:" + SR + "px;display:flex;justify-content:center;visibility:hidden;";
      var inner = el("div", "emv-in", box);
      var line = el("div", "emv-line", inner);
      var spans = g.words.map(function (w, wi) {
        var t = textFor(w, o).replace(TRAIL, "");
        if (style === "pop" || style === "behind" || style === "highlight") t = t.toUpperCase();
        var s = el("span", "emv-w", line);
        s.textContent = t;
        if (wi < g.words.length - 1) line.appendChild(document.createTextNode(" "));
        if (emphasis[w.id] || EMPH.test(t)) s.classList.add("emv-emph");
        return s;
      });
      var deco = style === "luxury" ? el("div", "emv-rule", inner) : null;

      // Size: shrink until it fits the safe width.
      var size = Math.round(base * L.size);
      line.style.fontSize = size + "px";
      line.style.maxWidth = capW + "px";
      if (L.oneLine) line.style.whiteSpace = "nowrap";
      var guard = 0;
      while (Math.max(line.offsetWidth, line.scrollWidth) > capW && size > base * 0.03 && guard++ < 80) {
        size -= 2;
        line.style.fontSize = size + "px";
      }
      var topPx = L.y * H - inner.offsetHeight / 2;
      topPx = settle(keepClear(g, topPx, inner.offsetHeight, inner.offsetWidth), [line], inner, topPx);
      box.style.top = Math.round(topPx) + "px";

      // Timing
      tl.set(box, { visibility: "visible" }, Math.max(0, g.start - 0.04));
      if (style === "pop") {
        tl.fromTo(inner, { scale: 0.72, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.14, ease: "back.out(2.4)" }, g.start);
        g.words.forEach(function (w, wi) {
          var s = spans[wi];
          var rest = s.classList.contains("emv-emph") ? accent : "#FFFFFF";
          var next = g.words[wi + 1] ? g.words[wi + 1].start : g.end;
          tl.set(s, { color: accent }, w.start);
          tl.fromTo(s, { scale: 1 }, { scale: 1.08, duration: 0.07, yoyo: true, repeat: 1, ease: "power2.out" }, w.start);
          if (next < g.end) tl.set(s, { color: rest }, next);
        });
      } else if (style === "highlight") {
        tl.fromTo(inner, { y: base * 0.03, opacity: 0, scale: 0.92 }, { y: 0, opacity: 1, scale: 1, duration: 0.24, ease: "expo.out" }, g.start);
        g.words.forEach(function (w, wi) {
          var s = spans[wi];
          var next = g.words[wi + 1] ? g.words[wi + 1].start : g.end;
          tl.set(s, { backgroundColor: accent, color: "#0B0B0C" }, w.start);
          tl.fromTo(s, { scale: 0.86 }, { scale: 1, duration: 0.22, ease: "back.out(3)" }, w.start);
          if (next < g.end) tl.set(s, { backgroundColor: "rgba(0,0,0,0)", color: "#FFFFFF" }, next);
        });
      } else if (style === "clean") {
        tl.fromTo(inner, { y: base * 0.02, opacity: 0 }, { y: 0, opacity: 1, duration: 0.22, ease: "power3.out" }, g.start);
        g.words.forEach(function (w, wi) { tl.set(spans[wi], { opacity: 1 }, w.start); });
      } else if (style === "behind") {
        tl.fromTo(inner, { y: base * 0.05, opacity: 0, scale: 1.05 }, { y: 0, opacity: 1, scale: 1, duration: 0.2, ease: "power3.out" }, g.start);
      } else if (style === "luxury") {
        tl.fromTo(inner, { opacity: 0 }, { opacity: 1, duration: 0.01 }, g.start - 0.04);
        g.words.forEach(function (w, wi) {
          tl.fromTo(spans[wi], { opacity: 0, y: base * 0.012, filter: "blur(6px)" },
            { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.35, ease: "power2.out" }, Math.max(0, w.start - 0.05));
        });
        tl.fromTo(deco, { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: "power3.inOut" }, g.start);
      }
      var fade = Math.min(0.12, (g.end - g.start) / 4);
      tl.to(inner, { opacity: 0, duration: fade, ease: "power2.in" }, g.end - fade);
      tl.set(box, { visibility: "hidden" }, g.end);
      void gi;
    });
    return { groups: groups };


    // ---- in the scene: words anchored to the speaker -------------------------------------
    /**
     * One caption group, sitting IN the scene next to the speaker: tucked behind the top of the head,
     * or beside it (partly behind the shoulder). It follows them frame by frame, so it is locked to the person,
     * and it springs in word by word. The layer is the one behind the cut-out speaker, so they cover it.
     */
    function sceneGroup(g, gi, A) {
      var palette = [accent, "#FF8A00", "#22D3EE", "#FACC15", "#FF3B30"];
      var col = palette[gi % palette.length];
      var items = g.words.map(function (w) {
        var t = textFor(w, o).replace(TRAIL, "").replace(/[,.!?]+$/, "");
        return { w: w, t: t, bare: t.toLowerCase().replace(/[^a-z0-9']/g, "") };
      });
      var bigIdx = 0;
      items.forEach(function (it, i) { if (it.t.length > items[bigIdx].t.length) bigIdx = i; });
      items.forEach(function (it, i) { it.big = i === bigIdx || EMPH.test(it.t) || !(STOP.test(it.bare) || it.t.length <= 3); });
      var lines = [];
      items.forEach(function (it) {
        var last = lines[lines.length - 1];
        if (it.big || !last || last.big) lines.push({ big: it.big, items: [it] });
        else last.items.push(it);
      });
      var look = gi % 4; // 0 poppins, 1 condensed caps, 2 serif italic, 3 poppins with a colour word
      var box = el("div", "emv-g emv-scene", layer);
      box.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;transform-origin:50% 50%;";
      var drift = el("div", "emv-drift", box);
      var inner = el("div", "emv-in emv-k-scene emv-sc" + look, drift);
      lines.forEach(function (ln) {
        var row = el("div", "emv-kl " + (ln.big ? "emv-kbig" : "emv-ksmall"), inner);
        ln.items.forEach(function (it, k) {
          var sp = el("span", "emv-w", row);
          sp.textContent = look === 1 && ln.big ? it.t.toUpperCase() : it.t;
          if (k < ln.items.length - 1) row.appendChild(document.createTextNode(" "));
          it.span = sp;
          if (ln.big && (look === 3 || it === items[bigIdx]) && look !== 0) sp.style.color = col;
        });
        ln.row = row;
      });
      // How big: about twice as wide as the person, never past the safe area.
      var p0 = A.at(g.start);
      var tw = Math.round(Math.max(0.5 * capW, Math.min(capW, 1.9 * (p0.right - p0.left))));
      lines.forEach(function (ln) {
        var size = Math.round(base * (ln.big ? L.size : L.size * 0.4));
        ln.row.style.fontSize = size + "px";
        var guard = 0;
        while (ln.row.offsetWidth > tw && size > base * 0.03 && guard++ < 80) { size -= 2; ln.row.style.fontSize = size + "px"; }
      });
      var bw = inner.offsetWidth, bh = inner.offsetHeight;
      // Where: behind the speaker, around them, never over their face. Three spots (above the head, left, right) are
      // scored by how much they would overlap the head (heavily) and the body (a little); the best one wins. The
      // layer sits BEHIND the cut-out speaker, so overlap only ever hides text, never the face, but hidden words
      // cannot be read, so we avoid it.
      var lastBig = lines.length ? lines[lines.length - 1].big : true;
      function geo(t) {
        var p = A.at(t), ph = p.bottom - p.top;
        var headH = p.head.b - p.head.t;
        void ph;
        return { p: p, headH: headH, head: p.head, body: { l: p.left, t: p.top, r: p.right, b: p.bottom } };
      }
      function frac(a, b) {
        var w = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)), h = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
        return (w * h) / Math.max(1, (a.r - a.l) * (a.b - a.t));
      }
      function place(t, variant) {
        var q = geo(t), p = q.p, x, y;
        if (variant === "above" || variant === "aboveL" || variant === "aboveR") {
          // Above the head, centred or nudged to a side (to dodge a photo or icon). A small last word stays fully above the head.
          x = p.cx + (variant === "aboveL" ? -0.16 * W : variant === "aboveR" ? 0.16 * W : 0);
          y = p.top + (lastBig ? 0.1 : -0.12) * q.headH - bh;
        }
        else { var sgn = variant === "left" ? -1 : 1; x = p.cx + sgn * ((p.right - p.left) / 2 + bw / 2 - 0.2 * (q.head.r - q.head.l)); y = p.top + 0.95 * q.headH - bh / 2; }
        x = Math.max(SL + bw / 2, Math.min(W - SR - bw / 2, x));
        y = Math.max(0.08 * H, Math.min(0.78 * H - bh, y));
        return { x: Math.round(x - bw / 2), y: Math.round(y) };
      }
      var taken = o.layout ? o.layout.occupied(g.start, g.end, ["caption"]) : []; // photos / icons already placed in this time span
      function cost(t, variant) {
        var q = geo(t), at = place(t, variant), rect = { l: at.x, t: at.y, r: at.x + bw, b: at.y + bh };
        var clash = 0;
        taken.forEach(function (r) { clash = Math.max(clash, frac(rect, r)); });
        return 3 * frac(rect, q.head) + 0.5 * frac(rect, q.body) + 4 * clash;
      }
      var order = [["above", "aboveL", "aboveR", "right", "left"], ["aboveR", "above", "aboveL", "right", "left"], ["above", "aboveR", "aboveL", "left", "right"], ["aboveL", "above", "aboveR", "left", "right"]][gi % 4];
      var mid = (g.start + g.end) / 2, variant = order[0], best = 9;
      if (!A.has) variant = "above";
      else order.forEach(function (v, i) { var c = cost(mid, v) + i * 0.04; if (c < best) { best = c; variant = v; } });
      (o.ramps || []).forEach(function (r) { if (g.start < r.start && g.end > r.start - 0.05) g.end = Math.max(g.start + 0.2, r.start - 0.05); });
      if (o.layout) o.layout.add("caption", g.start, g.end, function (t) { var pl = place(Math.min(Math.max(t, g.start), g.end), variant); return [{ l: pl.x, t: pl.y, r: pl.x + bw, b: pl.y + bh }]; });
      var step = A.step, t0 = Math.max(0, g.start - 0.03);
      var first = place(g.start, variant);
      tl.set(box, { x: first.x, y: first.y, width: bw, height: bh, visibility: "visible" }, t0);
      for (var ts = g.start + step; ts < g.end + step; ts += step) {
        var pp = place(Math.min(ts, g.end), variant);
        tl.to(box, { x: pp.x, y: pp.y, duration: step, ease: "none" }, ts - step);
      }
      // A little depth: slight turn toward the camera when beside the head, and a slow push-in while it is up.
      if (variant !== "above") tl.fromTo(drift, { rotationY: variant === "left" ? 10 : -10, transformPerspective: 900 }, { rotationY: variant === "left" ? 4 : -4, duration: g.end - g.start, ease: "none" }, g.start);
      tl.fromTo(drift, { scale: 0.96 }, { scale: 1.05, duration: g.end - g.start + 0.1, ease: "none" }, g.start);
      items.forEach(function (it) {
        tl.fromTo(it.span, { yPercent: 55, opacity: 0, scale: it.big ? 0.65 : 1, filter: "blur(5px)" },
          { yPercent: 0, opacity: 1, scale: 1, filter: "blur(0px)", duration: it.big ? 0.24 : 0.17, ease: it.big ? "back.out(2.4)" : "power3.out" }, Math.max(0, it.w.start - 0.03));
      });
      var fade = Math.min(0.06, (g.end - g.start) / 4); // quick, so two groups are never on screen together
      tl.to(inner, { opacity: 0, duration: fade, ease: "power2.in" }, g.end - fade);
      tl.set(box, { visibility: "hidden" }, g.end);
    }

    // ---- kinetic family ---------------------------------------------------
    function kineticGroup(g, gi) {
      var kind = spec.kinetic;
      var palette = [accent, "#FF8A00", "#22D3EE", "#FACC15", "#FF3B30"];
      var col = palette[gi % palette.length];
      var items = g.words.map(function (w) {
        var t = textFor(w, o).replace(TRAIL, "").replace(/[,.!?]+$/, "");
        return { w: w, t: t, bare: t.toLowerCase().replace(/[^a-z0-9']/g, "") };
      });
      // Which words are big?
      var bigIdx = 0;
      items.forEach(function (it, i) { if (it.t.length > items[bigIdx].t.length) bigIdx = i; });
      items.forEach(function (it, i) {
        it.big = kind === "one" ? true : kind === "stack" || kind === "negative" ? !(STOP.test(it.bare) || it.t.length <= 3) : i === bigIdx;
        if (EMPH.test(it.t)) it.big = true;
      });
      if ((kind === "stack" || kind === "negative") && !items.some(function (it) { return it.big; })) items[bigIdx].big = true;
      var mixed = kind === "negative" || kind === "stack";
      var v = mixed ? gi % 5 : -1;
      var mainIt = items[bigIdx];
      // Lines: each big word on its own line, small words share a line.
      var lines = [];
      items.forEach(function (it) {
        var last = lines[lines.length - 1];
        if (it.big || !last || last.big) lines.push({ big: it.big, items: [it] });
        else last.items.push(it);
      });
      var box = el("div", "emv-g", layer);
      box.style.cssText = "position:absolute;left:" + SL + "px;right:" + SR + "px;display:flex;justify-content:center;visibility:hidden;";
      var inner = el("div", "emv-in emv-k-" + kind, box);
      var bigN = 0;
      lines.forEach(function (ln) {
        var row = el("div", "emv-kl " + (ln.big ? "emv-kbig" : "emv-ksmall"), inner);
        ln.row = row;
        ln.items.forEach(function (it, k) {
          var sp = el("span", "emv-w", row);
          sp.textContent = kind === "serif" && it.big ? it.t.toUpperCase() : kind === "one" ? it.t.toLowerCase() : it.t;
          if (k < ln.items.length - 1) row.appendChild(document.createTextNode(" "));
          it.span = sp;
          if (mixed && ln.big) {
            // Variety per group: one look each, so it never feels repetitive.
            if (v === 1) sp.classList.add("emv-fanton");
            if (v === 2) sp.classList.add("emv-fserif");
            if (v === 3 && it === mainIt && kind === "negative") sp.classList.add("emv-neg");
            else if (it === mainIt && v !== 4) sp.style.color = col;
          } else if (ln.big && kind !== "one") sp.style.color = kind === "stack" ? (bigN++ % 2 === 0 ? palette[(gi + bigN) % palette.length] : "#FFFFFF") : col;
          if (kind === "one" && EMPH.test(it.t)) sp.style.color = accent;
        });
        var size = Math.round(base * (ln.big ? L.size : L.size * (kind === "serif" ? 0.42 : 0.4)));
        if (kind === "one") size = Math.round(base * L.size);
        row.style.fontSize = size + "px";
        var guard = 0;
        while (row.offsetWidth > capW && size > base * 0.03 && guard++ < 80) { size -= 2; row.style.fontSize = size + "px"; }
      });
      var top = L.y * H - inner.offsetHeight / 2;
      top = Math.min(top, (portrait ? 0.74 : 0.9) * H - inner.offsetHeight);
      top = settle(keepClear(g, top, inner.offsetHeight, inner.offsetWidth), lines.map(function (ln) { return ln.row; }), inner, top);
      box.style.top = Math.round(top) + "px";
      // Variant 4: tuck behind the head when there is sky/room above it.
      var iconNear = (o.busySpans || []).some(function (p) { return g.start < p[1] && g.end > p[0]; });
      var wantBehind = v === 4 || (pendingBehind && v === 0);
      if (wantBehind && iconNear) pendingBehind = true;
      if (wantBehind && o.behindLayer && !iconNear) {
        pendingBehind = false;
        var hy = (o.headTop == null ? 0.25 : o.headTop) * H, hh = inner.offsetHeight;
        if (hy + 0.07 * base - hh >= (portrait ? 0.12 : 0.05) * H) {
          o.behindLayer.appendChild(box);
          box.style.top = Math.round(hy + 0.07 * base - hh) + "px";
        }
      }

      tl.set(box, { visibility: "visible" }, Math.max(0, g.start - 0.03));
      if (kind === "one") {
        tl.fromTo(inner, { scale: 0.55, opacity: 0, y: base * 0.02 }, { scale: 1, opacity: 1, y: 0, duration: 0.16, ease: "back.out(3)" }, g.start);
      } else if (kind === "stack" || kind === "negative") {
        // Negative: never fade/transform the container, or the invert blend loses the video behind it.
        if (kind === "stack") tl.fromTo(inner, { opacity: 0 }, { opacity: 1, duration: 0.01 }, g.start - 0.02);
        items.forEach(function (it) {
          tl.fromTo(it.span, { yPercent: 60, opacity: 0, scale: it.big ? 0.7 : 1 },
            { yPercent: 0, opacity: 1, scale: 1, duration: it.big ? 0.22 : 0.16, ease: it.big ? "back.out(2.6)" : "power3.out" }, Math.max(0, it.w.start - 0.03));
        });
      } else {
        // duo / serif: small words slide in, the big word slams in on its own word
        tl.fromTo(inner, { opacity: 0 }, { opacity: 1, duration: 0.01 }, g.start - 0.02);
        items.forEach(function (it) {
          if (it.big) tl.fromTo(it.span, { scale: 1.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.2, ease: "expo.out" }, Math.max(0, it.w.start - 0.03));
          else tl.fromTo(it.span, { y: base * 0.03, opacity: 0 }, { y: 0, opacity: 1, duration: 0.18, ease: "power3.out" }, Math.max(0, it.w.start - 0.05));
        });
      }
      var fade = Math.min(0.1, (g.end - g.start) / 4);
      if (kind === "negative") tl.to(items.map(function (it) { return it.span; }), { opacity: 0, duration: fade, ease: "power2.in" }, g.end - fade);
      else tl.to(inner, { opacity: 0, scale: 0.96, duration: fade, ease: "power2.in" }, g.end - fade);
      tl.set(box, { visibility: "hidden" }, g.end);
    }
  }

  var STOP = /^(a|an|the|to|of|in|on|at|and|or|but|is|it|its|it's|i|i'm|we|we're|you|you're|my|your|our|for|with|that|this|be|are|was|so|just|can|will|do|if|as|by|from|not|me|us|they|them|their|there|here|get|got|have|has|had|what|when|than|then|out|up|all)$/;

  /** Style sheet for all caption styles (sizes come from build()). */
  function css() {
    return [
      ".emv-cap{position:absolute;inset:0;pointer-events:none;overflow:visible}",
      ".emv-in{display:flex;flex-direction:column;align-items:center}",
      ".emv-line{text-align:center;line-height:1.08}",
      ".emv-w{display:inline-block}",
      // Bold Pop: heavy white with a thick dark edge
      ".emv-cap-pop .emv-line{font-family:'Montserrat';font-weight:900;color:#fff;letter-spacing:-0.015em;" +
        "-webkit-text-stroke:0.075em #0b0b0b;paint-order:stroke fill;text-shadow:0 0.05em 0.22em rgba(0,0,0,.55)}",
      ".emv-cap-pop .emv-emph{color:var(--emv-accent,#FFD60A)}",
      ".emv-cap-pop .emv-w,.emv-cap-behind .emv-w{margin:0 .07em}",
      // Highlight: active word sits in a colour pill
      ".emv-cap-highlight .emv-line{font-family:'Montserrat';font-weight:800;color:#fff;letter-spacing:-0.01em;" +
        "text-shadow:0 0.04em 0.2em rgba(0,0,0,.5)}",
      ".emv-cap-highlight .emv-w{padding:.02em .16em .06em;border-radius:.2em;background:rgba(0,0,0,0)}",
      // Clean: sentence case on a soft dark box, spoken words light up
      ".emv-cap-clean .emv-line{font-family:'Inter';font-weight:700;color:#fff;letter-spacing:-0.01em;line-height:1.22;" +
        "background:rgba(12,12,14,.66);padding:.32em .68em .38em;border-radius:.42em}",
      ".emv-cap-clean .emv-w{opacity:.5}",
      ".emv-cap-clean .emv-emph{color:var(--emv-accent,#fff)}",
      // Behind You: huge condensed type that the speaker stands in front of
      ".emv-cap-behind .emv-line{font-family:'Anton';font-weight:400;color:#fff;line-height:.95;letter-spacing:0.005em;" +
        "text-shadow:0 0.02em 0.12em rgba(0,0,0,.25)}",
      // Luxury: italic serif with a thin gold rule
      ".emv-cap-luxury .emv-line{font-family:'Playfair Display';font-style:italic;font-weight:600;color:#F7F2E8;line-height:1.18;" +
        "text-shadow:0 0.04em 0.3em rgba(0,0,0,.55)}",
      ".emv-cap-luxury .emv-emph{color:var(--emv-accent,#D6B46C)}",
      // Kinetic family
      ".emv-in[class*=emv-k-]{gap:0}",
      ".emv-kl{display:block;white-space:nowrap;text-align:center;line-height:.98;color:#fff;text-shadow:0 .04em .28em rgba(0,0,0,.4)}",
      ".emv-k-one .emv-kl{font-family:'Poppins';font-weight:700;letter-spacing:-0.01em}",
      ".emv-k-duo .emv-kbig,.emv-k-stack .emv-kbig{font-family:'Poppins';font-weight:900;letter-spacing:-0.035em;line-height:.9}",
      ".emv-k-duo .emv-ksmall,.emv-k-stack .emv-ksmall{font-family:'Poppins';font-weight:700;letter-spacing:-0.01em;line-height:1.05}",
      ".emv-k-negative .emv-kbig{font-family:'Poppins';font-weight:900;letter-spacing:-0.04em;line-height:.88}",
      ".emv-k-negative .emv-ksmall{font-family:'Poppins';font-weight:700;letter-spacing:-0.01em;line-height:1.05}",
      // the video shows through the letters, colour-inverted
      ".emv-neg{color:#fff;mix-blend-mode:difference;text-shadow:none}",
      ".emv-kl .emv-fanton{font-family:'Anton';font-weight:400;text-transform:uppercase;letter-spacing:.01em}",
      ".emv-kl .emv-fserif{font-family:'Playfair Display';font-style:italic;font-weight:600;letter-spacing:-0.01em}",
      ".emv-k-negative .emv-kbig{text-shadow:none}",
      ".emv-k-serif .emv-kbig{font-family:'Anton';font-weight:400;letter-spacing:0.005em;line-height:.95}",
      ".emv-k-serif .emv-ksmall{font-family:'Playfair Display';font-weight:700;letter-spacing:-0.01em;line-height:1.05}",
      ".emv-k-scene{gap:0;filter:drop-shadow(0 .03em .12em rgba(0,0,0,.5))}",
      ".emv-sc0 .emv-kbig,.emv-sc3 .emv-kbig{font-family:'Poppins';font-weight:900;letter-spacing:-0.04em;line-height:.9}",
      ".emv-sc1 .emv-kbig{font-family:'Anton';font-weight:400;letter-spacing:.01em;line-height:.95}",
      ".emv-sc2 .emv-kbig{font-family:'Playfair Display';font-style:italic;font-weight:700;letter-spacing:-0.02em;line-height:.95}",
      ".emv-k-scene .emv-ksmall{font-family:'Poppins';font-weight:700;letter-spacing:-0.01em;line-height:1.05}",
      ".emv-rule{width:38%;height:2px;margin-top:.5em;background:var(--emv-accent,#D6B46C);transform-origin:50% 50%}",
    ].join("\n");
  }

  /** Fonts must be loaded before build() measures text. */
  function loadFonts() {
    return Promise.all(FONTS.map(function (f) {
      return document.fonts.load(f[2] + " " + f[1] + " 100px '" + f[0] + "'");
    }));
  }

  global.EMVCaptions = {
    STYLES: STYLES, anchors: sceneAnchors, build: build, groupWords: groupWords, css: css,
    fontFaceCSS: fontFaceCSS, loadFonts: loadFonts, FONTS: FONTS,
  };
})(typeof window !== "undefined" ? window : globalThis);
