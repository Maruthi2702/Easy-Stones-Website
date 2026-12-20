import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Camera, FileText, Images, Loader2, X } from 'lucide-react';
import { photoSummary, uploadingCount } from '../visitPhotos';
import type { Assistant } from '../useAssistant';

/**
 * The visit card's Photos row (2026-12-20; mockup: the "Adding photos" board of "Voice assistant redesign mockup"): a thumbnail per
 * photo or PDF with a spinner until it is uploaded and a ✕ to take it off, and the Add photos button, lit when the rep asked by voice.
 */
export function PhotosRow({ a }: { a: Assistant }) {
  const s = a.state;
  const saving = s.phase === 'saving';
  const n = s.photos.length;
  return (
    <div className="va-vrow va-photos" role="listitem">
      <div className="va-photos-head">
        <span className="va-vrow-label">Photos</span>
        <span className={`va-vrow-value${n ? '' : ' is-empty'}`}>{photoSummary(s.photos)}</span>
      </div>
      <div className="va-photos-strip">
        {s.photos.map((p, i) => (
          <div key={p.id} className="va-thumb">
            {p.kind === 'image'
              ? <img src={p.data} alt={`Photo ${i + 1}`} />
              : <span className="va-thumb-file"><FileText size={22} aria-hidden="true" /><small>{p.name}</small></span>}
            {p.status === 'uploading' && <span className="va-thumb-busy" aria-label="Uploading"><Loader2 size={20} className="va-spin" aria-hidden="true" /></span>}
            {!saving && (
              <button type="button" className="va-thumb-x" aria-label={`Remove ${p.kind === 'image' ? 'photo' : 'file'} ${i + 1}`} onClick={() => a.removePhoto(p.id)}>
                <X size={12} strokeWidth={3} aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        <button type="button" className={`va-photos-add${s.photoHint ? ' is-lit' : ''}${n ? '' : ' is-first'}`} disabled={saving} onClick={() => a.openPhotos('visit')}>
          <Camera size={20} aria-hidden="true" />{n ? 'Add' : 'Add photos'}
        </button>
      </div>
      {s.photoNote && <p className="va-photos-note" role="status">{s.photoNote}</p>}
      {saving && uploadingCount(s.photos) > 0 && <p className="va-photos-note">Finishing the photos before saving…</p>}
    </div>
  );
}

/**
 * The Add photos sheet: Take a photo (the camera), Choose photos (several at once) or Attach a PDF or file. Each is a hidden file box
 * opened by the tap itself, as iOS asks; the camera and library are the iPhone's own, so no new app build is needed.
 */
export function AddPhotosSheet({ a }: { a: Assistant }) {
  const s = a.state;
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  if (!s.picking) return null;
  const where = s.picking === 'saved' ? 'To the visit you just saved' : s.customer ? `To your visit at ${[s.customer.label, s.customer.city].filter(Boolean).join(' · ')}` : 'To this visit';
  const take = (input: HTMLInputElement) => { a.addFiles(Array.from(input.files || [])); input.value = ''; };
  return createPortal(
    <div className="va-ap-wrap fm-tokens">
      <button type="button" className="va-ap-scrim" aria-label="Close Add photos" tabIndex={-1} onClick={a.closePhotos} />
      <div className="va-ap" role="dialog" aria-modal="true" aria-labelledby="va-ap-title">
        <div className="va-ap-grab" aria-hidden="true"><span /></div>
        <div className="va-ap-head">
          <div>
            <h2 id="va-ap-title" className="va-ap-title">Add photos</h2>
            <p className="va-ap-sub">{where}</p>
          </div>
          <button type="button" className="fm-close" aria-label="Close" title="Close" onClick={a.closePhotos}><X size={18} strokeWidth={2.4} aria-hidden="true" /></button>
        </div>
        <div className="va-ap-tiles">
          <button type="button" className="va-ap-tile is-main" onClick={() => camera.current?.click()}>
            <span className="va-ap-icon"><Camera size={24} aria-hidden="true" /></span>
            <span><strong>Take a photo</strong><small>Opens the camera</small></span>
          </button>
          <button type="button" className="va-ap-tile" onClick={() => library.current?.click()}>
            <span className="va-ap-icon"><Images size={24} aria-hidden="true" /></span>
            <span><strong>Choose photos</strong><small>Pick several at once</small></span>
          </button>
        </div>
        <button type="button" className="va-ap-row" onClick={() => file.current?.click()}>
          <FileText size={20} aria-hidden="true" /><span>Attach a PDF or file</span>
        </button>
        <p className="va-ap-fine">Photos upload right away and save with the visit.</p>
        <input ref={camera} className="va-ap-input" type="file" accept="image/*" capture="environment" aria-label="Take a photo" onChange={(e) => take(e.currentTarget)} />
        <input ref={library} className="va-ap-input" type="file" accept="image/*" multiple aria-label="Choose photos" onChange={(e) => take(e.currentTarget)} />
        <input ref={file} className="va-ap-input" type="file" accept="image/*,application/pdf" multiple aria-label="Attach a PDF or file" onChange={(e) => take(e.currentTarget)} />
      </div>
    </div>,
    document.body
  );
}
