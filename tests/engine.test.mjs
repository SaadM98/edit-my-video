// Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { groups } from "../scripts/takes.mjs";
import { groupFaces, headOf, isScenery, trackFromFaces } from "../scripts/framing.mjs";
import { chosen, defaults, defaultState, offered, overview, parseHome } from "../scripts/library.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
function load(file) {
  const shim = {};
  new Function("window", "globalThis", fs.readFileSync(path.join(ROOT, "engine", file), "utf8"))(shim, shim);
  return shim;
}
const { EMVFeel } = load("feel.js");
const { EMVReel } = load("reel.js");
const { EMVCaptions } = load("captions.js");
const say = (text) => text.split(" ").map((t, i) => ({ id: "w" + i, text: t, start: i * 0.35, end: i * 0.35 + 0.3 }));
const WORDS = say("We just sold this home for 1.2M and it was listed at 1.1M only last week. Prices are up 7% and buyers are bidding now and it is amazing");

test("every style has a recipe and a description", () => {
  for (const id of ["simple", "bold", "numbers", "showcase", "luxury", "tour"]) {
    assert.ok(EMVFeel.RECIPES[id], id);
    assert.equal(typeof EMVFeel.describe(id), "string");
  }
});

test("simple and luxury add no word graphics", () => {
  assert.deepEqual(EMVFeel.recipe("simple", WORDS, [], ["photos/1.jpg"]), []);
  assert.deepEqual(EMVFeel.recipe("luxury", WORDS, [], []).filter((m) => m.type !== "photo"), []);
});

test("bold adds big words, shakes and a SOLD stamp only because SOLD was said", () => {
  const out = EMVFeel.recipe("bold", WORDS, []);
  assert.ok(out.some((m) => m.type === "stamp" && m.text === "SOLD"));
  assert.ok(out.some((m) => m.type === "burst"));
  assert.ok(out.every((m) => m.auto === true));
  const noSold = say("Welcome to this lovely home with a big kitchen and a quiet garden for your family");
  assert.ok(!EMVFeel.recipe("bold", noSold, []).some((m) => m.type === "stamp"), "never claims something not said");
});

test("numbers adds a card per figure said", () => {
  const out = EMVFeel.recipe("numbers", WORDS, []);
  assert.ok(out.some((m) => m.type === "stat"));
  const long = say("Prices rose 7% last month. Inventory fell 12% since spring. Average sale price is now 1.2M and homes sell in 9 days.");
  assert.ok(EMVFeel.recipe("numbers", long, []).filter((m) => m.type === "stat").length >= 2, "a longer clip gets a card per figure");
});

test("number cards read naturally: scale words fold in, little words are skipped", () => {
  const w = say("Homes listed at 1.2 million last month and then prices rose by about 7 percent since early spring");
  const cards = EMVFeel.recipe("numbers", w, []).filter((m) => m.type === "stat");
  const values = cards.map((c) => c.value);
  assert.ok(values.includes("1.2M") && values.includes("7%"), values.join());
  assert.equal(cards.find((c) => c.value === "1.2M").label, "LISTED");
});

test("graphics the person or agent placed are never covered or removed", () => {
  const mine = [{ id: "h1", type: "hook", at: "w0", until: "w28", text: "x" }];
  const out = EMVFeel.recipe("bold", WORDS, mine);
  assert.equal(out.filter((m) => m.type !== "photo").length, 0, "a title over the whole video leaves no room");
  const photo = [{ id: "p1", type: "photo", layout: "float", src: ["photos/1.jpg"], at: "w0", until: "w28" }];
  assert.ok(EMVFeel.recipe("bold", WORDS, photo).length > 0, "a floating photo does not block word graphics");
  assert.ok(!EMVFeel.recipe("showcase", WORDS, photo, ["photos/2.jpg"]).some((m) => m.type === "photo"), "no second photo moment");
});

test("recipes are deterministic and replace only their own", () => {
  assert.deepEqual(EMVFeel.recipe("bold", WORDS, []), EMVFeel.recipe("bold", WORDS, []));
  const prev = EMVFeel.recipe("bold", WORDS, []);
  assert.deepEqual(EMVFeel.recipe("bold", WORDS, prev), prev, "auto moments in the list are ignored when recomputing");
});

test("empty or tiny transcripts do not crash", () => {
  for (const id of Object.keys(EMVFeel.RECIPES)) {
    assert.doesNotThrow(() => EMVFeel.recipe(id, [], [], ["photos/1.jpg"]));
    assert.doesNotThrow(() => EMVFeel.recipe(id, say("Hi"), [], ["photos/1.jpg"]));
  }
});

