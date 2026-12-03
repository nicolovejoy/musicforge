// A tiny W3C WebDriver client for Safari in the iPad Simulator (real WebKit, no window).
// Every session starts signed out; sim-signin.mjs signs the switch-off smoke account in.
// Before the first call: xcrun simctl boot <udid>, and safaridriver -p 4444 in the background.
// Usage: node tools/smoke/sim-wd.mjs new | url <url> | js '<async body that returns a value>' | shot <png> | quit
//   SIM_UDID (default: the iPad Air 11-inch M4 on Nico's laptop), SIM_WD_PORT (default 4444).
// It has no console access: read timings with performance.getEntriesByType('resource') instead.
import fs from 'fs';
import { pathToFileURL } from 'url';

const base = `http://127.0.0.1:${process.env.SIM_WD_PORT ?? '4444'}`;
// A fixed path, not os.tmpdir(): the agent's shell and Nico's terminal can differ in TMPDIR.
const sidFile = '/tmp/musicforge-sim-wd.sid';

export async function call(method, route, body) {
  const r = await fetch(base + route, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value && j.value.error) throw new Error(j.value.error + ': ' + j.value.message);
  return j.value;
}

export function sessionPath() {
  return '/session/' + fs.readFileSync(sidFile, 'utf8').trim();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'new') {
    const udid = process.env.SIM_UDID ?? '336C1296-1DFE-4469-80AA-410299BD7166';
    const v = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': udid } } });
    fs.writeFileSync(sidFile, v.sessionId);
    console.log('session', v.sessionId);
  } else if (cmd === 'url') {
    await call('POST', sessionPath() + '/url', { url: arg });
    console.log('ok');
  } else if (cmd === 'js') {
    const script = 'const done = arguments[arguments.length - 1]; (async () => {' + arg + '})().then(done, e => done("ERR " + e.message));';
    const v = await call('POST', sessionPath() + '/execute/async', { script, args: [] });
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  } else if (cmd === 'shot') {
    fs.writeFileSync(arg, Buffer.from(await call('GET', sessionPath() + '/screenshot'), 'base64'));
    console.log('saved');
  } else if (cmd === 'quit') {
    await call('DELETE', sessionPath());
    console.log('closed');
  } else {
    console.log('usage: sim-wd.mjs new | url <url> | js <body> | shot <png> | quit');
  }
}
