#!/usr/bin/env python3
"""Build the merge-day cutover write fence from a captured live ruleset.

Merge day (see docs/superpowers/plans/2026-09-19-mvp-stack-review-and-revised-
merge-day.md, B12/D1 and steps 4 and 11) runs behind a write fence. This tool
builds the fenced ruleset from whatever is *actually live* in production, which
is not necessarily what is on `main` — rules deploys are manual, so the repo is
not proof of what prod is running. The operator captures the live file first:

    firebase firestore:rules:get            # or the Firebase console
    python tools/build_fence_rules.py firestore.prod-live.rules \\
        -o firestore.fence.rules

Neither file is ever committed. Both are operator artifacts built on the day.

WHY THIS REPLACES CONDITIONS INSTEAD OF APPENDING A DENY
--------------------------------------------------------
Firestore security rules are a permissive union. If any matching `allow` grants
access, access is granted; there is no `deny` that overrides an earlier `allow`.
So appending

    allow create, update, delete: if false;

to the /setlists block fences *nothing* — every existing allow still grants. The
only edit that fences is replacing the condition of each existing allow with
`false`. A fence that silently does not fence is worse than no fence, which is
why this tool fails closed rather than doing its best.

WHAT IT CHANGES
---------------
Exactly four conditions, and nothing else in the file by even one byte:

    match /setlists/{setlistId}   allow create  -> false
    match /setlists/{setlistId}   allow update  -> false
    match /setlists/{setlistId}   allow delete  -> false
    match /groups/{groupId}       allow delete  -> false

`allow read` is never touched. The announced promise is "read-only", not "gone":
setlists, charts, Groove Sync, annotations and history keep working. A fence
that breaks reads breaks the gig.

WHAT IT REFUSES
---------------
Refusing is the feature. Nothing is written when any of these holds, because a
ruleset that looks fenced and is not is worse than no fence at all:

  * either target block is missing, doubled, or has no single-verb `allow` for
    a targeted verb; a targeted condition is already `false`;
  * a `/* ... */` block comment anywhere — only `//` is stripped, so a block
    comment could hide an `allow` from every check here;
  * any `match` header with a recursive wildcard (`{name=**}`), nested or not,
    and any second `match` block on `setlists` or `groups` under another name:
    a permissive union has no `deny`, so those keep granting whatever the four
    replaced conditions used to grant;
  * an `allow` token in either block that did not parse as a complete
    statement — unreadable means unprovable;
  * any other top-level `allow` in a fenced block that still grants one of that
    block's fenced verbs, or `write`. (`/groups` `create` and `update` are not
    fenced verbs: renaming a group keeps working.)

Group *deletion* also has a backend half, because the backend deletes groups
with the Admin SDK and the Admin SDK bypasses rules entirely. That half is the
BANDS_CUTOVER_FENCE env gate on the disband route in app.py.
"""

import argparse
import difflib
import re
import sys

# (match-block header, verb) pairs. Order is the order they are reported in.
TARGETS = (
    ('/setlists/{setlistId}', 'create'),
    ('/setlists/{setlistId}', 'update'),
    ('/setlists/{setlistId}', 'delete'),
    ('/groups/{groupId}', 'delete'),
)

FENCED_CONDITION = 'false'

# The only two top-level blocks this tool knows how to fence.
KNOWN_BLOCK_HEADERS = tuple(dict.fromkeys(header for header, _ in TARGETS))

# The collections the fence is about. A match block on either of these that is
# NOT one of the two known headers is a second grant the fence cannot reach.
FENCED_COLLECTIONS = ('setlists', 'groups')

# `allow` as a whole word, and a whole `allow <verbs>: if ` statement head.
# `if\b\s*` rather than `if\s` so `if(...)` and a condition on the next line
# are both read; the group is lazy so `allow read, write:` yields both verbs.
_ALLOW_TOKEN = re.compile(r'\ballow\b')
_ALLOW_STATEMENT = re.compile(r'\ballow\b\s*([a-z,\s]*?)\s*:\s*if\b\s*')

_MATCH_TOKEN = re.compile(r'\bmatch\b')
_RECURSIVE_WILDCARD = re.compile(r'\{[^{}]*=\s*\*\*\s*\}')


