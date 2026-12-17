/**
 * Guarda de contraste do `StatusBadge` único (F8 · P6, revisão P1). O texto de cada um dos 6 tons
 * tem de passar o AA de texto normal (≥ 4,5:1 — o rótulo tem 11px, abaixo do "texto grande")
 * contra o fundo REAL do badge: a cor de fundo translúcida composta sobre o branco dos cartões e
 * sobre o fundo da página (`--color-bg`), o pior caso. Os valores vêm das classes do componente e
 * dos tokens de `globals.css` — mudar um dos dois sem manter o contraste quebra este teste.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { STATUS_TONE_CLASSES, type StatusTone } from "../status-badge";

const CSS = readFileSync(join(__dirname, "..", "..", "..", "globals.css"), "utf8");

function token(name: string): [number, number, number] {
  const match = CSS.match(new RegExp(`--color-${name}:\\s*#([0-9a-fA-F]{6})\\s*;`));
  if (!match) throw new Error(`token --color-${name} sem valor hex em globals.css`);
  const hex = match[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: number[]) =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (fg: number[], alpha: number, base: number[]) =>
  fg.map((c, i) => c * alpha + base[i] * (1 - alpha));

function parse(tone: StatusTone) {
  const classes = STATUS_TONE_CLASSES[tone];
  const bg = classes.match(/(?:^|\s)bg-([a-z-]+)\/(\d+)(?:\s|$)/);
  const text = classes.match(/(?:^|\s)text-([a-z-]+)(?:\s|$)/);
  if (!bg || !text) throw new Error(`tom ${tone}: classes inesperadas (${classes})`);
  return { bg: token(bg[1]), alpha: Number(bg[2]) / 100, text: token(text[1]) };
}

const BASES = { "cartão branco": [255, 255, 255], "fundo da página": token("bg") };
const TONES: StatusTone[] = ["green", "amber", "red", "neutral", "indigo", "blue"];

describe("contraste do StatusBadge (AA, ≥ 4,5:1)", () => {
  it.each(TONES)("%s", (tone) => {
    const { bg, alpha, text } = parse(tone);
    for (const [where, base] of Object.entries(BASES)) {
      const ratio = contrast(text, over(bg, alpha, base));
      expect({ tone, where, ok: ratio >= 4.5, ratio: ratio.toFixed(2) }).toMatchObject({
        ok: true,
      });
    }
  });
});
