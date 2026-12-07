#!/usr/bin/env node
/**
 * TapTap CLI 薄封装：把「本项目 + taptap.config.json」的重复参数固定下来，
 * 避免每次手敲 dev-id / app-id / 方向 / 幂等键（也防止写错方向：0=横屏、1=竖屏）。
 *
 * 命令：
 *   node scripts/taptap.mjs overview          看登录态 / 厂商 / 游戏列表
 *   node scripts/taptap.mjs inspect           本地预检 h5.zip 结构（只读）
 *   node scripts/taptap.mjs create [--yes]    创建游戏草稿（默认 --dry-run 预览）
 *   node scripts/taptap.mjs upload [--yes]    上传 h5.zip（默认 --dry-run 预览）
 *   node scripts/taptap.mjs precheck          提审预检（只读，需 appId）
 *   node scripts/taptap.mjs qr --package-id N | --version-code X
 *   node scripts/taptap.mjs raw <任意 taptap-cli 参数…>   直通（查 schema / 其它业务）
 *
 * 注意：
 * - 写操作（create / upload / raw 里的写命令）默认只 dry-run；真执行要显式 --yes。
 * - 真正提交审核（app submit-review）属于不可逆写，本封装不提供快捷入口，请用 raw 并人工确认。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'node_modules', '@taptap', 'cli', 'scripts', 'run.js');
const cfgPath = join(root, 'taptap.config.json');

if (!existsSync(cli)) {
  console.error('✗ 未安装 @taptap/cli。先运行：npm install -D @taptap/cli');
  process.exit(1);
}
if (!existsSync(cfgPath)) {
  console.error(`✗ 缺少 ${cfgPath}`);
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));

const has = (flag) => process.argv.includes(flag);
const valueOf = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
};

/** 直接跑 taptap-cli（stdio 继承，保留交互/颜色） */
function run(args) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'inherit' });
  if (r.error) {
    console.error('✗ 无法启动 taptap-cli：', r.error.message);
    return 1;
  }
  return r.status ?? 1;
}

function requireAppId() {
  if (!cfg.appId) {
    console.error('✗ taptap.config.json 里 appId 还是 null。先用 `node scripts/taptap.mjs create --yes` 建草稿，把返回的 appId 回填。');
    process.exit(1);
  }
  return String(cfg.appId);
}

const cmd = process.argv[2] ?? 'overview';
const rest = process.argv.slice(3);

switch (cmd) {
  case 'overview': {
    process.exit(run(['overview', '--format', 'pretty']));
  }

  case 'inspect': {
    if (!existsSync(join(root, cfg.h5Package))) {
      console.error(`✗ ${cfg.h5Package} 不存在，先 npm run build && npm run pack`);
      process.exit(1);
    }
    process.exit(run(['materials', '+inspect', cfg.h5Package, '--format', 'pretty']));
  }

  case 'create': {
    if (cfg.appId) {
      console.error(`✗ 已经有 appId=${cfg.appId}，不要重复创建；改资料请用 raw app save-changes。`);
      process.exit(1);
    }
    const data = {
      title: cfg.appName,
      category: cfg.category,
      developer_role: cfg.developerRole,
      package_type: cfg.packageType,
    };
    const args = [
      'app', 'create',
      '--dev-id', String(cfg.developerId),
      '--data', JSON.stringify(data),
      '--idempotency-key', String(cfg.createIdempotencyKey),
      ...(has('--yes') ? ['--yes'] : ['--dry-run']),
    ];
    console.log('创建参数：', JSON.stringify(data));
    console.log(has('--yes') ? '⚠️ 真实创建（写操作）' : '预览模式（--dry-run，不写任何东西）');
    process.exit(run(args));
  }

  case 'upload': {
    const appId = requireAppId();
    const pkg = join(root, cfg.h5Package);
    if (!existsSync(pkg)) {
      console.error(`✗ ${cfg.h5Package} 不存在，先 npm run build && npm run pack`);
      process.exit(1);
    }
    console.log(`包体：${cfg.h5Package}（${(statSync(pkg).size / 1024).toFixed(1)} KB）· 方向 ${cfg.screenOrientation === 1 ? '竖屏' : '横屏'}`);
    const args = [
      'upload-h5-package', cfg.h5Package,
      '--dev-id', String(cfg.developerId),
      '--app-id', appId,
      '--screen-orientation', String(cfg.screenOrientation),
      ...(has('--yes') ? ['--yes'] : ['--dry-run']),
    ];
    process.exit(run(args));
  }

  case 'precheck': {
    const appId = requireAppId();
    process.exit(run(['app', 'precheck-review', '--dev-id', String(cfg.developerId), '--app-id', appId, '--format', 'pretty']));
  }

  case 'qr': {
    const appId = requireAppId();
    const packageId = valueOf('--package-id');
    const versionCode = valueOf('--version-code');
    if (!packageId && !versionCode) {
      console.error('✗ 需要 --package-id <id> 或 --version-code <版本号>（上传回执里有）');
      process.exit(1);
    }
    const data = packageId ? { package_id: Number(packageId) } : { version_code: versionCode };
    process.exit(run([
      'test-qr-code', '--dev-id', String(cfg.developerId), '--app-id', appId,
      '--data', JSON.stringify(data), '--output', 'test-qr.png', '--force',
    ]));
  }

  case 'raw': {
    if (rest.length === 0) {
      console.error('用法：node scripts/taptap.mjs raw <taptap-cli 参数…>');
      process.exit(1);
    }
    process.exit(run(rest));
  }

  default:
    console.error(`未知命令：${cmd}`);
    console.error('可用：overview | inspect | create | upload | precheck | qr | raw');
    process.exit(1);
}