class FenceError(Exception):
    """The fenced ruleset could not be produced. Nothing is written."""


def _strip_comment(line):
    """Return the line with any // comment removed.

    Rules files have no string literals containing //, so a plain split is
    safe here and keeps brace and semicolon counting honest. Block comments
    are refused outright — see _assert_no_block_comments.
    """
    idx = line.find('//')
    return line if idx < 0 else line[:idx]


def _blank_comments(text):
    """A same-length copy of `text` with every // comment replaced by spaces.

    Length and line structure are preserved, so an offset into the result is
    the same offset in the original. Every scan below runs on this, which is
    what keeps a commented-out `allow` or a `}` inside a comment from being
    counted.
    """
    out = []
    for line in text.splitlines(keepends=True):
        idx = line.find('//')
        if idx < 0:
            out.append(line)
            continue
        body = line[idx:]
        newline = ''
        for ending in ('\r\n', '\n', '\r'):
            if body.endswith(ending):
                body, newline = body[:-len(ending)], ending
                break
        out.append(line[:idx] + ' ' * len(body) + newline)
    return ''.join(out)


def _line_of(text, offset):
    return text.count('\n', 0, offset) + 1


def _assert_no_block_comments(text):
    """Refuse `/* ... */`. The stripper above only knows `//`, so a block
    comment would be read as live rules text — or, worse, could hide an
    `allow` from the checks that prove this fence fences."""
    idx = text.find('/*')
    if idx >= 0:
        raise FenceError(
            'block comment (`/*`) at line %d. This tool strips `//` line '
            'comments only, so a `/* ... */` is read as live rules text and '
            'could hide an `allow` from every check below. Refusing rather '
            'than reasoning about text it cannot read: rewrite that comment '
            'as `//` in the captured file, or fence by hand.'
            % _line_of(text, idx))


def _enumerate_match_headers(text):
    """[(path, line number)] for every `match <path> {` in the file, nested
    blocks included, in source order."""
    code = _blank_comments(text)
    headers = []
    for token in _MATCH_TOKEN.finditer(code):
        i = token.end()
        while i < len(code) and code[i] in ' \t':
            i += 1
        start, depth = i, 0
        while i < len(code):
            ch = code[i]
            if ch == '{':
                # A `{wildcard}` segment always follows a `/`; the brace that
                # opens the block body never does.
                if i > start and code[i - 1] == '/':
                    depth += 1
                else:
                    break
            elif ch == '}':
                depth -= 1
                if depth < 0:
                    break
            elif ch.isspace() and depth == 0:
                break
            i += 1
        path = code[start:i].strip()
        if path:
            headers.append((path, _line_of(code, start)))
    return headers


def _assert_no_unreachable_grants(text):
    """Refuse any match block whose grants this fence cannot reach.

    Rules are a permissive union with no `deny`: replacing four conditions
    with `false` fences nothing if some *other* block still grants the same
    write. Two shapes are refused, both by enumerating every `match` header in
    the OUTPUT:

      * any recursive wildcard (`{name=**}`), anywhere, nested or not — it
        matches setlist and group paths by construction;
      * any header other than the two known blocks whose path starts with
        `setlists` or `groups` — a second, differently-named block on the
        same collection.

    Legitimate NESTED matches inside the known blocks (`/members/{memberId}`,
    `/session/{sessionId}`) start with neither, so they pass, which is
    required: the fence is not a group-wide freeze.
    """
    for path, line in _enumerate_match_headers(text):
        if _RECURSIVE_WILDCARD.search(path):
            raise FenceError(
                'refusing: `match %s` at line %d uses a recursive wildcard '
                '(`{name=**}`), which matches setlist and group paths too. '
                'Rules are a permissive union with no deny, so no edit to the '
                '/setlists and /groups blocks can take that grant away. Fence '
                'it by hand, or remove it from the captured file first.'
                % (path, line))
        first = path.lstrip('/').split('/')[0]
        if first in FENCED_COLLECTIONS and path not in KNOWN_BLOCK_HEADERS:
            raise FenceError(
                'refusing: `match %s` at line %d is a second match block on '
                '`%s`, and this tool fences only %s. Whatever it grants would '
                'still be granted with the fence up.'
                % (path, line, first, ' and '.join(KNOWN_BLOCK_HEADERS)))


