import { CheckCheck } from 'lucide-react';
import { Fragment } from 'react';

// WhatsApp formatting rendered as React nodes (never as HTML):
// *bold*, _italic_, ~strike~, http(s) links. A marker only counts when it opens and closes
// a word (no spaces right inside it, no letters right outside it), like WhatsApp does.
const TOKEN =
  /\*([^\s*](?:[^*\n]*?[^\s*])?)\*|_([^\s_](?:[^_\n]*?[^\s_])?)_|~([^\s~](?:[^~\n]*?[^\s~])?)~|(https?:\/\/[^\s<>"]+)/g;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const URL_TRAILING = /[.,;:!?)\]»”'"]+$/;

function parseInline(text, keyPrefix) {
  const nodes = [];
  const re = new RegExp(TOKEN.source, 'g');
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    const start = match.index;
    const key = `${keyPrefix}.${start}`;

    if (match[4] !== undefined) {
      const url = match[4].replace(URL_TRAILING, '');
      if (start > last) nodes.push(text.slice(last, start));
      nodes.push(
        <a key={key} href={url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-[#027eb5] underline underline-offset-2">
          {url}
        </a>,
      );
      last = start + url.length;
      re.lastIndex = last;
      continue;
    }

    const end = start + match[0].length;
    const before = start > 0 ? text[start - 1] : '';
    const after = end < text.length ? text[end] : '';
    if ((before && WORD_CHAR.test(before)) || (after && WORD_CHAR.test(after))) {
      re.lastIndex = start + 1;
      continue;
    }

    if (start > last) nodes.push(text.slice(last, start));
    if (match[1] !== undefined) nodes.push(<strong key={key} className="font-semibold">{parseInline(match[1], key)}</strong>);
    else if (match[2] !== undefined) nodes.push(<em key={key}>{parseInline(match[2], key)}</em>);
    else nodes.push(<s key={key}>{parseInline(match[3], key)}</s>);
    last = end;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Text of a WhatsApp message with its formatting and line breaks. */
export function WhatsAppText({ text, className = '' }) {
  const lines = String(text || '').split('\n');
  return (
    <div className={`whitespace-pre-wrap break-words ${className}`}>
      {lines.map((line, index) => (
        <Fragment key={index}>
          {index > 0 ? '\n' : null}
          {parseInline(line, `l${index}`)}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * One chat bubble on a WhatsApp-like wallpaper.
 * side="in": what the client sees (white, left). side="out": what the salon sent (green, right).
 */
export function ChatBubble({ text, time, side = 'in', className = '' }) {
  const incoming = side === 'in';
  return (
    <div className={`rounded-2xl bg-[#efeae2] p-3 sm:p-4 ${className}`}>
      <div
        className={`relative max-w-[94%] rounded-xl px-3 pb-1.5 pt-2 text-[0.9rem] leading-relaxed text-[#111b21] shadow-[0_1px_0.5px_rgb(11_20_26/0.13)] ${
          incoming ? 'mr-auto rounded-tl-sm bg-white' : 'ml-auto rounded-tr-sm bg-[#d9fdd3]'
        }`}
      >
        <WhatsAppText text={text} />
        {time ? (
          <p className="mt-1 flex items-center justify-end gap-1 text-[0.7rem] text-[#54656f]">
            {time}
            {incoming ? null : <CheckCheck aria-hidden="true" className="h-3.5 w-3.5 text-[#027eb5]" />}
          </p>
        ) : null}
      </div>
    </div>
  );
}
