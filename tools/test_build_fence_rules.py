"""Tests for the merge-day cutover write fence builder.

The fixture is the repo's committed firestore.rules, never production. The
operator captures the live file on the day; nothing here may touch prod.
"""

import os
import re
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from build_fence_rules import FenceError, build_fence, main  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RULES = os.path.join(REPO, 'firestore.rules')


@pytest.fixture
def committed_rules():
    with open(RULES, encoding='utf-8') as fh:
        return fh.read()


def _condition_of(text, header, verb):
    """The raw condition text of `allow <verb>:` inside `match <header>`."""
    from build_fence_rules import _allow_statements, _find_match_block
    start, end = _find_match_block(text, header)
    for _, _, verbs, cond_start, cond_end in _allow_statements(text, start, end):
        if verbs == [verb]:
            return text[cond_start:cond_end].strip()
    raise AssertionError('no allow %s in %s' % (verb, header))


# --- the happy path -------------------------------------------------------

def test_fences_exactly_the_four_conditions(committed_rules):
    fenced, descriptions = build_fence(committed_rules)

    assert _condition_of(fenced, '/setlists/{setlistId}', 'create') == 'false'
    assert _condition_of(fenced, '/setlists/{setlistId}', 'update') == 'false'
    assert _condition_of(fenced, '/setlists/{setlistId}', 'delete') == 'false'
    assert _condition_of(fenced, '/groups/{groupId}', 'delete') == 'false'
    assert len(descriptions) == 4


def test_setlist_read_is_never_touched(committed_rules):
    """The promise to users is read-only, not gone. A fence that breaks reads
    breaks the gig."""
    before = _condition_of(committed_rules, '/setlists/{setlistId}', 'read')
    after = _condition_of(build_fence(committed_rules)[0],
                          '/setlists/{setlistId}', 'read')
    assert after == before
    assert after != 'false'


def test_group_read_create_and_update_are_never_touched(committed_rules):
    """The fence is not a group-wide freeze: renaming a group still works."""
    fenced = build_fence(committed_rules)[0]
    for verb in ('get', 'list', 'create', 'update'):
        assert (_condition_of(fenced, '/groups/{groupId}', verb)
                == _condition_of(committed_rules, '/groups/{groupId}', verb))


def test_nested_members_allow_delete_is_not_the_one_fenced(committed_rules):
    """`match /groups/{groupId}` contains `match /members/{memberId}`, which has
    its own `allow delete`. Fencing that one would close member removal and
    leave group deletion wide open — the exact opposite of the intent."""
    fenced = build_fence(committed_rules)[0]
    members_block = re.search(
        r'match /members/\{memberId\} \{.*?\n      \}', fenced, re.S).group(0)
    assert 'allow delete: if false' not in members_block
    assert 'request.auth != null' in members_block


def test_everything_outside_the_four_conditions_is_byte_identical(committed_rules):
    """Reconstruct the input from the output by putting the four original
    conditions back; the result must be the input, byte for byte."""
    fenced = build_fence(committed_rules)[0]
    restored = fenced
    for header, verb in (('/setlists/{setlistId}', 'create'),
                         ('/setlists/{setlistId}', 'update'),
                         ('/setlists/{setlistId}', 'delete'),
                         ('/groups/{groupId}', 'delete')):
        original = _condition_of(committed_rules, header, verb)
        restored = _replace_condition(restored, header, verb, original)
    assert restored == committed_rules


def _replace_condition(text, header, verb, new_condition):
    from build_fence_rules import _allow_statements, _find_match_block
    start, end = _find_match_block(text, header)
    for _, _, verbs, cond_start, cond_end in _allow_statements(text, start, end):
        if verbs == [verb]:
            return text[:cond_start] + new_condition + text[cond_end:]
    raise AssertionError('no allow %s in %s' % (verb, header))


