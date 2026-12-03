"""tools/infra/aws-bundles-bucket.sh against a stub `aws` on PATH. No AWS call is made."""
import json
import stat
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent / 'infra' / 'aws-bundles-bucket.sh'

# Records argv as one JSON line, then answers the script's read calls.
STUB = r'''#!{python}
import json, os, sys
args = sys.argv[1:]
with open(os.environ['AWS_STUB_LOG'], 'a') as f:
    f.write(json.dumps(args) + '\n')
with open(os.environ['AWS_STUB_ENV_LOG'], 'a') as f:
    f.write(os.environ.get('AWS_DEFAULT_REGION', '') + '\n')
call = ' '.join(args[:2])
if call == 'sts get-caller-identity':
    print(os.environ.get('STUB_ACCOUNT', '218141621131'))
elif call == 's3control get-public-access-block':
    state = os.environ.get('STUB_ACCOUNT_BLOCK')
    if state == 'on':
        print('True\tTrue')
    elif state == 'off':
        print('False\tFalse')
    elif state == 'denied':
        sys.stderr.write('An error occurred (AccessDenied) when calling the GetPublicAccessBlock operation\n')
        sys.exit(254)
    else:
        sys.stderr.write('An error occurred (NoSuchPublicAccessBlockConfiguration)\n')
        sys.exit(254)
elif call == 'iam get-role':
    if os.environ.get('STUB_ROLE') == 'missing':
        sys.stderr.write('An error occurred (NoSuchEntity)\n')
        sys.exit(254)
elif call == 's3api head-bucket':
    state = os.environ.get('STUB_BUCKET', 'missing')
    if state == 'missing':
        sys.stderr.write('An error occurred (404) when calling the HeadBucket operation: Not Found\n')
        sys.exit(254)
    if state == 'foreign':
        sys.stderr.write('An error occurred (403) when calling the HeadBucket operation: Forbidden\n')
        sys.exit(254)
'''

CHANGING = {
    's3api create-bucket', 's3api put-public-access-block', 's3api put-bucket-policy',
    's3api put-bucket-cors', 'iam put-role-policy', 's3 sync', 's3 cp',
}


@pytest.fixture
def run(tmp_path):
    bin_dir = tmp_path / 'bin'
    bin_dir.mkdir()
    stub = bin_dir / 'aws'
    stub.write_text(STUB.replace('{python}', sys.executable))
    stub.chmod(stub.stat().st_mode | stat.S_IXUSR)
    log = tmp_path / 'calls.jsonl'
    env_log = tmp_path / 'region.log'

    def _run(*args, path=None, **stub_env):
        env = {
            'PATH': path if path is not None else f'{bin_dir}:/usr/bin:/bin',
            'AWS_STUB_LOG': str(log), 'AWS_STUB_ENV_LOG': str(env_log), **stub_env,
        }
        proc = subprocess.run(['/bin/bash', str(SCRIPT), *args], env=env, capture_output=True, text=True)
        calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        return proc, calls

    _run.regions = lambda: env_log.read_text().splitlines() if env_log.exists() else []
    return _run


def names(calls):
    return [' '.join(c[:2]) for c in calls]


def changes(calls):
    return [n for n in names(calls) if n in CHANGING]


def arg(call, flag):
    return call[call.index(flag) + 1]


def the(calls, name):
    return next(c for c in calls if ' '.join(c[:2]) == name)


def test_unknown_argument_is_a_usage_error_and_calls_nothing(run):
    proc, calls = run('--aply')
    assert proc.returncode == 2 and 'usage:' in proc.stderr and calls == []


def test_two_arguments_are_a_usage_error(run):
    proc, calls = run('--apply', '--apply')
    assert proc.returncode == 2 and calls == []


def test_missing_aws_cli_stops(run, tmp_path):
    proc, calls = run(path=str(tmp_path / 'empty'))
    assert proc.returncode == 1 and 'aws' in proc.stderr and calls == []


def test_dry_run_changes_nothing_and_prints_every_change(run):
    proc, calls = run()
    assert proc.returncode == 0, proc.stderr
    assert changes(calls) == []
    assert 'DRY RUN' in proc.stdout and 'Dry run: nothing was changed.' in proc.stdout
    for verb in ('create-bucket', 'put-public-access-block', 'put-bucket-policy', 'put-bucket-cors', 'put-role-policy', 'sync'):
        assert verb in proc.stdout, verb


