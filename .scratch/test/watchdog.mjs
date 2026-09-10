/*
 * watchdog.mjs — 硬性看门狗：任何一轮测试都不允许挂死。
 *
 * 背景：puppeteer 的 browser.close() 有已知的挂死情况（子进程不退出、Promise 永不
 * resolve），一旦发生脚本会永远停在 finally 里，Chrome 进程留在进程表里。这里用三
 * 道保险把"任何一轮都不可能挂超过设定的秒数"变成结构性保证：
 *
 *   1) 导入本模块就会装上整体超时（默认 240s，可用 installWatchdog 覆盖）。定时器
 *      unref()，所以正常结束的脚本不会被它拖住；卡住时会打印最后几行日志与当前
 *      步骤，SIGKILL 掉所有跟踪到的浏览器进程，然后 process.exit(1)。
 *   2) 导入时给 puppeteer 的 launch 打补丁：每个 browser.close() 都变成"与超时赛
 *      跑"，超时直接 SIGKILL 子进程 —— 脚本里的 await browser.close() 不会再挂。
 *   3) process 的 exit/信号钩子会把跟踪到的浏览器进程全部 SIGKILL，退出后进程表里
 *      不留 Chrome。
 *
 * 脚本里只需要：
 *   import { installWatchdog } from "./watchdog.mjs";      // 一行（可选，用于换预算/标签）
 *   const wd = installWatchdog(300, "import.mjs");         // 可选
 *   ...
 *   wd.done(failed.length ? 1 : 0);                        // 有 wd 时用它收尾
 */
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";

/* 所有测试触发的下载一律落到仓库内，绝不写进用户的 ~/Downloads。
 * 原因：导出会触发浏览器下载；脚本若没设 Browser.setDownloadBehavior，
 * Chrome 会落到系统默认下载目录 —— 既污染用户文件，又能覆盖同名文件。 */
const DOWNLOAD_DIR = path.join(import.meta.dirname, "out", "downloads");
try { fs.mkdirSync(DOWNLOAD_DIR, { recursive: true }); } catch (e) { /* 忽略 */ }

const RECENT = 8;
const DEFAULT_SECONDS = 240;
const procs = new Set();
const recent = [];
let currentStep = "启动";
let started = Date.now();
let timer = null;

/* --------------------------------------------------- 自动进度：记住最后几行日志 --- */
const origLog = console.log.bind(console);
console.log = function (...args) {
  try {
    recent.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" ").slice(0, 200));
    if (recent.length > RECENT) recent.shift();
  } catch (e) { /* 忽略 */ }
  return origLog(...args);
};

/* --------------------------------------------- 进程表里的残留 Chrome（兜底清理） --- */
const PUPPETEER_PROFILE = /puppeteer_dev_chrome_profile|puppeteer_dev_profile/;
function leftoverChromePids() {
  const pids = [];
  try {
    const out = execFileSync("/bin/ps", ["-Ao", "pid=,command="], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    out.split("\n").forEach(function (line) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!m) return;
      // 只杀 puppeteer 自己起的临时 profile，绝不碰用户自己的 Chrome
      if (PUPPETEER_PROFILE.test(m[2]) && /Google Chrome|chromium/i.test(m[2])) pids.push(Number(m[1]));
    });
  } catch (e) { /* ps 失败就别管 */ }
  return pids;
}
export function killLeftoverChrome(verbose) {
  let killed = [];
  for (const b of procs) {
    try {
      const p = b.process && b.process();
      if (p && !p.killed) { p.kill("SIGKILL"); killed.push(p.pid); }
    } catch (e) { /* 已经死了 */ }
  }
  const leftovers = leftoverChromePids();
  for (const pid of leftovers) {
    try { process.kill(pid, "SIGKILL"); killed.push(pid); } catch (e) { /* 已经死了 */ }
  }
  if (verbose && killed.length) origLog("[看门狗] 清掉残留浏览器进程：" + killed.join(", "));
  return killed;
}

/* ----------------------------------------------- 把 browser.close() 变成可超时 --- */
export function trackBrowser(browser, ms = 20000) {
  if (!browser || browser.__wdTracked) return browser;
  try {
    Object.defineProperty(browser, "__wdTracked", { value: true, enumerable: false, configurable: true });
  } catch (e) { /* 忽略 */ }
  procs.add(browser);
  const origClose = browser.close.bind(browser);
  browser.close = async function () {
    let bailTimer = null;
    const bail = new Promise(function (resolve) {
      // 注意：这个定时器不能 unref —— 调用方正在 await 它，必须让它撑住事件循环。
      bailTimer = setTimeout(function () { resolve("timeout"); }, ms);
    });
    try {
      const r = await Promise.race([origClose().then(() => "closed", () => "closed"), bail]);
      if (r === "timeout") {
        console.error(`[看门狗] browser.close() 超过 ${ms}ms 未返回 → SIGKILL 子进程`);
        try {
          const p = browser.process();
          if (p && !p.killed) p.kill("SIGKILL");
        } catch (e) { /* 忽略 */ }
      }
      return r;
    } finally {
      clearTimeout(bailTimer);
    }
  };
  return browser;
}

