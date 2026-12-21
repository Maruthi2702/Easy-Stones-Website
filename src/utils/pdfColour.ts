/**
 * A pdf-lib colour made the first time a PDF asks for it, not when the server loads (2026-12-21). On a Lambda,
 * pdf-lib is loaded on first use (src/lambda/lazyPackage.ts), and a file-level `const INK = rgb(…)` would load it
 * during every cold start for the few routes that write a PDF.
 *
 *   const INK = pdfColour(0.07, 0.07, 0.07);   …   page.drawText(t, { color: INK() })
 */
import { rgb } from 'pdf-lib';
import type { RGB } from 'pdf-lib';

export function pdfColour(red: number, green: number, blue: number): () => RGB {
  let made: RGB | undefined;
  return () => (made ??= rgb(red, green, blue));
}
