/* edit-my-video picker page. Talks to picker/server.mjs. */
(function () {
  "use strict";
  var S = null; // server state
  var step = "cuts";
  var ALL_STEPS = [["choose", "Style"], ["cuts", "Cuts"], ["words", "Text"], ["captions", "Captions"], ["graphics", "Extras"], ["export", "Export"]];
  var FEATURES = [
    ["cuts", "Cut long pauses and retakes", "Keeps everything you say; only removes dead air and do-overs."],
    ["captions", "Captions", "Word-by-word captions, placed clear of the app buttons."],
    ["graphics", "Graphics", "Big words, icons and stamps that pop up on your key lines, all through the video."],
    ["fullscreen", "Full-screen moments", "You shrink into a corner while a designed slide takes over."],
    ["zoom", "Punch-in zooms", "Quick zoom-ins between sentences that make one shot feel multi-angle."],
    ["sfx", "Sound effects", "Quiet whooshes and clicks under the graphics."],
    ["audio", "Clean up my audio", "Lightly reduces background noise and makes your voice clearer. Stays natural."],
    ["ramps", "Speed ramps on silent footage", "Fast-forwards quiet walk-arounds, then eases back to normal speed."],
    ["photos", "Show my photos", "Photos float, orbit or fill the screen around you. You never cut away."],
    ["panels", "Graphics above you", "Split screen: a motion graphic from your library on every line, you underneath. Replaces the other graphics."],
  ];
  function feat() { return Object.assign({ cuts: true, captions: true, graphics: true, fullscreen: false, zoom: true, sfx: true, audio: true, ramps: true, photos: true, panels: false }, S.picks.features || {}, local.features || {}); }
  function hasScenes() { return Boolean(S.scene) && (S.scene.moments || []).some(function (m) { return m.type === "panel" && m.html; }); }
  function stepsNow() {
    var f = feat();
    return ALL_STEPS.filter(function (x) {
      if (x[0] === "cuts") return f.cuts;
      if (x[0] === "captions") return f.captions && !(f.panels && hasScenes()); // the split screen has its own captions
      if (x[0] === "words") return f.captions || f.graphics || f.fullscreen || f.panels;
      if (x[0] === "graphics") return f.graphics || f.fullscreen || f.zoom || f.sfx || f.panels;
      return true;
    }).map(function (x, i) { return [x[0], (i + 1) + " · " + x[1]]; });
  }
  var overlayOn = false;
  /** Preview-only: where Instagram/TikTok/Shorts put their own buttons and text. Never rendered. */
  function overlay(stage, on) {
    var o = stage.querySelector(".app-overlay");
    if (!on) { if (o) o.remove(); return; }
    if (o) return;
    var W = S.scene.W, H = S.scene.H, u = Math.min(W, H) / 1080;
    if (H <= W) return;
    o = document.createElement("div"); o.className = "app-overlay";
    o.innerHTML = "<div style=\"top:0;left:0;right:0;height:" + 250 * u + "px\">Top bar</div>" +
      "<div style=\"bottom:0;left:0;right:0;height:" + 480 * u + "px\">Caption · username · audio</div>" +
      "<div style=\"top:" + 0.42 * H + "px;bottom:" + 480 * u + "px;right:0;width:" + 150 * u + "px\">Buttons</div>";
    stage.appendChild(o);
  }
  var STYLE_ORDER = ["scene", "kinetic", "duo", "stack", "negative", "serif", "behind", "pop", "highlight"];
  var SWATCHES = ["#FFD60A", "#22C55E", "#FF7A3D", "#60A5FA", "#F472B6", "#FFFFFF", "#D6B46C"];
  var MOMENT_NAMES = { hook: "Opening title", lower: "Name tag", callout: "Info card", stat: "Big number", listing: "Listing card",
    location: "Location pin", push: "Push-in zoom", list: "Full-screen list", big: "Full-screen statement", cta: "End card",
    burst: "Big phrase", strike: "Strike-through", xmark: "Red X", circle: "Circled words", stamp: "Stamp", icon: "3D icon",
    photo: "Your photos", blackout: "Black screen text", mono: "Black & white", shake: "Impact shake",
    panel: "Graphic", compare: "Before / now numbers", roomtag: "Room label", banner: "Status banner", checklist: "Checklist" };
  var local = {};
  var clock = null;
  var poller = null;

  var css = document.createElement("style");
  css.textContent = [EMVCaptions.fontFaceCSS("/assets/fonts/"), EMVCaptions.css(), EMVGraphics.css(), EMVReel.css(), EMVPanels.css(), EMVScene.css()].join("\n");
  document.head.appendChild(css);

  function $(id) { return document.getElementById(id); }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function plain(s) { return String(s || "").replace(/[*~]/g, "").replace(/\|/g, " "); }
  function fmt(t) { t = Math.max(0, t || 0); var m = Math.floor(t / 60), s = Math.floor(t - m * 60); return m + ":" + (s < 10 ? "0" : "") + s; }
  function api(path, body) {
    return fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {})
      .then(function (r) { online(); return r.json(); }, function (e) { offline(); throw e; });
  }
  // If the page's server is not answering, SAY so (and keep trying) instead of leaving buttons that seem dead.
  var lost = false, retry = null;
  function offline() {
    if (lost) return;
    lost = true;
    var b = document.createElement("div");
    b.id = "lost";
    b.innerHTML = "<b>Lost connection to the editor.</b> It may have been closed. Trying to reconnect…<br><small>If this stays, ask Claude to open the editor again — your choices are saved.</small>";
    document.body.appendChild(b);
    retry = setInterval(function () { fetch("/api/state").then(function (r) { if (r.ok) online(); }, function () {}); }, 2000);
    restoreBar();
  }
  function online() {
    if (!lost) return;
    lost = false;
    clearInterval(retry);
    var b = $("lost"); if (b) b.remove();
    restoreBar();
  }
  window.addEventListener("unhandledrejection", function (e) { if (e.reason && /fetch/i.test(String(e.reason.message || e.reason))) { offline(); e.preventDefault(); } });
  function load() { return api("/api/state").then(function (s) { S = s; return s; }); }
  function src(file, key) { return "/p/" + file + "?v=" + Math.round(S.files[key] || 0); }
  function pick(k) { return local[k] !== undefined ? local[k] : S.picks[k]; }
  function savePicks(keys) {
    var body = {};
    keys.forEach(function (k) { if (local[k] !== undefined) body[k] = local[k]; });
    return api("/api/picks", body).then(load).then(function () { keys.forEach(function (k) { delete local[k]; }); });
  }
  function moments() {
    var off = pick("momentsOff") || [];
    var f = feat(), FULL = { list: 1, big: 1, cta: 1 };
    var split = f.panels && hasScenes();
    return (S.scene.moments || []).filter(function (m) { return split ? m.type === "panel" : m.type === "panel" ? false : m.type === "photo" ? f.photos : FULL[m.type] ? f.fullscreen : f.graphics; })
      .map(function (m) { var c = Object.assign({}, m); c.off = off.indexOf(m.id) >= 0; if (local.layouts && local.layouts[m.id]) c.layout = local.layouts[m.id]; return c; });
  }

  /** Same rule as compose.mjs: these need the speaker cutout for the whole clip. */
  function behindAllM(m) { return EMVReel.needsBehind(m); }

  var cutPoll = null, cutTick = null;
  function stopAll() {
    if (clock) { clock.destroy(); clock = null; }
    if (poller) { clearInterval(poller); poller = null; }
    if (cutPoll) { clearInterval(cutPoll); cutPoll = null; }
    if (cutTick) { clearInterval(cutTick); cutTick = null; }
    var n = $("cutnote"); if (n) n.remove();
  }
  /** Captions and graphics that sit BEHIND the speaker need their cutout. Until it is ready the preview would show them flat on top, so say so and refresh when it is done. */
  function cutoutWatch() {
    var st = pick("style"), spec = EMVCaptions.STYLES[st];
    var needs = (spec && spec.behind) || moments().some(function (m) { return !m.off && behindAllM(m); });
    if (!needs || S.files.subject || step === "choose") return;
    var note = document.createElement("div");
    note.id = "cutnote";
    note.innerHTML = "<b>Cutting you out…</b> <span id=\"cutpct\"></span> Captions and graphics can only sit behind you once this is done. Until then the preview shows them on top." +
      "<div style=\"height:6px;border-radius:3px;background:#0f1722;margin-top:8px;overflow:hidden\"><div id=\"cutbar\" style=\"height:100%;width:3%;background:#3b82f6;transition:width .8s linear\"></div></div>" +
      "<div id=\"cuteta\" style=\"margin-top:5px;font-size:12px;opacity:.8\">Starting…</div>";
    document.body.appendChild(note);
    if (!S.jobs.cutout || S.jobs.cutout.state !== "running") api("/api/cutout", {});
    /** The tool reports no progress, so this is an estimate from the clip length; it holds at 95% if it runs long. */
    cutTick = setInterval(function () {
      var pr = S.cutoutProgress, bar = $("cutbar");
      if (!bar) return;
      if (!pr) { $("cuteta").textContent = "Starting…"; return; }
      var el = (Date.now() - pr.startedAt) / 1000, frac = Math.min(0.95, el / pr.estSeconds), left = Math.max(0, Math.round(pr.estSeconds - el));
      bar.style.width = Math.max(3, Math.round(frac * 100)) + "%";
      $("cutpct").textContent = Math.round(frac * 100) + "%";
      $("cuteta").textContent = left > 0 ? "About " + (left >= 60 ? Math.ceil(left / 60) + " min" : left + " s") + " left (estimate)" : "Almost done…";
    }, 1000);
    cutPoll = setInterval(function () {
      load().then(function () {
        if (!S.files.subject) return;
        clearInterval(cutPoll); cutPoll = null; clearInterval(cutTick); cutTick = null;
        if (step !== "words") go(step); else { var n2 = $("cutnote"); if (n2) n2.remove(); }
      }, function () {});
    }, 4000);
  }

  var lastBar = null;
  function restoreBar() { if (lastBar) setBar.apply(null, lastBar); }
  function setBar(note, label, onClick, disabled) {
    lastBar = [note, label, onClick, disabled];
    var STEPS = stepsNow(), at = STEPS.findIndex(function (x) { return x[0] === step; });
    var canBack = at > 0 && !disabled;
    $("bar").innerHTML = (canBack ? '<button class="ghost" id="back">← Back</button>' : "") + '<div class="note">' + (note || "") + "</div>" +
      (label ? '<button class="primary" id="go"' + (disabled ? " disabled" : "") + ">" + label + "</button>" : "");
    if (canBack) $("back").onclick = function () { go(STEPS[at - 1][0]); };
    if (label && onClick && !disabled) {
      $("go").onclick = function () {
        // Show that the click was received straight away.
        var b = $("go"); b.disabled = true; b.textContent = "One moment…";
        try { onClick(); } catch (e) { restoreBar(); throw e; }
      };
    }
  }

  function nav() {
    var STEPS = stepsNow();
    var idx = STEPS.findIndex(function (s) { return s[0] === step; });
    $("steps").innerHTML = STEPS.map(function (s, i) {
      return '<button data-step="' + s[0] + '" class="' + (s[0] === step ? "on" : "") + (i < idx ? " done" : "") + '">' + s[1] + "</button>";
    }).join("");
    all("#steps button").forEach(function (b) { b.onclick = function () { go(b.dataset.step); }; });
  }

  function go(next) {
    stopAll();
    step = next;
    nav();
    ({ choose: viewChoose, cuts: viewCuts, words: viewWords, captions: viewCaptions, graphics: viewGraphics, export: viewExport })[step]();
    cutoutWatch();
    window.scrollTo(0, 0);
  }

  // ---------- shared preview stage (same scene as the render) -----------------
  function makeStage(frame, opts) {
    var Sc = S.scene, W = Sc.W, H = Sc.H;
    var mixedCaps = opts.style === "negative" || opts.style === "stack";
    var wantsCutout = (EMVCaptions.STYLES[opts.style] && EMVCaptions.STYLES[opts.style].behind) || mixedCaps ||
      (opts.moments || []).some(function (m) { return !m.off && (m.type === "hook" || behindAllM(m)); });
    var cutoutOn = Boolean(wantsCutout && S.files.subject);
    frame.innerHTML = "";
    var stage = document.createElement("div");
    stage.className = "stage";
    stage.style.width = W + "px";
    stage.style.height = H + "px";
    stage.innerHTML = EMVScene.html({ D: S.cut.duration, video: src("cut.mp4", "cut"), cutout: cutoutOn ? src("subject.webm", "subject") : null, pos: Sc.pos, look: pick("look") });
    frame.appendChild(stage);
    var videos = all("video", stage);
    videos.forEach(function (v) { v.muted = true; v.playsInline = true; v.preload = "auto"; });

    var s = { frame: frame, stage: stage, base: videos[0], videos: videos, tl: null, opts: opts, look: pick("look"), transition: pick("transition") };
    s.fit = function () {
      var avail = frame.parentNode.clientWidth;
      var w = Math.min(avail, opts.maxH ? (opts.maxH * W) / H : avail);
      frame.style.width = Math.round(w) + "px";
      frame.style.height = Math.round((w * H) / W) + "px";
      stage.style.transform = "scale(" + w / W + ")";
    };
    s.build = function () {
      ["gfx-back", "behind", "gfx-front", "cap-top"].forEach(function (id) {
        var l = stage.querySelector("#" + id); l.innerHTML = ""; l.className = "emv-layer"; l.removeAttribute("style");
      });
      gsap.set(["speaker-frame", "speaker-push", "speaker"].map(function (id) { return stage.querySelector("#" + id); }), { clearProps: "all" });
      var tl = gsap.timeline({ paused: true });
      EMVScene.build({
        gsap: gsap, tl: tl, root: stage, data: {
          W: W, H: H, pos: Sc.pos, duration: S.cut.duration, look: s.look, transition: s.transition, style: opts.style, accent: opts.accent, theme: opts.theme || "editorial",
          gfxAccent: opts.gfxAccent || Sc.brand.accent || null, brand: Sc.brand, moments: opts.moments || [], words: S.cut.words,
          joins: S.cut.joins, punch: Boolean(opts.punch), fixes: S.picks.fixes, replace: S.picks.replace, hasCutout: cutoutOn,
          headTop: Sc.framing.headTop, iconBase: "/assets/icons/", photoBase: "/p/", track: Sc.framing.track || null, clipJoins: S.cut.clipJoins || [], ramps: S.cut.ramps || [],
        },
      });
      s.tl = tl;
      // Same window the render uses: whole clip for Behind You captions, else just the hook title(s).
      s.cutout = cutoutOn ? videos[1] : null;
      s.cutWin = null;
      if (s.cutout && !mixedCaps && !(EMVCaptions.STYLES[opts.style] && EMVCaptions.STYLES[opts.style].behind) && !(opts.moments || []).some(function (m) { return !m.off && behindAllM(m); })) {
        var hooks = EMVGraphics.schedule(opts.moments || [], S.cut.words, S.cut.duration).filter(function (p) { return p.m.type === "hook"; });
        s.cutWin = hooks.length ? [Math.min.apply(null, hooks.map(function (h) { return h.t0; })) - 0.3,
          Math.max.apply(null, hooks.map(function (h) { return h.t1; })) + 0.3] : [-1, -1];
      }
      s.cues = !opts.sfx ? [] : EMVExplainer.isActive(opts.moments) ? EMVExplainer.cues({ moments: opts.moments, words: S.cut.words, duration: S.cut.duration }) : EMVGraphics.cues({ moments: opts.moments || [], words: S.cut.words, duration: S.cut.duration })
        .concat(EMVReel.cues({ moments: opts.moments || [], words: S.cut.words, duration: S.cut.duration, joins: S.cut.joins, clipJoins: S.cut.clipJoins || [], ramps: S.cut.ramps || [], punch: Boolean(opts.punch), transition: s.transition }));
      if (clock) tl.seek(clock.time());
    };
    s.fit();
    s.build();
    overlay(stage, overlayOn);
    return s;
  }

  /** Keeps several stages in lockstep off the first one's clock; plays sound cues. */
  function Clock(stages, ui) {
    var master = stages[0].base;
    var vids = [];
    stages.forEach(function (s) { vids = vids.concat(s.videos); });
    var raf = 0, alive = true, lastT = 0;
    master.muted = false;
    // Background music (if the person added a song): loops under the video. The preview just lowers it; the export ducks it under the voice.
    var mus = null, musFile = null;
    function syncMusic(playing, t) {
      var m = S.picks.music;
      if (!m || !m.file) { if (mus) { mus.pause(); mus = null; musFile = null; } return; }
      if (musFile !== m.file) { if (mus) mus.pause(); mus = new Audio("/p/" + m.file + "?v=" + Date.now()); mus.loop = true; musFile = m.file; }
      mus.volume = Math.min(1, (m.volume || 0.3) * 0.5);
      if (playing) {
        if (mus.paused) { try { mus.currentTime = mus.duration ? t % mus.duration : 0; } catch (e) { /* not loaded yet */ } mus.play().catch(function () {}); }
      } else if (!mus.paused) mus.pause();
    }
    function tick() {
      if (!alive) return;
      var t = master.currentTime;
      // Keep every other video locked to the master: exact when paused; while
      // playing, nudge its speed instead of jumping (jumps stutter, drift ghosts).
      vids.forEach(function (v) {
        if (v === master) return;
        var d = v.currentTime - t;
        if (master.paused) {
          if (!v.paused) v.pause();
          if (Math.abs(d) > 0.01) v.currentTime = t;
          return;
        }
        if (v.paused) v.play().catch(function () {});
        if (Math.abs(d) > 0.3) { v.currentTime = t; v.playbackRate = 1; }
        else v.playbackRate = Math.abs(d) < 0.015 ? 1 : 1 - Math.max(-0.12, Math.min(0.12, d * 3));
      });
      // The cut-out copy of the speaker only shows while something sits behind them.
      stages.forEach(function (s) {
        if (s.cutout) s.cutout.style.visibility = !s.cutWin || (t >= s.cutWin[0] && t <= s.cutWin[1]) ? "visible" : "hidden";
      });
      stages.forEach(function (s) { if (s.tl) s.tl.seek(t); });
      if (!master.paused && !master.muted && t > lastT && t - lastT < 0.5) {
        (stages[0].cues || []).forEach(function (c) {
          if (c.t > lastT && c.t <= t && S.sfx[c.name]) { var a = new Audio("/sfx/" + S.sfx[c.name]); a.volume = c.vol; a.play().catch(function () {}); }
        });
      }
      syncMusic(!master.paused && !master.muted, t);
      lastT = t;
      if (ui) ui(t, !master.paused);
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    function onResize() { stages.forEach(function (s) { s.fit(); }); }
    window.addEventListener("resize", onResize);
    return {
      time: function () { return master.currentTime; },
      toggle: function () { var p = master.paused; vids.forEach(function (v) { if (p) v.play().catch(function () {}); else v.pause(); }); },
      seek: function (t) { vids.forEach(function (v) { v.currentTime = t; }); lastT = t; },
      sound: function (on) { master.muted = !on; },
      destroy: function () {
        alive = false; cancelAnimationFrame(raf); window.removeEventListener("resize", onResize);
        if (mus) mus.pause();
        vids.forEach(function (v) { v.pause(); v.removeAttribute("src"); v.load(); });
      },
    };
  }

  function transportHTML() {
    return '<div class="transport"><button class="round" id="pp">▶</button>' +
      '<input type="range" id="scrub" min="0" max="' + S.cut.duration + '" step="0.01" value="0">' +
      '<div class="time" id="tm">0:00 / ' + fmt(S.cut.duration) + "</div>" +
      '<button class="ghost" id="snd">Sound on</button><label class="ovl"><input type="checkbox" id="ovl"' + (overlayOn ? " checked" : "") + '> Show app overlay</label></div>';
  }
  function wireTransport() {
    var scrubbing = false, soundOn = true;
    $("pp").onclick = function () { clock.toggle(); };
    $("scrub").oninput = function () { scrubbing = true; clock.seek(Number(this.value)); };
    $("scrub").onchange = function () { scrubbing = false; };
    if ($("ovl")) $("ovl").onchange = function () { overlayOn = this.checked; all(".stage").forEach(function (st) { overlay(st, overlayOn); }); };
    $("snd").onclick = function () { soundOn = !soundOn; clock.sound(soundOn); this.textContent = soundOn ? "Sound on" : "Sound off"; };
    return function ui(t, playing) {
      $("pp").textContent = playing ? "❚❚" : "▶";
      if (!scrubbing) $("scrub").value = t;
      $("tm").textContent = fmt(t) + " / " + fmt(S.cut.duration);
    };
  }

  // ---------- Choose: what this video gets --------------------------------------
  function nextAfter(cur) {
    var st = stepsNow(), i = st.findIndex(function (x) { return x[0] === cur; });
    return (st[i + 1] || st[st.length - 1])[0];
  }
  // The kinds of video, shown as pictures. Picking one sets sensible defaults; everything stays adjustable below.
  var FORMATS = [
    { id: "talking", name: "Talking head", desc: "You on camera. Words sit around you and move with you, graphics land on your key lines, the frame follows you.",
      feats: { ramps: false, photos: false }, style: "scene" },
    { id: "photos", name: "Talking head + photos", desc: "You on camera with your listing photos floating, orbiting or filling the screen. You never cut away from yourself.",
      feats: { ramps: false, photos: true }, style: "scene", needsPhotos: true },
    { id: "tour", name: "Home tour", desc: "Your house clips joined in order and fast-forwarded with speed ramps, with room names on top.",
      feats: { ramps: true, photos: false }, style: "kinetic" },
    { id: "mixed", name: "You + home clips", desc: "You introduce the home, then the clips speed-ramp in. Everything joined in order with whip transitions.",
      feats: { ramps: true, photos: true }, style: "scene" },
  ];
  /** A small picture of each kind of video (phone, person, words, photos, speed lines). */
  function formatArt(id) {
    var body = '<rect x="2" y="2" width="116" height="206" rx="16" fill="#1b1b20" stroke="#2c2c33" stroke-width="2"/>';
    var man = '<circle cx="60" cy="92" r="13" fill="#d9b79a"/><path d="M34 160 Q34 118 60 112 Q86 118 86 160 Z" fill="#2b4a7a"/><path d="M52 112 L60 130 L68 112 Z" fill="#f2f2f2"/>';
    var house = '<polygon points="20,150 20,108 52,84 84,108 84,150" fill="#b9805a"/><polygon points="14,110 52,80 90,110" fill="#7b4b36"/><rect x="42" y="124" width="20" height="26" fill="#3d4a55"/><rect x="26" y="118" width="12" height="12" fill="#cfe3f2"/><rect x="66" y="118" width="12" height="12" fill="#cfe3f2"/>';
    var speed = '<g stroke="#fff" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"><path d="M10 70 H44"/><path d="M6 96 H36"/><path d="M14 122 H50"/><path d="M8 150 H30"/></g>';
    var card = function (x, y, r) { return '<g transform="rotate(' + r + ' ' + x + ' ' + y + ')"><rect x="' + (x - 16) + '" y="' + (y - 11) + '" width="32" height="22" rx="3" fill="#fff"/><rect x="' + (x - 13) + '" y="' + (y - 8) + '" width="26" height="12" fill="#e0a070"/><rect x="' + (x - 13) + '" y="' + (y + 6) + '" width="14" height="2" fill="#bbb"/></g>'; };
    var inner = "";
    if (id === "talking") inner = '<text x="60" y="76" text-anchor="middle" font-family="Anton,Impact,sans-serif" font-size="36" fill="#FFD60A">YOUR</text>' + man + '<rect x="26" y="172" width="68" height="10" rx="5" fill="#fff" fill-opacity=".9"/>';
    if (id === "photos") inner = man + card(26, 72, -8) + card(96, 90, 8) + card(30, 140, 6) + card(92, 150, -6);
    if (id === "tour") inner = '<rect x="4" y="4" width="112" height="120" rx="14" fill="#7aa3c7" fill-opacity=".45"/>' + house + speed + '<rect x="40" y="176" width="40" height="14" rx="7" fill="#ff7a3d"/><text x="60" y="187" text-anchor="middle" font-family="Inter,sans-serif" font-size="10" font-weight="700" fill="#fff">5×</text>';
    if (id === "mixed") inner = '<g transform="translate(-20 0) scale(.8)">' + man + '</g><g transform="translate(40 40) scale(.62)">' + house + '</g><g transform="translate(10 0)">' + speed + '</g><rect x="26" y="176" width="68" height="10" rx="5" fill="#fff" fill-opacity=".9"/>';
    return '<svg viewBox="0 0 120 210" width="84" height="147">' + body + inner + "</svg>";
  }
  /** One-click real-estate styles: captions + graphic theme + accent + colour look + zoom, bundled. The person still fine-tunes every part. */
  var PRESETS = [
    { id: "explainer", name: "Talking head + graphics", desc: "You underneath, a motion graphic from your library above you on every line. Market talk, tips, news, anything at a desk or in a studio.", style: "clean", theme: "editorial", accent: "#3B6FFD", look: "clean", punch: false, transition: "cut", sample: "$1.2M" },
    { id: "simple", name: "Simple & clean", desc: "Just your words on screen. Nothing flashy: updates, testimonials, meet-the-agent.", style: "clean", theme: "editorial", accent: "#FFFFFF", look: "natural", punch: false, transition: "cut", sample: "Update" },
    { id: "bold", name: "Bold & loud", desc: "Big words, impact shakes, full-screen moments and stamps. Sold, price drops, just listed, renovations.", style: "duo", theme: "bold", accent: "#FFD60A", look: "punchy", punch: true, transition: "flash", sample: "SOLD!" },
    { id: "numbers", name: "Numbers & market", desc: "Figures count up on screen, full-screen takeaways. Market updates, investor numbers, tips.", style: "stack", theme: "editorial", accent: "#22D3EE", look: "cool", punch: true, transition: "zoom", sample: "+7%" },
    { id: "showcase", name: "Listing showcase", desc: "Your photos float in, price and open-house graphics. Listings, open houses, rentals, neighbourhoods.", style: "pop", theme: "editorial", accent: "#FF7A3D", look: "warm", punch: true, transition: "whip", sample: "JUST LISTED" },
    { id: "luxury", name: "Luxury & cinematic", desc: "Slow, elegant serif, film colours, your photos as a backdrop. High-end homes, condos, pre-construction.", style: "luxury", theme: "luxury", accent: "#D6B46C", look: "cinematic", punch: false, transition: "dip", sample: "Residence" },
    { id: "tour", name: "Home tour", desc: "Room names in big type, fast whips between clips. Walk-throughs and you-plus-clips.", style: "kinetic", theme: "bold", accent: "#FFD60A", look: "warm", punch: false, transition: "whip", sample: "KITCHEN" },
  ];
  // What the finished video contains, per style: g = graphics on key lines, f = full-screen moments, p = your photos / B-roll.
  var CONTENT = { explainer: "x", simple: "", bold: "gf", numbers: "gf", showcase: "gp", luxury: "p", tour: "gp" };
  var CONTENT_WORDS = { x: "a graphic on every line", g: "graphics", f: "full-screen moments", p: "photos / B-roll" };
  function contentOf(id) { var c = CONTENT[id] || ""; return c.split("").filter(Boolean).map(function (k) { return CONTENT_WORDS[k]; }); }
  function contentLine(id) { var l = contentOf(id); return l.length ? "Captions + " + l.join(" + ") : "Captions only"; }
  var TRANSITIONS = [["zoom", "Zoom whip", "Zoom-blur on some changes (default)"], ["cut", "Hard cut", "No effects, just cuts"], ["whip", "Whip pan", "Sideways whip on every change"],
    ["flash", "Flash", "White flash on joins"], ["glitch", "Glitch", "Colour-split jolt"], ["dip", "Dip to black", "Fade through black between clips"]];
  var RATINGS = { favourite: ["★ Like", "★ Liked"], removed: ["✕ Don't use", "✕ Won't be used"] };
  function rate(id) {
    return "<div style=\"margin-top:4px\"><small style=\"color:var(--muted)\">Look: " + esc(S.looks[id].name) + "</small></div><div style=\"display:flex;gap:6px;margin-top:6px\">" +
      Object.keys(RATINGS).map(function (k) {
        return "<button data-rate=\"" + k + "\" data-entry=\"" + esc(id) + "\" style=\"font:inherit;font-size:12px;cursor:pointer;border-radius:8px;padding:4px 10px;border:1px solid rgba(255,255,255,.18)\"></button>";
      }).join("") + "</div>";
  }
  function paint(b) {
    var on = S.looks[b.dataset.entry].status === b.dataset.rate;
    b.textContent = RATINGS[b.dataset.rate][on ? 1 : 0];
    b.style.background = on ? (b.dataset.rate === "favourite" ? "#ff7a3d" : "#8b2e3a") : "transparent";
    b.style.color = on && b.dataset.rate === "favourite" ? "#000" : "#f4f4f5";
  }
  /** One line saying exactly what a Style sets, so a click is never silent. */
  function presetNote(x) {
    if (x && x.id === "explainer" && !(S.scene.moments || []).some(function (m) { return m.type === "panel"; })) return "<b style=\"color:var(--text)\">No graphics written for this video yet.</b> Ask Claude to write them from your motion library, then refresh this page.";
    if (x && x.id === "explainer") return "<b style=\"color:var(--text)\">Talking head + graphics</b>: a motion graphic on every line. <a href=\"/library\" target=\"_blank\" style=\"color:var(--text)\">Choose which looks it uses</a> in your Motion library.";
    if (!x) return "Pick a style. It decides what your finished video contains (captions only, graphics, full-screen moments, photos / B-roll) and its look. You can still change the captions and extras next.";
    return "<b style=\"color:var(--text)\">" + x.name + "</b>: " + contentLine(x.id).toLowerCase() + ", " + (EMVScene.LOOKS[x.look] ? EMVScene.LOOKS[x.look].label.toLowerCase() : x.look) + " look. " + (EMVFeel.describe(x.id)).replace(/^adds /, "Adds ") + ".";
  }
  function presetTile(x, on) {
    var L = EMVScene.LOOKS[x.look] || {};
    var bg = x.look === "mono" ? "#222" : "linear-gradient(160deg," + (L.tint ? L.tint[0] : "#2b3a4a") + "," + (L.tint ? L.tint[1] : "#14181d") + ")";
    return '<button class="fmt' + (on ? " on" : "") + '" data-preset="' + x.id + '" style="min-height:0"><div class="art" style="width:84px;height:84px;border-radius:12px;background:#15151a;display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative">' +
      '<div style="position:absolute;inset:0;opacity:.55;background:' + bg + '"></div><span style="position:relative;font-family:Anton,Impact,sans-serif;font-size:19px;letter-spacing:.02em;color:' + x.accent + ';text-shadow:0 2px 8px rgba(0,0,0,.5);text-align:center;line-height:1.05;padding:4px">' + esc(x.sample) + "</span></div>" +
      '<div class="fmt-t"><b>' + x.name + "</b><small>" + x.desc + '</small><small style="color:#ff7a3d;margin-top:3px">' + contentLine(x.id) + "</small></div></button>";
  }
  function suggestedFormat() {
    var f = S.format, photos = (S.photos || []).length > 0;
    return f === "tour" ? "tour" : f === "mixed" ? "mixed" : photos ? "photos" : "talking";
  }
  function viewChoose() {
    var f = feat();
    var cur = local.format || S.picks.format || suggestedFormat(), sug = suggestedFormat();
    var camNow = local.camera || (S.meta && S.meta.camera) || "off";
    $("view").innerHTML = '<h1>What kind of video is this?</h1><p class="sub">Pick the look that fits. Nothing is made until you export at the end.</p>' +
      '<div class="formats">' + FORMATS.map(function (x) {
        var off = x.needsPhotos && !(S.photos || []).length;
        return '<button class="fmt' + (x.id === cur ? " on" : "") + (off ? " dis" : "") + '" data-fmt="' + x.id + '"' + (off ? " disabled" : "") + ">" +
          '<div class="art">' + formatArt(x.id) + "</div><div class=\"fmt-t\"><b>" + x.name + "</b>" +
          (x.id === sug ? '<span class="tag">Suggested for your clips</span>' : "") + "<small>" + x.desc + "</small>" +
          (off ? '<small class="warn">No photos added yet. Tell Claude your photos and they appear here.</small>' : "") + "</div></button>";
      }).join("") + "</div>" +
      '<div class="card cam"><div><b>Camera</b><small>Original framing keeps your shot exactly as you filmed it. Follow &amp; zoom moves in on the speaker and keeps them centred.</small></div>' +
      '<div class="seg" id="cam"><button data-cam="off" class="' + (camNow === "off" ? "on" : "") + '">Original framing</button><button data-cam="follow" class="' + (camNow === "follow" ? "on" : "") + '">Follow &amp; zoom</button></div></div>' +
      '<h2 style="margin:22px 0 4px;font-size:17px">Style</h2><p class="sub" style="margin:0 0 8px">One click sets the captions, graphics, colour and zoom. You can change any of them in the next steps.</p>' +
      '<div class="formats" id="presets">' + PRESETS.map(function (x) { return presetTile(x, x.id === (pick("preset") || "")); }).join("") + "</div>" +
      '<div class="card" id="presetNote" style="margin-top:10px;font-size:13px;color:var(--muted)">' + presetNote(PRESETS.filter(function (y) { return y.id === pick("preset"); })[0]) + "</div>" +
      '<details class="card tune"><summary><b>Fine-tune</b> <small style="color:var(--muted)">switch any part on or off</small></summary><div style="margin-top:8px">' +
      FEATURES.map(function (x) {
        return '<label class="toggle"><input type="checkbox" data-f="' + x[0] + '"' + (f[x[0]] ? " checked" : "") + '> <span><b>' + x[1] +
          '</b><br><small style="color:var(--muted)">' + x[2] + "</small></span></label>";
      }).join("") + "</div></details>";
    function applyFormat(id) {
      var x = FORMATS.filter(function (y) { return y.id === id; })[0];
      local.format = id; local.style = x.style;
      local.features = Object.assign({}, feat(), feat().panels ? { zoom: true, ramps: true } : {}, x.feats, { panels: false });
      if (pick("preset") === "explainer") local.preset = "";
      viewChoose();
      nav();
    }
    all("[data-fmt]").forEach(function (b) { b.onclick = function () { applyFormat(b.dataset.fmt); }; });
    all("[data-preset]").forEach(function (b) {
      b.onclick = function () {
        var x = PRESETS.filter(function (y) { return y.id === b.dataset.preset; })[0];
        local.preset = x.id; local.style = x.style; local.theme = x.theme; local.accent = x.accent; local.gfxAccent = x.accent; local.look = x.look; local.punch = x.punch; local.transition = x.transition;
        var c = CONTENT[x.id] || "";
        // The split screen switches zoom and speed ramps off; choosing anything else brings them back.
        local.features = Object.assign({}, feat(), feat().panels ? { zoom: true, ramps: true } : {}, { graphics: c.indexOf("g") >= 0, fullscreen: c.indexOf("f") >= 0, photos: c.indexOf("p") >= 0, panels: c.indexOf("x") >= 0 });
        if (x.id === "explainer") local.features = Object.assign(local.features, { captions: true, zoom: false, ramps: false });
        all("[data-preset]").forEach(function (t) { t.classList.toggle("on", t === b); });
        var note = document.getElementById("presetNote");
        if (note) note.innerHTML = presetNote(x);
      };
    });
    all("[data-f]").forEach(function (cb) {
      cb.onchange = function () { local.features = Object.assign({}, feat()); local.features[cb.dataset.f] = cb.checked; nav(); };
    });
    all("[data-cam]").forEach(function (b) {
      b.onclick = function () { local.camera = b.dataset.cam; all("[data-cam]").forEach(function (x) { x.classList.toggle("on", x === b); }); };
    });
    setBar("Format: 9:16 for Reels, TikTok and Shorts.", "Continue →", function () {
      var f2 = feat();
      var pace = S.edit && S.edit.pace;
      // Only change the pace when the Cuts switch itself changed; never undo a deliberate "off" (e.g. home tours).
      var wasCuts = (S.picks.features || {}).cuts !== false;
      var wantPace = !f2.cuts ? "off" : (!wasCuts && pace === "off" ? "relaxed" : pace || "relaxed");
      var prev = S.picks.features || {};
      var audioChanged = prev.audio !== f2.audio && !(prev.audio === undefined && f2.audio);
      var rampsChanged = (prev.ramps !== false) !== (f2.ramps !== false);
      if (!local.format) local.format = cur;
      var cameraChanged = (local.camera || camNow) !== ((S.meta && S.meta.camera) || "off");
      var keys = ["features", "format", "preset", "theme", "accent", "gfxAccent", "look", "punch", "transition"].concat(local.style !== undefined ? ["style"] : []);
      savePicks(keys).then(function () {
        if (cameraChanged) {
          // New framing: redo it from the original clips (the words, cuts and photos stay), then re-cut.
          return api("/api/camera", { on: (local.camera || camNow) === "follow" }).then(function () {
            waitFor("camera", (local.camera || camNow) === "follow" ? "Zooming in and following you…" : "Putting your original framing back…", function () { delete local.camera; load().then(function () { go(nextAfter("choose")); }); });
          });
        }
        if (wantPace !== pace || audioChanged || rampsChanged) {
          return api("/api/cuts", { off: (S.edit && S.edit.off) || [], pace: wantPace }).then(function () {
            waitFor("cut", "Getting your video ready…", function () { load().then(function () { go(nextAfter("choose")); }); });
          });
        }
        go(nextAfter("choose"));
      });
    });
  }

  // ---------- Text: fix any word the speech-to-text got wrong ------------------------
  // Same simple interaction everywhere: click a word, type the fix, press Enter.
  function viewWords() {
    var fixes = Object.assign({}, S.picks.fixes || {});
    var FIELDS = ["text", "title", "label", "place", "sub"];
    var byId = {};
    S.cut.words.forEach(function (w) { byId[w.id] = w; });
    var lines = [], cur = [];
    S.cut.words.forEach(function (w) { cur.push(w); if (/[.!?]$/.test(w.text)) { lines.push(cur); cur = []; } });
    if (cur.length) lines.push(cur);
    var plan = {};
    EMVReel.schedule(S.scene.moments, S.cut.words, S.cut.duration).concat(EMVGraphics.schedule(S.scene.moments, S.cut.words, S.cut.duration), EMVExplainer.schedule(S.scene.moments, S.cut.words, S.cut.duration))
      .forEach(function (p) { plan[p.m.id] = p.t0; });
    // A graphic field -> editable words, keeping its hidden styling marks (* ~ ! |) intact.
    function gWords(m, f) {
      return String(m[f]).split("|").map(function (ln, li) {
        var pre = (ln.match(/^[~!]*/) || [""])[0];
        return ln.slice(pre.length).split(" ").map(function (tok, ti) {
          var mm = /^(\**)(.*?)(\**)$/.exec(tok);
          return "<span class=\"wd\" contenteditable=\"true\" data-m=\"" + m.id + "\" data-f=\"" + f + "\" data-l=\"" + li + "\" data-t=\"" + ti +
            "\" data-orig=\"" + esc(mm[2]) + "\">" + esc(mm[2]) + "</span>";
        }).join(" ");
      }).join(" ");
    }
    // A library scene's words live in its own file; its title is only a label, so there is nothing to edit here.
    var gfx = (S.scene.moments || []).filter(function (m) { return !m.off && m.type !== "panel" && FIELDS.some(function (f) { return typeof m[f] === "string" && m[f]; }); })
      .sort(function (x, y) { return (plan[x.id] || 0) - (plan[y.id] || 0); });
    $("view").innerHTML = "<h1>Fix any misspelled words</h1><p class=\"sub\">Click a word, type the correct spelling, press Enter. Names and places are the usual ones.</p>" +
      "<div class=\"card words\" style=\"max-width:760px\"><div class=\"wlabel\">Captions</div>" + lines.map(function (ln) {
        return "<p>" + ln.map(function (w) {
          return "<span class=\"wd" + (fixes[w.id] ? " fx" : "") + "\" contenteditable=\"true\" data-w=\"" + w.id + "\">" + esc(fixes[w.id] || w.text) + "</span>";
        }).join(" ") + "</p>";
      }).join("") +
      (gfx.length ? "<div class=\"wlabel\" style=\"margin-top:22px\">Text in the graphics</div>" + gfx.map(function (m) {
        return "<p><span class=\"wtime\">" + fmt(plan[m.id] || 0) + "</span>" +
          FIELDS.filter(function (f) { return typeof m[f] === "string" && m[f]; }).map(function (f) { return gWords(m, f); }).join(" · ") + "</p>";
      }).join("") : "") + "</div>";
    all(".wd").forEach(function (sp) {
      sp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); sp.blur(); } };
      sp.onblur = function () {
        var orig = sp.dataset.w ? byId[sp.dataset.w].text : sp.dataset.orig;
        var v = sp.textContent.trim();
        if (!v) { v = orig; sp.textContent = orig; }
        if (sp.dataset.w) { if (v === orig) delete fixes[sp.dataset.w]; else fixes[sp.dataset.w] = v; }
        sp.classList.toggle("fx", v !== orig);
      };
    });
    setBar("", "Save and continue →", function () {
      var edits = [];
      gfx.forEach(function (m) {
        FIELDS.forEach(function (f) {
          if (typeof m[f] !== "string" || !m[f]) return;
          var lns = String(m[f]).split("|").map(function (ln, li) {
            var pre = (ln.match(/^[~!]*/) || [""])[0];
            return pre + ln.slice(pre.length).split(" ").map(function (tok, ti) {
              var mm = /^(\**)(.*?)(\**)$/.exec(tok);
              var sp = document.querySelector(".wd[data-m=\"" + m.id + "\"][data-f=\"" + f + "\"][data-l=\"" + li + "\"][data-t=\"" + ti + "\"]");
              return mm[1] + (sp ? sp.textContent.trim() || mm[2] : mm[2]) + mm[3];
            }).join(" ");
          });
          var val = lns.join("|");
          if (val !== m[f]) edits.push({ id: m.id, field: f, value: val });
        });
      });
      api("/api/picks", { fixes: fixes }).then(function () { return api("/api/moments", { edits: edits }); })
        .then(load).then(function () { go(nextAfter("words")); });
    });
  }

  // ---------- Cuts --------------------------------------------------------------
  var TAGS = { pause: "pause", "um / uh": "um", start: "dead air", end: "dead air", stumble: "stumble", "false start": "retake" };
  function tagFor(reason) { return TAGS[reason] || (/retake|marker/.test(reason) ? "retake" : reason); }

  function viewCuts() {
    var E = S.edit, C = S.cut;
    if (!local.off) local.off = (E.off || []).slice();
    if (!local.pace) local.pace = E.pace || "relaxed";
    var active = E.cuts.filter(function (c) { return c.on; });
    var removed = active.reduce(function (a, c) { return a + c.end - c.start; }, 0);
    var counts = {};
    active.forEach(function (c) { var t = tagFor(c.reason); counts[t] = (counts[t] || 0) + 1; });
    var pauses = E.cuts.filter(function (c) { return c.reason === "pause"; }).length;
    var rows = E.cuts.filter(function (c) { return c.reason !== "pause"; }).map(function (c) {
      var off = local.off.indexOf(c.id) >= 0;
      var tag = tagFor(c.reason);
      var what = c.text ? "“" + esc(c.text) + "”" : tag === "dead air" ? (c.id === "c-head" ? "Before you start talking" : "After you finish") : "";
      return '<li class="' + (off ? "off" : "") + '"><span class="tag ' + tag + '">' + tag + "</span>" +
        '<div class="what">' + what + " <small>" + (c.end - c.start).toFixed(1) + "s</small></div>" +
        '<div class="row-btns">' + (!off && C.cutsOut[c.id] != null ? '<button data-see="' + c.id + '">See</button>' : "") +
        '<button data-flip="' + c.id + '">' + (off ? "Cut it" : "Put back") + "</button></div></li>";
    }).join("");
    $("view").innerHTML =
      '<h1>Cuts</h1><p class="sub">Watch the tightened version. If a cut went too far, put it back.</p>' +
      '<div class="two"><div><video class="player" id="pv" controls preload="auto" src="' + src("cut.mp4", "cut") + '"></video></div>' +
      '<div class="card"><div class="big">' + fmt(S.meta.duration) + " → " + fmt(C.duration) + "</div>" +
      '<div class="sub" style="margin:2px 0 0">' + removed.toFixed(1) + "s removed. Everything else you said stays in.</div>" +
      (C.duration > 120.5 ? '<p style="color:#ff8a65;margin:10px 0 0;font-size:14px">This is over the 2:00 limit. Choose a tighter pace or ask Claude to cut a section.</p>' : "") +
      '<div class="chips">' + Object.keys(counts).map(function (k) { return '<span class="chip">' + counts[k] + " " + k + "</span>"; }).join("") + "</div>" +
      '<div style="display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap"><div><b>Pace</b><div class="sub" style="margin:0;font-size:13px">' +
      { relaxed: "Only long pauses and retakes", natural: "Also ums and medium pauses", tight: "Every pause and um" }[local.pace] + "</div></div>" +
      '<div class="seg">' + ["relaxed", "natural", "tight"].map(function (p) {
        return '<button data-pace="' + p + '" class="' + (local.pace === p ? "on" : "") + '">' + p.charAt(0).toUpperCase() + p.slice(1) + "</button>";
      }).join("") + "</div></div>" +
      '<ul class="cuts">' + rows + "</ul></div></div>";

    var pv = $("pv");
    all("[data-see]").forEach(function (b) { b.onclick = function () { pv.currentTime = Math.max(0, C.cutsOut[b.dataset.see] - 2); pv.play(); }; });
    all("[data-flip]").forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.flip, i = local.off.indexOf(id);
        if (i >= 0) local.off.splice(i, 1); else local.off.push(id);
        viewCuts();
      };
    });
    all("[data-pace]").forEach(function (b) { b.onclick = function () { local.pace = b.dataset.pace; viewCuts(); }; });

    var dirty = local.pace !== (E.pace || "relaxed") || local.off.slice().sort().join() !== (E.off || []).slice().sort().join();
    var job = S.jobs.cut;
    if (job && job.state === "running") return waitFor("cut", "Re-cutting your video…", viewCuts);
    if (job && job.state === "error") return setBar("Re-cut failed: " + esc(job.log.slice(-200)), "Try again", applyCuts);
    if (dirty) setBar("You changed some cuts.", "Apply changes", applyCuts);
    else setBar("Happy with the cuts?", "Next →", function () { go(nextAfter("cuts")); });
  }
  function applyCuts() {
    api("/api/cuts", { off: local.off, pace: local.pace }).then(function () {
      waitFor("cut", "Re-cutting your video…", function () { local.off = null; local.pace = null; viewCuts(); });
    });
  }
  function waitFor(job, label, done) {
    setBar("<span>" + label + '</span><div class="progress" style="width:240px;display:inline-block;vertical-align:middle;margin:0 0 0 12px"><i></i></div>', "Working…", null, true);
    var busy = document.createElement("div");
    busy.id = "busy";
    busy.innerHTML = '<div class="spin"></div><b>' + label + "</b><small>This can take a minute for longer videos.</small>";
    document.body.appendChild(busy);
    if (poller) clearInterval(poller);
    poller = setInterval(function () {
      load().then(function () {
        var j = S.jobs[job];
        if (j && j.state !== "running") { clearInterval(poller); poller = null; busy.remove(); if (j.state === "error") alert("Something went wrong preparing your video:\n\n" + String(j.log || "").slice(-400)); done(); }
      }, function () { /* offline banner is shown by api() */ });
    }, 1000);
  }

  // ---------- 2 · Captions ----------------------------------------------------
  function viewCaptions() {
    var picked = pick("style") || "pop";
    var tall = S.scene.H > S.scene.W;
    $("view").innerHTML =
      '<h1>Captions</h1><p class="sub">Same moment, ' + STYLE_ORDER.length + ' looks. Press play, then click the one you like.</p>' +
      '<div class="grid4' + (tall ? " tall" : "") + '">' + STYLE_ORDER.map(function (k) {
        var st = EMVCaptions.STYLES[k];
        return '<button class="tile' + (k === picked ? " sel" : "") + '" data-style="' + k + '"><div class="label">' + st.label +
          "<small>" + st.note + "</small></div>" + (st.behind && !S.files.subject ? '<div class="badge">Cutting you out…</div>' : "") +
          '<div class="frame" id="f-' + k + '"></div></button>';
      }).join("") + "</div>" + transportHTML() + '<div class="swatches" id="sw"></div>';

    var stages = STYLE_ORDER.map(function (k) {
      return makeStage($("f-" + k), { style: k, accent: k === picked ? pick("accent") : null });
    });
    clock = Clock(stages, wireTransport());
    all(".tile").forEach(function (t) {
      t.onclick = function () {
        local.style = t.dataset.style;
        all(".tile").forEach(function (x) { x.classList.toggle("sel", x === t); });
        swatches();
        bar();
      };
    });
    function swatches() {
      var k = pick("style") || "pop", cur = pick("accent") || EMVCaptions.STYLES[k].accent;
      $("sw").innerHTML = "Highlight colour " + SWATCHES.map(function (c) {
        return '<button class="sw' + (c.toLowerCase() === String(cur).toLowerCase() ? " on" : "") + '" data-c="' + c + '" style="background:' + c + '" title="' + c + '"></button>';
      }).join("");
      all(".sw", $("sw")).forEach(function (b) {
        b.onclick = function () {
          local.accent = b.dataset.c;
          var st = stages[STYLE_ORDER.indexOf(pick("style") || "pop")];
          st.opts.accent = local.accent;
          st.build();
          swatches();
        };
      });
    }
    function bar() {
      var k = pick("style") || "pop";
      var blocked = EMVCaptions.STYLES[k].behind && !S.files.subject;
      setBar(blocked ? "Behind You is still cutting you out of the background." : "You can change this later.",
        "Use " + EMVCaptions.STYLES[k].label + " →", function () { savePicks(["style", "accent"]).then(function () { go(nextAfter("captions")); }); });
    }
    swatches();
    bar();
    if (!S.files.subject) {
      if (!S.jobs.cutout || S.jobs.cutout.state !== "running") api("/api/cutout", {});
      poller = setInterval(function () { load().then(function () { if (S.files.subject) go("captions"); }); }, 4000);
    }
  }

  var LAYOUTS = [["float", "Float", "Cards hover beside you"], ["orbit", "Orbit", "Cards circle around you"], ["backdrop", "Behind you", "Photo fills the screen behind you"],
    ["full", "Full screen", "Photo takes over, you shrink to a bubble"], ["cards", "Cards", "Tilted cards pop in front"]];
  function layoutTiles(m) {
    var n = [].concat(m.src || []).length;
    var cur = (local.layouts && local.layouts[m.id]) || m.layout || (n > 1 ? "orbit" : "float");
    return '<div class="lay" data-lay-for="' + m.id + '">' + LAYOUTS.map(function (l) {
      return '<button data-lay="' + l[0] + '" class="' + (l[0] === cur ? "on" : "") + '" title="' + l[2] + '">' + l[1] + "</button>";
    }).join("") + "</div>";
  }

  // ---------- 3 · Graphics ----------------------------------------------------
  function viewGraphics() {
    var theme = pick("theme") === "modern" ? "editorial" : pick("theme") || "editorial";
    var ms = moments();
    var plan = EMVGraphics.schedule(ms, S.cut.words, S.cut.duration).concat(EMVExplainer.schedule(ms, S.cut.words, S.cut.duration));
    var split = feat().panels && hasScenes(); // the split screen has no zooms, transitions or themes to choose
    var timeOf = {};
    plan.forEach(function (p) { timeOf[p.m.id] = p.t0; });
    $("view").innerHTML =
      '<h1>Graphics</h1><p class="sub">Motion graphics timed to what you say. Turn any of them off.</p>' +
      '<div class="two"><div><div class="center"><div class="frame" id="f-main" style="border-radius:14px"></div></div>' + transportHTML() + "</div>" +
      '<div class="card"><b>Colour look</b> <small style="color:var(--muted)">the grade over your footage</small><div style="margin:8px 0 14px;flex-wrap:wrap" class="seg" id="looks">' +
      Object.keys(EMVScene.LOOKS).map(function (k) { return '<button data-look="' + k + '" class="' + (k === (pick("look") || "natural") ? "on" : "") + '" title="' + EMVScene.LOOKS[k].note + '">' + EMVScene.LOOKS[k].label + "</button>"; }).join("") +
      '</div><div' + (split ? " hidden" : "") + '><b>Transitions</b> <small style="color:var(--muted)">between camera changes and clips</small><div style="margin:8px 0 14px;flex-wrap:wrap" class="seg" id="trans">' +
      TRANSITIONS.map(function (t) { return '<button data-trans="' + t[0] + '" class="' + (t[0] === (pick("transition") || "zoom") ? "on" : "") + '" title="' + t[2] + '">' + t[1] + "</button>"; }).join("") +
      '</div><b>Graphic style</b><div style="margin:8px 0 14px" class="seg" id="themes">' +
      Object.keys(EMVGraphics.THEMES).map(function (k) { return '<button data-theme="' + k + '" class="' + (k === theme ? "on" : "") + '">' + EMVGraphics.THEMES[k].label + "</button>"; }).join("") +
      '</div><label class="toggle"><input type="checkbox" id="punch"' + (pick("punch") !== false ? " checked" : "") + '> <span><b>Zoom in at cuts</b></span></label></div>' +
      '<label class="toggle"><input type="checkbox" id="sfx"' + (pick("sfx") !== false ? " checked" : "") + '> <span><b>Sound effects</b> <small style="color:var(--muted)">whoosh, pop, click</small></span></label>' +
      '<div id="musicbox" style="margin:10px 0 14px"></div>' +
      (split ? '<p style="color:var(--muted);font-size:13px">Each graphic copies a look from your <a href="/library" target="_blank" style="color:inherit">Motion library</a>. Press Like or Don\'t use under each one: it is remembered for every video. Ask Claude to remake the graphics after.</p>' : "") +
      '<ul class="mlist">' + ms.map(function (m) {
        return '<li class="' + (m.off ? "off" : "") + '"><input type="checkbox" data-m="' + m.id + '"' + (m.off ? "" : " checked") + '>' +
          '<div class="what"><b>' + (MOMENT_NAMES[m.type] || m.type) + "</b> <small style=\"color:var(--muted)\">" + esc(plain(m.text || m.title || m.value || m.valueB || m.place || m.price || m.name || ((m.items || [])[0] || {}).text || "")) + "</small>" +
          (m.type === "panel" && (S.looks || {})[m.from] ? rate(m.from) : "") + "</div>" +
          (timeOf[m.id] != null ? '<div class="row-btns"><button data-jump="' + m.id + '">' + fmt(timeOf[m.id]) + "</button></div>" : "<div></div>") +
          (m.type === "photo" ? layoutTiles(m) : "") + "</li>";
      }).join("") + "</ul></div></div>";

    // Like / Don't use go straight to the motion library, so the choice counts for every later video.
    all("[data-rate]").forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.entry, status = S.looks[id].status === b.dataset.rate ? "normal" : b.dataset.rate;
        fetch("/api/library", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: id, status: status }) })
          .then(function (r) {
            if (!r.ok) throw new Error("not saved");
            S.looks[id].status = status;
            all("[data-rate]").forEach(function (x) { if (x.dataset.entry === id) paint(x); });
          })
          .catch(function () { alert("That did not save. Is the editor still running?"); });
      };
      paint(b);
    });
    var s = makeStage($("f-main"), { style: pick("style"), accent: pick("accent"), theme: theme, moments: ms, punch: pick("punch") !== false, sfx: pick("sfx") !== false, maxH: window.innerHeight - 260 });
    clock = Clock([s], wireTransport());
    function rebuild() {
      s.opts.theme = pick("theme") || "editorial";
      s.opts.moments = moments();
      s.opts.punch = pick("punch") !== false;
      s.opts.sfx = pick("sfx") !== false;
      s.build();
    }
    all("[data-theme]").forEach(function (b) {
      b.onclick = function () {
        local.theme = b.dataset.theme;
        all("[data-theme]").forEach(function (x) { x.classList.toggle("on", x === b); });
        rebuild();
      };
    });
    function renderMusic() {
      var m = S.picks.music, box = $("musicbox");
      if (!m) {
        box.innerHTML = '<button class="ghost" id="mchoose">♪ Add background music…</button> <small style="color:var(--muted)">optional, from your computer. Only use music you have the right to post; the app libraries of Instagram and TikTok are the safest choice.</small>';
        $("mchoose").onclick = function () {
          this.textContent = "Waiting for the window…";
          api("/api/music", {}).then(function (r) { if (r.music) S.picks.music = r.music; renderMusic(); });
        };
        return;
      }
      box.innerHTML = '<b>♪ ' + esc(m.name || "Music") + '</b> <button class="ghost" id="mclear">Remove</button>' +
        '<label style="display:block;margin-top:6px"><small style="color:var(--muted)">Music level</small> <input type="range" id="mvol" min="5" max="100" value="' + Math.round((m.volume || 0.3) * 100) + '"></label>' +
        '<small style="color:var(--muted)">The export lowers it under your voice. The preview only approximates that.</small>';
      $("mclear").onclick = function () { api("/api/music", { clear: true }).then(function () { delete S.picks.music; renderMusic(); }); };
      $("mvol").onchange = function () {
        var v = Number(this.value) / 100;
        api("/api/music", { volume: v }).then(function (r) { if (r.music) S.picks.music = r.music; });
      };
      $("mvol").oninput = function () { S.picks.music = Object.assign({}, S.picks.music, { volume: Number(this.value) / 100 }); };
    }
    renderMusic();
    if (S.musicPrompts) $("musicbox").insertAdjacentHTML("afterend", '<details style="margin:0 0 14px"><summary><small style="color:var(--muted)">No song yet? Prompts to make one in Suno</small></summary><textarea rows="7" readonly style="width:100%">' + esc(S.musicPrompts) + "</textarea></details>");
    all("[data-look]").forEach(function (b) {
      b.onclick = function () {
        local.look = b.dataset.look; s.look = b.dataset.look;
        all("[data-look]").forEach(function (x) { x.classList.toggle("on", x === b); });
        EMVScene.applyLook(s.stage, s.look);
        s.build();
      };
    });
    all("[data-trans]").forEach(function (b) {
      b.onclick = function () {
        local.transition = b.dataset.trans; s.transition = b.dataset.trans;
        all("[data-trans]").forEach(function (x) { x.classList.toggle("on", x === b); });
        s.build();
      };
    });
    $("punch").onchange = function () { local.punch = this.checked; rebuild(); };
    $("sfx").onchange = function () { local.sfx = this.checked; rebuild(); };
    all("[data-m]").forEach(function (cb) {
      cb.onchange = function () {
        var off = (pick("momentsOff") || []).filter(function (x) { return x !== cb.dataset.m; });
        if (!cb.checked) off.push(cb.dataset.m);
        local.momentsOff = off;
        cb.closest("li").classList.toggle("off", !cb.checked);
        rebuild();
      };
    });
    all("[data-jump]").forEach(function (b) {
      b.onclick = function () { clock.seek(Math.max(0, timeOf[b.dataset.jump] - 0.6)); if (s.base.paused) clock.toggle(); };
    });
    all("[data-lay-for]").forEach(function (row) {
      all("button", row).forEach(function (b) {
        b.onclick = function () {
          local.layouts = Object.assign({}, local.layouts || {}); local.layouts[row.dataset.layFor] = b.dataset.lay;
          all("button", row).forEach(function (x) { x.classList.toggle("on", x === b); });
          rebuild();
          var t = timeOf[row.dataset.layFor]; if (t != null) { clock.seek(Math.max(0, t + 0.5)); if (s.base.paused) clock.toggle(); }
        };
      });
    });
    setBar("Tell Claude if you want a graphic changed or added.", "Next: export →", function () {
      var edits = Object.keys(local.layouts || {}).map(function (id) { return { id: id, field: "layout", value: local.layouts[id] }; });
      savePicks(["theme", "punch", "sfx", "momentsOff", "look", "transition"]).then(function () { return edits.length ? api("/api/moments", { edits: edits }) : null; })
        .then(load).then(function () { local.layouts = {}; go("export"); });
    });
  }

  // ---------- 4 · Export: choose where it goes, then make it. Nothing is exported before this. -------------
  function prettyName() { return String(S.name || "my-video").replace(/[-_]+/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }
  /** The automatic quality check of the export (loudness, pauses, sound-effect levels…), in plain words. */
  function qaHTML() {
    var q = S.qa;
    if (!q) return "";
    var m = q.metrics || {};
    var facts = (m.lufs != null ? "Loudness " + m.lufs.toFixed(1) + " LUFS (target −14). " : "") + (m.sfx != null ? m.sfx + " sound effects. " : "");
    var warns = (q.warnings || []).map(function (w) { return "<li>" + esc(w.text) + "</li>"; }).join("");
    return '<div class="card" style="margin-top:14px"><b>Quality check</b> <small style="color:var(--muted)">' + (warns ? "worth a look" : "all good") + "</small>" +
      '<p class="sub" style="margin:6px 0">' + facts + "</p>" + (warns ? '<ul style="margin:6px 0 0 18px;padding:0">' + warns + "</ul>" : "") + "</div>";
  }
  function viewExport() {
    var k = pick("style") || "pop";
    var job = S.jobs.export;
    var running = job && job.state === "running";
    var done = S.delivered && S.files.final && !local.again && !running;
    var folders = (S.folders || []).slice();
    if (local.dest && !folders.some(function (x) { return x.path === local.dest; })) folders.push({ label: local.dest.split(/[\\/]/).pop() || local.dest, path: local.dest });
    var dest = local.dest || (folders[0] && folders[0].path) || "";
    var fname = local.fname !== undefined ? local.fname : prettyName();
    var summary = (feat().panels ? "Talking head + graphics · " : (EMVCaptions.STYLES[k] ? EMVCaptions.STYLES[k].label : "No") + " captions · " + (EMVGraphics.THEMES[pick("theme")] || EMVGraphics.THEMES.editorial).label + " graphics · ") +
      S.scene.W + "×" + S.scene.H + " · " + fmt(S.cut.duration);
    var post = S.post ? '<div class="card" style="margin-top:14px"><b>Post caption</b> <small style="color:var(--muted)">for Instagram / TikTok</small><textarea id="post" rows="7" readonly>' + esc(S.post) + '</textarea><button class="ghost" id="copypost">Copy caption</button></div>' : "";
    if (done) {
      $("view").innerHTML = '<h1>Your video is saved</h1><p class="sub">' + summary + '</p><div class="two"><div class="center"><video class="player" style="max-height:' + (window.innerHeight - 240) + 'px;width:auto;max-width:100%" controls src="' + src("final.mp4", "final") + '"></video></div>' +
        '<div><div class="card"><div class="big">Done</div><p class="sub">Saved to<br><b style="word-break:break-all">' + esc(S.delivered.path) + '</b></p><button class="ghost" id="reveal">Show in Finder</button></div>' + qaHTML() + post + "</div></div>";
      $("reveal").onclick = function () { api("/api/reveal", {}); };
      if ($("copypost")) $("copypost").onclick = function () { navigator.clipboard.writeText(S.post); this.textContent = "Copied"; };
      setBar("Want changes? Go back to any step.", "Export again", function () { local.again = true; viewExport(); });
      return;
    }
    $("view").innerHTML = '<h1>Export</h1><p class="sub">' + summary + "</p>" +
      '<div class="two"><div><div class="center"><div class="frame" id="f-main" style="border-radius:14px"></div></div>' + transportHTML() + "</div>" +
      '<div><div class="card"><div class="big">Save your video</div><p class="sub">Choose where it goes. Nothing is saved until you press Export.</p>' +
      '<div class="seg dest" id="dest">' + folders.map(function (x) { return '<button data-d="' + esc(x.path) + '" class="' + (x.path === dest ? "on" : "") + '">' + esc(x.label) + "</button>"; }).join("") + '<button id="other">Choose folder…</button></div>' +
      '<p class="sub" id="destpath" style="margin:8px 0 14px;word-break:break-all">' + esc(dest) + '</p>' +
      '<label class="fn">File name<span><input id="fname" value="' + esc(fname) + '"><em>.mp4</em></span></label>' +
      (job && job.state === "error" ? '<pre class="log">' + esc(job.log.slice(-1200)) + "</pre>" : "") + '<pre class="log" id="log"></pre></div>' + post + "</div></div>";
    var s = makeStage($("f-main"), { style: k, accent: pick("accent"), theme: pick("theme"), moments: moments(), punch: pick("punch") !== false, sfx: pick("sfx") !== false, maxH: window.innerHeight - 260 });
    clock = Clock([s], wireTransport());
    if ($("copypost")) $("copypost").onclick = function () { navigator.clipboard.writeText(S.post); this.textContent = "Copied"; };
    all("[data-d]").forEach(function (b) {
      b.onclick = function () { local.dest = b.dataset.d; all("[data-d]").forEach(function (x) { x.classList.toggle("on", x === b); }); $("destpath").textContent = local.dest; };
    });
    $("other").onclick = function () {
      var btn = this; btn.textContent = "Waiting for the window…";
      api("/api/folder", {}).then(function (r) { if (r.path) { local.dest = r.path; local.fname = $("fname").value; } viewExport(); });
    };
    $("fname").oninput = function () { local.fname = this.value; };
    if (running) return watchExport();
    setBar(job && job.state === "error" ? "Export failed. Details on the right." : "Takes a few minutes. You can keep using your computer.", "Export", function () {
      if (!dest) { $("destpath").textContent = "Choose a folder first."; return; }
      local.again = false;
      api("/api/export", { dir: local.dest || dest, name: $("fname").value || prettyName() }).then(function (r) { if (r.error) { $("destpath").textContent = r.error; return; } return load().then(function () { go("export"); }); });
    });
  }
  function watchExport() {
    setBar('<span>Making your video…</span><div class="progress" style="width:240px;display:inline-block;vertical-align:middle;margin:0 0 0 12px"><i></i></div>', "Working…", null, true);
    poller = setInterval(function () {
      load().then(function () {
        var j = S.jobs.export;
        if ($("log") && j) $("log").textContent = j.log.split(/\r|\n/).filter(Boolean).slice(-4).join("\n");
        if (!j || j.state !== "running") go("export");
      });
    }, 1500);
  }

  load().then(function () {
    $("name").textContent = "· " + S.name;
    if (!S.cut) { $("view").innerHTML = '<h1>Not ready yet</h1><p class="sub">Claude is still preparing this video.</p>'; return; }
    EMVCaptions.loadFonts().then(function () { go("choose"); });
  });
})();
