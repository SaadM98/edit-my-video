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

  /** Static markup. o: { D, video, cutout, cutoutStart?, cutoutDur?, pos } */
  function html(o) {
    var vid = function (id, src, track, start, dur) {
      return '<video id="' + id + '" class="clip" src="' + src + '" data-start="' + (start || 0) + '" data-duration="' + (dur || o.D) +
        '" data-track-index="' + track + '" muted playsinline style="object-position:' + (o.pos || "50% 50%") + '"></video>';
    };
    return '<div id="gfx-back" class="emv-layer"></div>' +
      '<div id="speaker-frame"><div id="speaker-push"><div id="speaker">' +
      vid("a-roll", o.video, 0) +
      '<div id="behind" class="emv-layer"></div>' +
      (o.cutout ? vid("cutout", o.cutout, 1, o.cutoutStart, o.cutoutDur) : "") +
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
        iconBase: D.iconBase, photoBase: D.photoBase, clipJoins: D.clipJoins, ramps: D.ramps, track: D.track, layout: layout,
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
    if (spec && !spec.behind && D.track && D.track.length > 1) {
      // (older 1-per-second tracks tween over a second; the 8-per-second ones over their own step)
      var stepT = Math.max(0.1, Math.min(1, D.track[1].t - D.track[0].t));
      var mcx = D.track.map(function (p) { return p.cx; }).filter(function (v) { return v != null; }).sort()[Math.floor(D.track.length / 2)] || 0.5;
      var mtop = D.headTop || 0.25, maxX = 0.16 * D.W, maxY = 0.08 * D.H;
      D.track.forEach(function (p, i) {
        if (p.cx == null) return;
        var dx = Math.max(-maxX, Math.min(maxX, (p.cx - mcx) * D.W * 0.85));
        var dy = Math.max(-maxY, Math.min(maxY, ((p.top == null ? mtop : p.top) - mtop) * D.H * 0.6));
        var tt = Math.max(0, p.t - stepT / 2);
        if (i === 0) o.tl.set(capLayer, { left: dx, right: -dx, top: dy, bottom: -dy }, 0);
        else o.tl.to(capLayer, { left: dx, right: -dx, top: dy, bottom: -dy, duration: stepT, ease: stepT < 0.5 ? "none" : "sine.inOut" }, tt);
      });
    }
    if (spec) {
      global.EMVCaptions.build({
        behindLayer: !spec.behind && D.hasCutout ? q("behind") : null,
        busySpans: global.EMVReel ? global.EMVReel.schedule(D.moments, D.words, D.duration)
          .filter(function (p) { return p.m.type === "icon" || p.m.type === "photo"; }).map(function (p) { return [p.t0, p.t1]; }) : [],
        gsap: o.gsap, tl: o.tl, layer: capLayer, words: capWords, style: D.style, W: D.W, H: D.H,
        accent: D.accent, fixes: D.fixes, replace: D.replace, headTop: D.headTop, track: D.track, ramps: D.ramps, layout: layout,
      });
    }
  }

  global.EMVScene = { html: html, css: css, build: build };
})(typeof window !== "undefined" ? window : globalThis);
