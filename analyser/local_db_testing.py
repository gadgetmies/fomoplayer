"""Test helper: a throwaway local fingerprint database.

Uses LOCAL_FINGERPRINT_TEST_DATABASE_URL when set; otherwise starts a private
Postgres (initdb + pg_ctl, found on PATH or in Homebrew's postgresql@17) for
the test process and stops it at exit. Each `LocalSchema` is a fresh Postgres
schema with analyser/local_fingerprints.sql applied, so tests never share
state and never touch the real local database.
"""

import atexit
import os
import shutil
import socket
import subprocess
import tempfile
import uuid

import psycopg2

import local_fingerprints

_server_url = None


def _postgres_bin(name):
    found = shutil.which(name)
    if found:
        return found
    for prefix in ('/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin'):
        candidate = os.path.join(prefix, name)
        if os.path.exists(candidate):
            return candidate
    return None


def _free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def server_url():
    """A database URL for the tests, or None when no Postgres is available."""
    global _server_url
    if _server_url:
        return _server_url
    if os.environ.get('LOCAL_FINGERPRINT_TEST_DATABASE_URL'):
        _server_url = os.environ['LOCAL_FINGERPRINT_TEST_DATABASE_URL']
        return _server_url
    initdb, pg_ctl = _postgres_bin('initdb'), _postgres_bin('pg_ctl')
    if not initdb or not pg_ctl:
        return None
    data_dir = tempfile.mkdtemp(prefix='local-fingerprints-test-')
    port = _free_port()
    subprocess.run([initdb, '-D', data_dir, '-U', 'postgres', '--auth=trust'], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run([pg_ctl, '-D', data_dir, '-l', os.path.join(data_dir, 'server.log'), '-w',
                    '-o', f'-p {port} -k {data_dir} -c listen_addresses=127.0.0.1', 'start'],
                   check=True, stdout=subprocess.DEVNULL)

    def stop():
        subprocess.run([pg_ctl, '-D', data_dir, '-m', 'immediate', 'stop'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(data_dir, ignore_errors=True)

    atexit.register(stop)
    _server_url = f'postgresql://postgres@127.0.0.1:{port}/postgres'
    return _server_url


class LocalSchema:
    """A fresh schema holding the local fingerprint tables."""

    def __init__(self, version='test-version'):
        self.url = server_url()
        self.name = f'lf_{uuid.uuid4().hex[:10]}'
        admin = psycopg2.connect(self.url)
        admin.autocommit = True
        with admin.cursor() as cur:
            cur.execute(f'CREATE SCHEMA {self.name}')
        admin.close()
        self.options = f'-c search_path={self.name}'
        self.conn = self.connect(check_schema=False)
        local_fingerprints.setup(self.conn, version)

    @property
    def url_with_schema(self):
        """A LOCAL_FINGERPRINT_DATABASE_URL for a worker subprocess."""
        return f"{self.url}{'&' if '?' in self.url else '?'}options=-csearch_path%3D{self.name}"

    def query(self, sql, args=None):
        with self.conn.cursor() as cur:
            cur.execute(sql, args)
            rows = cur.fetchall()
        self.conn.commit()
        return rows

    def connect(self, check_schema=True):
        return local_fingerprints.connect(self.url, check_schema=check_schema, options=self.options)

    def close(self):
        self.conn.close()
        admin = psycopg2.connect(self.url)
        admin.autocommit = True
        with admin.cursor() as cur:
            cur.execute(f'DROP SCHEMA {self.name} CASCADE')
        admin.close()