def _find_match_block(text, header):
    """Return (start, end) character offsets of the body of `match <header> {`.

    The body excludes the braces themselves. `end` is the offset of the brace
    that brought the depth back to zero — not the first `}` on that line, which
    on a `}}` closer is a nested block's.

    Nested match blocks are included in the span; callers are responsible for
    ignoring them by depth.
    """
    pattern = re.compile(r'match\s+' + re.escape(header) + r'\s*\{')
    found = list(pattern.finditer(text))
    if not found:
        raise FenceError(
            'no `match %s {` block in the input — refusing to write a '
            'half-fenced ruleset. Is this really the captured live file?' % header
        )
    if len(found) > 1:
        raise FenceError(
            'found %d `match %s {` blocks; expected exactly one. Refusing, '
            'because the right one cannot be chosen automatically.'
            % (len(found), header)
        )
    start = found[0].end()
    code = _blank_comments(text)
    depth = 1
    for i in range(start, len(code)):
        ch = code[i]
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0:
                return start, i
    raise FenceError('unbalanced braces in `match %s` — refusing.' % header)


def _scan_allow_statements(text, block_start, block_end):
    """Yield (depth, stmt_start, stmt_end, verbs, cond_start, cond_end) for
    every `allow ...: if ...;` in the block, NESTED ONES INCLUDED.

    `depth` is 0 for the block's own body and greater inside a nested `match`.
    Braces are counted over every character the scan passes, including the ones
    that share a line with an `allow` — a one-line `match /x/{id} { allow
    delete: if y; }` is at depth 1, not 0.
    """
    code = _blank_comments(text)
    depth = 0
    i = block_start
    while i < block_end:
        m = _ALLOW_STATEMENT.search(code, i, block_end)
        edge = m.start() if m else block_end
        span = code[i:edge]
        depth += span.count('{') - span.count('}')
        if not m:
            return
        cond_start = m.end()
        cond_end = _find_statement_end(text, cond_start, block_end)
        verbs = [v.strip() for v in m.group(1).split(',') if v.strip()]
        yield depth, m.start(), cond_end, verbs, cond_start, cond_end
        i = cond_end + 1


def _allow_statements(text, block_start, block_end):
    """Yield (stmt_start, stmt_end, verbs, cond_start, cond_end) for every
    `allow ...: if ...;` at the TOP level of the block.

    Statements inside a nested `match` are skipped. This matters: in the real
    file, `match /groups/{groupId}` contains `match /members/{memberId}`, which
    has its own `allow delete`. Fencing that one instead would close member
    removal and leave group deletion wide open.
    """
    for depth, start, end, verbs, cond_start, cond_end in _scan_allow_statements(
            text, block_start, block_end):
        if depth == 0:
            yield start, end, verbs, cond_start, cond_end


def _assert_every_allow_parsed(text, header):
    """Independent post-condition: every `allow` token in the block body was
    read as a statement.

    The parser above is a regex. This check does not use it to count — it
    counts bare `allow` tokens in the comment-stripped body and compares. An
    `allow` the parser cannot read is an `allow` this tool cannot prove it
    fenced, and silence is the failure mode that matters here.
    """
    start, end = _find_match_block(text, header)
    tokens = len(_ALLOW_TOKEN.findall(_blank_comments(text)[start:end]))
    parsed = len(list(_scan_allow_statements(text, start, end)))
    if tokens != parsed:
        raise FenceError(
            'refusing: `match %s` contains %d `allow` token(s) but only %d '
            'parsed as a complete `allow <verbs>: if <condition>;`. %d did not '
            'parse, so this tool cannot say what they grant — and cannot prove '
            'the fence fences. Check that block by hand.'
            % (header, tokens, parsed, tokens - parsed))


