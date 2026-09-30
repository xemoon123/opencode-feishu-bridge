#!/usr/bin/env node
"use strict";
/**
 * 把 feishu-bridge 技能与 MCP 注册进 opencode 配置（幂等，可重复运行）。
 *
 *   node scripts/install.js
 *
 * 幂等的含义：若 MCP 已注册但 command 指向的路径已失效（包目录迁移、brew 升级 node 删掉旧
 * Cellar 目录），就**就地修复**，而不是像旧版那样直接跳过——跳过会让配置永远停在失效路径上，
 * 现象是 opencode 里 feishu-bridge 显示 failed / "MCP error -32000: Connection closed"。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const HOME = os.homedir();
const NL = String.fromCharCode(10);
const Q = String.fromCharCode(34);

function findObjectClose(text, openIdx) {
  let depth = 0;
  let inStr = false;
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (inStr) {
      if (ch === String.fromCharCode(92)) { i += 2; continue; }
      if (ch === Q) { inStr = false; }
      i += 1; continue;
    }
    if (ch === Q) { inStr = true; i += 1; continue; }
    if (ch === "/" && text[i + 1] === "/") { while (i < text.length && text.charCodeAt(i) !== 10) i += 1; continue; }
    if (ch === "/" && text[i + 1] === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1; i += 2; continue; }
    if (ch === "{") depth += 1;
    if (ch === "}") { depth -= 1; if (depth === 0) return i; }
    i += 1;
  }
  return -1;
}

let text = null;

/**
 * 用「稳定入口」代替版本化的 Cellar 路径：brew 升级 node 会删掉旧 Cellar 目录，
 * 配置里写死的 /opt/homebrew/Cellar/node/<版本>/bin/node 随即失效。
 */
function nodeExecPath() {
  const exe = process.execPath;
  const m = exe.match(/^(.*)\/Cellar\/node\/[^/]+\/bin\/node$/);
  if (m) {
    const stable = path.join(m[1], "bin", "node");
    if (fs.existsSync(stable)) { return stable; }
  }
  return exe;
}

const NODE_BIN = nodeExecPath();

/** 现有 mcp 段键所在行的缩进宽度（没有 mcp 段时为 0）。 */
function mcpKeyIndent() {
  const mcpKey = text.indexOf(Q + "mcp" + Q);
  if (mcpKey < 0) { return 0; }
  const lineStart = text.lastIndexOf(NL, mcpKey) + 1;
  const keyLine = text.slice(lineStart, mcpKey);
  return keyLine.length - keyLine.trimStart().length;
}

/** feishu-bridge 的「键 + 对象」文本；keyIndent 是该键所在行的缩进宽度。 */
function entryText(mcpServer, keyIndent) {
  const ind1 = " ".repeat(keyIndent);
  const ind2 = " ".repeat(keyIndent + 2);
  return [
    ind1 + Q + "feishu-bridge" + Q + ": {",
    ind2 + Q + "type" + Q + ": " + Q + "local" + Q + ",",
    ind2 + Q + "command" + Q + ": " + JSON.stringify([NODE_BIN, mcpServer]) + ",",
    ind2 + Q + "enabled" + Q + ": true,",
    ind2 + Q + "environment" + Q + ": { " + Q + "BRIDGE_API_URL" + Q + ": " + Q + "http://127.0.0.1:4100" + Q + " }",
    ind1 + "}"
  ].join(NL);
}

/** 只要对象字面量（从 { 开始）——用于就地替换已有条目。 */
function entryObjectText(mcpServer, keyIndent) {
  const full = entryText(mcpServer, keyIndent);
  return full.slice(full.indexOf("{"));
}

