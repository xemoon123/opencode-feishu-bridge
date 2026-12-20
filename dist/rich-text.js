"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parsePostContent = parsePostContent;
exports.parseImageMessageContent = parseImageMessageContent;
exports.applyImageFilenames = applyImageFilenames;
exports.buildOpenCodeMessageParts = buildOpenCodeMessageParts;
exports.resolveImageMime = resolveImageMime;
exports.sniffImageMime = sniffImageMime;
exports.imageExtension = imageExtension;
/**
 * 飞书富文本（post）→ Markdown 的纯函数集合（不依赖 config / SDK，便于单测）。
 * - 支持标题、段落、text 样式、链接、@、图片、视频、表情、分割线、代码块、md 标签。
 * - 图片不把 base64 塞进正文：正文里保留 ![图片](feishu-image-N) 占位，图片作为 OpenCode
 *   file part 附件单独发送；下载后再用 applyImageFilenames 把占位换成真实文件名。
 */
const IMAGE_PLACEHOLDER_PREFIX = "feishu-image-";
const KNOWN_IMAGE_EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp"
};
function pickPostDocument(payload) {
    if (!payload || typeof payload !== "object") {
        return null;
    }
    if (payload.post && typeof payload.post === "object") {
        return pickPostDocument(payload.post);
    }
    if (Array.isArray(payload.content)) {
        return {
            title: typeof payload.title === "string" ? payload.title : "",
            content: payload.content
        };
    }
    for (const locale of ["zh_cn", "en_us"]) {
        const doc = payload[locale];
        if (doc && typeof doc === "object" && Array.isArray(doc.content)) {
            return {
                title: typeof doc.title === "string" ? doc.title : "",
                content: doc.content
            };
        }
    }
    for (const doc of Object.values(payload)) {
        if (doc && typeof doc === "object" && Array.isArray(doc.content)) {
            return {
                title: typeof doc.title === "string" ? doc.title : "",
                content: doc.content
            };
        }
    }
    return null;
}
function codeFenceFor(code) {
    let longest = 0;
    const matches = String(code).match(/`+/g) || [];
    for (const run of matches) {
        longest = Math.max(longest, run.length);
    }
    return "`".repeat(Math.max(3, longest + 1));
}
function applyTextStyles(rawText, style) {
    let text = rawText === null || rawText === undefined ? "" : String(rawText);
    if (!text.trim()) {
        return text;
    }
    const styles = Array.isArray(style) ? style : [];
    if (styles.includes("bold")) {
        text = "**" + text + "**";
    }
    if (styles.includes("italic")) {
        text = "*" + text + "*";
    }
    if (styles.includes("underline")) {
        text = "<u>" + text + "</u>";
    }
    if (styles.includes("lineThrough")) {
        text = "~~" + text + "~~";
    }
    return text;
}
function registerImage(imageKey, ctx) {
    const key = typeof imageKey === "string" ? imageKey.trim() : "";
    if (!key) {
        return "";
    }
    ctx.imageSeq += 1;
    const placeholder = IMAGE_PLACEHOLDER_PREFIX + String(ctx.imageSeq);
    ctx.images.push({ index: ctx.imageSeq, imageKey: key, placeholder });
    return "![图片](" + placeholder + ")";
}
function renderMarkdownTag(rawText, ctx) {
    const source = rawText === null || rawText === undefined ? "" : String(rawText);
    if (!source) {
        return "";
    }
    return source.replace(/!\[([^\]]*)\]\((img_[^)\s]+)\)/g, (_match, _alt, imageKey) => registerImage(imageKey, ctx));
}
function renderNode(node, ctx) {
    if (!node || typeof node !== "object") {
        return "";
    }
    const tag = typeof node.tag === "string" ? node.tag : "";
    if (tag === "text") {
        return applyTextStyles(node.text, node.style);
    }
    if (tag === "a") {
        const labelRaw = node.text !== undefined ? node.text : node.href;
        const label = applyTextStyles(labelRaw, node.style).replace(/\]/g, "\\]");
        const href = typeof node.href === "string" ? node.href.trim() : "";
        return href ? "[" + label + "](" + href + ")" : label;
    }
    if (tag === "at") {
        const name = String(node.user_name || node.user_id || "").trim().replace(/^@+/, "");
        return name ? "@" + name : "";
    }
    if (tag === "img") {
        return registerImage(node.image_key, ctx);
    }
    if (tag === "media") {
        return "[视频]";
    }
    if (tag === "emotion") {
        const emoji = typeof node.emoji_type === "string" ? node.emoji_type.trim() : "";
        return emoji ? "[表情:" + emoji + "]" : "[表情]";
    }
    if (tag === "hr") {
        return "---";
    }
    if (tag === "code_block") {
        const code = node.text === null || node.text === undefined ? "" : String(node.text);
        const language = String(node.language || "").trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, "");
        const fence = codeFenceFor(code);
        return fence + language + "\n" + code + "\n" + fence;
    }
    if (tag === "md") {
        return renderMarkdownTag(node.text, ctx);
    }
    if (typeof node.text === "string") {
        return applyTextStyles(node.text, node.style);
    }
    return "";
}
/**
 * 解析飞书 post 消息的 content（或 query 接口返回的 content_v2 兜底），返回 Markdown 与图片列表。
 * @param {string|object} rawContent message.content（JSON 字符串或对象）
 * @param {string|object|Array} [fallbackContentV2] 可选的 content_v2（结构化 content 解析失败时兜底）
 */
