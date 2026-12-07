/**
 * 最简静态文件服务器，用于验证"从 h5.zip 解压出来的产物"能否独立运行。
 * 不依赖 vite preview（它固定找 dist/）。
 *
 * 用法：node scripts/serve-static.mjs <目录> <端口> [host]
 *   host 省略时只监听 127.0.0.1；传 0.0.0.0 则局域网可访问（给朋友试玩用）
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';

const dir = process.argv[2];
const port = Number(process.argv[3] ?? 4174);
const host = process.argv[4] ?? '127.0.0.1';


const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

const server = createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\//, '');
    const full = normalize(join(dir, rel));
    const st = await stat(full);
    if (st.isDirectory()) throw new Error('is dir');
    const body = await readFile(full);
    res.writeHead(200, { 'Content-Type': MIME[extname(full)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    // 单页应用兜底：未知路径回到 index.html
    try {
      const body = await readFile(join(dir, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  }
});

server.listen(port, host, () => {
  const shown = host === '0.0.0.0' || host === '::' ? '0.0.0.0（局域网可访问）' : host;
  console.log(`serving ${dir} on ${shown}:${port}`);
});


