import { describe, it, expect } from 'vitest';
import { MAX_BPM, MIN_BPM } from './metronomeReducer';
import { VIEWER_CHROME_BACKDROP } from '@/utils/viewerToolbarLogic';
import { PAGE_INDICATOR_BAND_PX, letterboxBelowPage, viewerGeometry } from '@/lib/songbookGeometry';
import {
  BPM_DRAG_PX_PER_STEP,
  FLOATING_CONTROL_BOTTOM_PX,
  FLOATING_CONTROL_HEIGHT_PX,
  FLOATING_CONTROL_RIGHT_PX,
  METRONOME_CONTROL_COPY,
  bpmFromDrag,
  bpmStepForKey,
  isReadoutTap,
  READOUT_HOLD_MS,
  RULER_HALF_SPAN_BPM,
  RULER_PX_PER_BPM,
  readoutHoldBegins,
  readoutRulerShown,
  rulerMarks,
  floatingControlInset,
  floatingControlPlacement,
  floatingControlSize,
  floatingControlSurface,
  pagedBandPx,
  pagedControlGround,
} from './metronomeControlLogic';

describe('isReadoutTap', () => {
  it('is a tap when the tempo did not change and the pointer stayed under one step on both axes', () => {
    expect(isReadoutTap(0, 0, false)).toBe(true);
    expect(isReadoutTap(3, 3, false)).toBe(true);
    expect(isReadoutTap(-3, -3, false)).toBe(true);
  });

  it('is not a tap at one step of travel on either axis', () => {
    expect(isReadoutTap(4, 0, false)).toBe(false);
    expect(isReadoutTap(0, 4, false)).toBe(false);
    expect(isReadoutTap(-4, 0, false)).toBe(false);
    expect(isReadoutTap(0, -4, false)).toBe(false);
  });

  it('is not a tap when the tempo changed during the press', () => {
    expect(isReadoutTap(0, 0, true)).toBe(false);
  });
});

describe('isReadoutTap with a hold', () => {
  it('a hold is never a tap, even with no travel', () => {
    expect(isReadoutTap(0, 0, false, true)).toBe(false);
  });
});

describe('READOUT_HOLD_MS', () => {
  it('is 350', () => {
    expect(READOUT_HOLD_MS).toBe(350);
  });
});

describe('readoutHoldBegins', () => {
  it('true at 350 ms with the pointer still and the tempo unchanged', () => {
    expect(readoutHoldBegins(350, 0, 0, false)).toBe(true);
  });

  it('false before 350 ms', () => {
    expect(readoutHoldBegins(349, 0, 0, false)).toBe(false);
  });

  it('false once the pointer has travelled one drag step on either axis', () => {
    expect(readoutHoldBegins(350, 4, 0, false)).toBe(false);
    expect(readoutHoldBegins(350, 0, -4, false)).toBe(false);
  });

  it('true just under one step', () => {
    expect(readoutHoldBegins(350, 3, -3, false)).toBe(true);
  });

  it('false when the tempo already changed', () => {
    expect(readoutHoldBegins(350, 0, 0, true)).toBe(false);
  });
});

describe('readoutRulerShown', () => {
  it('hidden at rest', () => {
    expect(readoutRulerShown({ held: false, bpmChanged: false })).toBe(false);
  });

  it('shown while held', () => {
    expect(readoutRulerShown({ held: true, bpmChanged: false })).toBe(true);
  });

  it('shown once a slide has changed the tempo, without a hold', () => {
    expect(readoutRulerShown({ held: false, bpmChanged: true })).toBe(true);
  });
});

describe('the ruler scale', () => {
  it("RULER_PX_PER_BPM is the drag's step", () => {
    expect(RULER_PX_PER_BPM).toBe(BPM_DRAG_PX_PER_STEP);
  });

  it('RULER_HALF_SPAN_BPM is 30', () => {
    expect(RULER_HALF_SPAN_BPM).toBe(30);
  });
});

