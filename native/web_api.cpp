// SPDX-License-Identifier: GPL-2.0-or-later
// Web 版だけが使う追加の公開 API。コアのファイル（machine.cpp など）は Windows 版のコピーのまま変えず、
// 足りないものだけをここに置く。
#include "machine.h"
#include <unordered_map>

#define API extern "C" __attribute__((visibility("default"), used))

extern "C" int e500_save(Machine *m, BYTE *out, int size); // native/machine.cpp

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
/// <summary><c>Ce140f::lastActivity</c>（最後にバスが動いたサイクル数）を表す印。</summary>
struct ActivityOf {
    friend constexpr auto memberOf(ActivityOf);
};
template struct Expose<TransferOf, &Ce140f::transfer>;
template struct Expose<ActivityOf, &Ce140f::lastActivity>;
template struct Expose<FlushOf, &Ce140f::flushAll>;
template struct Expose<FilesOf, &Ce140f::files>;

/// <summary>
/// OUTPUT で開いて、まだ何も書いていないファイルを、まとめて書き出す対象から外す（<paramref name="hold"/> が 0 なら戻す）。
/// </summary>
/// <remarks>
/// OUTPUT で開いたファイルは、CLOSE するまで元の中身を残す（native/ce140f.cpp の open）。ところが、状態の保存・リセット・
/// つなぎ直し・本体を捨てるときの書き出し（flushAll）は、空のまま書き出して元の中身を消してしまう。その前後に呼ぶ。
/// CLOSE は別の道で書き出すので、空のファイルになる。
/// </remarks>
/// <param name="m">本体。null なら何もしない。</param>
/// <param name="hold">0 以外なら外す。0 なら戻す。</param>
API void e500_disk_hold(Machine *m, int hold) {
    if (!m)
        return;
    for (auto &f : m->disk.*memberOf(FilesOf{}))
        if (f.mode == 2 && f.bytes.empty())
            f.dirty = hold == 0;
}

/// <summary>SAVE・LOAD の転送の進み具合と、それが最後に変わったときのサイクル数。</summary>
struct TransferProgress {
    size_t position = 0, size = 0;
    int mode = 0;
    uint64_t since = 0;
};
/// <summary>本体ごとの <see cref="TransferProgress"/>（保存を試みたときに見る）。</summary>
static std::unordered_map<const Machine *, TransferProgress> progress;

/// <summary>
/// SAVE・LOAD の転送が、この 1 秒の間に進んだか（ディスクとのほかの通信は数えない）。
/// </summary>
/// <remarks>
/// バスの最後の通信（lastActivity）だけで見ると、エラーで止まって残った転送のあとに PRINT # などの通信が続く限り、
/// いつまでも転送中に見えて保存できない。転送の位置と大きさが変わらないまま 1 秒たてば、止まった転送とみなす。
/// 進み具合は保存を試みたときにだけ見るので、初めて見たときは、そのときに変わったことにする。
/// </remarks>
/// <param name="m">本体。</param>
/// <returns>進んでいる（保存してはいけない）なら true。</returns>
static bool transferMoving(const Machine *m) {
    const auto &transfer = m->disk.*memberOf(TransferOf{});
    const uint64_t now = m->cpu.cycles;
    if (!transfer.mode) {
        progress.erase(m);
        return false;
    }
    if (now - m->disk.*memberOf(ActivityOf{}) >= CpuHz)
        return false; // バスが 1 秒静か
    auto &seen = progress[m];
    // 前の状態に戻して、サイクル数が戻ったときは、since が今より後になる
    if (seen.position != transfer.position || seen.size != transfer.bytes.size() || seen.mode != transfer.mode ||
        seen.since > now)
        seen = {transfer.position, transfer.bytes.size(), transfer.mode, now};
    return now - seen.since < CpuHz;
}

/// <summary>本体を捨てる前に、転送の進み具合の記録を消す（同じ番地にできる次の本体に残さない）。</summary>
/// <param name="m">本体。</param>
API void e500_transfer_forget(const Machine *m) { progress.erase(m); }

/// <summary>
/// <c>e500_save</c> と同じだが、ディスクのファイルを開いたままでも保存する。
/// </summary>
/// <remarks>
/// JavaScript の <c>Core.snapshot</c>（docs/js/core.js）から呼ぶ。ファイルを開いたまま止まったプログラムがあると
/// <c>e500_save</c> はずっと断るが、Web 版はページを閉じる前に RAM を残す必要がある。開いているファイルの情報は
/// 状態に入らないので、読み込んだあとは閉じたことになる。それまでに <c>PRINT #</c> で書いた分が消えないように、
/// 保存できたときはディスクのファイルにも書き出す（ファイルは開いたままで、続きも書ける）。
/// SAVE・LOAD の転送が 1 秒の間に進んでいれば断る（<see cref="transferMoving"/>）。行と行の間で保存すると、読み込んだ
/// あとの LOAD がそこで終わったことになり、プログラムが途中で切れる（進まないものは、エラーで止まって残った転送とみなす）。
/// </remarks>
/// <param name="m">本体。null なら失敗。</param>
/// <param name="out">書き込み先（<paramref name="size"/> バイト）。</param>
/// <param name="size"><c>e500_state_size</c> と同じであること。</param>
/// <returns>1：保存した。0：ほかの理由（CPU のエラー中、ディスクと通信中など）で保存できない。</returns>
API int e500_save_open(Machine *m, BYTE *out, int size) {
    if (!m)
        return 0;
    if (transferMoving(m))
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
    if (saved) {
        e500_disk_hold(m, 1);
        (m->disk.*memberOf(FlushOf{}))();
        e500_disk_hold(m, 0);
    }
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
