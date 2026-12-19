"use strict";
/**
 * 会话列表按工作目录过滤的回归测试（无需 config / opencode CLI）：
 *   node scripts/test-session-filter.js
 * 覆盖：
 *   - session-query.buildListSessionsQuery 的目录过滤、转义、limit 合法化
 *   - interaction.buildMenuSelectCard 只渲染「当前工作目录」会话，及空态提示
 */
const path = require("node:path");
const sq = require(path.join(__dirname, "..", "dist", "session-query.js"));
const interaction = require(path.join(__dirname, "..", "dist", "interaction.js"));

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) {
        pass += 1;
        console.log("  ok   " + name);
    }
    else {
        fail += 1;
        console.log("  FAIL " + name + (extra !== undefined ? " :: " + String(extra).slice(0, 400) : ""));
    }
}

// ── session-query：按工作目录过滤 ────────────────────────────────────────────
const globalSql = sq.buildListSessionsQuery(20);
ok("不带目录时不加 directory 条件", !globalSql.includes("directory='"), globalSql);
ok("不带目录时保留未归档/根会话过滤", globalSql.includes("where time_archived is null and parent_id is null"), globalSql);
ok("默认 order/limit 保留", globalSql.includes("order by time_updated desc limit 20"), globalSql);

const scopedSql = sq.buildListSessionsQuery(30, "/Users/me/Code/proj");
ok("带目录时加上精确匹配", scopedSql.includes("and directory='/Users/me/Code/proj'"), scopedSql);
ok("过滤条件在 order by 之前", scopedSql.indexOf("directory=") < scopedSql.indexOf("order by"), scopedSql);
ok("limit 使用传入值", scopedSql.endsWith("limit 30"), scopedSql);

const trailingSql = sq.buildListSessionsQuery(5, "/Users/me/Code/proj/");
ok("目录末尾斜杠被规范化", trailingSql.includes("directory='/Users/me/Code/proj'"), trailingSql);

const blankSql = sq.buildListSessionsQuery(5, "   ");
ok("空白目录视为不带过滤", !blankSql.includes("directory='"), blankSql);
ok("空白目录 limit 仍合法", blankSql.endsWith("limit 5"), blankSql);

const quoteSql = sq.buildListSessionsQuery(5, "/Users/me/it's");
ok("目录中的单引号被转义", quoteSql.includes("directory='/Users/me/it''s'"), quoteSql);

ok("limit <=0 抬到 1", sq.buildListSessionsQuery(0).endsWith("limit 1"));
ok("负数 limit 抬到 1", sq.buildListSessionsQuery(-5).endsWith("limit 1"));
ok("小数 limit 向下取整", sq.buildListSessionsQuery(2.9).endsWith("limit 2"));
ok("NaN limit 回退 20", sq.buildListSessionsQuery(Number.NaN).endsWith("limit 20"));
ok("未传 limit 回退 20", sq.buildListSessionsQuery(undefined).endsWith("limit 20"));

ok("normalizeDirectory 保留根目录", sq.normalizeDirectory("/") === "/");
ok("normalizeDirectory 去掉末尾多斜杠", sq.normalizeDirectory("/a/b///") === "/a/b");
ok("normalizeDirectory 保留 Windows 盘根", sq.normalizeDirectory("C:\\") === "C:\\");
ok("normalizeDirectory 处理 Windows 目录", sq.normalizeDirectory("C:\\Users\\me\\") === "C:\\Users\\me");
ok("normalizeDirectory 空值返回空串", sq.normalizeDirectory("   ") === "");

// ── interaction：菜单卡片只展示当前工作目录会话 ─────────────────────────────
function collectSelects(element, out) {
    if (!element || typeof element !== "object") {
        return out;
    }
    if (Array.isArray(element)) {
        for (const child of element) {
            collectSelects(child, out);
        }
        return out;
    }
    if (element.tag === "select_static") {
        out.push(element);
    }
    for (const key of Object.keys(element)) {
        const value = element[key];
        if (value && typeof value === "object") {
            collectSelects(value, out);
        }
    }
    return out;
}
function cardText(card) {
    const text = [];
    const walk = (element) => {
        if (!element || typeof element !== "object") {
            return;
        }
        if (element.content) {
            text.push(String(element.content));
        }
        for (const key of ["elements", "columns"]) {
            if (Array.isArray(element[key])) {
                element[key].forEach(walk);
            }
        }
    };
    walk(card.body);
    return text.join("\n");
}

