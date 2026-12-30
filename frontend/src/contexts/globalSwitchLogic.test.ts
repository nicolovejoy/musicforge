import { describe, expect, it } from 'vitest';
import {
  GLOBAL_SWITCHES_ON,
  GLOBAL_SWITCHES_PATH,
  GLOBAL_SWITCH_WAIT_MS,
  OWN_SWITCH_DEFAULT,
  globalSwitchesFromDoc,
  globalSwitchesLine,
  heldCopyRefreshSwitchOn,
  ownFlagGiveUpLine,
  ownSwitchFromDoc,
  resolveSwitches,
  switchesConfirmed,
} from './globalSwitchLogic';

const OFF_LIB = { renderOnDevice: true, deviceLibrary: false, heldCopyRefresh: true };
const OFF_RENDER = { renderOnDevice: false, deviceLibrary: true, heldCopyRefresh: true };
const OFF_HELD = { renderOnDevice: true, deviceLibrary: true, heldCopyRefresh: false };

describe('globalSwitchesFromDoc', () => {
  it('names the doc', () => expect([...GLOBAL_SWITCHES_PATH]).toEqual(['catalogMeta', 'switches']));
  it('a missing doc is all on', () => expect(globalSwitchesFromDoc(undefined)).toEqual(GLOBAL_SWITCHES_ON));
  it('only the literal false is off', () => {
    expect(globalSwitchesFromDoc({ deviceLibrary: false })).toEqual(OFF_LIB);
    expect(globalSwitchesFromDoc({ renderOnDevice: false })).toEqual(OFF_RENDER);
    expect(globalSwitchesFromDoc({ heldCopyRefresh: false })).toEqual(OFF_HELD);
    for (const bad of ['false', 0, null, 'off', {}, []]) {
      expect(globalSwitchesFromDoc({ deviceLibrary: bad, renderOnDevice: bad, heldCopyRefresh: bad })).toEqual(GLOBAL_SWITCHES_ON);
    }
  });
  it('a misspelled field changes nothing', () =>
    expect(globalSwitchesFromDoc({ devicelibrary: false, renderondevice: false })).toEqual(GLOBAL_SWITCHES_ON));
  it('never throws on a doc that is not an object', () => {
    for (const bad of [null, 'x', 3, []]) expect(globalSwitchesFromDoc(bad)).toEqual(GLOBAL_SWITCHES_ON);
  });
});

describe('OWN_SWITCH_DEFAULT', () => {
  // The one test in this file that names the shipped value (device library, Phase 3).
  it('the shipped default is on', () => expect(OWN_SWITCH_DEFAULT).toBe(true));
});

describe('ownSwitchFromDoc', () => {
  // What the field may hold when it is not a boolean.
  const NOT_BOOLEAN = ['true', 'false', 1, 0, null, {}, []];
  // A doc that is missing, empty, or not an object at all.
  const NO_FIELD = [undefined, null, {}, 'x', 3, [], { renderondevice: true }];

  describe('default off', () => {
    it('true is on', () => expect(ownSwitchFromDoc({ renderOnDevice: true }, false)).toBe(true));
    it('false is off', () => expect(ownSwitchFromDoc({ renderOnDevice: false }, false)).toBe(false));
    it('a missing doc or a doc without the field is off', () => {
      for (const data of NO_FIELD) expect(ownSwitchFromDoc(data, false)).toBe(false);
    });
    it('a field that is not a boolean is off', () => {
      for (const bad of NOT_BOOLEAN) expect(ownSwitchFromDoc({ renderOnDevice: bad }, false)).toBe(false);
    });
  });

  describe('default on', () => {
    it('false is off', () => expect(ownSwitchFromDoc({ renderOnDevice: false }, true)).toBe(false));
    it('true is on', () => expect(ownSwitchFromDoc({ renderOnDevice: true }, true)).toBe(true));
    it('a missing doc or a doc without the field is on', () => {
      for (const data of NO_FIELD) expect(ownSwitchFromDoc(data, true)).toBe(true);
    });
    it('a field that is not a boolean is on', () => {
      for (const bad of NOT_BOOLEAN) expect(ownSwitchFromDoc({ renderOnDevice: bad }, true)).toBe(true);
    });
  });

  it('with no fallback given it uses the shipped default', () => {
    expect(ownSwitchFromDoc(undefined)).toBe(OWN_SWITCH_DEFAULT);
    expect(ownSwitchFromDoc({ renderOnDevice: 'true' })).toBe(OWN_SWITCH_DEFAULT);
    expect(ownSwitchFromDoc({ renderOnDevice: true })).toBe(true);
    expect(ownSwitchFromDoc({ renderOnDevice: false })).toBe(false);
  });
});

