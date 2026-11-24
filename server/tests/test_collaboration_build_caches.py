from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from devwisp import collaboration_workspace as workspace
from devwisp.collaboration_groups import CollaborationError


class BuildCacheIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name)
        self.write(self.source, 'main.kt', 'original source')
        self.write(self.source, 'build.gradle.kts', 'original build configuration')
        self.write(self.source, 'gradle/libs.versions.toml', 'original dependency versions')

    def write(self, root, name, content):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)
        return target

    def prepare(self, allowed=None):
        context = workspace.prepare(str(self.source), allowed or ['main.kt'])
        self.addCleanup(workspace.cleanup, context)
        return context, Path(context['cwd'])

    def generate_caches(self, root):
        for name in ['android/.gradle/8.7/checksums/checksums.lock', 'android/.kotlin/session/state.bin',
                     'android/app/.cxx/Debug/build.ninja', 'android/app/.externalNativeBuild/cache.bin']:
            self.write(root, name, 'generated cache')

    def test_new_snapshot_omits_local_caches_and_preserves_gradle_configuration(self):
        self.generate_caches(self.source)
        context, worker = self.prepare()
        self.assertFalse((worker / 'android/.gradle').exists())
        self.assertFalse((worker / 'android/.kotlin').exists())
        self.assertFalse((worker / 'android/app/.cxx').exists())
        self.assertFalse((worker / 'android/app/.externalNativeBuild').exists())
        self.assertEqual((worker / 'build.gradle.kts').read_text(), 'original build configuration')
        self.assertEqual((worker / 'gradle/libs.versions.toml').read_text(), 'original dependency versions')

    def test_validation_caches_do_not_block_source_integration_or_get_copied_back(self):
        context, worker = self.prepare()
        self.generate_caches(worker)
        (worker / 'main.kt').write_text('verified source')
        self.assertEqual(workspace.integrate(context, ['main.kt']), ['main.kt'])
        self.assertEqual((self.source / 'main.kt').read_text(), 'verified source')
        self.assertFalse((self.source / 'android').exists())

    def test_git_snapshot_without_cache_ignore_rules_behaves_the_same(self):
        def git(*args):
            subprocess.run(['git', '-C', str(self.source), *args], check=True, capture_output=True)
        git('init', '-q')
        git('add', 'main.kt', 'build.gradle.kts', 'gradle/libs.versions.toml')
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture')
        context, worker = self.prepare()
        self.generate_caches(worker)
        (worker / 'main.kt').write_text('verified git source')
        self.assertEqual(workspace.integrate(context, ['main.kt']), ['main.kt'])
        self.assertFalse((self.source / 'android').exists())

    def test_legacy_cache_baselines_never_delete_or_overwrite_current_source_caches(self):
        context, worker = self.prepare()
        manifest_path = Path(context['root']) / 'baseline.json'
        manifest = json.loads(manifest_path.read_text())
        modified = 'android/.gradle/8.7/cache.bin'
        deleted = 'android/.gradle/8.7/old.lock'
        for name in [modified, deleted]:
            self.write(self.source, name, 'current source cache')
            origin = self.write(worker, name, 'old snapshot cache')
            manifest[name] = workspace.fingerprint(origin)
        manifest_path.write_text(json.dumps(manifest))
        (worker / modified).write_text('worker cache')
        (worker / deleted).unlink()
        (worker / 'main.kt').write_text('verified legacy source')
        self.assertEqual(workspace.integrate(context, ['main.kt']), ['main.kt'])
        for name in [modified, deleted]:
            self.assertEqual((self.source / name).read_text(), 'current source cache')

    def test_unplanned_gradle_configuration_still_blocks_all_integration(self):
        context, worker = self.prepare()
        self.generate_caches(worker)
        (worker / 'main.kt').write_text('verified source')
        for name in ['build.gradle.kts', 'gradle/libs.versions.toml', 'outside.kt']:
            with self.subTest(file=name):
                target = self.write(worker, name, 'unplanned source change')
                with self.assertRaisesRegex(CollaborationError, '超出分工'):
                    workspace.integrate(context, ['main.kt'])
                self.assertEqual((self.source / 'main.kt').read_text(), 'original source')
                if (self.source / name).exists():
                    target.write_bytes((self.source / name).read_bytes())
                else:
                    target.unlink()

    def test_explicitly_planned_cache_file_is_not_silently_ignored(self):
        name = 'android/.gradle/explicit.txt'
        self.write(self.source, name, 'explicit original')
        context, worker = self.prepare([name])
        self.assertEqual((worker / name).read_text(), 'explicit original')
        (worker / name).write_text('explicit change')
        self.assertEqual(workspace.integrate(context, [name]), [name])
        self.assertEqual((self.source / name).read_text(), 'explicit change')
