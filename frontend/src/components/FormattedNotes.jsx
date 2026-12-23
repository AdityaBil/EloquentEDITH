import { Fragment } from "react";

const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
const BULLET_RE = /^[-*•]\s+(.*)$/;

function renderInline(text, keyPrefix) {
  const nodes = [];
  let lastIndex = 0;
  let match;
  INLINE_RE.lastIndex = 0;

  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(
        <strong key={`${keyPrefix}-strong-${match.index}`} className="note-strong">
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      nodes.push(
        <em key={`${keyPrefix}-em-${match.index}`} className="note-em">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.map((node, index) =>
    typeof node === "string" ? <Fragment key={`${keyPrefix}-t-${index}`}>{node}</Fragment> : node,
  );
}

/**
 * Safe, XSS-free Markdown-lite renderer for model notes.
 * Supports bullet lists (- / * / •), **bold**, and *italic*.
 * Builds React elements directly — never uses dangerouslySetInnerHTML.
 */
export default function FormattedNotes({ text, className = "" }) {
  if (text === null || text === undefined) return null;

  const raw = String(text).replace(/\r\n/g, "\n").trim();
  if (!raw) return null;

  const lines = raw.split("\n");
  const blocks = [];
  let list = null;

  const flushList = () => {
    if (list && list.items.length > 0) {
      blocks.push(list);
    }
    list = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    const bullet = line.match(BULLET_RE);

    if (bullet) {
      if (!list) list = { type: "ul", items: [] };
      list.items.push(bullet[1]);
      continue;
    }

    flushList();

    if (!line) continue;
    blocks.push({ type: "p", text: line });
  }
  flushList();

  if (blocks.length === 0) return null;

  return (
    <div className={`formatted-notes ${className}`.trim()}>
      {blocks.map((block, blockIndex) => {
        if (block.type === "ul") {
          return (
            <ul key={`b-${blockIndex}`}>
              {block.items.map((item, itemIndex) => (
                <li key={`b-${blockIndex}-i-${itemIndex}`}>
                  {renderInline(item, `b-${blockIndex}-i-${itemIndex}`)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={`b-${blockIndex}`}>{renderInline(block.text, `b-${blockIndex}`)}</p>
        );
      })}
    </div>
  );
}