describe('rulerMarks', () => {
  it('at 120: ticks every 2 BPM from 90 to 150, labels at each 10, the centre at 120 px', () => {
    const marks = rulerMarks(120);
    expect(marks).toHaveLength(31);
    expect(marks[0]).toMatchObject({ bpm: 90, x: 0 });
    expect(marks.find((m) => m.bpm === 120)).toMatchObject({ x: 120 });
    expect(marks[30]).toMatchObject({ bpm: 150, x: 240 });
    const majors = marks.filter((m) => m.major);
    expect(majors.map((m) => m.bpm)).toEqual([90, 100, 110, 120, 130, 140, 150]);
    expect(majors.map((m) => m.label)).toEqual(['90', '100', '110', '120', '130', '140', '150']);
    expect(marks.filter((m) => !m.major).every((m) => m.label === undefined)).toBe(true);
  });

  it("at 125 the marks shift by the slide's distance", () => {
    const marks = rulerMarks(125);
    expect(marks[0]).toMatchObject({ bpm: 96, x: 4 });
    expect(marks.find((m) => m.bpm === 120)).toMatchObject({ x: 100 });
  });

  it('no mark below 20 or above 420', () => {
    expect(rulerMarks(30)[0]).toMatchObject({ bpm: 20, x: 80 });
    const high = rulerMarks(410);
    expect(high[high.length - 1]).toMatchObject({ bpm: 420, x: 160 });
  });
});

describe('bpmFromDrag (#710 ruling 3)', () => {
  it('one BPM per step of horizontal travel, to the right', () => {
    expect(BPM_DRAG_PX_PER_STEP).toBe(4);
    expect(bpmFromDrag(120, 40)).toBe(130);
    expect(bpmFromDrag(120, 80)).toBe(140);
  });

  it('and to the left', () => {
    expect(bpmFromDrag(120, -40)).toBe(110);
    expect(bpmFromDrag(120, -4)).toBe(119);
  });

  it('under one step of travel is not a drag: the tempo is unchanged', () => {
    expect(bpmFromDrag(120, 0)).toBe(120);
    expect(bpmFromDrag(120, 2)).toBe(120);
    expect(bpmFromDrag(120, -3)).toBe(120);
    expect(bpmFromDrag(120, 3.9)).toBe(120);
  });

  it('a partial step past a whole one does not count', () => {
    expect(bpmFromDrag(120, 7)).toBe(121);
    expect(bpmFromDrag(120, -7)).toBe(119);
  });

  it('clamps to the metronome range', () => {
    expect(bpmFromDrag(410, 400)).toBe(MAX_BPM);
    expect(bpmFromDrag(30, -400)).toBe(MIN_BPM);
    expect(bpmFromDrag(MAX_BPM, 4)).toBe(MAX_BPM);
    expect(bpmFromDrag(MIN_BPM, -4)).toBe(MIN_BPM);
  });
});

describe('bpmStepForKey (#710 ruling 3, arrow keys on the readout)', () => {
  it('ArrowRight is +1, ArrowLeft is -1, Shift makes it ten', () => {
    expect(bpmStepForKey('ArrowRight', false)).toBe(1);
    expect(bpmStepForKey('ArrowLeft', false)).toBe(-1);
    expect(bpmStepForKey('ArrowRight', true)).toBe(10);
    expect(bpmStepForKey('ArrowLeft', true)).toBe(-10);
  });

  it('every other key is not the readout\'s', () => {
    expect(bpmStepForKey('ArrowUp', false)).toBeNull();
    expect(bpmStepForKey(' ', false)).toBeNull();
    expect(bpmStepForKey('Escape', true)).toBeNull();
  });
});

describe('METRONOME_CONTROL_COPY (#710 ruling 4)', () => {
  it('names every control', () => {
    expect(METRONOME_CONTROL_COPY.play).toBe('Play');
    expect(METRONOME_CONTROL_COPY.pause).toBe('Pause');
    expect(METRONOME_CONTROL_COPY.options).toBe('Metronome options');
    expect(METRONOME_CONTROL_COPY.end).toBe('End metronome');
  });

  it('the readout\'s name carries the tempo and says how to change it', () => {
    expect(METRONOME_CONTROL_COPY.readout(120)).toBe('Tempo 120 BPM, drag or use arrow keys to change');
  });
});

