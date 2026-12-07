/* edit-my-video panels: the frame around each "Talking head + graphics" scene.
 * There are no built-in graphics. Every panel is a scene written for this video from a motion-library
 * entry (see GUIDE.md): { type:"panel", from:"<library id>", file:"panels/name.html", title, at, until }.
 * Pure string work (no DOM), shared by the picker page, the render and the tests.
 */
(function (global) {
  "use strict";

  var TONES = ["light", "dark", "accent"];
  var TAGS = {};
  ("div span p b i em strong small br img svg g path circle rect line polyline polygon ellipse text tspan " +
    "defs lineargradient radialgradient stop clippath mask style").split(" ").forEach(function (t) { TAGS[t] = 1; });
  var DROPPED = { srcset: 1, poster: 1, action: 1, formaction: 1, srcdoc: 1, data: 1, background: 1, ping: 1 };
  var LOCAL_FILE = /^(photos\/|icons\/)[\w .-]+$/;
  var TAG = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?|\s|\/)*)>/g;
  var ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

  /**
   * No loading from the internet, no imports, nothing that could close the tag it sits in. Backslashes and "&" go first
   * (escapes and entities would spell a blocked word another way), then removals repeat until nothing new appears.
   */
  function safeCSS(css) {
    var out = String(css).replace(/[\\<&]/g, ""), before;
    do {
      before = out;
      out = out.replace(/@import[^;]*;?/gi, "").replace(/url\(\s*(?!["']?#)[^)]*\)?/gi, "none").replace(/(image-set|expression)\s*\(/gi, "none(");
    } while (out !== before);
    return out;
  }

  function safeAttrs(raw) {
    var out = "", m;
    ATTR.lastIndex = 0;
    while ((m = ATTR.exec(raw))) {
      var name = m[1], low = name.toLowerCase(), value = m[2] != null ? m[2] : m[3] != null ? m[3] : m[4];
      if (!/^[a-zA-Z_][\w:.-]*$/.test(name) || low.indexOf("on") === 0 || DROPPED[low]) continue;
      if (value == null) { out += " " + name; continue; }
      if (/^(src|href|xlink:href)$/.test(low) && !(value.charAt(0) === "#" || LOCAL_FILE.test(value))) continue;
      // An entity can spell "url(" in any attribute the browser reads as CSS, so only descriptive text keeps "&".
      if (low !== "alt" && low !== "title") value = value.replace(/&/g, "");
      if (low === "style" || /url\(/i.test(value)) value = safeCSS(value);
      out += " " + name + '="' + value.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + '"';
    }
    return out;
  }

  /**
   * Rebuild the markup from an allow-list, in one pass over the tags. Whatever sits inside a quoted attribute stays inside
   * it, and a stray "<" becomes visible text. Nothing is cut out and pasted back in later.
   */
  function sanitize(src) {
    var s = String(src || "").replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|iframe|object|template)\b[\s\S]*?(<\/\1\s*>|$)/gi, "");
    var out = "", last = 0, m;
    var text = function (t) { return t.replace(/</g, "&lt;"); };
    var close = /<\/style\s*>/gi;
    TAG.lastIndex = 0;
    while ((m = TAG.exec(s))) {
      out += text(s.slice(last, m.index));
      last = TAG.lastIndex;
      var tag = m[2].toLowerCase();
      if (tag === "style") {
        if (m[1]) continue;
        close.lastIndex = last;
        var end = close.exec(s);
        out += "<style>" + safeCSS(s.slice(last, end ? end.index : s.length)) + "</style>";
        TAG.lastIndex = last = end ? close.lastIndex : s.length;
        if (last >= s.length) break;
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(TAGS, tag)) continue;
      out += m[1] ? "</" + tag + ">" : "<" + m[2] + safeAttrs(m[3]) + (/\/\s*$/.test(m[3]) ? "/" : "") + ">";
    }
    return out + text(s.slice(last));
  }

  /** The inside of one panel, with the project's photos and the bundled icons pointed at the right place. */
  function html(m, o) {
    return String(m.html || "").replace(/(src|href)="(photos|icons)\/([^"]*)"/g, function (_, attr, dir, file) {
      return attr + '="' + (dir === "icons" ? o.iconBase : o.photoBase + "photos/") + file + '"';
    });
  }

  /** Tone: what the panel says, else light and dark take turns with an accent one every fourth. */
  function toneOf(m, i) {
    if (TONES.indexOf(m.tone) >= 0) return m.tone;
    return i % 4 === 3 ? "accent" : i % 2 ? "dark" : "light";
  }

  function css() {
    return [
      ".xp{position:absolute;left:0;top:0;width:100%;overflow:hidden;visibility:hidden;font-family:'Inter',sans-serif;--xp-accent:#3b6ffd;--xp-marker:#ffe14d;background:var(--bg);color:var(--ink)}",
      ".xp.light{--bg:#eef0f4;--card:#fff;--ink:#14161a;--soft:#6a6f7a;--line:#e7e9ee}",
      ".xp.dark{--bg:#0e1013;--card:#191c22;--ink:#f5f6f8;--soft:#9aa0ac;--line:#2a2e37}",
      ".xp.accent{--bg:var(--xp-accent);--card:#fff;--ink:#fff;--soft:rgba(255,255,255,.82);--line:rgba(255,255,255,.3)}",
      // The scene fills the panel; text belongs between the app's top bar and the caption band.
      ".xp-in{position:absolute;inset:0}",
      ".xp-in>*{box-sizing:border-box}",
      "[data-mark]{background-image:linear-gradient(var(--xp-marker),var(--xp-marker));background-repeat:no-repeat;background-size:0% 100%}",
      ".xp-loop{position:absolute;left:-7%;top:-14%;overflow:visible;pointer-events:none;z-index:2}",
      ".xp-loop path{fill:none;stroke:#e5484d;stroke-width:9;stroke-linecap:round}",
      ".xp-line{position:absolute;left:0;right:0;top:52%;height:9px;border-radius:5px;background:#e5484d;transform:scaleX(0);transform-origin:0 50%;pointer-events:none}",
      ".xp-cap{position:absolute;left:60px;right:60px;text-align:center;visibility:hidden}",
      ".xp-cap p{display:inline-block;margin:0;padding:14px 30px;border-radius:20px;background:rgba(12,13,16,.92);color:#fff;font:800 56px/1.15 'Inter';letter-spacing:-.02em;box-shadow:0 10px 30px rgba(0,0,0,.3);max-width:100%}",
    ].join("\n");
  }

  global.EMVPanels = { html: html, css: css, sanitize: sanitize, toneOf: toneOf };
})(typeof window !== "undefined" ? window : globalThis);
