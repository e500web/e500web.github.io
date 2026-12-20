// SPDX-License-Identifier: GPL-2.0-or-later
// Web 版だけが使う追加の公開 API。コアのファイル（machine.cpp など）は Windows 版のコピーのまま変えず、
// 足りないものだけをここに置く。
#include "machine.h"
#include <cstring>

#define API extern "C" __attribute__((visibility("default"), used))

extern "C" int e500_save(Machine *m, BYTE *out, int size); // native/machine.cpp

// 内部 RAM（256 バイト）の at から length バイトを書き込む。BAS の直接読み込みで、ROM がプログラムの区画の場所を
// 持つ CBh〜CDh を直すのに使う（Windows 版は状態保存を書き換えて同じことをしている）。成功で 1。
/// <summary>
/// CPU の内部 RAM（256 バイト）の <paramref name="at"/> から <paramref name="length"/> バイトを書き込む。
/// </summary>
/// <remarks>
/// JavaScript の <c>Core.writeImem</c>（docs/js/core.js）から呼ぶ。BAS を RAM に直接入れるとき、
/// プログラムの区画の番地（CBh〜CDh の 3 バイト）を書き換えるのに使う。
/// 範囲を確かめてからそのまま書くだけで、CPU やほかの装置の状態は変えない。
/// <paramref name="length"/> が 0 なら何も書かずに 1 を返す。
/// </remarks>
/// <param name="m"><c>e500_create</c>・<c>e500_create_config</c> で作った本体。null なら失敗。</param>
/// <param name="at">書き始める内部 RAM の番地（0〜255）。</param>
/// <param name="data">書き込むバイト列（<paramref name="length"/> バイト）。null なら失敗。</param>
/// <param name="length">書き込むバイト数。0 以上で、<paramref name="at"/> + <paramref name="length"/> が 256 以下。</param>
/// <returns>
/// 書き込んだら 1。<paramref name="m"/> か <paramref name="data"/> が null、<paramref name="at"/> か
/// <paramref name="length"/> が負、または範囲が 256 バイトを超えるときは、何も書かずに 0。
/// </returns>
API int e500_write_imem(Machine *m, int at, const BYTE *data, int length) {
    if (!m || !data || at < 0 || length < 0 || at + length > 256)
        return 0;
    std::memcpy(m->cpu.imem + at, data, length);
    return 1;
}

// 開いているファイルの番号は Ce140f の中だけのもの（private）で、コアのファイルは変えない。
// 明示的な実体化では private の名前も使えるので、メンバーへのポインタをここで取り出す。
/// <summary>private のメンバーへのポインタ <paramref name="Pointer"/> を、<c>memberOf(Tag)</c> で取り出せるようにする。</summary>
template <class Tag, auto Pointer> struct Expose {
    friend constexpr auto memberOf(Tag) {
        return Pointer;
    }
};
/// <summary><c>Ce140f::transfer</c>（SAVE・LOAD で転送中のファイル）を表す印。</summary>
struct TransferOf {
    friend constexpr auto memberOf(TransferOf);
};
/// <summary><c>Ce140f::files</c>（OPEN で開いたファイル）を表す印。</summary>
struct FilesOf {
    friend constexpr auto memberOf(FilesOf);
};
/// <summary><c>Ce140f::flushAll</c>（書きかけのファイルをすべて書き出す）を表す印。</summary>
struct FlushOf {
    friend constexpr auto memberOf(FlushOf);
};
template struct Expose<TransferOf, &Ce140f::transfer>;
template struct Expose<FlushOf, &Ce140f::flushAll>;
template struct Expose<FilesOf, &Ce140f::files>;