def test_multiline_condition_is_replaced_whole(committed_rules):
    """main's /setlists update condition spans eight lines. A replacement that
    only took the first line would leave orphaned fragments like
    `isGroupMember(resource.data.groupId) &&` dangling as syntax errors."""
    original = _condition_of(committed_rules, '/setlists/{setlistId}', 'update')
    assert '\n' in original, 'fixture no longer multi-line; rewrite this test'

    fenced = build_fence(committed_rules)[0]
    setlists = re.search(r'match /setlists/\{setlistId\} \{.*?\n    \}',
                         fenced, re.S).group(0)
    assert 'allow update: if false;' in setlists
    # Post-#578 these three live only in create/update/delete, all fenced.
    # `isSetlistOwner()` is no longer usable here: it also appears in the
    # untouched `allow read`, which the fence deliberately leaves alone.
    for fragment in ("request.resource.data.get('ownerId', null)",
                     'updateSharesOk(',
                     "request.resource.data.get('groupId', null)"):
        assert fragment not in setlists, (
            'orphaned fragment %r left behind by the update replacement'
            % fragment)


def test_comments_survive_verbatim(committed_rules):
    """The diff the operator reads is the done-test. Noise in it defeats the
    purpose."""
    fenced = build_fence(committed_rules)[0]
    for comment in (
        '// Membership is checked only when `groupId` CHANGES (attach or',
        '// Delete: the owner, or (legacy, no ownerId yet) an admin.',
        '// Members only (#429 step 5): the band doc holds its join code.',
    ):
        assert comment in fenced


# --- failing closed -------------------------------------------------------

def test_refuses_when_setlists_block_is_absent(committed_rules):
    mangled = committed_rules.replace('match /setlists/{setlistId} {',
                                      'match /setlistsX/{setlistId} {')
    with pytest.raises(FenceError, match='no `match /setlists'):
        build_fence(mangled)


def test_refuses_when_groups_block_is_absent(committed_rules):
    mangled = committed_rules.replace('match /groups/{groupId} {',
                                      'match /groupsX/{groupId} {')
    with pytest.raises(FenceError, match='no `match /groups'):
        build_fence(mangled)


def test_refuses_when_a_targeted_allow_is_missing(committed_rules):
    """A ruleset with no client delete rule on /setlists is not this fence's
    input; producing three-quarters of a fence is the failure mode to avoid."""
    block_start = committed_rules.index('match /setlists/{setlistId} {')
    block_end = committed_rules.index('\n    }', block_start)
    block = committed_rules[block_start:block_end]
    stripped = re.sub(r'\n      allow delete: if .*?;', '', block, flags=re.S)
    mangled = committed_rules[:block_start] + stripped + committed_rules[block_end:]

    with pytest.raises(FenceError, match='no `allow delete:` of its own'):
        build_fence(mangled)


def test_refuses_an_already_fenced_input(committed_rules):
    """Re-running the builder on its own output means the operator has lost
    track of which file is the live capture. That is precisely when a stale
    ruleset gets deployed, so refuse rather than silently succeed."""
    fenced = build_fence(committed_rules)[0]
    with pytest.raises(FenceError, match='already been fenced'):
        build_fence(fenced)


def test_refuses_a_combined_allow_covering_read(committed_rules):
    """`allow read, write:` cannot be fenced without also closing reads."""
    block_start = committed_rules.index('match /setlists/{setlistId} {')
    block_end = committed_rules.index('\n    }', block_start)
    block = committed_rules[block_start:block_end]
    collapsed = re.sub(r'\n      allow (create|update|delete): if .*?;', '',
                       block, flags=re.S)
    collapsed += '\n      allow read, write: if request.auth != null;'
    mangled = committed_rules[:block_start] + collapsed + committed_rules[block_end:]

    with pytest.raises(FenceError, match='no `allow create:` of its own'):
        build_fence(mangled)


def test_refuses_unterminated_allow(committed_rules):
    mangled = committed_rules.replace(
        '      allow delete: if request.auth != null && isSetlistOwner();',
        '      allow delete: if request.auth != null && isSetlistOwner()',
        1)
    assert mangled != committed_rules, 'fixture anchor moved; update this test'
    with pytest.raises(FenceError):
        build_fence(mangled)


# --- the CLI contract -----------------------------------------------------

def test_cli_writes_output_and_prints_a_diff(tmp_path, committed_rules, capsys):
    src = tmp_path / 'firestore.prod-live.rules'
    src.write_text(committed_rules, encoding='utf-8')
    out = tmp_path / 'firestore.fence.rules'

    assert main([str(src), '-o', str(out)]) == 0

    captured = capsys.readouterr().out
    assert '-      allow create: if request.auth != null &&' in captured
    assert '+      allow create: if false;' in captured
    assert 'allow read` is untouched' in captured
    assert 'BANDS_CUTOVER_FENCE=1' in captured
    assert _condition_of(out.read_text(encoding='utf-8'),
                         '/setlists/{setlistId}', 'create') == 'false'


