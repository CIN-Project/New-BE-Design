// Formatting for STAAH / CMS description text (room descriptions, rate inclusions). It comes either as
// HTML (<p>, <ul>/<ol>/<li>, <strong>/<b>, <em>/<i>, <u>, <br>, <span>, <h1>–<h6>, <div>, tables,
// sometimes <img>) or as plain text with line breaks and "•" / "-" / "1." bullets. parseRichText turns
// either into paragraphs, headings and lists of inline runs. RichText renders them as React elements:
// never innerHTML, so CMS text can't inject markup. Only the formatting tags above are kept; scripts,
// styles, images, iframes, forms and every attribute (links, inline styles, classes) are dropped,
// keeping their text where they have any.

const HTML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  times: "×",
  rupee: "₹",
  euro: "€",
  pound: "£",
};

/** Decodes named/numeric HTML entities without relying on `document` (runs during SSR too). */
export function decodeHtmlEntities(text = "") {
  return String(text)
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => HTML_ENTITIES[name.toLowerCase()] ?? match);
}

// Tags whose content is dropped entirely.
const DROP_WITH_CONTENT = new Set(["script", "style", "head", "title", "iframe", "object", "embed", "svg", "noscript", "template", "select", "textarea", "button"]);
// Void tags (no closing tag).
const VOID_TAGS = new Set(["br", "img", "hr", "input", "meta", "link", "wbr", "source", "area", "col", "base", "embed"]);
// Tags that start a new block. Everything not listed here is inline (its text is kept).
const BLOCK_TAGS = new Set(["p", "div", "section", "article", "header", "footer", "blockquote", "pre", "address", "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "dl", "dt", "dd", "center", "form", "fieldset", "main", "aside", "nav"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const INLINE_MARKS = { strong: "strong", b: "strong", em: "em", i: "em", u: "u", ins: "u" };

// A plain-text list item: "• text", "- text", "* text", "▪ text", "1. text", "1) text", "a) text".
const BULLET_LINE = /^\s*(?:[•●▪◦·○■□►▸➤✓✔*–—-]\s*|(\d+|[a-z])[.)]\s+)(\S[\s\S]*)$/i;

/** HTML → a tree of { tag, children } / { text } nodes. Unclosed tags are closed at the end. */
function parseHtmlTree(html) {
  const root = { tag: "#root", children: [] };
  const stack = [root];
  const tokens = String(html).match(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|<|[^<]+/g) || [];
  let skipping = null; // tag whose content is being dropped
  for (const token of tokens) {
    if (token.startsWith("<!--")) continue;
    const tagMatch = token.match(/^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/);
    if (!tagMatch || token === "<") {
      if (!skipping) stack[stack.length - 1].children.push({ text: decodeHtmlEntities(token) });
      continue;
    }
    const closing = tagMatch[1] === "/";
    const tag = tagMatch[2].toLowerCase();
    if (skipping) {
      if (closing && tag === skipping) skipping = null;
      continue;
    }
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && !VOID_TAGS.has(tag) && !token.endsWith("/>")) skipping = tag;
      continue;
    }
    if (closing) {
      const index = stack.map((n) => n.tag).lastIndexOf(tag);
      if (index > 0) stack.length = index;
      continue;
    }
    const node = { tag, children: [] };
    stack[stack.length - 1].children.push(node);
    // An <li> directly inside another open <li> (no </li>) closes the first.
    if (tag === "li" && stack[stack.length - 1].tag === "li") {
      stack[stack.length - 1].children.pop();
      stack.pop();
      stack[stack.length - 1].children.push(node);
    }
    if (!VOID_TAGS.has(tag) && !token.endsWith("/>")) stack.push(node);
  }
  return root;
}

// Inline runs: { text, marks: Set<"strong"|"em"|"u"> } or { br: true }.
function trimRuns(runs) {
  const out = runs.filter((r) => r.br || r.text !== "");
  while (out.length && (out[0].br || !out[0].text.trim())) out.shift();
  while (out.length && (out[out.length - 1].br || !out[out.length - 1].text.trim())) out.pop();
  if (out[0] && !out[0].br) out[0] = { ...out[0], text: out[0].text.replace(/^\s+/, "") };
  const last = out.length - 1;
  if (out[last] && !out[last].br) out[last] = { ...out[last], text: out[last].text.replace(/\s+$/, "") };
  return out;
}

function runsText(runs) {
  return runs.map((r) => (r.br ? " " : r.text)).join("").replace(/\s+/g, " ").trim();
}

