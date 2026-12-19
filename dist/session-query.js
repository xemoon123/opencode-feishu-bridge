"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeSqlString = escapeSqlString;
exports.normalizeDirectory = normalizeDirectory;
exports.buildListSessionsQuery = buildListSessionsQuery;
/**
 * 会话查询的纯函数部分（不依赖 config / opencode CLI，便于单元测试）。
 * opencode.js 的 listOpenCodeSessionsFromDb 用它拼 SQL。
 */
/** SQLite 字符串常量转义：单引号翻倍。 */
function escapeSqlString(value) {
    return String(value).replace(/'/g, "''");
}
/** 工作目录规范化：去首尾空白，去掉末尾多余的路径分隔符（保留根目录 "/"）。 */
function normalizeDirectory(value) {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) {
        return "";
    }
    if (raw === "/" || /^[A-Za-z]:[\\/]$/.test(raw)) {
        return raw;
    }
    return raw.replace(/[\\/]+$/, "");
}
/**
 * 构造「列出会话」的 SQL。
 *
 * directory 非空时只返回该工作目录下的会话——菜单会话列表 / /sessions 需要按当前工作目录过滤，
 * 否则最近 20 条会被其它项目的历史会话占满（全局查询的既有问题）。
 * 仅返回未归档、无父会话（parent_id is null）的根会话，按更新时间倒序。
 */
function buildListSessionsQuery(maxCount = 20, directory) {
    const safeCount = Number.isFinite(maxCount) ? Math.max(1, Math.floor(maxCount)) : 20;
    const dir = normalizeDirectory(directory);
    const where = ["time_archived is null", "parent_id is null"];
    if (dir) {
        where.push(`directory='${escapeSqlString(dir)}'`);
    }
    return [
        "select",
        "id,",
        "title,",
        "project_id as projectId,",
        "directory,",
        "time_created as created,",
        "time_updated as updated",
        "from session",
        `where ${where.join(" and ")}`,
        "order by time_updated desc",
        `limit ${String(safeCount)}`
    ].join(" ");
}