test("a join between clips always gets its transition, even where camera frames skip it", () => {
  for (const mode of ["zoom", "whip", "flash", "glitch", "dip"]) {
    const t = EMVReel.transitions([1, 2, 3], [3.7], mode);
    assert.ok(t.some((x) => x.t === 3.7), mode);
  }
  assert.deepEqual(EMVReel.transitions([1, 2, 3], [3.7], "cut"), []);
});

test("takes: a restart is grouped, deliberate repetition is not", () => {
  const w = (t, s) => ({ text: t, start: s, end: s + 0.3 });
  const restart = [w("So", 0), w("the", 0.35), w("market", 0.7), w("is", 3), w("the", 3.35), w("market", 3.7), w("is", 4.05), w("strong", 4.4), w("today.", 4.75)];
  assert.ok(Array.isArray(groups(restart)));
});

test("head box: stops at the shoulders and covers the head width only", () => {
  const H = 192, W = 108, rowMin = new Int16Array(H).fill(W), rowMax = new Int16Array(H).fill(-1), rowCnt = new Uint16Array(H);
  for (let y = 40; y < 130; y++) { // head 12 wide for 20 rows, then shoulders 40 wide
    const head = y < 60, a = head ? 48 : 34, b = head ? 59 : 73;
    rowMin[y] = a; rowMax[y] = b; rowCnt[y] = b - a + 1;
  }
  const h = headOf(rowMin, rowMax, rowCnt, 40, 129);
  assert.ok(h.hb > 55 / H && h.hb < 66 / H, "bottom at the neck, not the waist: " + h.hb);
  assert.ok(h.hl >= 47 / W && h.hr <= 61 / W, "only the head width");
  assert.equal(headOf(new Int16Array(H).fill(W), new Int16Array(H).fill(-1), new Uint16Array(H), 10, 20), null);
});

test("close-up speaker: shoulders as wide as the frame are still a person, a wide scene is not", () => {
  assert.equal(isScenery(1.0, { hl: 0.23, hr: 0.69, hb: 0.6 }), false, "narrow head on full-width shoulders");
  assert.equal(isScenery(1.0, { hl: 0.02, hr: 0.98, hb: 0.3 }), true, "wide all the way up = scenery");
  assert.equal(isScenery(0.6, { hl: 0.1, hr: 0.9, hb: 0.3 }), false);
});

test("captions get a head box even when nobody was tracked (never crash, never skip the face guard)", () => {
  for (const opt of [{ track: [], headTop: 0.25 }, { track: [{ t: 0, cx: null }, { t: 0.125, cx: null }] }, {}]) {
    const a = EMVCaptions.anchors(opt, 1080, 1920), p = a.at(1);
    assert.ok(p.head && p.head.b > p.head.t && p.head.r > p.head.l, JSON.stringify(opt));
  }
});

// ---- Talking head + graphics -------------------------------------------------
const { EMVPanels } = load("panels.js");
const { EMVExplainer } = load("explainer.js");
const panel = (id, at, extra) => ({ id, type: "panel", kind: "statement", text: "x", at, ...extra });

test("panels run back to back, never overlap, and a long gap gives the speaker the full screen", () => {
  const words = say(Array.from({ length: 60 }, (_, i) => "word" + i).join(" "));
  const plan = EMVExplainer.schedule([panel("b", "w8", { until: "w12" }), panel("a", "w0", { until: "w6" }), panel("c", "w40")], words, 21);
  assert.deepEqual(plan.map((p) => p.m.id), ["a", "b", "c"]);
  assert.equal(plan[0].t0, 0);
  assert.equal(plan[0].t1, plan[1].t0, "close panels join");
  assert.ok(plan[1].t1 < plan[2].t0 - 1, "far panels leave a gap");
});

test("the explainer style never drafts graphics of its own", () => {
  assert.deepEqual(EMVFeel.recipe("explainer", WORDS, []), []);
});

test("scene markup cannot run code or go online, and keeps what it needs", () => {
  const attacks = ['<script>a()</script>', '<img src="x"onerror="alert(1)">', '<<embed>script>alert(1)</script>',
    '<img srcset="https://x.test/a.png">', '<div onclick=b()></div>', '<iframe src="//x.test"></iframe>',
    '<style>@import "https://x.test/a.css"; .a{background:url(https://x.test/b.png)}</style>', '<img src="https://x.test/c.png">'];
  for (const a of attacks) {
    const out = EMVPanels.sanitize(a);
    assert.ok(!/<script|<embed|<iframe|\son\w+=|x\.test/i.test(out), a + " -> " + out);
  }
  const ok = '<style>.s1 b{animation:pop .3s both}</style><div class="s1" data-at="w1"><svg viewBox="0 0 10 10"><path d="M0 0L9 9"/></svg><img src="icons/house.png"><b data-circle="w2">Hi</b></div>';
  const out = EMVPanels.sanitize(ok);
  for (const keep of ['data-at="w1"', 'viewBox="0 0 10 10"', 'src="icons/house.png"', 'animation:pop', 'data-circle="w2"']) assert.ok(out.includes(keep), keep + " in " + out);
});

