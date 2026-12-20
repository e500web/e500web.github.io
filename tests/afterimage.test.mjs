// 実機に近い残像（docs/js/afterimage.js）を Node で確かめる：式どおりに濃さが変わるか、フレームの長さで変わらないか。
import { Afterimage } from "../docs/js/afterimage.js";
import { Height, Width } from "../docs/js/core.js";

let failed = 0;
/**
 * 確かめたことを出す。
 * @param {string} name 何を確かめたか。
 * @param {boolean} ok 正しいか。
 * @param {unknown} [detail] 一緒に出す値。
 */
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, detail);
}
const Glasses = {
  256: { a: 12.1, q: 0.774, b: 13.08, s: 1.192 },
  384: { a: 32.49, q: 1.253, b: 6.0, s: 0.251 },
};
/** 1 つのドット（share の割合で点く）だけの本体のまね。 */
const fakeCore = romKB => ({
  romKB,
  share: 0,
  scan(out) {
    return out.fill(0).fill(this.share, 0, 1);
  },
  pixels: out => out.fill(0),
  duty(out) {
    return this.scan(out);
  },
});
/** 残像を使う設定にし、いまの絵（すべて消えている）から始めたもの。 */
function started(core) {
  const afterimage = new Afterimage();
  afterimage.real = true;
  afterimage.step(core, 0);
  return afterimage;
}

for (const romKB of [256, 384]) {
  const glass = Glasses[romKB],
    core = fakeCore(romKB),
    afterimage = started(core);
  // 点けて 0.1 秒、消して 0.1 秒を、式を細かく刻んで解いたものと比べる
  let exact = 0,
    worst = 0;
  for (const [share, sign] of [
    [255, 1],
    [0, -1],
  ]) {
    core.share = share;
    for (let frame = 0; frame < 6; frame++) {
      afterimage.step(core, 1 / 60);
      for (let i = 0; i < 2000; i++) {
        const speed = sign > 0 ? glass.a * (1 - exact) ** glass.q : -glass.b * exact ** glass.s;
        exact = Math.min(1, Math.max(0, exact + speed / 120000));
      }
      worst = Math.max(worst, Math.abs(exact - afterimage.dark[0]));
    }
  }
  check(`${romKB}KB: follows the formula`, worst < 0.003, worst.toFixed(5));

  // 60 コマ/秒でも 20 コマ/秒でも同じ濃さになる
  const at = fps => {
    const one = started(core);
    core.share = 255;
    for (let i = 0; i < fps / 10; i++) one.step(core, 1 / fps);
    core.share = 0;
    for (let i = 0; i < fps / 10; i++) one.step(core, 1 / fps);
    return one.dark[0];
  };
  check(`${romKB}KB: same at any frame rate`, Math.abs(at(60) - at(20)) < 1e-6, at(60).toFixed(4));

  // 点けたままなら全点灯、消したままなら消える
  core.share = 255;
  for (let i = 0; i < 180; i++) afterimage.step(core, 1 / 60);
  check(`${romKB}KB: ends full on`, afterimage.dark[0] === 1 && afterimage.shade[0] === 255, afterimage.shade[0]);
  check(
    `${romKB}KB: crosstalk only in the other half's column`,
    afterimage.shade[Width - 1] > 0 && afterimage.shade[1] === 0 && afterimage.shade[Width] === 0,
    afterimage.shade[Width - 1].toFixed(2),
  );
  core.share = 0;
  for (let i = 0; i < 180; i++) afterimage.step(core, 1 / 60);
  check(
    `${romKB}KB: ends off`,
    afterimage.shade.every(value => value === 0),
  );

  // 点滅は、全点灯と消灯の間の濃さに落ち着く
  core.share = 128;
  for (let i = 0; i < 180; i++) afterimage.step(core, 1 / 60);
  check(`${romKB}KB: blinking is grey`, afterimage.dark[0] > 0.2 && afterimage.dark[0] < 0.9, afterimage.dark[0]);
}

// 残像を使わないとき：0.1 秒で変わり終わる
const core = fakeCore(256),
  plain = new Afterimage();
core.share = 255;
for (let i = 0; i < 7; i++) plain.step(core, 1 / 60);
check("off: done in 0.12 s", plain.shade[0] === 255 && plain.shade.length === Width * Height);

console.log(failed ? `${failed} failed` : "afterimage ok");
process.exit(failed ? 1 : 0);
