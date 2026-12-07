/* edit-my-video scene: the layer stack + the one function that builds the
 * whole timeline. Used by the picker page and the HyperFrames render alike.
 *
 *   #gfx-back        full-screen takeover panels (revealed when the speaker shrinks)
 *   #speaker-frame   shrinks into a rounded card for takeovers
 *     #speaker-push  slow push-ins on key lines
 *       #speaker     punch-in zooms at cuts
 *         video#a-roll
 *         #behind    captions / hook title that sit BEHIND the speaker
 *         video#cutout  speaker without background (on top of #behind)
 *   #gfx-front       cards, stats, name tag, listing, location
 *   #cap-top         captions
 */
(function (global) {
  "use strict";

  /**
   * Colour looks (grades). Each one is a CSS filter on the footage plus optional overlays: a two-colour tint
   * (top, bottom), a vignette and film grain. Because the preview page and the render both run this file,
   * what you see is what you export. Changing a look never needs a re-cut.
   */
  var LOOKS = {
    natural:   { label: "Natural",   note: "As filmed" },
    clean:     { label: "Clean",     note: "Crisp and bright", filter: "contrast(1.06) saturate(1.1) brightness(1.03)" },
    warm:      { label: "Warm",      note: "Sunny, friendly", filter: "contrast(1.05) saturate(1.12) sepia(.1) brightness(1.03)", tint: ["#ff9a3c", "#ffb866", "soft-light", 0.3] },
    cool:      { label: "Cool",      note: "Modern, calm", filter: "contrast(1.06) saturate(1.05) brightness(1.02)", tint: ["#3c7bff", "#6aa0ff", "soft-light", 0.28] },
    cinematic: { label: "Cinematic", note: "Teal and orange, moody", filter: "contrast(1.16) saturate(1.1) brightness(.97)", tint: ["#00a3c4", "#ff8a3c", "soft-light", 0.4], vignette: 0.45 },
    film:      { label: "Film",      note: "Faded, grain, soft corners", filter: "contrast(.96) saturate(.88) sepia(.16) brightness(1.04)", vignette: 0.35, grain: 0.3 },
    golden:    { label: "Golden hour", note: "Late-afternoon glow", filter: "contrast(1.04) saturate(1.2) sepia(.18) brightness(1.04)", tint: ["#ffb347", "#ff7a3c", "soft-light", 0.4], vignette: 0.25 },
    punchy:    { label: "Punchy",    note: "Vivid and bold", filter: "contrast(1.2) saturate(1.32) brightness(1.01)" },
    mono:      { label: "Black & white", note: "Dramatic", filter: "grayscale(1) contrast(1.2) brightness(1.02)", vignette: 0.3, grain: 0.12 },
  };
  var GRAIN = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1.4 -.2'/></filter><rect width='100%25' height='100%25' filter='url(%23n)'/></svg>\")";

  function lookOf(key) { return LOOKS[key] || LOOKS.natural; }

  /** Overlays that sit on top of the footage (inside the speaker, under captions and graphics). */
  function lookHTML(key) {
    var L = lookOf(key), out = "";
    if (L.tint) out += '<div class="lk-tint" style="background:linear-gradient(180deg,' + L.tint[0] + "," + L.tint[1] + ");mix-blend-mode:" + L.tint[2] + ";opacity:" + L.tint[3] + '"></div>';
    if (L.vignette) out += '<div class="lk-vig" style="background:radial-gradient(ellipse at 50% 46%,rgba(0,0,0,0) 48%,rgba(0,0,0,' + L.vignette + ') 100%)"></div>';
    if (L.grain) out += '<div class="lk-grain" style="background-image:' + GRAIN + ";opacity:" + L.grain + '"></div>';
    return out ? '<div id="look-fx" class="emv-layer">' + out + "</div>" : "";
  }

  /** Static markup. o: { D, video, cutout, cutoutStart?, cutoutDur?, pos, look? } */
  function html(o) {
    var filter = lookOf(o.look).filter;
    var vid = function (id, src, track, start, dur) {
      return '<video id="' + id + '" class="clip" src="' + src + '" data-start="' + (start || 0) + '" data-duration="' + (dur || o.D) +
        '" data-track-index="' + track + '" muted playsinline style="object-position:' + (o.pos || "50% 50%") + (filter ? ";filter:" + filter : "") + '"></video>';
    };
    return '<div id="gfx-back" class="emv-layer"></div>' +
      '<div id="speaker-frame"><div id="speaker-push"><div id="speaker">' +
      vid("a-roll", o.video, 0) +
      '<div id="behind" class="emv-layer"></div>' +
      (o.cutout ? vid("cutout", o.cutout, 1, o.cutoutStart, o.cutoutDur) : "") +
      lookHTML(o.look) +
      "</div></div></div>" +
      '<div id="gfx-front" class="emv-layer"></div>' +
      '<div id="cap-top" class="emv-layer"></div>';
  }

  function css() {
    return [
      ".emv-layer{position:absolute;inset:0;pointer-events:none}",
      "#speaker-frame,#speaker-push,#speaker{position:absolute;inset:0}",
      "#speaker-frame{overflow:hidden;background:#000}",
      "#speaker{overflow:hidden}",
      "#speaker video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}",
      ".lk-tint,.lk-vig{position:absolute;inset:0;pointer-events:none}",
      ".lk-grain{position:absolute;inset:-12%;pointer-events:none;background-size:220px 220px;mix-blend-mode:overlay}",
    ].join("\n");
  }

  /**
   * One shared plan of who is where, so nothing covers anything else: photos, icons and captions each reserve
   * the rectangles they use over time, and whatever is placed later steers away from what is already there.
   */
  function createLayout() {
    var items = [];
    return {
      /** rectsAt(t) -> [{l,t,r,b}] for the time span t0..t1. */
      add: function (kind, t0, t1, rectsAt) { items.push({ kind: kind, t0: t0, t1: t1, rectsAt: rectsAt }); },
      /** Everything reserved during [t0,t1] (sampled at start, middle, end), optionally ignoring some kinds. */
      occupied: function (t0, t1, skip) {
        var out = [], ts = [t0, (t0 + t1) / 2, t1];
        items.forEach(function (it) {
          if ((skip || []).indexOf(it.kind) >= 0 || it.t1 < t0 || it.t0 > t1) return;
          ts.forEach(function (t) { if (t >= it.t0 && t <= it.t1) out = out.concat(it.rectsAt(t)); });
        });
        return out;
      },
    };
  }

  /** Build everything onto one paused timeline. o: { gsap, tl, root, data } */
  function build(o) {
    var D = o.data;
    var q = function (id) { return o.root.querySelector("#" + id); };
    // Film grain: the noise jumps to a new spot 12 times a second (a pure function of time, so preview and render match).
    var grainEl = o.root.querySelector(".lk-grain");
    if (grainEl && lookOf(D.look).grain) {
      var seed = 7, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (var gt = 0; gt < D.duration; gt += 1 / 12) o.tl.set(grainEl, { x: Math.round((rnd() - 0.5) * 120), y: Math.round((rnd() - 0.5) * 120) }, gt);
    }
    // "Talking head + graphics": panels, speaker in the bottom half, its own captions. Nothing else is layered on top.
    if (global.EMVExplainer && global.EMVExplainer.isActive(D.moments)) {
      global.EMVExplainer.build({
        tl: o.tl, H: D.H, duration: D.duration, words: D.words, moments: D.moments, captions: D.style !== "none",
        fixes: D.fixes, replace: D.replace, accent: D.accent, track: D.track, headTop: D.headTop, pos: D.pos,
        iconBase: D.iconBase, photoBase: D.photoBase,
        els: { frame: q("speaker-frame"), front: q("gfx-front"), caps: q("cap-top") },
        videos: Array.prototype.slice.call(o.root.querySelectorAll("#speaker video")),
      });
      return;
    }
    var spec = global.EMVCaptions.STYLES[D.style];
    var capLayer = spec && spec.behind ? q("behind") : q("cap-top");
    var layout = createLayout();
    global.EMVGraphics.build({
      gsap: o.gsap, tl: o.tl, W: D.W, H: D.H, duration: D.duration, words: D.words,
      moments: D.moments, theme: D.theme, accent: D.gfxAccent, brand: D.brand,
      els: {
        back: q("gfx-back"), frame: q("speaker-frame"), push: q("speaker-push"), speaker: q("speaker"),
        behind: q("behind"), front: q("gfx-front"), caps: [capLayer],
      },
      joins: D.joins, punch: false, hasCutout: Boolean(D.hasCutout), headTop: D.headTop,
    });
    // Reel effects + automatic camera work (replaces the old simple punch-ins).
    if (global.EMVReel) {
      var pushSpans = global.EMVGraphics.schedule(D.moments, D.words, D.duration)
        .filter(function (p) { return p.m.type === "push"; }).map(function (p) { return [p.t0, p.t1]; });
      global.EMVReel.build({
        gsap: o.gsap, tl: o.tl, W: D.W, H: D.H, duration: D.duration, words: D.words, joins: D.joins,
        moments: D.moments, punch: D.punch, hasCutout: Boolean(D.hasCutout), headTop: D.headTop, pushSpans: pushSpans,
        iconBase: D.iconBase, photoBase: D.photoBase, transition: D.transition, clipJoins: D.clipJoins, ramps: D.ramps, track: D.track, layout: layout,
        els: { frame: q("speaker-frame"), push: q("speaker-push"), speaker: q("speaker"), behind: q("behind"), front: q("gfx-front"), back: q("gfx-back"), caps: [capLayer] },
      });
    }
    // Words a graphic already shows are never captioned (no "SOLD" twice).
    var covered = {};
    if (global.EMVReel) global.EMVReel.schedule(D.moments, D.words, D.duration).forEach(function (p) {
      if (!/^(burst|strike|circle|stamp|blackout|xmark)$/.test(p.m.type) || (p.m.type === "xmark" && !p.m.text)) return;
      var end = p.m.type === "stamp" ? p.t0 + 0.35 : p.t1 - 0.15;
      D.words.forEach(function (w) { if (w.start >= p.t0 - 0.05 && w.start < end) covered[w.id] = 1; });
    });
    global.EMVGraphics.schedule(D.moments, D.words, D.duration).forEach(function (p) {
      if (p.m.type !== "hook") return;
      D.words.forEach(function (w) { if (w.start >= p.t0 - 0.05 && w.start < p.t1 - 0.15) covered[w.id] = 1; });
    });
    var capWords = D.words.filter(function (w) { return !covered[w.id]; });
    // Captions follow the speaker around the frame.
    var capShift = null;
    if (spec && !spec.behind && D.track && D.track.length > 1) {
      // (older 1-per-second tracks tween over a second; the 8-per-second ones over their own step)
      var stepT = Math.max(0.1, Math.min(1, D.track[1].t - D.track[0].t));
      var mcx = D.track.map(function (p) { return p.cx; }).filter(function (v) { return v != null; }).sort()[Math.floor(D.track.length / 2)] || 0.5;
      var mtop = D.headTop || 0.25, maxX = 0.16 * D.W, maxY = 0.08 * D.H;
      var shifts = [];
      D.track.forEach(function (p, i) {
        if (p.cx == null) return;
        var dx = Math.max(-maxX, Math.min(maxX, (p.cx - mcx) * D.W * 0.85));
        var dy = Math.max(-maxY, Math.min(maxY, ((p.top == null ? mtop : p.top) - mtop) * D.H * 0.6));
        shifts.push({ t: p.t, dx: dx, dy: dy });
        var tt = Math.max(0, p.t - stepT / 2);
        if (i === 0) o.tl.set(capLayer, { left: dx, right: -dx, top: dy, bottom: -dy }, 0);
        else o.tl.to(capLayer, { left: dx, right: -dx, top: dy, bottom: -dy, duration: stepT, ease: stepT < 0.5 ? "none" : "sine.inOut" }, tt);
      });
      // Where the layer is at any moment, so captions can be kept clear of the head wherever it moves.
      capShift = function (t) {
        if (!shifts.length) return { dx: 0, dy: 0 };
        if (t <= shifts[0].t) return shifts[0];
        for (var k = 1; k < shifts.length; k++) {
          if (t <= shifts[k].t) {
            // Mirrors the tweens above: neighbouring samples blend; after a gap the layer holds, then moves during the last step.
            var a = shifts[k - 1], b = shifts[k], gap = b.t - a.t, u = gap <= stepT * 1.5 ? (t - a.t) / (gap || 1) : Math.max(0, Math.min(1, (t - (b.t - stepT)) / stepT));
            return { dx: a.dx + (b.dx - a.dx) * u, dy: a.dy + (b.dy - a.dy) * u };
          }
        }
        return shifts[shifts.length - 1];
      };
    }
    if (spec) {
      global.EMVCaptions.build({
        behindLayer: !spec.behind && D.hasCutout ? q("behind") : null,
        busySpans: global.EMVReel ? global.EMVReel.schedule(D.moments, D.words, D.duration)
          .filter(function (p) { return p.m.type === "icon" || p.m.type === "photo"; }).map(function (p) { return [p.t0, p.t1]; }) : [],
        gsap: o.gsap, tl: o.tl, layer: capLayer, words: capWords, style: D.style, W: D.W, H: D.H,
        accent: D.accent, fixes: D.fixes, replace: D.replace, headTop: D.headTop, track: D.track, ramps: D.ramps, layout: layout, shiftAt: capShift,
      });
    }
  }

  /** Switch the look on an already-built stage (the page's live preview). Call build() again afterwards for the grain. */
  function applyLook(root, key) {
    var filter = lookOf(key).filter || "";
    Array.prototype.forEach.call(root.querySelectorAll("#speaker video"), function (v) { v.style.filter = filter; });
    var old = root.querySelector("#look-fx");
    if (old) old.parentNode.removeChild(old);
    var html = lookHTML(key);
    if (html) root.querySelector("#speaker").insertAdjacentHTML("beforeend", html);
  }

  global.EMVScene = { html: html, css: css, build: build, LOOKS: LOOKS, lookOf: lookOf, applyLook: applyLook };
})(typeof window !== "undefined" ? window : globalThis);
