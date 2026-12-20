// SPDX-License-Identifier: GPL-2.0-or-later
// 液晶のドットの濃さの、時間による変わり方。「実機に近い残像」を使うかどうかを選べる。
//
// 実機に近い残像は、Windows 版の LcdMotion.cs と同じ式と値。PC-E500 と PC-E650 の液晶を毎秒 120 コマで撮り、同じ試験
// プログラムで合わせた：ドットの濃さ D（さえぎる光の量。全点灯が 1）が、点けている間は a (1−D)^q、消している間は b D^s の
// 速さで変わる。
import { Height, Width } from "./core.js";
import { Glass, Ink } from "./layout.js";

/**
 * 液晶の性質。a・q：点く速さ、b・s：消える速さ（1/秒と指数）、x：クロストーク（同じ縦の線の、反対の半分で点いている
 * ドットのために濃く見える強さ）。
 */
const E500Glass = { a: 12.1, q: 0.774, b: 13.08, s: 1.192, x: 0.106 },
  E650Glass = { a: 32.49, q: 1.253, b: 6.0, s: 0.251, x: 0.287 }; // PC-E650・E500S・U6000

/** 残像を使わないときの時定数（秒）。描きかけの絵や、速い点滅がちらつかない程度に、少しだけなめらかにする。 */
const SmoothSeconds = 0.02;
/** これより濃さの差が小さければ、変わり終わったことにする（0〜1）。 */
const Settled = 0.5 / 255;

/**
 * dy/dt = −rate·y^power で seconds 秒たったあとの y。
 * @param {number} y 初めの値（0〜1）。
 * @param {number} rate 速さの係数（1/秒）。
 * @param {number} power 指数（1 以外）。
 * @param {number} seconds 時間（秒）。
 * @returns {number}
 */
function decay(y, rate, power, seconds) {
  if (y <= 0) return 0;
  const root = y ** (1 - power) - (1 - power) * rate * seconds;
  return root > 0 ? root ** (1 / (1 - power)) : 0;
}

/**
 * 見える濃さ（光の量、0〜1）を、描く濃さ（0〜255、ガラスとインクの色を混ぜる割合）にする表。
 * @returns {Float32Array}
 */
function makeShades() {
  const linear = channel => (channel <= 10.31475 ? channel / 3294.6 : ((channel / 255 + 0.055) / 1.055) ** 2.4),
    encode = light => (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055),
    brightness = color => 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
  const glass = brightness(Glass),
    ink = brightness(Ink);
  return Float32Array.from({ length: 1025 }, (_, i) => {
    const light = glass - (i / 1024) * (glass - ink);
    return (255 * (encode(glass) - encode(light))) / (encode(glass) - encode(ink));
  });
}
const Shades = makeShades();

/** 液晶のドットの濃さ。毎フレーム step() を呼び、戻り値を Screen.update() に渡す。 */
export class Afterimage {
  constructor() {
    /** ドットごとの、描く濃さ（0〜255）。 */
    this.shade = new Float32Array(Width * Height);
    /** ドットごとの濃さ D（0〜1）。実機に近い残像のときだけ使う。 */
    this.dark = new Float64Array(Width * Height);
    /** コアから読んだ、点灯の割合（0〜255）。 */
    this.driven = new Uint8Array(Width * Height);
    this.on = false;
  }
  /**
   * 実機に近い残像を使うか。
   * @returns {boolean}
   */
  get real() {
    return this.on;
  }
  set real(on) {
    if (on && !this.on) this.starting = true; // 使っていなかった間の分は数えず、いまの絵から始める
    this.on = on;
  }
  /**
   * 濃さを進める。
   * @param {import("./core.js").Core} core 本体。
   * @param {number} dt 前に呼んでからの時間（秒）。
   * @returns {Float32Array} ドットごとの濃さ（0〜255。毎回同じ配列）。
   */
  step(core, dt) {
    if (!this.on) this.smooth(core.duty(this.driven), dt);
    else {
      core.scan(this.driven);
      if (this.starting) {
        core.pixels(this.driven).forEach((lit, i) => (this.dark[i] = lit));
        this.starting = false;
        this.show(E500Glass);
      } else this.settle(this.driven, dt, core.romKB === 384 ? E650Glass : E500Glass);
    }
    return this.shade;
  }
  /**
   * 残像を使わないとき：点灯していた時間の割合に、少しだけなめらかに近づける。
   * @param {Uint8Array} duty 点灯していた時間の割合（Core.duty()）。
   * @param {number} dt 秒。
   */
  smooth(duty, dt) {
    const follow = 1 - Math.exp(-dt / SmoothSeconds),
      { shade } = this;
    for (let i = 0; i < duty.length; i++) {
      const value = shade[i] + (duty[i] - shade[i]) * follow;
      shade[i] = Math.abs(value - duty[i]) < 2 ? duty[i] : value;
    }
  }
  /**
   * 実機に近い残像：濃さ D を dt 秒進める。
   * @param {Uint8Array} scan 走査で行が選ばれたときに点いていた割合（Core.scan()）。
   * @param {number} dt 秒。
   * @param {typeof E500Glass} glass 液晶の性質。
   */
  settle(scan, dt, glass) {
    const { dark } = this,
      rise = (d, seconds) => 1 - decay(1 - d, glass.a, glass.q, seconds),
      fall = (d, seconds) => decay(d, glass.b, glass.s, seconds);
    for (let i = 0; i < scan.length; i++) {
      const share = scan[i] / 255;
      let d = dark[i];
      if (d === share && (share === 0 || share === 1)) continue; // ほとんどのドットは、変わり終わっている
      if (share === 0) d = fall(d, dt);
      else if (share === 1) d = rise(d, dt);
      else {
        // 点滅している：点いていた割合の時間だけ点け、残りの半分ずつを、その前とあとで消す
        const off = (dt * (1 - share)) / 2;
        d = fall(rise(fall(d, off), dt * share), off);
      }
      if (share === 0 && d < Settled) d = 0;
      else if (share === 1 && d > 1 - Settled) d = 1;
      dark[i] = d;
    }
    this.show(glass);
  }
  /**
   * 濃さ D を、クロストークを足して描く濃さ（shade）にする。液晶の縦の線は、左半分の x 列と右半分の 239−x 列で共通。
   * @param {typeof E500Glass} glass 液晶の性質。
   */
  show(glass) {
    const { dark, shade } = this;
    for (let x = 0; x < Width; x++) {
      let other = 0;
      for (let i = Width - 1 - x; i < dark.length; i += Width) other += dark[i];
      const added = (glass.x * other) / Height;
      for (let i = x; i < dark.length; i += Width)
        shade[i] = Shades[Math.round((dark[i] + added * (1 - dark[i])) * (Shades.length - 1))];
    }
  }
}