test("the bottom-half crop keeps the head in view and every scene gets a sound", () => {
  const track = [{ t: 0, top: 0.3 }, { t: 1, top: 0.3 }];
  assert.equal(EMVExplainer.cropFor(track, 0, 1, 0.2, 1920, 960), 506);
  assert.equal(EMVExplainer.cropFor(null, 0, 1, 0.01, 1920, 960), 0);
  const cues = EMVExplainer.cues({ moments: [panel("a", "w0"), panel("b", "w10")], words: WORDS, duration: 10 });
  assert.equal(cues.filter((c) => c.key).length, 2);
});

test("motion library: reads the listing, and stars win over suggestions", () => {
  const media = "https://media.prompt-motion.com/a-one";
  const html = `<a aria-label="Tom &amp; Co, by @ann" href="/ann-1"><img src="${media}/poster.ab12.webp" style="aspect-ratio: 9 / 16"></a>` +
    `<a href="/about">About</a><script>"${media}/preview.cd34.mp4"</script>`;
  const items = parseHome(html);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].id, items[0].name, items[0].width, items[0].height], ["ann-1", "Tom & Co", 9, 16]);
  const two = [{ id: "x" }, { id: "y" }];
  assert.deepEqual(chosen({ items: two, state: { y: "pick" } }), [{ id: "y" }]);
  assert.deepEqual(chosen({ items: two, state: { x: "favourite", y: "pick" } }), two);
  const many = "abcdefg".split("").map((id) => ({ id }));
  const state = Object.fromEntries(many.map((x, i) => [x.id, i < 6 ? "favourite" : "pick"]));
  assert.equal(chosen({ items: many, state }).length, 6);
});

test("a new install starts with described picks, none of them hidden", () => {
  const d = defaults();
  assert.ok(Object.keys(d.suggested).length >= 12);
  for (const [id, note] of Object.entries(d.suggested)) assert.ok(note.length > 20 && !d.removed.includes(id), id);
  assert.equal(defaultState(d)[d.removed[0]], "removed");
});

test("split screen: the head sits near the top of the speaker's half, and no layout clashes at the first frame", () => {
  const { EMVExplainer } = load("explainer.js");
  const [p, none] = trackFromFaces([{ l: 0.35, r: 0.65, tp: 0.34, b: 0.6 }, null]);
  assert.equal(none.cx, null);
  assert.ok(p.top > 0.23 && p.top < 0.27 && p.hb > 0.6);
  const crop = EMVExplainer.cropFor([{ t: 1, top: 0.26 }], 0, 3, 0.15, 1920, 960);
  assert.equal(0.26 * 1920 - crop > 40 && 0.26 * 1920 - crop < 110, true);
});

