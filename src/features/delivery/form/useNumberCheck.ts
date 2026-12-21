import { useEffect, useState } from 'react';
import { checkDeliveryNumber, type NumberCheck } from '../../../api/deliveryNumber';
import { numberKey } from '../../../utils/deliveryNumber';

/**
 * Asks the server, as a number is typed, whether it is already on the schedule (any branch,
 * any day, Pending included). It waits for a pause in typing, drops an answer that no longer
 * matches the box, and says nothing when it can't be asked: the save checks again.
 * `skip` is for a number that hasn't changed from the ticket being edited.
 */
export function useNumberCheck(
  { number, deliveryType, excludeId, skip = false }: { number: string; deliveryType: string; excludeId?: string; skip?: boolean },
  { delayMs = 400 }: { delayMs?: number } = {}
): NumberCheck | null {
  const key = skip ? '' : numberKey(number);
  const [answer, setAnswer] = useState<(NumberCheck & { asked: string }) | null>(null);

  useEffect(() => {
    if (!key) return undefined;
    const asked = `${deliveryType}|${key}|${excludeId || ''}`;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      checkDeliveryNumber({ number, deliveryType, excludeId }, controller.signal)
        .then((found) => { if (!controller.signal.aborted) setAnswer(found ? { ...found, asked } : null); });
    }, delayMs);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, number, deliveryType, excludeId, delayMs]);

  const wanted = `${deliveryType}|${key}|${excludeId || ''}`;
  return key && answer?.asked === wanted ? answer : null;
}