/// <summary>
/// <c>e500_save</c> と同じだが、ディスクのファイルを開いたままでも保存する。
/// </summary>
/// <remarks>
/// JavaScript の <c>Core.snapshot</c>（docs/js/core.js）から呼ぶ。ファイルを開いたまま止まったプログラムがあると
/// <c>e500_save</c> はずっと断るが、Web 版はページを閉じる前に RAM を残す必要がある。開いているファイルの情報は
/// 状態に入らないので、読み込んだあとは閉じたことになる。それまでに <c>PRINT #</c> で書いた分が消えないように、
/// 保存できたときはディスクのファイルにも書き出す（ファイルは開いたままで、続きも書ける）。
/// </remarks>
/// <param name="m">本体。null なら失敗。</param>
/// <param name="out">書き込み先（<paramref name="size"/> バイト）。</param>
/// <param name="size"><c>e500_state_size</c> と同じであること。</param>
/// <returns>1：保存した。0：ほかの理由（CPU のエラー中、ディスクと通信中など）で保存できない。</returns>
API int e500_save_open(Machine *m, BYTE *out, int size) {
    if (!m)
        return 0;
    auto &transfer = m->disk.*memberOf(TransferOf{});
    auto &files = m->disk.*memberOf(FilesOf{});
    const int transferMode = transfer.mode;
    int modes[6] = {};
    static_assert(sizeof(files) / sizeof(files[0]) == 6);
    transfer.mode = 0;
    for (size_t i = 0; i < files.size(); i++) {
        modes[i] = files[i].mode;
        files[i].mode = 0;
    }
    const int saved = e500_save(m, out, size);
    transfer.mode = transferMode;
    for (size_t i = 0; i < files.size(); i++)
        files[i].mode = modes[i];
    if (saved)
        (m->disk.*memberOf(FlushOf{}))();
    return saved;
}

// ---- 内蔵の本体（docs/js/builtin/）が使うもの ----
// ROM を使わない本体では、画面・キー・BASIC・IOCS の働きを JavaScript がまねる。CPU を動かすのは機械語のプログラムの
// 間だけなので、JavaScript がメモリ・内部 RAM・液晶・キーの中身を直接読み書きできるようにする。
/// <summary>
/// 本体の中の、<paramref name="which"/> が表す領域の先頭へのポインタを返す。
/// </summary>
/// <remarks>
/// JavaScript の <c>Machine</c>（docs/js/builtin/machine.js）が、wasm のメモリの番地として使う。
/// 本体を捨てる（<c>e500_destroy</c>）まで、場所は変わらない。
/// </remarks>
/// <param name="m">本体。null なら null を返す。</param>
/// <param name="which">0 メモリ（1MB）、1 CPU の内部 RAM（256）、2 キーの行（12）、3・4 液晶のコントローラ 1・2 の表示 RAM（512）。</param>
/// <returns>領域の先頭。<paramref name="which"/> が範囲の外なら null。</returns>
API BYTE *e500_view(Machine *m, int which) {
    if (!m)
        return nullptr;
    switch (which) {
        case 0: return m->mem.data();
        case 1: return m->cpu.imem;
        case 2: return m->keys.data();
        case 3: return m->lcd[0].ram.data();
        case 4: return m->lcd[1].ram.data();
        default: return nullptr;
    }
}
/// <summary>液晶のコントローラの表示 RAM に 1 バイト書く（番地の命令とデータを続けて送るのと同じ）。</summary>
/// <param name="m">本体。null なら何もしない。</param>
/// <param name="controller">0：コントローラ 1、1：コントローラ 2。</param>
/// <param name="page">ページ（0〜7）。</param>
/// <param name="column">列（0〜63）。</param>
/// <param name="value">書くバイト（ビット 0 が上のドット）。</param>
API void e500_lcd_put(Machine *m, int controller, int page, int column, int value) {
    if (!m)
        return;
    constexpr UINT32 Command[] = {0x2008, 0x2004}, Data[] = {0x200a, 0x2006};
    const int c = controller & 1;
    m->Set_8(Command[c], BYTE(0xb8 | (page & 7)));
    m->Set_8(Command[c], BYTE(0x40 | (column & 63)));
    m->Set_8(Data[c], BYTE(value));
}
/// <summary>液晶の 2 つのコントローラに、同じ命令を送る（表示の ON・OFF、表示開始ライン）。</summary>
/// <param name="m">本体。null なら何もしない。</param>
/// <param name="command">命令のバイト。</param>
API void e500_lcd_command(Machine *m, int command) {
    if (m)
        m->Set_8(0x2000, BYTE(command));
}
/// <summary>電源を切る、入れる（切った本体は、ON キーでも入る）。</summary>
/// <param name="m">本体。null なら何もしない。</param>
/// <param name="off">0 以外なら切る。</param>
API void e500_power(Machine *m, int off) {
    if (m)
        m->cpu.off = off != 0;
}
