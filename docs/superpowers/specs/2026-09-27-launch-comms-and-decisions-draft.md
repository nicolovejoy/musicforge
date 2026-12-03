# Launch communication and decisions

**Status:** DISCUSSION DRAFT, 2026-09-27. For Nico and Eric to work through
together. Nothing on this page is decided. The "first guess" items are Nico's
starting position, written down so there is something to react to.

High level only. No execution detail.

## What is known today

- **Merge day, as built, changes setlist ownership and nothing else.** A
  setlist belongs to the person who made it; others in the group can open it
  but not edit. It removes no charts. (#578)
- **No decision on record says existing users lose Eric's charts, or when.**
  The 2026-09-09 user-held-data ruling left "migration of existing users" for
  a separate session (`docs/decisions.md`). That session has not happened.
  This page is the start of it.
- **The public-domain starter set list is approved** (Eric, 2026-09-23: 132
  charts plus "We Three Kings"). The build is not done. (#591)
- **About 20 real accounts were active in the 14 days to 09-24.** A three-week
  window will be somewhat larger. The exact list needs a fresh pull.
  (the 14-day activity report, kept in the private ops repo)
- **About a third of those accounts signed in with Apple's Hide My Email.**
  Mail to them does not arrive until musicforge.org is registered with
  Apple's relay. (#629)
- **The app has no way to show a notice at sign-in today.**

## Decisions to make together

In order. Each one shapes the ones below it.

1. **What changes for people who use the app today?** Setlist ownership is
   ready. Losing access to Eric's charts is a second, larger change. Are they
   one announcement or two?
2. **Which charts go away, and when?** Everything outside the starter set, or
   something narrower? On what date? How much notice?
3. **What does a person still have afterwards?** The starter set, the charts
   they upload themselves, and anything Eric chooses to hand them.
4. **Eric's offer.** Eric's content, Eric's call. Does he want to offer the
   charts directly? What is in the package, where does it live, who may have
   it, and does the offer come from him?
5. **Who is contacted?** First guess: everyone active in the last three
   weeks, once, by email from Nico.
6. **What counts as "they know"?** First guess: an affirmative action, either
   a link in the email or a confirmation at sign-in.
7. **What happens to someone who never confirms?** The change goes ahead
   anyway, or they are held at sign-in until they confirm.
8. **Dates.** The day the notice goes out, the day of the change, and the gap.

## First-guess shape of the communication

1. **One email from Nico** to everyone recently active: what is changing, on
   what date, and that they will need to bring their own charts.
2. **The same message in the app at sign-in**, confirmed once per person.
3. **A separate email from Eric**, if he chooses, offering the charts.
4. **One short note after the change:** it is done, here is what is different.

## What the decisions above will require

Named so the dates in decision 8 are realistic. Not a plan.

- An in-app notice with a one-time confirmation is new work.
- Email cannot be the only route to a confirmation while a third of the
  addresses are Apple relays. The in-app confirmation has to be the one that
  counts, with the email as the heads-up.
- If charts go away, the starter set should be live first, so nobody opens
  the app to an empty Browse.
- Setlists that point at charts a person no longer has need an answer:
  what does that row show?

## After the conversation

Outcomes go to `docs/decisions.md`, one line each. The merge-day plan and
the launch communications plan (private ops repo) are updated to match.
