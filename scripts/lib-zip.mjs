/**
 * 极简 ZIP 写入器（支持 store 与 deflate 两种模式）。
 *
 * 为什么不用 Compress-Archive：这台机器上 PowerShell 的
 * Microsoft.PowerShell.Archive 模块加载失败，Compress-Archive 不可用。
 * 自己实现反而更稳，也没有外部依赖（deflate 用 Node 内置 zlib）。
 *
 * ⚠️ 默认用 **deflate**（不是 store）：
 * H5 产物里的 JS 是**未压缩**的文本（vite 只做语法压缩，不做 gzip），
 * 用 store 打包会导致 h5.zip 和 JS 一样大（~1.4 MB）；
 * 改用 deflate 后能压到 ~380 KB（-72%），TapTap 上传和玩家下载都受益。
 *
 * 早期注释里写「H5 产物已被 gzip 过」是错的 —— 那是构建报告里的
 * `gzip: 373 kB`（仅统计、不改变产物），不是产物本身被压过。
 */
import { writeFileSync, statSync, existsSync, rmSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** deflate 压缩方式代号（ZIP 规范：8 = deflate，0 = store） */
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

/**
 * 决定单个文件用哪种压缩。
 *
 * 小文件（<4 KB）不值得压缩：deflate 头开销可能让体积变大。
 */
function compress(data, mode) {
  if (mode === 'store') return { method: METHOD_STORE, body: data };
  if (data.length < 4096) return { method: METHOD_STORE, body: data };

  const body = deflateRawSync(data, { level: 9 });
  // 压不动（比如已压缩过的二进制）就用 store，避免反而变大
  if (body.length >= data.length) return { method: METHOD_STORE, body: data };
  return { method: METHOD_DEFLATE, body };
}

/**
 * @param {string} outPath 输出 zip 路径
 * @param {{ rel: string, data: Buffer }[]} files rel 用 / 分隔
 * @param {{ mode?: 'deflate' | 'store' }} [opts] 默认 deflate
 */
export function createZip(outPath, files, opts = {}) {
  const mode = opts.mode ?? 'deflate';
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const raw = f.data;
    const nameBuf = Buffer.from(f.rel, 'utf8');
    const crc = crc32(raw);
    const { method, body } = compress(raw, mode);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); // 压缩后大小
    local.writeUInt32LE(raw.length, 22); // 原始大小
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    chunks.push(local, body);

    const cen = Buffer.alloc(46 + nameBuf.length);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);
    nameBuf.copy(cen, 46);
    central.push(cen);

    offset += local.length + body.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  if (existsSync(outPath)) rmSync(outPath);
  writeFileSync(outPath, Buffer.concat([...chunks, centralBuf, end]));
  return statSync(outPath).size;
}
