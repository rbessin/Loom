import { useEffect, useRef, useState } from "react";

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

/** A number box that commits on Enter/blur; Escape reverts. */
export function NumberField({ value, onCommit, int, testId }: { value: number; onCommit: (v: number) => void; int?: boolean; testId?: string }) {
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  const commit = () => {
    // Allow simple arithmetic like "32*3" or "100/2".
    let v: number;
    try {
      v = /^[\d\s+\-*/().eE]+$/.test(text) ? Number(Function(`"use strict";return (${text})`)()) : Number(text);
    } catch {
      v = NaN;
    }
    if (!Number.isFinite(v)) return setText(fmt(value));
    if (int) v = Math.round(v);
    if (v !== value) onCommit(v);
    else setText(fmt(value));
  };
  return (
    <input
      className="num"
      value={text}
      onFocus={(e) => {
        focused.current = true;
        e.currentTarget.select();
      }}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setText(fmt(value));
          focused.current = false;
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      data-testid={testId}
    />
  );
}

/** A text box that commits on Enter/blur. */
export function TextField({ value, onCommit, multiline, placeholder, list, testId }: { value: string; onCommit: (v: string) => void; multiline?: boolean; placeholder?: string; list?: string; testId?: string }) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  const props = {
    value: text,
    placeholder,
    onFocus: () => (focused.current = true),
    onBlur: () => {
      focused.current = false;
      if (text !== value) onCommit(text);
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(e.target.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      e.stopPropagation();
      if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) e.currentTarget.blur();
      if (e.key === "Escape") {
        setText(value);
        focused.current = false;
        e.currentTarget.blur();
      }
    },
    "data-testid": testId,
  };
  return multiline ? <textarea className="text" rows={3} {...props} /> : <input className="text" list={list} {...props} />;
}

/**
 * Drag horizontally on a label to change a number. `begin` / `end` bracket the drag so the
 * session merges it into one undo step.
 */
export function makeScrub(get: () => number, set: (v: number) => void, step: number, begin: () => void, end: () => void) {
  return (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const start = get();
    let moved = false;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      if (!moved) begin();
      moved = true;
      const k = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
      set(start + Math.round(dx) * step * k);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      if (moved) end();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
}