const card = interaction.buildMenuSelectCard({
    sessionId: "ses_b",
    sessionTitle: "当前会话",
    sessions: [
        { id: "ses_a", title: "会话 A" },
        { id: "ses_b", title: "会话 B" }
    ],
    workdir: "/Users/me/Code/proj",
    workdirs: ["/Users/me/Code/proj", "/Users/me/Code/other"],
    model: "deepseek/deepseek-chat",
    models: [{ id: "deepseek/deepseek-chat" }]
});
const selects = collectSelects(card, []);
const sessionSelect = selects.find((item) => item.name === "session_pick");
ok("菜单包含会话下拉", Boolean(sessionSelect));
ok("会话下拉只含传入的会话", sessionSelect && sessionSelect.options.length === 2
    && sessionSelect.options.map((o) => o.value).join(",") === "ses_a,ses_b",
    sessionSelect && JSON.stringify(sessionSelect.options));
ok("当前会话带 ✓ 标记", sessionSelect && sessionSelect.options[1].text.content.startsWith("✓"), sessionSelect && sessionSelect.options[1].text.content);
ok("会话下拉文案标注当前工作目录", sessionSelect && sessionSelect.placeholder.content.includes("当前工作目录"), sessionSelect && sessionSelect.placeholder.content);
ok("区段标题标注仅当前工作目录", cardText(card).includes("会话（仅当前工作目录）"), cardText(card));
ok("工作目录下拉仍保留跨目录候选", selects.some((item) => item.name === "workdir_pick" && item.options.length === 2));

const emptyCard = interaction.buildMenuSelectCard({
    sessionId: null,
    sessions: [],
    workdir: "/Users/me/Code/empty",
    workdirs: ["/Users/me/Code/empty"],
    models: []
});
const emptySelects = collectSelects(emptyCard, []);
ok("无会话时不渲染会话下拉", !emptySelects.some((item) => item.name === "session_pick"));
ok("无会话时给出空态提示", cardText(emptyCard).includes("当前工作目录下暂无历史会话"), cardText(emptyCard));
ok("无会话时仍可切换工作目录", emptySelects.some((item) => item.name === "workdir_pick"));

const bareCard = interaction.buildMenuSelectCard({ sessions: [], workdirs: [], models: [] });
ok("会话与目录都为空时给出统一空态", cardText(bareCard).includes("暂无可选的会话或工作目录"), cardText(bareCard));

// 回选刷新：切换工作目录 / 会话后重新构建的卡片应反映新的上下文与列表项
const beforeCard = interaction.buildMenuSelectCard({
    sessionId: null,
    sessions: [],
    workdir: "/Users/me/Code/old",
    workdirs: ["/Users/me/Code/old", "/Users/me/Code/new"],
    model: "deepseek/deepseek-chat",
    models: [{ id: "deepseek/deepseek-chat" }]
});
const refreshedCard = interaction.buildMenuSelectCard({
    sessionId: "ses_new",
    sessionTitle: "新目录会话",
    sessions: [{ id: "ses_new", title: "新目录会话" }],
    workdir: "/Users/me/Code/new",
    workdirs: ["/Users/me/Code/new", "/Users/me/Code/old"],
    model: "deepseek/deepseek-chat",
    models: [{ id: "deepseek/deepseek-chat" }]
});
const beforeSelects = collectSelects(beforeCard, []);
const refreshedSelects = collectSelects(refreshedCard, []);
const refreshedSession = refreshedSelects.find((item) => item.name === "session_pick");
const refreshedWorkdir = refreshedSelects.find((item) => item.name === "workdir_pick");
ok("刷新前旧目录无会话", !beforeSelects.some((item) => item.name === "session_pick"));
ok("刷新后出现新目录的会话", refreshedSession && refreshedSession.options.map((o) => o.value).join(",") === "ses_new", refreshedSession && JSON.stringify(refreshedSession.options));
ok("刷新后当前会话带 ✓", refreshedSession && refreshedSession.options[0].text.content.startsWith("✓"), refreshedSession && refreshedSession.options[0].text.content);
ok("刷新后当前会话被预选", refreshedSession && refreshedSession.initial_index === 1, refreshedSession && String(refreshedSession.initial_index));
ok("刷新后工作目录预选为新目录", refreshedWorkdir && refreshedWorkdir.initial_index === 1
    && refreshedWorkdir.options[0].text.content.startsWith("✓"), refreshedWorkdir && JSON.stringify(refreshedWorkdir.options));
ok("刷新后上下文展示新目录", cardText(refreshedCard).includes("/Users/me/Code/new"), cardText(refreshedCard).split("\n")[1]);

console.log("\nPASS " + pass + " FAIL " + fail);
process.exit(fail ? 1 : 0);