def _assert_no_surviving_grant(text, header):
    """Refuse a top-level `allow` in a fenced block that still grants one of
    the verbs this fence exists to close.

    The four targets are single-verb statements. Anything else at the top level
    of a fenced block that mentions one of that block's fenced verbs — or
    `write`, which covers create, update and delete — survives the edit and
    keeps granting. `/groups` `create` and `update` are deliberately NOT fenced
    verbs, so renaming a group still works.
    """
    fenced_verbs = {verb for h, verb in TARGETS if h == header}
    grants = fenced_verbs | {'write'}
    start, end = _find_match_block(text, header)
    for stmt_start, _, verbs, _, _ in _allow_statements(text, start, end):
        if len(verbs) == 1 and verbs[0] in fenced_verbs:
            continue  # one of the four targets
        overlap = sorted(set(verbs) & grants)
        if overlap:
            raise FenceError(
                'refusing: `allow %s:` at line %d in `match %s` still grants '
                '%s with the fence up. This tool replaces exactly four '
                'single-verb conditions, and rules are a permissive union with '
                'no deny, so this statement would keep granting what the fence '
                'is meant to close.'
                % (','.join(verbs), _line_of(text, stmt_start), header,
                   ' and '.join(overlap)))


def _find_statement_end(text, start, limit):
    """Offset of the `;` ending the condition that begins at `start`."""
    idx = _blank_comments(text).find(';', start, limit)
    if idx < 0:
        raise FenceError(
            'an `allow` statement is never terminated by `;` — refusing.')
    return idx


def build_fence(text):
    """Return (fenced_text, [description of each change]).

    Raises FenceError, having written nothing, if the expected edit cannot be
    made exactly.
    """
    _assert_no_block_comments(text)

    edits = []
    for header, verb in TARGETS:
        block_start, block_end = _find_match_block(text, header)
        matches = [
            s for s in _allow_statements(text, block_start, block_end)
            if s[2] == [verb]
        ]
        if not matches:
            present = sorted({
                ','.join(s[2]) for s in _allow_statements(text, block_start, block_end)
            })
            raise FenceError(
                'no `allow %s:` of its own in `match %s` (found: %s). Refusing: '
                'a combined or missing allow cannot be fenced without also '
                'changing a verb this fence must leave alone.'
                % (verb, header, ', '.join(present) or 'none')
            )
        if len(matches) > 1:
            raise FenceError(
                'found %d `allow %s:` statements in `match %s`; expected one. '
                'Refusing.' % (len(matches), verb, header)
            )

        _, _, _, cond_start, cond_end = matches[0]
        condition = text[cond_start:cond_end].strip()
        if condition == FENCED_CONDITION:
            raise FenceError(
                '`allow %s:` in `match %s` is already `if false` — this input '
                'looks like it has already been fenced. Refusing rather than '
                'guessing which file is the live one.' % (verb, header)
            )
        edits.append((cond_start, cond_end, header, verb, condition))

    # Run the three "this fence would not fence" checks against the INPUT, so
    # the line numbers in a refusal point into the file the operator actually
    # has — nothing is written when this raises. The same checks run again on
    # the output inside _assert_only_targets_changed, as a post-condition on
    # what would be emitted. They come after the loop above so that a missing
    # or combined target still reports itself as such.
    _assert_no_unreachable_grants(text)
    for header in KNOWN_BLOCK_HEADERS:
        _assert_every_allow_parsed(text, header)
        _assert_no_surviving_grant(text, header)

    # Apply back to front so earlier offsets stay valid. The space guard is for
    # a condition written `if(...)`, where cond_start lands on the `(` and a
    # bare replacement would emit `iffalse`.
    out = text
    for cond_start, cond_end, _, _, _ in sorted(edits, reverse=True):
        gap = '' if out[cond_start - 1].isspace() else ' '
        out = out[:cond_start] + gap + FENCED_CONDITION + out[cond_end:]

    descriptions = [
        'match %s  allow %s: condition replaced with `false`' % (header, verb)
        for _, _, header, verb, _ in edits
    ]
    _assert_only_targets_changed(text, out)
    return out, descriptions


