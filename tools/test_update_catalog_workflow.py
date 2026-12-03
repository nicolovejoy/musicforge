"""The catalog workflow (.github/workflows/update-catalog.yml): the hand-off copy
of the one that runs in neonscribe/lilypond-lead-sheets. Text checks only; the
file never runs here."""
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parent.parent / '.github' / 'workflows' / 'update-catalog.yml'
STAGE = 'python tools/stage_device_library.py --db catalog.db --repo lilypond-data --out build/device-library'
COPY_LY = ('aws s3 cp --recursive musicforge/build/device-library/ly/ s3://musicforge-bundles/ '
           '--content-type "text/plain; charset=utf-8" --cache-control "public, max-age=31536000, immutable" --only-show-errors')
COPY_ZIP = ('aws s3 cp --recursive musicforge/build/device-library/zip/ s3://musicforge-bundles/ '
            '--content-type application/zip --cache-control "public, max-age=31536000, immutable" --only-show-errors')


def text():
    return WORKFLOW.read_text()


def lines():
    return [line.strip() for line in text().splitlines()]


def test_the_stage_step_runs_the_tool_with_these_arguments():
    assert STAGE in lines()


def test_both_copies_are_present_verbatim():
    assert COPY_LY in lines() and COPY_ZIP in lines()


def test_staging_and_copy_come_after_the_catalog_build_and_before_every_upload():
    body = text()
    assert (body.index('python build_catalog.py') < body.index('python tools/stage_device_library.py')
            < body.index('aws s3 cp --recursive musicforge/build/device-library/ly/')
            < body.index('aws s3 cp --recursive musicforge/build/device-library/zip/')
            < body.index('aws s3 cp musicforge/build/chart_ids.json s3://')
            < body.index('aws s3 cp musicforge/catalog.db s3://') < body.index('flyctl deploy'))


def test_the_copy_comes_after_the_aws_sign_in():
    body = text()
    assert body.index('configure-aws-credentials') < body.index('s3://musicforge-bundles/')


def test_the_role_and_triggers_are_unchanged():
    body = text()
    assert 'role-to-assume: arn:aws:iam::218141621131:role/musicforge-catalog-updater' in body
    assert "      - 'Wrappers/**'\n      - 'Core/**'\n      - 'Include/**'\n" in body


FORMS = 'python tools/build_core_forms.py --db catalog.db --repo lilypond-data --out build/core-forms'
COPY_FORMS = ('aws s3 cp --recursive musicforge/build/core-forms/json/ s3://musicforge-bundles/ '
              '--content-type application/json --cache-control "public, max-age=31536000, immutable" --only-show-errors')


def test_the_form_step_and_its_copy_are_present_verbatim():
    assert FORMS in lines() and COPY_FORMS in lines()


def test_the_form_steps_sit_after_the_device_library_copy_and_before_the_catalog_upload():
    body = text()
    assert (body.index('device-library/zip/') < body.index('lilypond-2.26.0-linux-x86_64.tar.gz')
            < body.index(FORMS) < body.index(COPY_FORMS) < body.index('aws s3 cp musicforge/catalog.db s3://'))


def test_no_form_step_can_fail_the_run():
    # every step whose name mentions "form files" carries continue-on-error: true
    steps = text().split('\n      - name: ')[1:]
    form_steps = [step for step in steps if 'form files' in step.splitlines()[0]]
    assert len(form_steps) == 4
    for step in form_steps:
        assert 'continue-on-error: true' in [line.strip() for line in step.splitlines()], step.splitlines()[0]


def test_the_copy_runs_only_when_the_build_succeeded():
    assert "if: steps.forms.outcome == 'success'" in text()


def form_build_step():
    steps = text().split('\n      - name: ')[1:]
    [step] = [step for step in steps if step.startswith('Build the form files')]
    return [line.strip() for line in step.splitlines()]


def test_the_build_runs_only_when_lilypond_installed():
    assert "if: steps.lilypond.outcome == 'success'" in form_build_step()


def test_the_build_has_a_time_limit():
    assert 'timeout-minutes: 20' in form_build_step()


def form_report_step():
    steps = text().split('\n      - name: ')[1:]
    [step] = [step for step in steps if step.startswith('Keep the form files report')]
    return [line.strip() for line in step.splitlines()]


def test_the_report_is_kept_as_an_artifact_and_cannot_fail_or_hold_the_run():
    step = form_report_step()
    assert 'uses: actions/upload-artifact@v7' in step
    assert 'path: musicforge/build/core-forms/report.json' in step
    assert 'if-no-files-found: ignore' in step
    assert "if: always() && steps.forms.outcome != 'skipped'" in step
    assert 'continue-on-error: true' in step
    assert 'timeout-minutes: 5' in step


def test_the_report_is_kept_after_the_build_and_before_the_catalog_upload():
    body = text()
    assert (body.index(FORMS) < body.index('musicforge/build/core-forms/report.json')
            < body.index('aws s3 cp musicforge/catalog.db s3://'))
