import { useEffect, useRef, useState } from 'react';
import { renderPdfPages, type PdfPagesOptions } from './renderPdfPages';

export type PdfPagesProps = {
  url: string;
  /** How wide the pages are, as a percentage of the box (the viewer's zoom). */
  zoom: number;
  options?: PdfPagesOptions;
  /** Class names for the pages' wrapper and the note, so each screen keeps its own look. */
  classNames: { pages: string; note: string };
  /** Called once if the PDF can't be shown (so the viewer can offer another way). */
  onFail?: () => void;
};

/** A PDF's pages, drawn here, as wide as the zoom says. While it loads it says so; if it can't, it says that and links out. */
export default function PdfPages({ url, zoom, options, classNames, onFail }: PdfPagesProps) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const failed = useRef(onFail);
  failed.current = onFail;
  const optionsKey = JSON.stringify(options ?? {});

  useEffect(() => {
    let current = true;
    setState('loading');
    renderPdfPages(url, () => current, options)
      .then((pages) => {
        if (!current) return;
        host.current?.replaceChildren(...pages);
        setState('ready');
      })
      .catch(() => { if (current) { setState('failed'); failed.current?.(); } });
    return () => { current = false; };
    // `options` is compared by value through optionsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, optionsKey]);

  return (
    <>
      {state === 'loading' ? <p className={classNames.note} role="status">Opening the PDF…</p> : null}
      {state === 'failed' ? (
        <p className={classNames.note} role="alert">
          This PDF can’t be shown here. <a href={url} target="_blank" rel="noreferrer">Open it in a new tab</a>
        </p>
      ) : null}
      <div ref={host} className={classNames.pages} style={{ width: `${zoom}%` }} />
    </>
  );
}