/* 强制把该 browser 的所有下载钉到仓库内的 DOWNLOAD_DIR。
 * Browser.setDownloadBehavior 是 browser 级命令，挂到任一 page 的 session 上即全局生效。 */
async function pinDownloads(browser) {
  const pin = async (page) => {
    try {
      const s = await page.createCDPSession();
      await s.send("Browser.setDownloadBehavior", {
        behavior: "allow", downloadPath: DOWNLOAD_DIR, eventsEnabled: true
      });
    } catch (e) { /* 忽略 */ }
    return page;
  };
  try {
    const origNewPage = browser.newPage.bind(browser);
    browser.newPage = async function (...a) { return pin(await origNewPage(...a)); };
    for (const p of await browser.pages()) await pin(p);
  } catch (e) { /* 忽略 */ }
}

try {
  const origLaunch = puppeteer.launch.bind(puppeteer);
  Object.defineProperty(puppeteer, "launch", {
    configurable: true, writable: true,
    value: async function (...args) {
      const browser = trackBrowser(await origLaunch(...args));
      await pinDownloads(browser);
      return browser;
    }
  });
} catch (e) {
  console.error("[看门狗] 无法给 puppeteer.launch 打补丁（仍会用整体超时兜底）：" + e.message);
}

/* --------------------------------------------------------------- 整体超时定时器 --- */
function armTimer(seconds, label) {
  if (timer) clearTimeout(timer);
  started = Date.now();
  timer = setTimeout(function () {
    const dt = ((Date.now() - started) / 1000).toFixed(0);
    console.error(`\n[看门狗] ${label} 已运行 ${dt}s，超过上限 ${seconds}s（当前步骤：${currentStep}）→ 强制退出`);
    if (recent.length) console.error("[看门狗] 最后输出：\n  " + recent.join("\n  "));
    killLeftoverChrome(false);
    process.exit(1);
  }, seconds * 1000);
  if (timer.unref) timer.unref();      // 正常结束时不要拖住进程
  return timer;
}

/** 覆盖默认预算/标签；返回 step()/done() 等句柄。 */
export function installWatchdog(seconds = DEFAULT_SECONDS, label) {
  const name = label || path.basename(process.argv[1] || "test");
  armTimer(seconds, name);
  return {
    seconds, label: name,
    step(msg) { currentStep = String(msg); },
    browser(b) { return trackBrowser(b); },
    close(b, ms) { return closeBrowser(b, ms); },
    elapsed() { return (Date.now() - started) / 1000; },
    done(code) {
      if (timer) { clearTimeout(timer); timer = null; }
      killLeftoverChrome(false);
      process.exitCode = code || 0;
      return process.exitCode;
    }
  };
}

/** close() 与超时赛跑；超时 SIGKILL 子进程。任何情况都会返回。 */
export async function closeBrowser(browser, ms = 20000) {
  if (!browser) return "none";
  let bailTimer = null;
  const bail = new Promise(function (resolve) {
    // 同上：调用方在 await 这个 race，定时器必须保持 ref。
    bailTimer = setTimeout(function () { resolve("timeout"); }, ms);
  });
  let result = "closed";
  try {
    const closed = Promise.resolve().then(() => browser.close()).then(() => "closed", () => "error");
    result = await Promise.race([closed, bail]);
    if (result === "timeout") {
      console.error(`[看门狗] browser.close() 超过 ${ms}ms 未返回 → SIGKILL 子进程`);
      try {
        const p = browser.process && browser.process();
        if (p && !p.killed) p.kill("SIGKILL");
      } catch (e) { /* 忽略 */ }
    }
  } finally {
    clearTimeout(bailTimer);
  }
  return result;
}

/* ------------------------------------------------------------------- 收尾钩子 --- */
process.on("exit", function () { killLeftoverChrome(false); });
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, function () { killLeftoverChrome(false); process.exit(130); });
}

armTimer(DEFAULT_SECONDS, path.basename(process.argv[1] || "test"));