def test_cli_writes_no_output_file_when_it_refuses(tmp_path, committed_rules):
    src = tmp_path / 'bad.rules'
    src.write_text(committed_rules.replace('match /groups/{groupId} {',
                                           'match /nope/{groupId} {'),
                   encoding='utf-8')
    out = tmp_path / 'firestore.fence.rules'

    assert main([str(src), '-o', str(out)]) == 2
    assert not out.exists(), 'a half-fenced ruleset must be impossible to produce'


def test_cli_exits_non_zero_as_a_subprocess(tmp_path, committed_rules):
    """The operator runs this from a shell on the day; the exit code is what
    stops them from deploying a file that was never written."""
    src = tmp_path / 'bad.rules'
    src.write_text(committed_rules.replace('match /groups/{groupId} {',
                                           'match /nope/{groupId} {'),
                   encoding='utf-8')
    proc = subprocess.run(
        [sys.executable, os.path.join(REPO, 'tools', 'build_fence_rules.py'),
         str(src), '-o', str(tmp_path / 'out.rules')],
        capture_output=True, text=True)
    assert proc.returncode == 2
    assert 'REFUSED' in proc.stderr


# --- the structural safety check -------------------------------------------

def test_accepts_a_condition_line_ending_in_a_comma(committed_rules):
    """Regression: the post-#566 /setlists update condition contains a line
    ending in `,` (a multi-argument call split across lines). An earlier,
    line-shape-based safety check refused that valid edit — which would have
    turned CI red on main the moment #566 landed, because both fence suites
    build from the committed firestore.rules."""
    # Since #578 the committed rules carry that shape for real, so the
    # fixture no longer has to synthesize it — it only has to prove it is
    # still there before building.
    shaped = committed_rules
    assert ("        updateSharesOk(request.resource.data.get('shares', []),\n"
            "                       resource.data.get('shares', [])) &&") in shaped, (
        'fixture anchor moved; update this test')

    fenced, descriptions = build_fence(shaped)

    assert len(descriptions) == 4
    assert _condition_of(fenced, '/setlists/{setlistId}', 'update') == 'false'
    assert 'updateSharesOk' not in re.search(
        r'match /setlists/\{setlistId\} \{.*?\n    \}', fenced, re.S).group(0)


def test_structural_check_refuses_a_changed_non_target_condition(committed_rules):
    """The check exists to catch a parser that spans the wrong text. Simulate
    that directly: a non-target statement changing must be refused."""
    from build_fence_rules import _assert_only_targets_changed
    fenced = build_fence(committed_rules)[0]
    # Anchor on the /groups block's own list rule: no other block has an
    # `allow list` with this condition.
    anchor = 'allow list: if request.auth != null && isGroupMember(groupId);'
    assert fenced.count(anchor) == 1, 'fixture anchor moved; update this test'
    tampered = fenced.replace(anchor, 'allow list: if true;', 1)
    assert tampered != fenced
    with pytest.raises(FenceError, match='not one of the four targets'):
        _assert_only_targets_changed(committed_rules, tampered)


def test_structural_check_refuses_a_change_outside_the_target_blocks(committed_rules):
    from build_fence_rules import _assert_only_targets_changed
    fenced = build_fence(committed_rules)[0]
    tampered = fenced.replace('match /deletedSetlists/', 'match /deletedSetlistsX/', 1)
    assert tampered != fenced
    with pytest.raises(FenceError, match='outside the /setlists and /groups'):
        _assert_only_targets_changed(committed_rules, tampered)


def test_structural_check_refuses_a_target_that_did_not_become_false(committed_rules):
    from build_fence_rules import _assert_only_targets_changed
    with pytest.raises(FenceError, match='did not come out as'):
        _assert_only_targets_changed(committed_rules, committed_rules)


# --- a second match block that also grants the write ------------------------
#
# Rules are a permissive union with no `deny`. Replacing the four conditions
# with `false` fences nothing if some OTHER match block still grants the same
# write. The builder used to exit 0 with a clean diff on every input below.

SETLISTS_ANCHOR = '    // Setlists (#560, rethink wave 2a; supersedes the #429 step 2 rules of'