describe('resolveSwitches', () => {
  const base = { signedIn: true, own: true, ownFailed: false, global: GLOBAL_SWITCHES_ON, globalFailed: false };
  it('on when the account is on and the global doc is on', () =>
    expect(resolveSwitches(base)).toEqual({ renderOnDevice: true, deviceLibrary: true, known: true }));
  it('the global renderOnDevice turns every account off', () =>
    expect(resolveSwitches({ ...base, global: OFF_RENDER })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: true }));
  it('the global deviceLibrary leaves render on device on', () =>
    expect(resolveSwitches({ ...base, global: OFF_LIB })).toEqual({ renderOnDevice: true, deviceLibrary: false, known: true }));
  it('an account that is off stays off', () =>
    expect(resolveSwitches({ ...base, own: false }).renderOnDevice).toBe(false));
  it('waits for both first snapshots', () => {
    expect(resolveSwitches({ ...base, global: null })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: false });
    expect(resolveSwitches({ ...base, own: null })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: false });
  });
  it('a failed read with no value reads as on', () =>
    expect(resolveSwitches({ ...base, global: null, globalFailed: true })).toEqual({ renderOnDevice: true, deviceLibrary: true, known: true }));
  it('a value wins over a failure flag', () =>
    expect(resolveSwitches({ ...base, global: OFF_LIB, globalFailed: true }).deviceLibrary).toBe(false));
  it('default off: an own flag that failed with no value is known and off, never on', () =>
    expect(resolveSwitches({ ...base, own: null, ownFailed: true, ownDefault: false })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: true }));
  it('an own failure still waits for the global doc', () =>
    expect(resolveSwitches({ ...base, own: null, ownFailed: true, global: null })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: false }));
  it('default off: both reads failed: known, off', () =>
    expect(resolveSwitches({ ...base, own: null, ownFailed: true, global: null, globalFailed: true, ownDefault: false })).toEqual({
      renderOnDevice: false,
      deviceLibrary: true,
      known: true,
    }));
  it('an own value wins over the own failure flag', () => {
    expect(resolveSwitches({ ...base, own: true, ownFailed: true }).renderOnDevice).toBe(true);
    expect(resolveSwitches({ ...base, own: false, ownFailed: true }).renderOnDevice).toBe(false);
  });
  it('signed out: off, settled, nothing to wait for', () =>
    expect(resolveSwitches({ signedIn: false, own: null, ownFailed: false, global: null, globalFailed: false })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: true }));
});

describe('resolveSwitches, own default on', () => {
  const gaveUp = { signedIn: true, own: null, ownFailed: true, global: GLOBAL_SWITCHES_ON, globalFailed: false, ownDefault: true };
  it('an own flag that gave up reads on once the global doc is in', () =>
    expect(resolveSwitches(gaveUp)).toEqual({ renderOnDevice: true, deviceLibrary: true, known: true }));
  it('an own flag that gave up still waits for the global doc', () =>
    expect(resolveSwitches({ ...gaveUp, global: null })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: false }));
  it('both reads failed: known, on', () =>
    expect(resolveSwitches({ ...gaveUp, global: null, globalFailed: true })).toEqual({ renderOnDevice: true, deviceLibrary: true, known: true }));
  it('the global renderOnDevice: false still turns it off', () =>
    expect(resolveSwitches({ ...gaveUp, global: OFF_RENDER })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: true }));
  it('an own value of false wins over the give-up', () =>
    expect(resolveSwitches({ ...gaveUp, own: false }).renderOnDevice).toBe(false));
  it('an own value of true stays on', () =>
    expect(resolveSwitches({ ...gaveUp, own: true }).renderOnDevice).toBe(true));
  it('an own flag with no value that has not given up is not known, and off', () =>
    expect(resolveSwitches({ ...gaveUp, ownFailed: false })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: false }));
  it('signed out is off', () =>
    expect(resolveSwitches({ ...gaveUp, signedIn: false })).toEqual({ renderOnDevice: false, deviceLibrary: true, known: true }));
});

describe('resolveSwitches, the default left out', () => {
  it('a give-up reads as the shipped default', () => {
    const input = { signedIn: true, own: null, ownFailed: true, global: GLOBAL_SWITCHES_ON, globalFailed: false };
    expect(resolveSwitches(input)).toEqual(resolveSwitches({ ...input, ownDefault: OWN_SWITCH_DEFAULT }));
  });
});