/** HTML tree → blocks: { type: "p" | "h", runs } and { type: "ul" | "ol", items: runs[] }. */
function htmlToBlocks(root) {
  const blocks = [];
  let current = [];
  const flush = () => {
    const runs = trimRuns(current);
    if (runs.length) blocks.push({ type: "p", runs });
    current = [];
  };
  const collectInline = (node, marks, into) => {
    for (const child of node.children) {
      if (child.text !== undefined) {
        into.push({ text: child.text.replace(/\s+/g, " "), marks });
      } else if (child.tag === "br") {
        into.push({ br: true });
      } else if (child.tag === "ul" || child.tag === "ol") {
        // A list nested in an item: its items continue that item's text.
        for (const li of child.children.filter((c) => c.tag === "li")) {
          into.push({ br: true }, { text: "– ", marks });
          collectInline(li, marks, into);
        }
      } else {
        const mark = INLINE_MARKS[child.tag];
        collectInline(child, mark ? new Set([...marks, mark]) : marks, into);
      }
    }
  };
  const walk = (node, marks) => {
    for (const child of node.children) {
      if (child.text !== undefined) {
        current.push({ text: child.text.replace(/\s+/g, " "), marks });
        continue;
      }
      const tag = child.tag;
      if (tag === "br") {
        current.push({ br: true });
      } else if (tag === "ul" || tag === "ol") {
        flush();
        const items = [];
        for (const li of child.children) {
          const runs = [];
          if (li.tag === "li") collectInline(li, marks, runs);
          else if (li.text !== undefined && li.text.trim()) runs.push({ text: li.text, marks });
          const trimmed = trimRuns(runs);
          if (trimmed.length) items.push(trimmed);
        }
        if (items.length) blocks.push({ type: tag, items });
      } else if (tag === "li") {
        // A stray <li> outside a list.
        flush();
        const runs = [];
        collectInline(child, marks, runs);
        const trimmed = trimRuns(runs);
        if (trimmed.length) blocks.push({ type: "ul", items: [trimmed] });
      } else if (HEADING_TAGS.has(tag)) {
        flush();
        const runs = [];
        collectInline(child, marks, runs);
        const trimmed = trimRuns(runs);
        if (trimmed.length) blocks.push({ type: "h", runs: trimmed });
      } else if (tag === "hr") {
        flush();
      } else if (BLOCK_TAGS.has(tag)) {
        flush();
        walk(child, marks);
        flush();
      } else {
        const mark = INLINE_MARKS[tag];
        walk(child, mark ? new Set([...marks, mark]) : marks);
      }
    }
  };
  walk(root, new Set());
  flush();
  return blocks;
}

/** Plain text → blocks: bullet lines become lists, other lines paragraphs. */
function plainToBlocks(text) {
  const blocks = [];
  const lines = decodeHtmlEntities(text).replace(/\r\n?/g, "\n").split("\n");
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const bullet = raw.match(BULLET_LINE);
    if (bullet) {
      const type = bullet[1] ? "ol" : "ul";
      const runs = [{ text: bullet[2].replace(/\s+/g, " ").trim(), marks: new Set() }];
      const last = blocks[blocks.length - 1];
      if (last && last.type === type) last.items.push(runs);
      else blocks.push({ type, items: [runs] });
    } else {
      blocks.push({ type: "p", runs: [{ text: line, marks: new Set() }] });
    }
  }
  return blocks;
}

const looksLikeHtml = (text) => /<\/?[a-zA-Z][a-zA-Z0-9]*(\s[^>]*)?\/?>/.test(text);

/** Description text (HTML or plain) → blocks. */
export function parseRichText(text = "") {
  // STAAH sometimes sends markup escaped inside the HTML (`&lt;img src=…&gt;&lt;/li&gt;`), which would
  // otherwise show as literal "<img …>" text once decoded: escaped tags are treated as real tags, so
  // they're kept or dropped like any other tag.
  const source = String(text ?? "").replace(
    /&lt;(\/?[a-zA-Z][a-zA-Z0-9]*(?:\s(?:(?!&gt;)[\s\S])*?)?\/?)&gt;/g,
    (_, inner) => `<${inner.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")}>`,
  );
  if (!source.trim()) return [];
  return looksLikeHtml(source) ? htmlToBlocks(parseHtmlTree(source)) : plainToBlocks(source);
}

/** Description text → its list items / paragraphs as plain strings (rate-card inclusion lists). */
export function richTextItems(text = "") {
  const blocks = parseRichText(text);
  const listItems = blocks.flatMap((b) => (b.type === "ul" || b.type === "ol" ? b.items.map(runsText) : []));
  if (listItems.length) return listItems.filter(Boolean);
  return blocks.map((b) => runsText(b.runs || [])).filter(Boolean);
}

/** Description text → one plain line (previews, alt text). */
export function richTextPlain(text = "") {
  return parseRichText(text)
    .map((b) => (b.runs ? runsText(b.runs) : b.items.map(runsText).join(" • ")))
    .filter(Boolean)
    .join(" ");
}

function renderRuns(runs, keyPrefix) {
  return runs.map((run, i) => {
    const key = `${keyPrefix}-${i}`;
    if (run.br) return <br key={key} />;
    let node = run.text;
    if (run.marks.has("u")) node = <u>{node}</u>;
    if (run.marks.has("em")) node = <em>{node}</em>;
    if (run.marks.has("strong")) node = <strong>{node}</strong>;
    return <span key={key}>{node}</span>;
  });
}

/** Renders description text (HTML or plain) with its paragraphs, headings and lists. */
export function RichText({ text, className = "" }) {
  const blocks = parseRichText(text);
  if (!blocks.length) return null;
  return (
    <div className={`be-rich-text${className ? ` ${className}` : ""}`}>
      {blocks.map((block, i) => {
        if (block.type === "ul" || block.type === "ol") {
          const List = block.type;
          return (
            <List key={i}>
              {block.items.map((runs, j) => (
                <li key={j}>{renderRuns(runs, `${i}-${j}`)}</li>
              ))}
            </List>
          );
        }
        if (block.type === "h") {
          return (
            <p key={i} className="be-rich-text-heading">
              {renderRuns(block.runs, i)}
            </p>
          );
        }
        return <p key={i}>{renderRuns(block.runs, i)}</p>;
      })}
    </div>
  );
}
