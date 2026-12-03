/**
 * The name a copied setlist gets (#548). One rule for every copy path:
 * `SetlistContext.duplicateSetlist` and `SetlistViewer`'s Copy write it; the
 * Add to Setlist modal's Copy to add reports it via `onAdded`.
 */
export function copiedSetlistName(sourceName: string | undefined): string {
  return sourceName ? `${sourceName} (Copy)` : 'Copied Setlist';
}