def _insert_before_setlists(rules, block):
    assert SETLISTS_ANCHOR in rules, 'fixture anchor moved; update this test'
    return rules.replace(SETLISTS_ANCHOR, block + SETLISTS_ANCHOR, 1)


def test_refuses_a_catch_all_recursive_wildcard_block(committed_rules):
    """`match /{document=**}` grants every path in the database. No edit to the
    /setlists and /groups blocks can take that grant away."""
    mangled = _insert_before_setlists(committed_rules, (
        '    // Temporary while the new console rules were being drafted.\n'
        '    match /{document=**} {\n'
        '      allow read, write: if request.auth != null;\n'
        '    }\n\n'))
    with pytest.raises(FenceError, match='recursive wildcard'):
        build_fence(mangled)


def test_refuses_a_recursive_wildcard_nested_inside_a_fenced_block(committed_rules):
    """Nested is no better: it still matches every setlist subpath."""
    mangled = committed_rules.replace(
        '    match /setlists/{setlistId} {\n',
        '    match /setlists/{setlistId} {\n'
        '      match /{sub=**} {\n'
        '        allow read, write: if request.auth != null;\n'
        '      }\n', 1)
    assert mangled != committed_rules
    with pytest.raises(FenceError, match='recursive wildcard'):
        build_fence(mangled)


def test_refuses_a_second_setlists_block_under_another_name(committed_rules):
    """A live ruleset may carry an older `/setlists/{id}` block alongside the
    one on main. Fencing one and leaving the other is a fence in name only."""
    mangled = _insert_before_setlists(committed_rules, (
        '    // Left over from before the rename.\n'
        '    match /setlists/{listId} {\n'
        '      allow read, write: if request.auth != null;\n'
        '    }\n\n'))
    with pytest.raises(FenceError, match=r'second match block on `setlists`'):
        build_fence(mangled)


def test_refuses_a_second_groups_block(committed_rules):
    mangled = _insert_before_setlists(committed_rules, (
        '    match /groups/{bandId} {\n'
        '      allow read, write: if request.auth != null;\n'
        '    }\n\n'))
    with pytest.raises(FenceError, match=r'second match block on `groups`'):
        build_fence(mangled)


def test_the_refusal_names_the_header_and_its_line(committed_rules):
    mangled = _insert_before_setlists(committed_rules, (
        '    match /setlists/{listId} {\n'
        '      allow read, write: if request.auth != null;\n'
        '    }\n\n'))
    expected_line = mangled[:mangled.index('match /setlists/{listId}')].count('\n') + 1
    with pytest.raises(FenceError) as exc:
        build_fence(mangled)
    assert '/setlists/{listId}' in str(exc.value)
    assert 'line %d' % expected_line in str(exc.value)


def test_nested_matches_inside_the_known_blocks_do_not_refuse(committed_rules):
    """The real file nests /members and /session inside `match /groups`. Those
    must survive: the fence is not a group-wide freeze."""
    from build_fence_rules import _enumerate_match_headers
    paths = [path for path, _ in _enumerate_match_headers(committed_rules)]
    assert '/members/{memberId}' in paths
    assert '/session/{sessionId}' in paths
    assert '/setlists/{setlistId}' in paths
    build_fence(committed_rules)  # must not raise


# --- the independent allow-accounting post-condition ------------------------

def test_refuses_an_allow_the_parser_could_not_read(committed_rules):
    """An `allow` the parser cannot parse is an `allow` the tool cannot prove
    it fenced. Here a hand-edited live file has lost its `if`."""
    # Mangle the /setlists block's own `allow read`: the same text also opens
    # the /consents block above it (#580), which the fence does not account for.
    head, sep, tail = committed_rules.partition('    match /setlists/{setlistId} {')
    assert sep
    mangled = head + sep + tail.replace(
        '      allow read: if request.auth != null && (',
        '      allow read: request.auth != null && (', 1)
    assert mangled != committed_rules
    with pytest.raises(FenceError, match='did not parse'):
        build_fence(mangled)


def test_refuses_an_unreadable_allow_in_the_groups_block(committed_rules):
    mangled = committed_rules.replace(
        '      allow list: if request.auth != null && isGroupMember(groupId);',
        '      allow list request.auth != null && isGroupMember(groupId);', 1)
    assert mangled != committed_rules
    with pytest.raises(FenceError, match='did not parse'):
        build_fence(mangled)