def _assert_only_targets_changed(before, after):
    """Belt and braces: re-parse both files and prove the edit is exactly the
    four target conditions becoming `false`, and nothing else.

    Structural, not line-shape based. An earlier version guessed from what a
    changed line looked like (starts with `allow`, ends with `;` / `&&` / `||`)
    and falsely refused real input: the post-#566 /setlists update condition
    has a line ending in `,`. This compares parsed statements instead, so it
    cannot be fooled by formatting, and it still catches the bug it exists
    for — a parser that spans the wrong text would change some other
    statement's verbs or condition, or break the block structure outright.
    """
    _assert_no_unreachable_grants(after)

    targets = set(TARGETS)
    for header in KNOWN_BLOCK_HEADERS:
        _assert_every_allow_parsed(after, header)
        _assert_no_surviving_grant(after, header)

    for header in sorted({h for h, _ in TARGETS}):
        b_start, b_end = _find_match_block(before, header)
        a_start, a_end = _find_match_block(after, header)
        b_allows = [(tuple(verbs), before[cs:ce].strip())
                    for _, _, verbs, cs, ce in _allow_statements(before, b_start, b_end)]
        a_allows = [(tuple(verbs), after[cs:ce].strip())
                    for _, _, verbs, cs, ce in _allow_statements(after, a_start, a_end)]

        if [v for v, _ in b_allows] != [v for v, _ in a_allows]:
            raise FenceError(
                'refusing: the allow statements in `match %s` changed shape '
                '(%s -> %s). The parser has spanned the wrong text.'
                % (header, [v for v, _ in b_allows], [v for v, _ in a_allows]))

        for (verbs, cond_before), (_, cond_after) in zip(b_allows, a_allows):
            is_target = len(verbs) == 1 and (header, verbs[0]) in targets
            if is_target and cond_after != FENCED_CONDITION:
                raise FenceError(
                    'refusing: `allow %s` in `match %s` did not come out as '
                    '`if false`.' % (verbs[0], header))
            if not is_target and cond_after != cond_before:
                raise FenceError(
                    'refusing: `allow %s` in `match %s` changed, and it is not '
                    'one of the four targets.' % (','.join(verbs), header))

    # Outside the two target blocks, the file must be byte-identical. Blank out
    # each block body in both files and compare what is left.
    def outside(text):
        spans = sorted(_find_match_block(text, h) for h in {h for h, _ in TARGETS})
        out, cursor = [], 0
        for start, end in spans:
            out.append(text[cursor:start])
            cursor = end
        out.append(text[cursor:])
        return out

    if outside(before) != outside(after):
        raise FenceError(
            'refusing: the edit changed text outside the /setlists and /groups '
            'blocks.')


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='Build the merge-day cutover write fence from a captured '
                    'live ruleset. Never run this against production.')
    parser.add_argument('source', help='the captured live ruleset '
                                       '(e.g. firestore.prod-live.rules)')
    parser.add_argument('-o', '--output', required=True,
                        help='where to write the fenced ruleset '
                             '(e.g. firestore.fence.rules)')
    args = parser.parse_args(argv)

    with open(args.source, encoding='utf-8') as fh:
        before = fh.read()

    try:
        after, descriptions = build_fence(before)
    except FenceError as exc:
        print('REFUSED: %s' % exc, file=sys.stderr)
        print('Nothing was written. The fence is not ready to deploy.',
              file=sys.stderr)
        return 2

    diff = difflib.unified_diff(
        before.splitlines(keepends=True), after.splitlines(keepends=True),
        fromfile=args.source, tofile=args.output)
    sys.stdout.writelines(diff)

    with open(args.output, 'w', encoding='utf-8') as fh:
        fh.write(after)

    print()
    for line in descriptions:
        print('  %s' % line)
    print()
    print('Wrote %s. `allow read` is untouched everywhere — setlists, charts,'
          % args.output)
    print('Groove Sync, annotations and history stay readable under the fence.')
    print('Group deletion also needs the backend half: BANDS_CUTOVER_FENCE=1.')
    print()
    print('KEEP %s. It is the captured live' % args.source)
    print('ruleset and the ONLY artifact that takes the fence back down —')
    print('re-deploying it is both the abort path and the end-of-window')
    print('restore. Nothing in the repo can stand in for it, because rules')
    print('deploys are manual and `main` is not proof of what was live.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
