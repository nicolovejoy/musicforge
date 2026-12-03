import type { ChartRendition } from '@/types/chartRendition';
import type { AvailableOptions, ChartOptionsRegistry } from '@/types/catalog';
import { renditionTags, type RenditionTagOptions } from '@/hooks/historyCardLabels';
import { shortChipLabel } from '@/utils/renditionChipLogic';

interface RenditionChipsProps {
  rendition: ChartRendition | undefined;
  registry?: ChartOptionsRegistry | null;
  availableOptions?: AvailableOptions | null;
  catalogTempoBpm?: number | null;
  catalogTimeSignature?: string | null;
  omitTempo?: boolean;
  fallbackLang?: string;
  fallbackTempo?: number | null;
  fallbackTimeSig?: string | null;
  defaultsKnown?: boolean;
  className?: string;
}

/** Render non-default rendition fields (lyrics language, tempo/time-sig
 *  overrides, chart-options registry toggles + choices) as small
 *  pill-shaped chips. Used on history cards (#103) and setlist rows.
 *  All chip-formatting + default-detection lives in renditionTags. */
export function RenditionChips({
  rendition,
  className,
  ...tagOpts
}: RenditionChipsProps) {
  const tags = renditionTags(rendition, tagOpts satisfies RenditionTagOptions);
  if (tags.length === 0) return null;
  return (
    <span className={`inline-flex flex-wrap gap-1 ${className ?? ''}`}>
      {tags.map((tag, i) => {
        const short = shortChipLabel(tag.kind, tag.text, tag.option);
        // A plain <span> cannot reliably carry a name via aria-label, so a
        // shortened chip paints the short label (hidden from assistive tech)
        // and carries the full text in an sr-only span. `title` stays for
        // mouse hover. An unshortened chip is just its text.
        return (
          <span
            key={i}
            className={`px-2 py-0.5 text-xs rounded-full bg-surface border border-line ${tag.className}`}
            title={tag.text}
          >
            {short === tag.text ? (
              tag.text
            ) : (
              <>
                <span aria-hidden="true">{short}</span>
                <span className="sr-only">{tag.text}</span>
              </>
            )}
          </span>
        );
      })}
    </span>
  );
}
