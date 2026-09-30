"use strict";
/**
 * install.js 回归测试：node scripts/test-install.js
 *
 * 重点覆盖「包目录迁移后 MCP 注册仍停在失效旧路径」：旧版安装脚本一见到已存在的
 * feishu-bridge 就直接跳过，于是配置永远不会自愈（现象：opencode 里 feishu-bridge 显示
 * failed / MCP error -32000: Connection closed）。
 * 全程在临时 HOME 下进行，不触碰真实 ~/.config。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const INSTALL = path.join(__dirname, "install.js");
const MCP = path.join(ROOT, "dist", "feishu-mcp-server.js");

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) {
        pass += 1;
        console.log("  ok   " + name);
    }
    else {
        fail += 1;
        console.log("  FAIL " + name + (extra !== undefined ? " :: " + String(extra).slice(0, 300) : ""));
    }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ofbs-install-"));
let caseNo = 0;
function newHome() {
    caseNo += 1;
    const home = path.join(tmpRoot, "home" + caseNo);
    fs.mkdirSync(home, { recursive: true });
    return home;
}
function cfgFile(home) { return path.join(home, ".config", "opencode", "opencode.jsonc"); }
function writeCfg(home, content) {
    fs.mkdirSync(path.dirname(cfgFile(home)), { recursive: true });
    fs.writeFileSync(cfgFile(home), content);
}
function readCfg(home) { return fs.readFileSync(cfgFile(home), "utf8"); }
function runInstall(home) {
    return spawnSync(process.execPath, [INSTALL], {
        encoding: "utf8",
        env: Object.assign({}, process.env, { HOME: home })
    });
}
function occurrences(s, sub) { return s.split(sub).length - 1; }
function parseCfg(home) { return JSON.parse(readCfg(home)); }

const STALE = "/Users/xemoon/dsh/opencode-feishu/opencode-feishu-bridge/dist/feishu-mcp-server.js";
const OTHER = { type: "local", command: ["/usr/bin/true"], enabled: true };
function staleConfig() {
    return JSON.stringify({
        mcp: {
            "feishu-bridge": {
                type: "local",
                command: ["/opt/homebrew/Cellar/node/26.8.1/bin/node", STALE],
                enabled: true,
                environment: { BRIDGE_API_URL: "http://127.0.0.1:4100" }
            },
            "other-server": OTHER
        }
    }, null, 2) + "\n";
}

// 1. 旧路径必须被就地修复，且不能破坏其它 MCP 条目 / JSON 结构
const h1 = newHome();
writeCfg(h1, staleConfig());
const r1 = runInstall(h1);
ok("迁移后安装成功退出", r1.status === 0, r1.stderr);
ok("提示已修复旧路径", (r1.stdout + r1.stderr).indexOf("修复") !== -1, r1.stdout);
ok("失效旧路径已被清除", readCfg(h1).indexOf(STALE) === -1);
ok("feishu-bridge 只出现一次", occurrences(readCfg(h1), "\"feishu-bridge\"") === 1);
let parsed1 = null;
try { parsed1 = parseCfg(h1); } catch (e) { parsed1 = null; }
ok("修复后仍是合法 JSON", parsed1 !== null, e2msg(parsed1));
function e2msg(v) { return v === null ? "parse failed" : ""; }
ok("command 指向当前安装的 MCP 文件", !!parsed1 && parsed1.mcp["feishu-bridge"].command[1] === MCP, parsed1 && JSON.stringify(parsed1.mcp["feishu-bridge"].command));
ok("command 的 node 真实存在", !!parsed1 && fs.existsSync(parsed1.mcp["feishu-bridge"].command[0]), parsed1 && parsed1.mcp["feishu-bridge"].command[0]);
ok("BRIDGE_API_URL 保留", !!parsed1 && parsed1.mcp["feishu-bridge"].environment.BRIDGE_API_URL === "http://127.0.0.1:4100");
ok("其它 MCP 条目原样保留", !!parsed1 && JSON.stringify(parsed1.mcp["other-server"]) === JSON.stringify(OTHER), parsed1 && JSON.stringify(parsed1.mcp["other-server"]));
ok("写出 .bak 备份", fs.existsSync(cfgFile(h1) + ".bak"));

// 2. 幂等：再跑一次不应改动文件
const before = readCfg(h1);
const r2 = runInstall(h1);
ok("二次安装成功退出", r2.status === 0, r2.stderr);
ok("二次安装判定无需改动", (r2.stdout + r2.stderr).indexOf("无需改动") !== -1, r2.stdout);
ok("二次安装文件字节不变", readCfg(h1) === before);

// 3. 已有 mcp 段但没有 feishu-bridge → 追加注册，保留其它条目
const h3 = newHome();
writeCfg(h3, JSON.stringify({ mcp: { "other-server": OTHER } }, null, 2) + "\n");
const r3 = runInstall(h3);
let parsed3 = null;
try { parsed3 = parseCfg(h3); } catch (e) { parsed3 = null; }
ok("追加注册成功且 JSON 合法", r3.status === 0 && parsed3 !== null, r3.stderr);
ok("追加后存在 feishu-bridge", !!parsed3 && !!parsed3.mcp["feishu-bridge"]);
ok("追加后其它条目保留", !!parsed3 && JSON.stringify(parsed3.mcp["other-server"]) === JSON.stringify(OTHER));

// 4. 完全没有 mcp 段 → 新建 mcp 段且 JSON 合法
const h4 = newHome();
writeCfg(h4, JSON.stringify({ permission: "allow" }, null, 2) + "\n");
const r4 = runInstall(h4);
let parsed4 = null;
try { parsed4 = parseCfg(h4); } catch (e) { parsed4 = null; }
ok("新建 mcp 段成功且 JSON 合法", r4.status === 0 && parsed4 !== null, r4.stderr);
ok("新建后保留原有键", !!parsed4 && parsed4.permission === "allow");

// 5. 配置文件不存在 → 生成
const h5 = newHome();
const r5 = runInstall(h5);
let parsed5 = null;
try { parsed5 = parseCfg(h5); } catch (e) { parsed5 = null; }
ok("配置文件缺失时可生成", r5.status === 0 && parsed5 !== null, r5.stderr);
ok("生成的配置含 feishu-bridge", !!parsed5 && !!parsed5.mcp["feishu-bridge"]);

fs.rmSync(tmpRoot, { recursive: true, force: true });

console.log("\nPASS " + pass + " FAIL " + fail);
process.exit(fail ? 1 : 0);