describe('floatingControlSurface (#710 rulings 1 and 2)', () => {
  it('over a sheet: the standard chrome wash and the dark floating ink', () => {
    const s = floatingControlSurface('sheet');
    expect(s).toContain(VIEWER_CHROME_BACKDROP);
    expect(s.split(/\s+/)).toContain('viewer-floating-ink');
    expect(s).not.toContain('viewer-floating-ink-light');
  });

  it('over the editor page: the wash, and the ink follows the appearance', () => {
    const s = floatingControlSurface('editor');
    expect(s).toContain(VIEWER_CHROME_BACKDROP);
    expect(s).not.toContain('viewer-floating-ink');
  });

  it('over the dark ground under a letterboxed page: the wash and the light floating ink', () => {
    const s = floatingControlSurface('ground');
    expect(s).toContain(VIEWER_CHROME_BACKDROP);
    expect(s.split(/\s+/)).toContain('viewer-floating-ink-light');
  });

  it('in the phone dock: no wash and no ink of its own', () => {
    const s = floatingControlSurface('dock');
    expect(s).not.toContain('bg-black');
    expect(s).not.toContain('backdrop-blur');
    expect(s).not.toContain('viewer-floating-ink');
  });

  it('every surface is one round pill with no vertical padding (40px tall from its buttons)', () => {
    for (const ground of ['sheet', 'ground', 'editor', 'dock'] as const) {
      const classes = floatingControlSurface(ground).split(/\s+/);
      expect(classes).toContain('rounded-full');
      expect(classes.some(c => /^py-/.test(c) && c !== 'py-0')).toBe(false);
    }
  });
});

describe('pagedControlGround (#710 review): the paged viewer reads the ground from the letterbox', () => {
  // The control spans bottom-4 (16px) to 56px from the bottom of the viewer
  // body; the page is centred, so the letterbox under it is what the control
  // floats over when the gap is deep enough.
  it('the control\'s band is 16px up, 40px tall', () => {
    expect(FLOATING_CONTROL_BOTTOM_PX).toBe(16);
    expect(FLOATING_CONTROL_HEIGHT_PX).toBe(40);
  });

  it('no letterbox, or less than the control\'s midline: the sheet', () => {
    expect(pagedControlGround(0)).toBe('sheet');
    expect(pagedControlGround(15)).toBe('sheet');
    expect(pagedControlGround(35)).toBe('sheet');
  });

  it('a letterbox past the control\'s midline: the dark ground', () => {
    expect(pagedControlGround(36)).toBe('ground');
    expect(pagedControlGround(57)).toBe('ground');
    expect(pagedControlGround(85)).toBe('ground');
  });

  it('real viewports: a landscape Mac window and a 768×1024 iPad keep the sheet; current portrait iPads in the installed app are over the ground', () => {
    const ground = (w: number, h: number) => pagedControlGround(letterboxBelowPage(viewerGeometry(w, h), h));
    expect(ground(1192, 774)).toBe('sheet');   // landscape: the page fills the body
    expect(ground(768, 1024)).toBe('sheet');   // iPad 9.7: 15px letterbox
    expect(ground(834, 1194)).toBe('ground');  // iPad Pro 11, standalone: 57px
    expect(ground(820, 1180)).toBe('ground');  // iPad Air: 59px
    expect(ground(744, 1133)).toBe('ground');  // iPad mini: 85px
  });
});

describe('floatingControlInset (#823): the control clears the right edge on a portrait iPad', () => {
  it('keeps the 16px inset in landscape, so the control stays inside the page\'s bottom margin (#817)', () => {
    expect(FLOATING_CONTROL_RIGHT_PX).toBe(16);
    expect(floatingControlInset(1192, 774)).toBe(16);
    expect(floatingControlInset(1366, 1024)).toBe(16);
  });

  it('keeps 16px on a phone-size viewport (the dock, or a PDF on a phone)', () => {
    expect(floatingControlInset(390, 844)).toBe(16);
    expect(floatingControlInset(844, 390)).toBe(16);
    expect(floatingControlInset(507, 1024)).toBe(16); // iPad Split View: phone layout
  });

  it('moves in to 64px (about half an inch more) on a portrait viewport with a 600px+ short side', () => {
    expect(floatingControlInset(834, 1194)).toBe(64); // iPad Pro 11, standalone
    expect(floatingControlInset(768, 1024)).toBe(64);
    expect(floatingControlInset(600, 900)).toBe(64);  // the phone threshold's edge
  });
});

