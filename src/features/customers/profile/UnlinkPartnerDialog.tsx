import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePortalVisibility } from '../../../components/shared/form/usePortalVisibility';
import './CustomerProfile.css';

export type UnlinkPartnerDialogProps = {
    partnerName: string;
    customerName: string;
    onKeep: () => void;
    onUnlink: () => void;
};

/**
 * "Unlink <partner>?" — the Network tab's own check before a link is removed
 * (it replaced the browser's confirm box, which is poor on a phone and in the
 * app). Same look as the delete check: Keep link is focused first so Enter
 * never unlinks, Esc keeps it, and it is a bottom sheet on a phone.
 */
export default function UnlinkPartnerDialog({ partnerName, customerName, onKeep, onUnlink }: UnlinkPartnerDialogProps) {
    const keepRef = useRef<HTMLButtonElement>(null);
    const portalRef = useRef<HTMLDivElement>(null);
    usePortalVisibility(portalRef);
    useEffect(() => {
        keepRef.current?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onKeep(); } };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [onKeep]);

    return createPortal(
        <div ref={portalRef} className="cl cp">
            <div className="cp-cf-back" onClick={onKeep} aria-hidden="true" />
            <div className="cp-cf-wrap">
                <div className="cp-cf" role="alertdialog" aria-modal="true" aria-labelledby="nw-ul-title" aria-describedby="nw-ul-text">
                    <h2 id="nw-ul-title">Unlink {partnerName}?</h2>
                    <p id="nw-ul-text">{partnerName} stays in Customers. Only the link between {customerName} and {partnerName} is removed.</p>
                    <div className="cp-cf-act">
                        <button type="button" ref={keepRef} className="cl-btn" onClick={onKeep}>Keep link</button>
                        <button type="button" className="cl-btn danger" onClick={onUnlink}>Unlink</button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