def test_apply_on_a_fresh_account_sends_the_changes_in_order(run):
    proc, calls = run('--apply')
    assert proc.returncode == 0, proc.stderr
    assert changes(calls) == [
        's3api create-bucket', 's3api put-public-access-block', 's3api put-bucket-policy',
        's3api put-bucket-cors', 'iam put-role-policy', 's3 sync',
    ]
    create = the(calls, 's3api create-bucket')
    assert arg(create, '--bucket') == 'musicforge-bundles' and arg(create, '--region') == 'us-east-1'
    assert '--create-bucket-configuration' not in create  # us-east-1 takes none


def test_the_bucket_policy_is_public_get_object_and_nothing_else(run):
    _, calls = run('--apply')
    policy = json.loads(arg(the(calls, 's3api put-bucket-policy'), '--policy'))
    assert policy['Statement'] == [{
        'Sid': 'PublicReadObjects', 'Effect': 'Allow', 'Principal': '*',
        'Action': 's3:GetObject', 'Resource': 'arn:aws:s3:::musicforge-bundles/*',
    }]
    block = arg(the(calls, 's3api put-public-access-block'), '--public-access-block-configuration')
    assert block == 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false'


def test_cors_allows_get_from_the_four_origins(run):
    _, calls = run('--apply')
    cors = json.loads(arg(the(calls, 's3api put-bucket-cors'), '--cors-configuration'))
    assert len(cors['CORSRules']) == 1
    rule = cors['CORSRules'][0]
    assert rule['AllowedMethods'] == ['GET']
    assert rule['AllowedOrigins'] == [
        'https://www.musicforge.org', 'https://musicforge.org',
        'https://preview.musicforge.org', 'http://localhost:5180',
    ]


def test_the_role_gets_put_object_on_the_new_bucket_only(run):
    _, calls = run('--apply')
    put = the(calls, 'iam put-role-policy')
    assert arg(put, '--role-name') == 'musicforge-catalog-updater'
    assert arg(put, '--policy-name') == 'musicforge-bundles-put'
    doc = json.loads(arg(put, '--policy-document'))
    assert [(s['Action'], s['Resource']) for s in doc['Statement']] == [('s3:PutObject', 'arn:aws:s3:::musicforge-bundles/*')]


def test_the_backfill_copies_only_release_zips_with_the_cache_header(run):
    _, calls = run('--apply')
    sync = the(calls, 's3 sync')
    assert sync[2:4] == ['s3://musicforge-pdfs/bundles/', 's3://musicforge-bundles/']
    assert arg(sync, '--exclude') == '*' and arg(sync, '--include') == 'bundle-*.musicforge.zip'
    assert arg(sync, '--cache-control') == 'public, max-age=31536000, immutable'
    assert arg(sync, '--content-type') == 'application/zip'
    assert arg(sync, '--metadata-directive') == 'REPLACE'
    assert '--delete' not in sync


def test_a_rerun_does_not_create_the_bucket_again(run):
    proc, calls = run('--apply', STUB_BUCKET='exists')
    assert proc.returncode == 0, proc.stderr
    assert 's3api create-bucket' not in names(calls)
    assert 's3 sync' in names(calls)


@pytest.mark.parametrize('stub_env, said', [
    ({'STUB_ACCOUNT': '111111111111'}, '218141621131'),
    ({'STUB_BUCKET': 'foreign'}, 'musicforge-bundles'),
    ({'STUB_ACCOUNT_BLOCK': 'on'}, 'Block Public Access'),
    ({'STUB_ACCOUNT_BLOCK': 'denied'}, 'Block Public Access'),
    ({'STUB_ROLE': 'missing'}, 'musicforge-catalog-updater'),
])
def test_an_unexpected_account_state_stops_before_any_change(run, stub_env, said):
    proc, calls = run('--apply', **stub_env)
    assert proc.returncode == 1
    assert said in proc.stderr
    assert changes(calls) == []


def test_an_unreadable_block_setting_names_awss_error(run):
    proc, _ = run('--apply', STUB_ACCOUNT_BLOCK='denied')
    assert 'AccessDenied' in proc.stderr


def test_an_account_block_that_is_off_goes_ahead(run):
    proc, calls = run('--apply', STUB_ACCOUNT_BLOCK='off')
    assert proc.returncode == 0, proc.stderr
    assert changes(calls) == [
        's3api create-bucket', 's3api put-public-access-block', 's3api put-bucket-policy',
        's3api put-bucket-cors', 'iam put-role-policy', 's3 sync',
    ]


def test_the_script_gives_every_call_the_bucket_region(run):
    proc, _ = run('--apply')
    assert proc.returncode == 0, proc.stderr
    regions = run.regions()
    assert regions and set(regions) == {'us-east-1'}