describe('floatingControlSize and floatingControlPlacement: larger and further in on a wide landscape screen', () => {
  it('large exactly where panels dock: landscape and at least 1000px wide', () => {
    expect(floatingControlSize(1920, 1080)).toBe('large');
    expect(floatingControlSize(1366, 1024)).toBe('large');
    expect(floatingControlSize(1000, 700)).toBe('large');
    expect(floatingControlSize(999, 700)).toBe('regular');
    expect(floatingControlSize(820, 1180)).toBe('regular'); // portrait iPad
    expect(floatingControlSize(844, 390)).toBe('regular'); // phone landscape
  });

  it('large sits 32px in from the right and bottom, 56px tall; regular keeps today\'s box', () => {
    expect(floatingControlPlacement(1920, 1080)).toEqual({ right: 32, bottom: 32, height: 56 });
    expect(floatingControlPlacement(820, 1180)).toEqual({ right: 64, bottom: 16, height: 40 });
    expect(floatingControlPlacement(390, 844)).toEqual({ right: 16, bottom: 16, height: 40 });
  });

  it('the PDF viewer\'s large control sits lower (16px up) so it stays below an engraved page\'s footer; BarStock keeps 32', () => {
    expect(floatingControlPlacement(1920, 1080, 'pdf')).toEqual({ right: 32, bottom: 16, height: 56 });
    expect(floatingControlPlacement(1366, 1024, 'pdf')).toEqual({ right: 32, bottom: 16, height: 56 });
    expect(floatingControlPlacement(1920, 1080, 'barstock')).toEqual({ right: 32, bottom: 32, height: 56 });
    expect(floatingControlPlacement(1920, 1080)).toEqual({ right: 32, bottom: 32, height: 56 });
    // Regular sizes are the same for both hosts.
    expect(floatingControlPlacement(820, 1180, 'pdf')).toEqual({ right: 64, bottom: 16, height: 40 });
    expect(floatingControlPlacement(390, 844, 'pdf')).toEqual({ right: 16, bottom: 16, height: 40 });
  });
});

describe('pagedControlGround reads the ground at the placement\'s midline', () => {
  it('a large control\'s midline is 60px up: a 57px letterbox is still sheet, 60px is ground', () => {
    const large = floatingControlPlacement(1920, 1080);
    expect(pagedControlGround(59, large)).toBe('sheet');
    expect(pagedControlGround(60, large)).toBe('ground');
  });

  it('with no placement the result is today\'s (midline 36px)', () => {
    expect(pagedControlGround(35)).toBe('sheet');
    expect(pagedControlGround(36)).toBe('ground');
    expect(pagedControlGround(36, floatingControlPlacement(390, 844))).toBe('ground');
  });
});

describe('pagedBandPx: the band the paged page reserves at its foot follows the control\'s placement', () => {
  it('regular sizes keep the indicator\'s band, so the pages are what they were', () => {
    expect(pagedBandPx(768, 1024)).toBe(PAGE_INDICATOR_BAND_PX);
    expect(pagedBandPx(820, 1180)).toBe(PAGE_INDICATOR_BAND_PX);
    expect(pagedBandPx(999, 700)).toBe(PAGE_INDICATOR_BAND_PX);
  });

  it('large sizes reserve the control\'s bottom, height and a 4px clearance', () => {
    expect(pagedBandPx(1920, 1080)).toBe(32 + 56 + 4);
    expect(pagedBandPx(1366, 1024)).toBe(92);
    expect(pagedBandPx(1000, 700)).toBe(92);
  });

  it('the control\'s top is never inside the page: the band reaches past it', () => {
    for (const [w, h] of [[1000, 700], [1192, 774], [1366, 1024], [1920, 1080], [2560, 1440]] as const) {
      const p = floatingControlPlacement(w, h);
      expect(pagedBandPx(w, h), `${w}x${h}`).toBeGreaterThanOrEqual(p.bottom + p.height);
      expect(pagedBandPx(w, h), `${w}x${h}`).toBeGreaterThanOrEqual(PAGE_INDICATOR_BAND_PX);
    }
    for (const [w, h] of [[768, 1024], [834, 1194], [390, 844], [844, 390]] as const) {
      const p = floatingControlPlacement(w, h);
      expect(pagedBandPx(w, h), `${w}x${h}`).toBeGreaterThanOrEqual(p.bottom + p.height);
    }
  });
});
