// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の変数。
//
// 1 文字の単精度の変数 A〜Z は、実機と同じく RAM（変数の区画の決まった所）に置く。ほかの変数と配列は JavaScript の
// 側に持ち、実機なら使う大きさだけを、変数の区画の使っている大きさに足しておく（FRE と Out of memory のため）。
import { FixedVars } from "./blocks.js";
import { BasicError, Fault } from "./errors.js";
import { Im } from "./cpu.js";
import { fromBytes, round, toBytes, toDouble, toSingle, zero } from "./num.js";

/** 型。 */
export const Type = { Single: 0, Double: 1, String: 2 };
const FixedSize = 12,
  FixedValue = 5;
const ValueSize = [7, 12, 4];
/** 文字列をつないだときの長さの上限（255 文字にはできない）。 */
export const MostText = 254;

/**
 * 変数の 1 つの場所（代入と、FOR の変数に使う）。
 * @typedef {{key: string, type: number, index: number}} Place index は配列の要素の番号（配列でなければ -1）。
 */

/** 変数。 */
export class Variables {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
    this.reset();
  }
  /** 変数と、DEFDBL の指定をすべて消す（A〜Z の値は残す）。 */
  reset() {
    /** 名前（印付き）→ 値。 */
    this.values = new Map();
    /** 配列の名前（印付き）→ {type, dims, size, data}。size は、文字列の中身のほかに使う大きさ。 */
    this.arrays = new Map();
    /** 名前の初めの文字ごとの、印のない名前の型（DEFDBL）。 */
    this.types = Array(26).fill(Type.Single);
    /** A〜Z のほかが使う大きさ。 */
    this.used = 0;
  }
  /** CLEAR、NEW：A〜Z も 0 にする。 */
  clear() {
    this.reset();
    for (let i = 0; i < 26; i++) this.m.store(this.fixedAt(i), Array(7).fill(0));
    this.charge(0);
  }
  /** 保存する状態。 */
  state() {
    const plain = v => (typeof v === "string" ? v : toBytes(v));
    return {
      types: this.types,
      used: this.used,
      values: [...this.values].map(([k, v]) => [k, plain(v)]),
      arrays: [...this.arrays].map(([k, { type, dims, size, data }]) => [
        k,
        { type, dims, size, count: data.length, data: data.flatMap((v, i) => [[i, plain(v)]]) },
      ]),
    };
  }
  /** 保存した状態に戻す。 */
  restore({ types, used, values, arrays }) {
    const value = v => (typeof v === "string" ? v : fromBytes(i => v[i]));
    this.types = types;
    this.used = used;
    this.values = new Map(values.map(([k, v]) => [k, value(v)]));
    this.arrays = new Map(
      arrays.map(([k, { type, dims, size, count, data }]) => {
        const items = new Array(count);
        for (const [i, v] of data) items[i] = value(v);
        return [k, { type, dims, size, data: items }];
      }),
    );
  }
  /** A〜Z の値の番地。 @param {number} i 0〜25。 */
  fixedAt(i) {
    return this.m.i24(Im.Data) + FixedVars + i * FixedSize + FixedValue;
  }
  /**
   * 使う大きさを変える。
   * @param {number} bytes 増える大きさ。
   * @throws {BasicError} 空きがないとき。
   */
  charge(bytes) {
    if (bytes > 0 && bytes > this.m.blocks.free()) throw new BasicError(Fault.OutOfMemory);
    this.used += bytes;
    this.m.blocks.setVariableSize(this.used);
  }

  // ---- 読み書き --------------------------------------------------------------------------------
  /** まだ代入していない値。 */
  empty(type) {
    return type === Type.String ? "" : zero(type === Type.Double);
  }
  /**
   * 値を読む（ない変数は 0 か空の文字列。作りはしない）。
   * @param {Place} place
   * @returns {import("./num.js").Num | string}
   */
  get({ key, type, index }) {
    if (index >= 0) return this.arrays.get(key).data[index] ?? this.empty(type);
    if (key.length === 1) {
      const at = this.fixedAt(key.charCodeAt(0) - 0x41);
      return fromBytes(i => this.m.r8(at + i));
    }
    return this.values.get(key) ?? this.empty(type);
  }
  /**
   * 代入する。
   * @param {Place} place
   * @param {import("./num.js").Num | string} value
   * @throws {BasicError}
   */
  set({ key, type, index }, value) {
    if ((typeof value === "string") !== (type === Type.String)) throw new BasicError(Fault.Type);
    if (type !== Type.String) value = type === Type.Single ? toSingle(value) : round(toDouble(toStored(value)));
    if (index >= 0) {
      const { data } = this.arrays.get(key);
      if (type === Type.String) this.charge(value.length - (data[index]?.length ?? 0));
      data[index] = value;
    } else if (key.length === 1) this.m.store(this.fixedAt(key.charCodeAt(0) - 0x41), toBytes(value));
    else {
      const old = this.values.get(key);
      let more = type === Type.String ? value.length - (old?.length ?? 0) : 0;
      if (old === undefined) more += this.recordSize(key) + ValueSize[type];
      if (more) this.charge(more);
      this.values.set(key, value);
    }
  }
  /** 変数の記録の、値のほかの大きさ（名前の長さ、記録の長さ 3 バイト、名前）。 */
  recordSize(key) {
    return 4 + key.replace(/[$#!]$/, "").length;
  }

  // ---- 配列 ------------------------------------------------------------------------------------
  /**
   * 配列を作る。
   * @param {string} key 印付きの名前。
   * @param {number} type
   * @param {number[]} dims 次元ごとの最大の添字。
   */
  dim(key, type, dims) {
    if (this.arrays.has(key)) throw new BasicError(Fault.Duplicate);
    if (dims.some(d => d === 65535)) throw new BasicError(Fault.IllegalCall);
    const count = dims.reduce((n, d) => n * (d + 1), 1);
    const values = type === Type.String ? count * 3 + 3 : count * ValueSize[type],
      size = this.recordSize(key) + 1 + dims.length * 2 + values;
    if (size >= 1 << 24) throw new BasicError(Fault.Subscript);
    this.charge(size);
    this.arrays.set(key, { type, dims, size, data: new Array(count) });
  }
  /** 配列の要素の場所。 @param {string} key @param {number[]} indices @returns {Place} */
  element(key, indices) {
    const array = this.arrays.get(key);
    if (!array) throw new BasicError(Fault.NoDim);
    if (indices.length !== array.dims.length) throw new BasicError(Fault.Subscript);
    let index = 0;
    indices.forEach((n, i) => {
      if (n > array.dims[i]) throw new BasicError(Fault.Subscript);
      index = index * (array.dims[i] + 1) + n;
    });
    return { key, type: array.type, index };
  }
  /** 配列を消す（なければ何もしない）。 @param {string} key */
  erase(key) {
    const array = this.arrays.get(key);
    if (!array) return;
    const text = array.type === Type.String ? array.data.reduce((n, s) => n + s.length, 0) : 0;
    this.arrays.delete(key);
    this.charge(-array.size - text);
  }
}

/** 倍精度の変数に単精度の値を入れるときは、先に 10 桁へ丸める。 */
const toStored = value => (value.double ? value : round(value));