describe('switchesConfirmed', () => {
  it('needs the server to have answered for both docs', () => {
    expect(switchesConfirmed({ signedIn: true, ownFromServer: true, globalFromServer: true })).toBe(true);
    expect(switchesConfirmed({ signedIn: true, ownFromServer: false, globalFromServer: true })).toBe(false);
    expect(switchesConfirmed({ signedIn: true, ownFromServer: true, globalFromServer: false })).toBe(false);
    expect(switchesConfirmed({ signedIn: true, ownFromServer: false, globalFromServer: false })).toBe(false);
  });
  it('signed out there is nothing to confirm', () =>
    expect(switchesConfirmed({ signedIn: false, ownFromServer: false, globalFromServer: false })).toBe(true));
});

// The one switch that fails closed: the refresh writes to a person's Drive with
// no prompt, so only the server's own answer in this page load turns it on.
describe('heldCopyRefreshSwitchOn', () => {
  const server = (value: typeof GLOBAL_SWITCHES_ON | null, over: object = {}) => ({ uid: 'u1', value, failed: false, fromServer: true, ...over });
  const on = (global: Parameters<typeof heldCopyRefreshSwitchOn>[0]['global'], uid: string | null = 'u1') => heldCopyRefreshSwitchOn({ uid, global });

  it('is off with no value yet', () => expect(on(null)).toBe(false));
  it('is off after a failed read or a give-up', () =>
    expect(on(server(null, { failed: true, fromServer: false }))).toBe(false));
  it('is off on a value only the device cache gave, on or off', () => {
    expect(on(server(GLOBAL_SWITCHES_ON, { fromServer: false }))).toBe(false);
    expect(on(server(OFF_HELD, { fromServer: false }))).toBe(false);
  });
  it('is on when the server says on', () => expect(on(server(GLOBAL_SWITCHES_ON))).toBe(true));
  it('is off when the server says off', () => expect(on(server(OFF_HELD))).toBe(false));
  it('a server doc without the key, or no doc on the server, is on', () => {
    expect(on(server(globalSwitchesFromDoc({ deviceLibrary: false })))).toBe(true);
    expect(on(server(globalSwitchesFromDoc(undefined)))).toBe(true);
  });
  it('the other two keys do not turn it off', () => {
    expect(on(server(OFF_LIB))).toBe(true);
    expect(on(server(OFF_RENDER))).toBe(true);
  });
  it("is off on another person's value, and signed out", () => {
    expect(on(server(GLOBAL_SWITCHES_ON), 'u2')).toBe(false);
    expect(on(server(GLOBAL_SWITCHES_ON), null)).toBe(false);
  });
  it('is off on a server flag with no value beside it', () => expect(on(server(null))).toBe(false));
});

describe('globalSwitchesLine', () => {
  it('says nothing while everything is on', () => {
    expect(globalSwitchesLine(null, GLOBAL_SWITCHES_ON)).toBeNull();
    expect(globalSwitchesLine(GLOBAL_SWITCHES_ON, GLOBAL_SWITCHES_ON)).toBeNull();
  });
  it('names what is off', () => {
    expect(globalSwitchesLine(null, OFF_LIB)).toBe('[switch] off: device library');
    expect(globalSwitchesLine(GLOBAL_SWITCHES_ON, OFF_RENDER)).toBe('[switch] off: render on device');
    expect(globalSwitchesLine(null, { renderOnDevice: false, deviceLibrary: false, heldCopyRefresh: true })).toBe('[switch] off: render on device, device library');
    expect(globalSwitchesLine(GLOBAL_SWITCHES_ON, OFF_HELD)).toBe('[switch] off: held copy refresh');
    expect(globalSwitchesLine(OFF_LIB, { ...OFF_LIB, heldCopyRefresh: false })).toBe('[switch] off: device library, held copy refresh');
    expect(globalSwitchesLine(OFF_HELD, GLOBAL_SWITCHES_ON)).toBe('[switch] all on');
  });
  it('says nothing for the same value twice', () => expect(globalSwitchesLine(OFF_LIB, OFF_LIB)).toBeNull());
  it('says when everything is back on', () => expect(globalSwitchesLine(OFF_LIB, GLOBAL_SWITCHES_ON)).toBe('[switch] all on'));
});

describe('ownFlagGiveUpLine', () => {
  it('default off: says the own flag gave up, with the wait taken from the constant', () => {
    expect(ownFlagGiveUpLine(false)).toBe('[switch] own flag: no value after 2 s, reading off');
    expect(ownFlagGiveUpLine(false)).toContain(`${GLOBAL_SWITCH_WAIT_MS / 1000} s`);
  });
  it('default on: the line ends reading on', () =>
    expect(ownFlagGiveUpLine(true)).toBe('[switch] own flag: no value after 2 s, reading on'));
  it('with no value given it speaks for the shipped default', () =>
    expect(ownFlagGiveUpLine()).toBe(ownFlagGiveUpLine(OWN_SWITCH_DEFAULT)));
});
