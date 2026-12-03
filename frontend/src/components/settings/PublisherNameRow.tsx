// Bundle redesign, Task 11: the Settings "Publisher name" row. A chart's
// canonical id is `publisher/song-id`; the account claims the publisher half
// here, once, first come first served. Shows the claimed slug, or an input +
// Claim button. Not a SettingsRow: it does not open a sheet.
import { useState } from 'react';
import { usePublisher } from '@/hooks/usePublisher';
import { isValidPublisherSlug } from '@/services/publishers';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';

export const PUBLISHER_HELP = 'Your charts travel in bundles as publisher/song. Lowercase letters, digits and hyphens.';

export function PublisherNameRow({ defaultDisplayName }: { defaultDisplayName: string }) {
  const { publisher, loading, error: loadError, claim } = usePublisher();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slug = draft.trim();
  const canClaim = isValidPublisherSlug(slug) && !busy;

  const onClaim = async () => {
    if (!canClaim) return;
    setBusy(true);
    setError(null);
    try {
      await claim(slug, defaultDisplayName);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not claim that name.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="p-4 bg-surface rounded-none border-2 border-line space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-ink-hover">Publisher name</span>
        {publisher && <span className="text-accent-ink">{publisher.slug}</span>}
      </div>
      <p className="text-xs text-ink-muted">{PUBLISHER_HELP}</p>
      {loadError && !publisher && <p role="alert" className="text-xs text-danger">{loadError}</p>}
      {!loading && !loadError && !publisher && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => { e.preventDefault(); void onClaim(); }}
        >
          <Input
            aria-label="Publisher name"
            className="flex-1"
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setError(null); }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={32}
          />
          <Button type="submit" disabled={!canClaim}>Claim</Button>
        </form>
      )}
      {/* Once a publisher is known (e.g. claim() found the account's existing
          slug), the slug says it; a stale claim error would contradict it. */}
      {error && !publisher && <p role="alert" className="text-xs text-danger">{error}</p>}
    </section>
  );
}
