"use client";
import * as React from "react";

/** Marks canvas text for Movable: a press on it edits the text instead of starting a drag. */
export const EDITABLE_TEXT_SELECTOR = '[contenteditable="plaintext-only"]';

type Props = {
  value: string;
  editable?: boolean;
  onChange?: (v: string) => void;
  style?: React.CSSProperties;
  multiline?: boolean;
  placeholder?: string;
  onFocus?: () => void;
  /** What a screen reader calls the field while it is editable, e.g. "Headline, screen 2". */
  label?: string;
  /**
   * Style of the words between asterisks ("Your *whole* day"): one word set
   * apart by colour and face, as the best decks do. While the text is being
   * edited the asterisks show; everywhere else (canvas, thumbnails, export)
   * the marked words are drawn in this style and the asterisks are hidden.
   */
  emphasis?: React.CSSProperties;
};

const EMPHASIS = /\*([^*\n]+)\*/g;

/** Writes `text` into `el`, the *marked* words as styled spans (no HTML is parsed). */
function paint(el: HTMLElement, text: string, emphasis: React.CSSProperties | undefined) {
  if (!emphasis || !text.includes("*")) {
    el.textContent = text;
    return;
  }
  el.textContent = "";
  let last = 0;
  for (const m of text.matchAll(EMPHASIS)) {
    if (m.index > last) el.append(text.slice(last, m.index));
    const span = document.createElement("span");
    span.textContent = m[1];
    Object.assign(span.style, emphasis);
    el.append(span);
    last = m.index + m[0].length;
  }
  if (last < text.length) el.append(text.slice(last));
}

/** Canvas copy that is edited in place. Read-only (and exported as plain text) unless `editable`. */
export function EditableText({ value, editable, onChange, style, multiline = false, placeholder, onFocus, label, emphasis }: Props) {
  const ref = React.useRef<HTMLDivElement>(null);
  // True while this element's own input is being committed.
  const typing = React.useRef(false);
  // The text last written into the element (its DOM text lacks the asterisks).
  const painted = React.useRef<string | null>(null);
  const emphasisKey = JSON.stringify(emphasis ?? null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const incoming = value || "";
    if (document.activeElement !== el && painted.current === incoming && el.dataset.emphasis === emphasisKey) return;
    if (document.activeElement === el ? el.textContent === incoming : false) return;
    // The element's own typing is left as typed while it has focus: rewriting
    // it would move the caret, and a cleared translation would refill with its
    // fallback mid-edit. A value that arrives any other way (the project file
    // changed on disk, Undo) replaces it even then. Otherwise the canvas would
    // keep showing text the project no longer holds, and the next keystroke
    // would save that stale text over the change.
    if (document.activeElement === el && typing.current) return;
    if (document.activeElement === el) el.textContent = incoming;
    else paint(el, incoming, emphasis);
    painted.current = incoming;
    el.dataset.emphasis = emphasisKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- emphasisKey stands for emphasis
  }, [value, emphasisKey]);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    if (!onChange) return;
    // A cleared contenteditable keeps a placeholder <br>, which innerText
    // reports as "\n"; that would save a blank line instead of clearing.
    const raw = e.currentTarget.textContent ? e.currentTarget.innerText : "";
    const text = (raw || "").replace(/\u00a0/g, " ");
    typing.current = true;
    onChange(multiline ? text : text.replace(/\n/g, ""));
    // React commits this edit before the next task, so any value that arrives
    // after it came from somewhere else.
    setTimeout(() => { typing.current = false; }, 0);
  };

  return (
    <div
      ref={ref}
      // Per-text base direction: RTL copy (ar, he, fa, ur) keeps its
      // punctuation on the correct side without flipping LTR locales.
      dir="auto"
      // Plain text only: pasted or dropped rich text would otherwise keep its
      // colours and fonts on the canvas while the export uses the plain copy.
      contentEditable={editable ? "plaintext-only" : false}
      suppressContentEditableWarning
      // A bare contenteditable <div> has no role, so assistive tech would
      // announce nothing. Read-only copies (thumbnails, export) stay plain text.
      role={editable ? "textbox" : undefined}
      aria-multiline={editable ? multiline : undefined}
      aria-label={editable ? label : undefined}
      data-placeholder={editable ? placeholder : undefined}
      onInput={handleInput}
      onFocus={(e) => {
        // Editing shows the asterisks around emphasised words.
        if (emphasis && e.currentTarget.textContent !== (value || "")) e.currentTarget.textContent = value || "";
        onFocus?.();
      }}
      onBlur={(e) => {
        // Edits skip syncing while focused; catch up so the canvas shows what
        // will export (e.g. clearing a translation falls back to English).
        paint(e.currentTarget, value || "", emphasis);
        painted.current = value || "";
      }}
      onKeyDown={(e) => {
        if (!multiline && e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onMouseDown={(e) => {
        // Allow text editing without starting an Rnd drag.
        if (editable) {
          e.stopPropagation();
          onFocus?.();
        }
      }}
      onPointerDown={(e) => {
        if (editable) e.stopPropagation();
      }}
      style={{
        outline: "none",
        whiteSpace: multiline ? "pre-wrap" : "nowrap",
        cursor: editable ? "text" : "default",
        ...style,
      }}
    />
  );
}
