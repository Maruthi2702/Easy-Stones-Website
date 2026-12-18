import { useCallback, useEffect, useState } from 'react';
import { RECEIPT_PARAM, receiptIdIn } from '../../utils/receiptLink';
import { OPEN_SALES_TAB_EVENT } from '../../utils/salesTabEvent';

/**
 * The receipt a link names (2026-12-17): `/sales?tab=card_receipts&receipt=<id>`, from a push or an email about one receipt.
 * Read when the page opens and again when the app is asked to show this tab while it's already open (a tapped push, which
 * has put the address in place first) or the browser goes back. `clear()` takes the receipt out of the address once it has been
 * shown, so a reload doesn't open it again. Only receipt ids are ever read (src/utils/receiptLink.ts).
 */
const read = () => (typeof window === 'undefined' ? '' : receiptIdIn(window.location.search));

export function useReceiptLink(): { linkedId: string; clear: () => void } {
  const [linkedId, setLinkedId] = useState(read);
  useEffect(() => {
    const sync = () => setLinkedId(read());
    window.addEventListener('popstate', sync);
    window.addEventListener(OPEN_SALES_TAB_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(OPEN_SALES_TAB_EVENT, sync);
    };
  }, []);
  const clear = useCallback(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has(RECEIPT_PARAM)) {
        url.searchParams.delete(RECEIPT_PARAM);
        window.history.replaceState(window.history.state, '', url);
      }
    } catch { /* an address we can't edit: the receipt just stays in it */ }
    setLinkedId('');
  }, []);
  return { linkedId, clear };
}