def test_refuses_a_stray_write_allow_that_the_four_targets_do_not_cover(committed_rules):
    """A multi-line `allow write:` inside /setlists is not one of the four
    targets, so it survives the edit — and `write` covers create, update and
    delete, so the fence would fence nothing."""
    mangled = committed_rules.replace(
        '    match /setlists/{setlistId} {\n',
        '    match /setlists/{setlistId} {\n'
        '      allow write:\n'
        '        if request.auth != null;\n', 1)
    assert mangled != committed_rules
    with pytest.raises(FenceError, match='still grants'):
        build_fence(mangled)


def test_refuses_a_parenthesised_if_that_still_grants(committed_rules):
    """`allow write: if(...)` — no space after `if`, which the old single-line
    parser required."""
    mangled = committed_rules.replace(
        '    match /setlists/{setlistId} {\n',
        '    match /setlists/{setlistId} {\n'
        '      allow write: if(request.auth != null);\n', 1)
    with pytest.raises(FenceError, match='still grants'):
        build_fence(mangled)


def test_group_create_and_update_are_not_treated_as_stray_grants(committed_rules):
    """Only /groups `delete` is fenced. create and update stay open by design —
    renaming a group still works under the fence."""
    build_fence(committed_rules)  # must not raise


def test_a_one_line_nested_match_is_not_a_top_level_statement(committed_rules):
    """Depth bug: the counter used to test `depth == 0` before counting the
    braces on the same line, so `match /x/{id} { allow delete: if y; }` read as
    a top-level `allow delete` — and the builder then refused the whole file
    because it saw two `allow delete:` in `match /groups`."""
    mangled = committed_rules.replace(
        '      // Group members subcollection\n',
        '      match /pins/{pinId} { allow delete: if request.auth != null; }\n\n'
        '      // Group members subcollection\n', 1)
    assert mangled != committed_rules

    fenced, descriptions = build_fence(mangled)
    assert len(descriptions) == 4
    assert _condition_of(fenced, '/groups/{groupId}', 'delete') == 'false'
    assert ('match /pins/{pinId} { allow delete: if request.auth != null; }'
            in fenced), 'the nested one-line match must not be fenced'


# --- block comments ---------------------------------------------------------

def test_refuses_block_comments(committed_rules):
    """_strip_comment only knows `//`. A `/* ... */` could hide an allow from
    every check below."""
    mangled = committed_rules.replace(
        '    // Groups\n', '    /* Groups */\n', 1)
    assert mangled != committed_rules
    with pytest.raises(FenceError, match=r'block comment'):
        build_fence(mangled)


# --- the closing brace of a block -------------------------------------------

def test_find_match_block_ends_at_the_brace_that_closes_the_block(committed_rules):
    """The end finder used to return the FIRST `}` on the closing line, not the
    one that brought the depth back to zero. A `}}` closer exposes that."""
    from build_fence_rules import _find_match_block
    mangled = committed_rules.replace(
        '      allow delete: if request.auth != null && isSetlistOwner();\n'
        '    }\n',
        '      allow delete: if request.auth != null && isSetlistOwner();\n'
        '\n'
        '      match /items/{itemId} { allow read: if request.auth != null; }}\n',
        1)
    assert mangled != committed_rules

    start, end = _find_match_block(mangled, '/setlists/{setlistId}')
    body = mangled[start:end]
    assert body.count('{') == body.count('}'), (
        'the block body is unbalanced: the end finder stopped at a nested '
        'closing brace instead of the block\'s own')
    assert 'match /items/{itemId}' in body
    assert build_fence(mangled)[1]


# --- the CLI tells the operator to keep the capture --------------------------

def test_cli_tells_the_operator_to_keep_the_captured_live_ruleset(
        tmp_path, committed_rules, capsys):
    """The capture is the only artifact that takes the fence back down."""
    src = tmp_path / 'firestore.prod-live.rules'
    src.write_text(committed_rules, encoding='utf-8')
    out = tmp_path / 'firestore.fence.rules'
    assert main([str(src), '-o', str(out)]) == 0

    captured = capsys.readouterr().out
    assert 'KEEP' in captured
    assert str(src) in captured
    assert 'fence back down' in captured
