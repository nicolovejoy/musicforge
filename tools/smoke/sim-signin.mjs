// Signs the switch-off smoke account in to the app in an iPad Simulator Safari session that
// sim-wd.mjs opened. The password comes from the environment and is never printed.
// NOT YET PROVEN: the first version hung on typed keys (2026-11-16); this one fills the form
// from page script, which was checked on the email field only, never with a password.
// Usage (Nico runs it, 1Password fills the address and the password):
//   op run --env-file=tools/smoke/sim.env.tpl -- node tools/smoke/sim-signin.mjs
import { call, sessionPath } from './sim-wd.mjs';

const email = process.env.SMOKE_IPAD_EMAIL;
const password = process.env.SMOKE_IPAD_PASSWORD;
if (!email) {
  console.log("No address in SMOKE_IPAD_EMAIL. It is set in tools/smoke/sim.env.tpl.");
  process.exit(1);
}
if (!password || password.startsWith('op://')) {
  console.log('No password in SMOKE_IPAD_PASSWORD. Run this through op run (see the usage line in this file).');
  process.exit(1);
}
const s = sessionPath();
const run = (script, args = []) => call('POST', s + '/execute/sync', { script, args });
// Typed keys (WebDriver "element send keys") hang in the Simulator's Safari, so the fields
// are filled from page script, through the native setter so React sees the change.
const fill = (css, text) => run(
  'const el = document.querySelector(arguments[0]);' +
  'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, arguments[1]);' +
  'el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));',
  [css, text],
);
await fill('input[type=email]', email);
await fill('input[type=password]', password);
await run('[...document.querySelectorAll("button")].find(b => b.innerText.trim() === "Sign In").click();');
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const signedIn = await run('return !document.querySelector("input[type=password]");');
  if (signedIn) { console.log('Signed in as ' + email + '.'); process.exit(0); }
}
const text = await run('return document.body.innerText.slice(0, 300);');
console.log('Still on the sign-in page after 20 s. Page says:\n' + text);
process.exit(1);