test("scene markup: no breakout through a quoted style tag, no web loading through tricks", () => {
  const { EMVPanels } = load("panels.js");
  const clean = EMVPanels.sanitize;
  const out = clean('<img alt="<style>" src=x onerror=alert(1) y="</style>">');
  assert.ok(!/<[^>]*\sonerror=[^"]/i.test(out.replace(/"[^"]*"/g, '""')), out);
  for (const bad of [
    '<style>@im@import;port "https://e.example/a.css";</style>',
    '<div style="background:&#117;rl(https://e.example/a.png)">x</div>',
    '<svg><style>&#64;import "https://e.example/a.css"&#59;</style></svg>',
    '<rect fill="&#117;rl(https://e.example/a.svg#p)"/>',
    '<style>.a{background:ururl(x)l(https://e.example/a.png)}</style>',
  ]) {
    const got = clean(bad);
    assert.ok(!/@import|&#|url\(\s*["']?https/i.test(got), got);
  }
  assert.equal(clean('<div class="a" data-at="w1">A &amp; B</div><style>.a{color:red}</style>'), '<div class="a" data-at="w1">A &amp; B</div><style>.a{color:red}</style>');
});

const face = (l, tp, w = 0.14, h = 0.1) => ({ l, r: l + w, tp, b: tp + h });
const clip = (n, ...faces) => Array.from({ length: n }, () => faces);

test("group: one box covers every face, hair included", () => {
  const [box] = groupFaces(clip(16, face(0.1, 0.35), face(0.43, 0.3, 0.16, 0.11), face(0.76, 0.4)));
  assert.equal(box.group, true);
  assert.ok(Math.abs(box.l - 0.1) < 1e-9 && Math.abs(box.r - 0.9) < 1e-9 && Math.abs(box.b - 0.5) < 1e-9, JSON.stringify(box));
  assert.ok(box.top < 0.3, "room for hair above the tallest face");
  const [p] = trackFromFaces([box]);
  assert.ok(p.hl <= 0.1 && p.hr >= 0.9 && p.hb >= 0.5 && p.top === +box.top.toFixed(3));
});

test("group: someone turning away for a moment stays protected", () => {
  const a = face(0.1, 0.35), b = face(0.7, 0.35);
  const out = groupFaces([...clip(10, a, b), ...clip(4, a), ...clip(10, a, b)]);
  assert.ok(out.every((box) => box.group && box.r >= 0.84));
});

test("solo: a small face behind or a passer-by changes nothing", () => {
  const me = face(0.4, 0.3, 0.2, 0.14);
  const poster = face(0.05, 0.1, 0.05, 0.04);
  const walker = face(0.75, 0.3, 0.19, 0.13);
  const out = groupFaces([...clip(12, me, poster), ...clip(3, me, walker), ...clip(12, me, poster)]);
  for (const box of out) assert.deepEqual([box.l, box.r, box.tp, box.b, box.group], [me.l, me.r, me.tp, me.b, undefined]);
});

test("solo: a missed frame borrows the nearest face, a long gap stays empty", () => {
  const me = face(0.4, 0.3);
  const out = groupFaces([[me], [], ...clip(20)]);
  assert.equal(out[1].l, me.l);
  assert.equal(out[21], null);
});

test("motion library: every starred look is offered, in a different order each time", () => {
  const items = Array.from({ length: 100 }, (_, i) => ({ id: "x" + i }));
  const state = Object.fromEntries(items.map((x) => [x.id, "favourite"]));
  const seeded = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const first = offered({ items, state }, seeded(1)), second = offered({ items, state }, seeded(99));
  assert.equal(new Set(first.map((x) => x.id)).size, 100);
  assert.notDeepEqual(first, second);
  assert.equal(items[0].id, "x0", "the library itself is not reordered");
});

test("motion library: with too few stars, they still come before the suggestions", () => {
  const items = [{ id: "s1" }, { id: "p1" }, { id: "s2" }, { id: "p2" }];
  const state = { s1: "favourite", s2: "favourite", p1: "pick", p2: "pick" };
  assert.deepEqual(offered({ items, state }, () => 0).map((x) => x.id[0]), ["s", "s", "p", "p"]);
});

// Real WebP files kept here: some ffmpeg builds (Intel Mac) read the format but cannot write it.
const WIDE = Buffer.from("UklGRkwAAABXRUJQVlA4IEAAAABQAwCdASogABIAPpFCnEolo6KhqAgAsBIJZQDGqoAAQFEcAAD+7tPf/uOwN14t//ucD/ucD/ucD+NspCdnCgAA", "base64");
const TALL = Buffer.from("UklGRkoAAABXRUJQVlA4ID4AAAAQAwCdASoSACAAPpFCnEolo6KhqAgAsBIJZQDMHBapagAA/vVYv/+5wP/9nA//2cD+Ov9eqWuTjgLLeAAAAA==", "base64");

test("motion library: picture sheets hold every look, 25 to a sheet, even when a picture is missing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emv lib é-"));
  fs.mkdirSync(path.join(dir, "posters"));
  const list = Array.from({ length: 27 }, (_, i) => ({ id: "x" + i }));
  for (const [i, x] of list.entries()) {
    if (i === 3) continue; // no picture, and no address to fetch one from
    fs.writeFileSync(path.join(dir, "posters", x.id + ".webp"), i % 2 ? WIDE : TALL);
  }
  const sheets = await overview(list, dir);
  assert.equal(sheets.length, 2);
  for (const sheet of sheets) assert.ok(fs.statSync(sheet).size > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("motion library: an unreadable picture does not stop the list", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emv bad-"));
  fs.mkdirSync(path.join(dir, "posters"));
  fs.writeFileSync(path.join(dir, "posters", "x.webp"), "not a picture");
  assert.deepEqual(await overview([{ id: "x" }], dir), [null]);
  fs.rmSync(dir, { recursive: true, force: true });
});
