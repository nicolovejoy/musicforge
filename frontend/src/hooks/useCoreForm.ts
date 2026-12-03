// The form file of a Core for a reader that has no viewer to hold it: the Groove Sync follower (#1087).
// State and wiring only; where the form comes from is services/coreFormSource.ts.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CoreForm } from '@/lib/coreForm';
import { readCoreForm } from '@/services/coreFormSource';
import type { ScoreMirror } from '@/storage/scoreMirror';

/** The form of `sha256` (store, then network), or null. `pending` is derived at render time, as useDerivedChartLookup does:
 *  true from the first render with a new hash until its read settles. A rejection settles as null. Null hash: no read. */
export function useCoreForm(sha256: string | null, mirror: ScoreMirror | null): { form: CoreForm | null; pending: boolean } {
  // A settled read is stored WITH the hash it answered, so a caller acting on `pending` never sees a frame
  // where a new hash looks settled, and an answer for an old hash is never read as the new one's.
  const [settled, setSettled] = useState<{ sha256: string; form: CoreForm | null } | null>(null);
  // The device's store is read when the read starts; its identity is never a reason to read again.
  const mirrorRef = useRef(mirror);
  useLayoutEffect(() => {
    mirrorRef.current = mirror;
  });

  useEffect(() => {
    if (!sha256) return;
    let cancelled = false;
    const controller = new AbortController();
    readCoreForm(sha256, mirrorRef.current, controller.signal)
      .catch(() => null)
      .then((form) => {
        if (!cancelled) setSettled({ sha256, form });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [sha256]);

  const isSettled = sha256 !== null && settled?.sha256 === sha256;
  return { form: isSettled ? settled.form : null, pending: sha256 !== null && !isSettled };
}
