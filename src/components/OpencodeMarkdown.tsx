import React, { useState } from 'react';

interface OpencodeMarkdownProps {
  content: string;
  accentColor: string;
  codeBg: string;
  borderColor: string;
  mutedColor: string;
  textColor: string;
}

function renderInline(text: string, accentColor: string, codeBg: string, borderColor: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 rounded text-[12px] font-mono"
          style={{
            backgroundColor: codeBg,
            color: accentColor,
            border: `1px solid ${borderColor}`,
          }}
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={key++} className="italic">
          {raw.slice(1, -1)}
        </em>
      );
    } else {
      tokens.push(raw);
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

const FencedCodeBlock: React.FC<{
  lang: string;
  code: string;
  codeBg: string;
  borderColor: string;
  mutedColor: string;
  textColor: string;
}> = ({ lang, code, codeBg, borderColor, mutedColor, textColor }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div
      className="my-2 overflow-hidden"
      style={{
        backgroundColor: codeBg,
        border: `1px solid ${borderColor}`,
      }}
    >
      <div
        className="flex items-center justify-between px-3 py-1 text-[11px]"
        style={{ borderBottom: `1px solid ${borderColor}`, color: mutedColor }}
      >
        <span>{lang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="cursor-pointer hover:opacity-100 opacity-80 transition-opacity"
          style={{ color: copied ? textColor : mutedColor }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre
        className="px-3 py-2.5 text-[12px] leading-5 overflow-x-auto font-mono"
        style={{ color: textColor }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const OpencodeMarkdown: React.FC<OpencodeMarkdownProps> = ({
  content,
  accentColor,
  codeBg,
  borderColor,
  mutedColor,
  textColor,
}) => {
  const blocks: React.ReactNode[] = [];
  const parts = content.split(/(```[a-zA-Z0-9._+-]*\n[\s\S]*?```)/g);
  let blockKey = 0;

  for (const part of parts) {
    if (!part) continue;
    const fenceMatch = part.match(/^```([a-zA-Z0-9._+-]*)\n([\s\S]*?)```$/);
    if (fenceMatch) {
      blocks.push(
        <FencedCodeBlock
          key={blockKey++}
          lang={fenceMatch[1]}
          code={fenceMatch[2].replace(/\n$/, '')}
          codeBg={codeBg}
          borderColor={borderColor}
          mutedColor={mutedColor}
          textColor={textColor}
        />
      );
      continue;
    }

    const lines = part.split('\n');
    let listItems: Array<{ ordered: boolean; text: string }> = [];

    const flushList = () => {
      if (listItems.length === 0) return;
      const ordered = listItems[0].ordered;
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag
          key={blockKey++}
          className={`my-1.5 space-y-1 pl-5 ${ordered ? 'list-decimal' : 'list-disc'}`}
          style={{ color: textColor }}
        >
          {listItems.map((li, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(li.text, accentColor, codeBg, borderColor)}
            </li>
          ))}
        </Tag>
      );
      listItems = [];
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushList();
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (hMatch) {
        flushList();
        const level = hMatch[1].length;
        blocks.push(
          <div
            key={blockKey++}
            className={
              level === 1
                ? 'text-sm font-semibold mt-3 mb-1'
                : level === 2
                ? 'text-[13px] font-semibold mt-2.5 mb-1'
                : 'text-[13px] font-medium mt-2 mb-0.5'
            }
            style={{ color: textColor }}
          >
            {renderInline(hMatch[2], accentColor, codeBg, borderColor)}
          </div>
        );
        continue;
      }

      const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
      if (bulletMatch) {
        if (listItems.length > 0 && listItems[0].ordered) flushList();
        listItems.push({ ordered: false, text: bulletMatch[1] });
        continue;
      }

      const numMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (numMatch) {
        if (listItems.length > 0 && !listItems[0].ordered) flushList();
        listItems.push({ ordered: true, text: numMatch[1] });
        continue;
      }

      flushList();
      blocks.push(
        <p key={blockKey++} className="my-1 leading-relaxed" style={{ color: textColor }}>
          {renderInline(rawLine, accentColor, codeBg, borderColor)}
        </p>
      );
    }
    flushList();
  }

  return <div className="space-y-0.5 break-words">{blocks}</div>;
};