/** 首次注册：把 mcp 段写进配置（需要时新建 mcp 段），保证产出仍是合法 JSON。 */
function ensureMcpEntry(mcpServer) {
  const mcpKey = text.indexOf(Q + "mcp" + Q);
  if (mcpKey < 0) {
    const lastBrace = text.lastIndexOf("}");
    if (lastBrace < 0) { throw new Error("无法解析 opencode.jsonc 的根对象"); }
    const head = text.slice(0, lastBrace).replace(/\s+$/, "");
    const rootOpen = head.indexOf("{");
    const emptyRoot = rootOpen >= 0 && head.slice(rootOpen + 1).trim() === "";
    const mcpIndent = "  ";
    const block = mcpIndent + Q + "mcp" + Q + ": {" + NL
      + entryText(mcpServer, mcpIndent.length + 2) + NL
      + mcpIndent + "}";
    text = head + (emptyRoot ? "" : ",") + NL + block + NL + text.slice(lastBrace);
    return;
  }
  const open = text.indexOf("{", mcpKey);
  const close = findObjectClose(text, open);
  if (close < 0) { throw new Error("无法解析 opencode.jsonc 的 mcp 段"); }
  const inner = text.slice(open + 1, close).trim();
  const e = entryText(mcpServer, mcpKeyIndent() + 2);
  const mcpIndent = " ".repeat(mcpKeyIndent());
  if (inner === "") {
    text = text.slice(0, open + 1) + NL + e + NL + mcpIndent + text.slice(close);
  } else {
    text = text.slice(0, open + 1) + NL + e + "," + NL + text.slice(open + 1);
  }
}

/** 已存在 feishu-bridge 条目时就地替换其对象（修复失效路径）。 */
function replaceMcpEntry(mcpServer) {
  const keyIdx = text.indexOf(Q + "feishu-bridge" + Q);
  if (keyIdx < 0) { return false; }
  const open = text.indexOf("{", keyIdx);
  if (open < 0) { return false; }
  const close = findObjectClose(text, open);
  if (close < 0) { return false; }
  text = text.slice(0, open) + entryObjectText(mcpServer, mcpKeyIndent() + 2) + text.slice(close + 1);
  return true;
}

const skillSrc = path.join(ROOT, "skills", "feishu-bridge", "SKILL.md");
const skillDst = path.join(HOME, ".config", "opencode", "skills", "feishu-bridge", "SKILL.md");
if (!fs.existsSync(skillSrc)) { console.error("[install] 缺少技能源文件: " + skillSrc); process.exit(1); }
fs.mkdirSync(path.dirname(skillDst), { recursive: true });
fs.copyFileSync(skillSrc, skillDst);
console.log("[install] 技能已安装: " + skillDst);

const mcpServer = path.join(ROOT, "dist", "feishu-mcp-server.js");
if (!fs.existsSync(mcpServer)) { console.error("[install] 缺少 MCP 服务文件: " + mcpServer); process.exit(1); }
const cfgPath = path.join(HOME, ".config", "opencode", "opencode.jsonc");
const existed = fs.existsSync(cfgPath);
text = existed ? fs.readFileSync(cfgPath, "utf8") : "{}\n";
const original = text;
// 期望写进配置的 command 字面量：用它判断现有注册是否仍指向当前安装位置
const desiredCommand = JSON.stringify([NODE_BIN, mcpServer]);

if (text.indexOf(Q + "feishu-bridge" + Q) >= 0) {
  if (text.indexOf(desiredCommand) >= 0) {
    console.log("[install] opencode.jsonc 中的 feishu-bridge 已指向当前安装位置，无需改动");
  } else if (replaceMcpEntry(mcpServer)) {
    if (existed) { fs.writeFileSync(cfgPath + ".bak", original); }
    fs.writeFileSync(cfgPath, text);
    console.log("[install] 已修复 feishu-bridge MCP 路径（原路径已失效）: " + mcpServer);
    console.log("[install] 原配置已备份: " + cfgPath + ".bak");
  } else {
    console.error("[install] 无法解析已有的 feishu-bridge 段，请手动检查: " + cfgPath);
    process.exit(1);
  }
} else {
  ensureMcpEntry(mcpServer);
  if (existed) { fs.writeFileSync(cfgPath + ".bak", original); }
  fs.writeFileSync(cfgPath, text);
  console.log("[install] 已注册 feishu-bridge MCP: " + mcpServer);
}
console.log("[install] 完成。技能与 MCP 均已就绪（重启 opencode 后生效）。");
