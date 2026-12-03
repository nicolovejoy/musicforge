import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Row } from '@/components/ui/Row';
import { Sheet } from '@/components/ui/Sheet';
import { Toast } from '@/components/ui/Toast';
import { MicroLabel } from '@/components/ui/MicroLabel';

function AdditionalPrimitives() {
  const [selected, setSelected] = useState(false);
  const [sheet, setSheet] = useState<'normal' | 'wide' | null>(null);
  const [confirmation, setConfirmation] = useState(false);
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Badge>PDF</Badge>
        <Badge tone="muted">Muted</Badge>
        <Badge tone="accent">Live</Badge>
        <Badge tone="danger">Failed</Badge>
        <Badge shape="pill">Gm</Badge>
      </div>
      <Button>Reset row focus</Button>
      <div className="w-full">
        <Row state={selected ? 'selected' : 'rest'} onClick={() => setSelected(!selected)} ariaLabel="Select Autumn Leaves">Autumn Leaves</Row>
        <Row>Blue Bossa</Row>
      </div>
      <Button onClick={() => setSheet('normal')}>Open Set Break</Button>
      <Button onClick={() => setSheet('wide')}>Open Wide Set Break</Button>
      <Button onClick={() => setConfirmation(true)}>Show confirmation</Button>
      {confirmation && <Toast leading={<svg width="20" height="20" viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" fill="none" stroke="currentColor" /></svg>}>Added to rehearsal</Toast>}
      <Toast tone="danger">Could not save</Toast>
      {sheet && (
        <Sheet title="Set Break" subtitle="All of Me" wide={sheet === 'wide'} onClose={() => setSheet(null)}>
          <Input label="Break duration" defaultValue="15 minutes" />
          <Button onClick={() => setSheet(null)}>Done</Button>
        </Sheet>
      )}
    </>
  );
}

// Imported only by the standalone Vite E2E HTML fixture, never by App.
export function UiPrimitivesHarness() {
  return (
    <main className="flex flex-col gap-8 p-4">
      {(['paper', 'studio'] as const).map((ground) => (
        <section key={ground} data-testid={ground} data-ground={ground}
          className="flex flex-col items-start gap-4 bg-ground p-4 text-ink-strong">
          <Button>Reset focus</Button>
          <Input label="Title" className="w-64" placeholder="Song title"
            inputClassName="text-lg !placeholder-ink-dim"
            leading={<svg data-testid="enabled-icon" width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="6" /></svg>} />
          <Input aria-label="Search songs" className="w-64" placeholder="Search" />
          <Input label="Disabled title" className="w-64" disabled defaultValue="Unavailable"
            leading={<svg data-testid="disabled-icon" width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="6" /></svg>} />
          <MicroLabel>Section</MicroLabel>
          <Button variant="danger">Delete</Button>
          <AdditionalPrimitives />
        </section>
      ))}
    </main>
  );
}
