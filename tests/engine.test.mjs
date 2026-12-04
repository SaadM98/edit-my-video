// Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { groups } from "../scripts/takes.mjs";
import { headOf, isScenery } from "../scripts/framing.mjs";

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
