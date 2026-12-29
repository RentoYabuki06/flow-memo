/** 入力欄の編集操作。どれも「範囲を置き換える」形で返し、ブラウザーの取り消し履歴に載せる。 */
import { QUESTION_TAG } from "./tags";
import { findTags, OL_RE, tagKey, UL_RE } from "./text";

export type Edit = { from: number; to: number; insert: string; selStart: number; selEnd: number };

const lineStart = (s: string, at: number) => s.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (s: string, at: number) => (s.indexOf("\n", at) === -1 ? s.length : s.indexOf("\n", at));

/** リストの行で改行したら次の項目を続ける。空の項目ならリストを終える。 */
export function continueList(text: string, at: number): Edit | null {
  const start = lineStart(text, at);
  const line = text.slice(start, lineEnd(text, at));
  const empty = /^[ \t\u3000]*(?:[-*・]|\d{1,3}[.．)）])[ \t\u3000]+$/u.exec(line);
  if (empty && at === start + line.length) return { from: start, to: at, insert: "", selStart: start, selEnd: start };
  const ul = UL_RE.exec(line);
  const ol = OL_RE.exec(line);
  const mark = ul?.[0] ?? (ol ? ol[0].replace(/\d+/, String(Number(ol[1]) + 1)) : null);
  if (mark === null || at < start + (ul ?? ol)![0].length) return null;
  const insert = `\n${mark}`;
  return { from: at, to: at, insert, selStart: at + insert.length, selEnd: at + insert.length };
}

/** 選択行を 箇条書き → 番号付き → 解除 の順に切り替える。 */
export function cycleList(text: string, from: number, to: number): Edit {
  const start = lineStart(text, from);
  const end = lineEnd(text, to);
  const lines = text.slice(start, end).split("\n");
  const bare = (l: string) => l.replace(/^[ \t\u3000]*(?:[-*・]|\d{1,3}[.．)）])[ \t\u3000]+/u, "");
  const first = lines[0]!;
  const next = /^[ \t\u3000]*[-*・][ \t\u3000]/u.test(first) ? "ol" : /^[ \t\u3000]*\d{1,3}[.．)）][ \t\u3000]/u.test(first) ? "none" : "ul";
  const insert = lines.map((l, i) => (next === "ul" ? `- ${bare(l)}` : next === "ol" ? `${i + 1}. ${bare(l)}` : bare(l))).join("\n");
  const sel = start + insert.length;
  return { from: start, to: end, insert, selStart: from === to ? sel : start, selEnd: sel };
}

export function toggleBold(text: string, from: number, to: number): Edit {
  const picked = text.slice(from, to);
  if (text.slice(from - 2, from) === "**" && text.slice(to, to + 2) === "**")
    return { from: from - 2, to: to + 2, insert: picked, selStart: from - 2, selEnd: to - 2 };
  return { from, to, insert: `**${picked}**`, selStart: from + 2, selEnd: to + 2 };
}

export type Trigger = { kind: "tag" | "memo"; from: number; to: number; query: string };

/** カーソル直前の「#…」「@…」を候補表示のきっかけとして読む。 */
export function findTrigger(text: string, at: number): Trigger | null {
  const head = text.slice(Math.max(0, at - 60), at);
  const m = /(?<![A-Za-z0-9０-９_/&#＃@＠.])([#＃@＠])([^\s#＃@＠、。]*)$/u.exec(head);
  if (!m) return null;
  return { kind: /[#＃]/u.test(m[1]!) ? "tag" : "memo", from: at - m[0].length, to: at, query: m[2]! };
}

/** 末尾に「#問い」を付け外しする。カーソルは動かさず、そのまま書き続けられる。 */
export function toggleQuestion(text: string, at: number): Edit {
  const tag = findTags(text).find((t) => tagKey(t.path) === QUESTION_TAG);
  if (!tag) {
    const insert = `${/\s$/u.test(text) ? "" : " "}#${QUESTION_TAG}`;
    return { from: text.length, to: text.length, insert, selStart: at, selEnd: at };
  }
  const from = text[tag.start - 1] === " " ? tag.start - 1 : tag.start;
  const caret = at <= from ? at : Math.max(from, at - (tag.end - from));
  return { from, to: tag.end, insert: "", selStart: caret, selEnd: caret };
}
