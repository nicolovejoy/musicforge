import { describe, it, expect, vi } from 'vitest';

// api.ts imports the real Firebase `auth`; only the error class is wanted here.
vi.mock('../firebase', () => ({ auth: { currentUser: null } }));

import { RenderLilypondHttpError } from './api';
import { lilypondFailureForDisplay, lilypondOpenFailure, reportLilypondOpenFailure } from './lilypondOpenFailureLogic';
import { OWN_LILYPOND_NOT_AVAILABLE_YET } from './renderChartCopy';

describe('lilypondOpenFailure', () => {
  it('a 403 from the render route is a plain notice in our own words, not the server text', () => {
    const refused = new RenderLilypondHttpError('LilyPond rendering is not enabled for this account yet.', 403);
    expect(lilypondOpenFailure(refused)).toEqual({ tone: 'notice', text: OWN_LILYPOND_NOT_AVAILABLE_YET });
    expect(OWN_LILYPOND_NOT_AVAILABLE_YET).toBe('Your own LilyPond charts are not available yet.');
  });

  it('a 422 compile failure keeps the danger toast and the server message', () => {
    const failed = new RenderLilypondHttpError('LilyPond compilation failed\nerror: bad', 422);
    expect(lilypondOpenFailure(failed)).toEqual({ tone: 'danger', text: 'LilyPond compilation failed\nerror: bad' });
  });

  it('a 403 that did not come from the render route (a Drive read) stays a danger toast', () => {
    const drive = Object.assign(new Error('Drive refused the read'), { status: 403 });
    expect(lilypondOpenFailure(drive)).toEqual({ tone: 'danger', text: 'Drive refused the read' });
  });

  it('any other failure is a danger toast with its message', () => {
    expect(lilypondOpenFailure(new Error('Connect your storage to open this chart.'))).toEqual({ tone: 'danger', text: 'Connect your storage to open this chart.' });
    expect(lilypondOpenFailure('offline')).toEqual({ tone: 'danger', text: 'offline' });
  });
});

describe('reportLilypondOpenFailure', () => {
  const refused = () => new RenderLilypondHttpError('LilyPond rendering is not enabled for this account yet.', 403);

  it('sends the 403 to the notice surface only', () => {
    const notice = vi.fn();
    const danger = vi.fn();
    reportLilypondOpenFailure(refused(), { notice, danger });
    expect(notice).toHaveBeenCalledWith(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(danger).not.toHaveBeenCalled();
  });

  it('sends a 422 to the danger surface only, with the server message', () => {
    const notice = vi.fn();
    const danger = vi.fn();
    reportLilypondOpenFailure(new RenderLilypondHttpError('LilyPond compilation failed', 422), { notice, danger });
    expect(danger).toHaveBeenCalledWith('LilyPond compilation failed');
    expect(notice).not.toHaveBeenCalled();
  });

  it('with no notice surface the 403 goes to the danger one, in the notice wording', () => {
    const danger = vi.fn();
    reportLilypondOpenFailure(refused(), { danger });
    expect(danger).toHaveBeenCalledWith(OWN_LILYPOND_NOT_AVAILABLE_YET);
  });
});

describe('lilypondFailureForDisplay', () => {
  it('swaps the 403 for an error in the notice wording, keeping the cause', () => {
    const refused = new RenderLilypondHttpError('LilyPond rendering is not enabled for this account yet.', 403);
    const shown = lilypondFailureForDisplay(refused) as Error;
    expect(shown.message).toBe(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(shown.cause).toBe(refused);
  });

  it('hands every other failure back unchanged', () => {
    const failed = new RenderLilypondHttpError('LilyPond compilation failed', 422);
    expect(lilypondFailureForDisplay(failed)).toBe(failed);
  });
});
