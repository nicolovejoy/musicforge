/**
 * #389: one-second "Changing key to A (concert G)" capsule over the chart.
 * Same fixed top-centre wrapper as GrooveSyncJoinBadge (safe-area aware),
 * same capsule style as the follower's "Key: X" toast. Never interactive —
 * pointer-events-none so it can't eat a tap on the chart.
 */
export function KeyChangeCapsule({ label }: { label: string }) {
  return (
    <div className="fixed top-2 left-0 right-0 z-50 flex justify-center pt-[env(safe-area-inset-top)] pointer-events-none">
      <div
        role="status"
        data-testid="key-change-capsule"
        className="mx-4 px-4 py-2 bg-forge-500/90 backdrop-blur-md rounded-full text-on-accent text-sm font-medium shadow-lg animate-in fade-in slide-in-from-top-2 duration-300"
      >
        {label}
      </div>
    </div>
  );
}