function parsePostContent(rawContent, fallbackContentV2) {
    let payload = null;
    if (typeof rawContent === "string") {
        if (rawContent.trim()) {
            try {
                payload = JSON.parse(rawContent);
            }
            catch {
                payload = null;
            }
        }
    }
    else if (rawContent && typeof rawContent === "object") {
        payload = rawContent;
    }
    let doc = pickPostDocument(payload);
    if (!doc && fallbackContentV2 !== undefined && fallbackContentV2 !== null) {
        let v2 = fallbackContentV2;
        if (typeof v2 === "string") {
            try {
                v2 = JSON.parse(v2);
            }
            catch {
                v2 = null;
            }
        }
        if (Array.isArray(v2)) {
            doc = { title: "", content: v2 };
        }
        else {
            doc = pickPostDocument(v2);
        }
    }
    if (!doc) {
        return { ok: false, error: "无法解析富文本消息内容" };
    }
    const title = typeof doc.title === "string" ? doc.title.trim() : "";
    const ctx = { images: [], imageSeq: 0 };
    const blocks = [];
    if (title) {
        blocks.push("# " + title);
    }
    for (const paragraph of doc.content) {
        if (!Array.isArray(paragraph)) {
            continue;
        }
        let rendered = "";
        for (const node of paragraph) {
            rendered += renderNode(node, ctx);
        }
        if (rendered.trim()) {
            blocks.push(rendered);
        }
    }
    return {
        ok: true,
        title,
        markdown: blocks.join("\n\n"),
        images: ctx.images
    };
}
/** 解析单独的飞书图片消息（message_type=image）的 content，返回图片占位 Markdown 与图片列表。 */
function parseImageMessageContent(rawContent) {
    let payload = null;
    if (typeof rawContent === "string") {
        if (rawContent.trim()) {
            try {
                payload = JSON.parse(rawContent);
            }
            catch {
                payload = null;
            }
        }
    }
    else if (rawContent && typeof rawContent === "object") {
        payload = rawContent;
    }
    const imageKey = payload && typeof payload === "object" && typeof payload.image_key === "string"
        ? payload.image_key.trim()
        : "";
    if (!imageKey) {
        return { ok: false, error: "图片消息缺少 image_key" };
    }
    return {
        ok: true,
        markdown: "![图片](feishu-image-1)",
        images: [{ index: 1, imageKey, placeholder: "feishu-image-1" }]
    };
}
/** 把 Markdown 里的图片占位 ![图片](feishu-image-N) 替换为真实附件文件名。 */
function applyImageFilenames(markdown, images) {
    let output = typeof markdown === "string" ? markdown : "";
    for (const image of Array.isArray(images) ? images : []) {
        if (!image || typeof image.placeholder !== "string" || typeof image.filename !== "string") {
            continue;
        }
        if (!image.placeholder || !image.filename) {
            continue;
        }
        output = output.split("](" + image.placeholder + ")").join("](" + image.filename + ")");
    }
    return output;
}
/** 构造 OpenCode 的 message parts：文本 part + 图片 file part（纯文本时与旧行为完全一致）。 */
function buildOpenCodeMessageParts(message, attachments) {
    const parts = [];
    if (typeof message === "string" && message.length > 0) {
        parts.push({ type: "text", text: message });
    }
    for (const attachment of Array.isArray(attachments) ? attachments : []) {
        if (!attachment || typeof attachment !== "object") {
            continue;
        }
        if (typeof attachment.mime !== "string" || typeof attachment.url !== "string") {
            continue;
        }
        const part = { type: "file", mime: attachment.mime, url: attachment.url };
        if (typeof attachment.filename === "string" && attachment.filename) {
            part.filename = attachment.filename;
        }
        parts.push(part);
    }
    return parts;
}
function sniffImageMime(buffer) {
    if (!buffer || typeof buffer.length !== "number") {
        return "";
    }
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
        return "image/png";
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return "image/jpeg";
    }
    if (bytes.length >= 6) {
        const header = bytes.subarray(0, 6).toString("ascii");
        if (header === "GIF87a" || header === "GIF89a") {
            return "image/gif";
        }
    }
    if (bytes.length >= 12) {
        const riff = bytes.subarray(0, 4).toString("ascii");
        const webp = bytes.subarray(8, 12).toString("ascii");
        if (riff === "RIFF" && webp === "WEBP") {
            return "image/webp";
        }
    }
    return "";
}
function resolveImageMime(contentType, buffer) {
    const raw = String(contentType || "").split(";")[0].trim().toLowerCase();
    if (raw === "image/jpg") {
        return "image/jpeg";
    }
    if (raw.startsWith("image/")) {
        return raw;
    }
    return sniffImageMime(buffer);
}
function imageExtension(mime) {
    const normalized = String(mime || "").toLowerCase();
    return KNOWN_IMAGE_EXTENSIONS[normalized] || "img";
}