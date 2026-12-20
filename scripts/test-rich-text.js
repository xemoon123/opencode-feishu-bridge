"use strict";
/**
 * 飞书富文本 post → Markdown 转换与 OpenCode 附件拼装回归测试：
 *   node scripts/test-rich-text.js
 */
const path = require("node:path");
const rt = require(path.join(__dirname, "..", "dist", "rich-text.js"));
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
function parse(obj) {
    return rt.parsePostContent(JSON.stringify(obj));
}
// ── 纯文本与标题 ─────────────────────────────────────────────────────────────
const plain = parse({ zh_cn: { title: "", content: [[{ tag: "text", text: "hello" }]] } });
ok("解析成功", plain.ok === true);
ok("纯文本 Markdown 保持原文", plain.markdown === "hello", plain.markdown);
ok("无图片时 images 为空", plain.images.length === 0);
const titled = parse({ zh_cn: { title: "周报", content: [[{ tag: "text", text: "正文" }]] } });
ok("标题转 Markdown 一级标题", titled.markdown.startsWith("# 周报\n\n"), titled.markdown);
ok("多段落用空行分隔", parse({ zh_cn: { content: [[{ tag: "text", text: "a" }], [{ tag: "text", text: "b" }]] } }).markdown === "a\n\nb");
// ── 样式 / 链接 / @ / 其他标签 ───────────────────────────────────────────────
const styled = parse({ zh_cn: { content: [[
    { tag: "text", text: "bold", style: ["bold"] },
    { tag: "text", text: "it", style: ["italic"] },
    { tag: "text", text: "u", style: ["underline"] },
    { tag: "text", text: "del", style: ["lineThrough"] },
]] } });
ok("bold 转 **", styled.markdown.includes("**bold**"), styled.markdown);
ok("italic 转 *", styled.markdown.includes("*it*"), styled.markdown);
ok("underline 转 <u>", styled.markdown.includes("<u>u</u>"), styled.markdown);
ok("lineThrough 转 ~~", styled.markdown.includes("~~del~~"), styled.markdown);
const linkAt = parse({ zh_cn: { content: [[
    { tag: "a", text: "链接", href: "https://example.com", style: ["bold"] },
    { tag: "at", user_name: "Tom", user_id: "ou_x" },
    { tag: "emotion", emoji_type: "SMILE" },
]] } });
ok("链接转 Markdown", linkAt.markdown.includes("[**链接**](https://example.com)"), linkAt.markdown);
ok("at 优先使用 user_name", linkAt.markdown.includes("@Tom"), linkAt.markdown);
ok("emotion 保留类型", linkAt.markdown.includes("[表情:SMILE]"), linkAt.markdown);
const atOnlyId = parse({ zh_cn: { content: [[{ tag: "at", user_id: "@_user_1" }]] } });
ok("at 无 user_name 时使用 user_id", atOnlyId.markdown === "@_user_1", atOnlyId.markdown);
const hr = parse({ zh_cn: { content: [[{ tag: "hr" }]] } });
ok("hr 转分割线", hr.markdown === "---", hr.markdown);
// ── 代码块 ───────────────────────────────────────────────────────────────────
const code = parse({ zh_cn: { content: [[{ tag: "code_block", language: "GO", text: "func main() {}" }]] } });
ok("code_block 转围栏并小写语言", code.markdown === "```go\nfunc main() {}\n```", code.markdown);
const tricky = parse({ zh_cn: { content: [[{ tag: "code_block", language: "JS", text: "const s = ```;\n" }]] } });
ok("代码内容含反引号时自动加长围栏", tricky.markdown.startsWith("````js\n"), tricky.markdown);
// ── 图片占位与顺序 ───────────────────────────────────────────────────────────
const withImages = parse({ zh_cn: { content: [
    [{ tag: "text", text: "见图" }],
    [{ tag: "img", image_key: "img_a" }],
    [{ tag: "img", image_key: "img_b" }],
] } });
ok("图片转 Markdown 图片占位", withImages.markdown.includes("![图片](feishu-image-1)"), withImages.markdown);
ok("第二张图片序号递增", withImages.markdown.includes("![图片](feishu-image-2)"), withImages.markdown);
ok("图片 key 按顺序收集", withImages.images.map((x) => x.imageKey).join(",") === "img_a,img_b");
ok("空 image_key 被忽略", parse({ zh_cn: { content: [[{ tag: "img", image_key: "" }]] } }).images.length === 0);
const withFilenames = rt.applyImageFilenames(withImages.markdown, [
    { placeholder: "feishu-image-1", filename: "feishu-image-1.png" },
    { placeholder: "feishu-image-2", filename: "feishu-image-2.jpg" },
]);
ok("图片占位替换为真实文件名", withFilenames.includes("![图片](feishu-image-1.png)") && withFilenames.includes("![图片](feishu-image-2.jpg)"), withFilenames);
ok("applyImageFilenames 不改动普通 Markdown", rt.applyImageFilenames("**hi**", []) === "**hi**");
// ── 结构兼容：包装层 / 英文 locale / content_v2 / md 标签 ───────────────────
const wrapped = rt.parsePostContent(JSON.stringify({ post: { zh_cn: { content: [[{ tag: "text", text: "wrapped" }]] } } }));
ok("兼容 {post:{zh_cn:...}} 包装", wrapped.ok && wrapped.markdown === "wrapped", wrapped.markdown);
const en = parse({ en_us: { title: "Title", content: [[{ tag: "text", text: "body" }]] } });
ok("回退到 en_us locale", en.ok && en.markdown === "# Title\n\nbody", en.markdown);
const v2 = rt.parsePostContent("{}", [[{ tag: "md", text: "**v2**" }]]);
ok("结构化 content 缺失时使用 content_v2 兜底", v2.ok && v2.markdown === "**v2**", v2.markdown);
const mdImages = parse({ zh_cn: { content: [[{ tag: "md", text: "前 ![alt](img_xyz) 后" }]] } });
ok("md 标签中的图片语法转为附件占位", mdImages.markdown === "前 ![图片](feishu-image-1) 后" && mdImages.images[0].imageKey === "img_xyz", mdImages.markdown);
ok("无法解析时返回 ok=false", rt.parsePostContent("not-json").ok === false);
// ── 单独图片消息 ─────────────────────────────────────────────────────────────
const imgMsg = rt.parseImageMessageContent(JSON.stringify({ image_key: "img_single" }));
ok("单独图片消息解析成功", imgMsg.ok === true);
ok("单独图片消息生成图片占位 Markdown", imgMsg.markdown === "![图片](feishu-image-1)", imgMsg.markdown);
ok("单独图片消息收集 image_key", imgMsg.images.length === 1 && imgMsg.images[0].imageKey === "img_single" && imgMsg.images[0].placeholder === "feishu-image-1");
ok("单独图片消息兼容对象入参", rt.parseImageMessageContent({ image_key: "img_obj" }).ok === true);
ok("图片消息缺少 image_key 返回失败", rt.parseImageMessageContent("{}").ok === false && rt.parseImageMessageContent("bad").ok === false);
// ── OpenCode message parts ──────────────────────────────────────────────────
const pureParts = rt.buildOpenCodeMessageParts("hello", undefined);
ok("纯文本 parts 与旧行为一致", JSON.stringify(pureParts) === JSON.stringify([{ type: "text", text: "hello" }]), JSON.stringify(pureParts));
const attParts = rt.buildOpenCodeMessageParts("see", [{ mime: "image/png", filename: "feishu-image-1.png", url: "data:image/png;base64,AAA" }]);
ok("带附件时追加 file part", attParts.length === 2 && attParts[0].type === "text" && attParts[1].type === "file" && attParts[1].mime === "image/png" && attParts[1].url.startsWith("data:image/png;base64,"), JSON.stringify(attParts));
ok("无文本时只发图片 part", rt.buildOpenCodeMessageParts("", [{ mime: "image/jpeg", url: "data:image/jpeg;base64,AAA" }]).length === 1);
ok("非法附件被忽略", rt.buildOpenCodeMessageParts("x", [{ mime: "image/png" }, null, { url: "data:" }]).length === 1);
ok("空文本空附件返回空数组", rt.buildOpenCodeMessageParts("", []).length === 0);
// ── 图片 MIME 识别 ───────────────────────────────────────────────────────────
ok("content-type 优先", rt.resolveImageMime("image/jpeg; charset=binary", Buffer.from([])) === "image/jpeg");
ok("image/jpg 归一为 image/jpeg", rt.resolveImageMime("image/jpg", Buffer.from([])) === "image/jpeg");
ok("未知 content-type 时嗅探 PNG", rt.resolveImageMime("application/octet-stream", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) === "image/png");
ok("嗅探 JPEG", rt.sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])) === "image/jpeg");
ok("嗅探 GIF", rt.sniffImageMime(Buffer.from("GIF89a", "ascii")) === "image/gif");
ok("嗅探 WebP", rt.sniffImageMime(Buffer.from("RIFFxxxxWEBP", "ascii")) === "image/webp");
ok("无法识别返回空串", rt.resolveImageMime("text/plain", Buffer.from("hello")) === "");
ok("扩展名映射", rt.imageExtension("image/png") === "png" && rt.imageExtension("image/jpeg") === "jpg" && rt.imageExtension("image/webp") === "webp" && rt.imageExtension("image/x-icon") === "img");
console.log("");
console.log("PASS " + pass + " FAIL " + fail);
process.exit(fail === 0 ? 0 : 1);