"""start_production_analyser.sh: reads Railway, starts the local fingerprint Postgres, never prints secrets.

Railway, pg_ctl and tmux are replaced by fakes on PATH. The fake tmux reports an
analyser that is already running, so the launcher stops before analyse_all.sh.
"""
import os
import stat
import subprocess
import tempfile
import textwrap
import unittest

LAUNCHER = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'start_production_analyser.sh')
SECRET = 'bucket-secret-must-not-be-printed'
RAILWAY_VARIABLES = textwrap.dedent(f"""\
    API_URL=https://backend.example.test/api
    AUDIO_SAMPLE_STORAGE_HOST=https://bucket.example.test/
    AUDIO_SAMPLE_STORAGE_BUCKET_NAME=samples
    AUDIO_SAMPLE_STORAGE_BUCKET_ACCESS_KEY=access
    AUDIO_SAMPLE_STORAGE_BUCKET_SECRET_KEY={SECRET}
    AUDIO_SAMPLE_STORAGE_REGION=auto
    DATABASE_URL=postgres://user:{SECRET}@db.example.test/prod
    """)


def write_executable(path, body):
    with open(path, 'w') as f:
        f.write('#!/usr/bin/env bash\n' + body)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)


class LauncherTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = self.dir.name
        self.bin = os.path.join(root, 'bin')
        self.home = os.path.join(root, 'home')
        self.pgdata = os.path.join(root, 'fingerprints', 'pg')
        self.calls = os.path.join(root, 'calls.log')
        os.makedirs(self.bin)
        os.makedirs(self.home)
        variables = os.path.join(root, 'railway-variables')
        with open(variables, 'w') as f:
            f.write(RAILWAY_VARIABLES)
        write_executable(os.path.join(self.bin, 'railway'), f'cat {variables!r}\n')
        write_executable(os.path.join(self.bin, 'tmux'),
                         f'echo "tmux $* api=$FOMOPLAYER_API_URL host=$WAVEFORM_STORAGE_HOST" >> {self.calls!r}\n'
                         'exit 0\n')
        write_executable(os.path.join(self.bin, 'pg_ctl'), textwrap.dedent(f"""\
            echo "pg_ctl $*" >> {self.calls!r}
            case "$*" in
              *status*) [ -e {self.pgdata!r}/running ] && exit 0 || exit 3 ;;
              *start*) touch {self.pgdata!r}/running ;;
            esac
            """))

    def tearDown(self):
        self.dir.cleanup()

    def run_launcher(self, **env):
        result = subprocess.run(
            ['bash', LAUNCHER], capture_output=True, text=True, timeout=30,
            env=dict(PATH=f"{self.bin}{os.pathsep}/usr/bin:/bin", HOME=self.home,
                     POSTGRES_BIN_DIR=self.bin, LOCAL_FINGERPRINT_PGDATA=self.pgdata, **env))
        with open(self.calls) as f:
            calls = f.read().splitlines()
        return result, calls

    def test_starts_the_fingerprint_postgres_when_it_is_down(self):
        os.makedirs(self.pgdata)
        result, calls = self.run_launcher()
        starts = [c for c in calls if c.startswith('pg_ctl') and c.endswith('start')]
        self.assertEqual(len(starts), 1, calls)
        self.assertIn(f'-D {self.pgdata}', starts[0])
        self.assertIn('-w', starts[0].split())
        self.assertIn('already running', result.stderr)

    def test_leaves_a_running_fingerprint_postgres_alone(self):
        os.makedirs(self.pgdata)
        open(os.path.join(self.pgdata, 'running'), 'w').close()
        _, calls = self.run_launcher()
        self.assertEqual([c for c in calls if c.endswith('start')], [])

    def test_stops_with_a_clear_message_when_the_database_drive_is_missing(self):
        result, calls = self.run_launcher()
        self.assertEqual(result.returncode, 1)
        self.assertIn('is its drive mounted?', result.stderr)
        self.assertEqual([c for c in calls if c.startswith('tmux')], [])

    def test_reads_the_api_url_and_bucket_host_from_railway(self):
        os.makedirs(self.pgdata)
        _, calls = self.run_launcher()
        tmux = [c for c in calls if c.startswith('tmux has-session')]
        self.assertEqual(tmux, ['tmux has-session -t analyser '
                                'api=https://backend.example.test/api host=bucket.example.test'])

    def test_an_exported_api_url_wins_over_railway(self):
        os.makedirs(self.pgdata)
        _, calls = self.run_launcher(FOMOPLAYER_API_URL='http://localhost:4000/api')
        self.assertIn('api=http://localhost:4000/api', [c for c in calls if c.startswith('tmux')][0])

    def test_never_prints_railway_secrets(self):
        os.makedirs(self.pgdata)
        result, _ = self.run_launcher()
        self.assertNotIn(SECRET, result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
