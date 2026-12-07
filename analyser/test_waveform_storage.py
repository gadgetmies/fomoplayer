"""waveform_storage: the waveform bucket's settings are checked before use."""

import sys
import types

import pytest

import waveform_storage

SETTINGS = {
    'WAVEFORM_STORAGE_HOST': 'https://storage.example',
    'WAVEFORM_STORAGE_BUCKET_NAME': 'waveforms',
    'WAVEFORM_STORAGE_BUCKET_ACCESS_KEY': 'key',
    'WAVEFORM_STORAGE_BUCKET_SECRET_KEY': 'secret',
    'WAVEFORM_STORAGE_REGION': 'auto',
}


@pytest.fixture
def minio(monkeypatch):
    """A stand-in client that records how it was made and answers from `buckets`."""
    made = []

    class FakeMinio:
        buckets = {'waveforms'}
        error = None

        def __init__(self, host, **kwargs):
            made.append(dict(kwargs, host=host))

        def bucket_exists(self, bucket):
            if FakeMinio.error:
                raise FakeMinio.error
            return bucket in FakeMinio.buckets

    module = types.ModuleType('minio')
    module.Minio = FakeMinio
    monkeypatch.setitem(sys.modules, 'minio', module)
    FakeMinio.made = made
    return FakeMinio


@pytest.mark.parametrize('host, expected', [
    ('https://storage.example', ('storage.example', True)),
    ('http://localhost:9000', ('localhost:9000', False)),
    ('storage.example', ('storage.example', True)),
])
def test_the_host_may_be_a_bare_host_or_a_url(host, expected):
    assert waveform_storage.endpoint(host) == expected


def test_connect_returns_the_client_and_bucket(minio):
    client, bucket = waveform_storage.connect(SETTINGS)
    assert bucket == 'waveforms'
    assert minio.made == [{'host': 'storage.example', 'access_key': 'key', 'secret_key': 'secret',
                           'region': 'auto', 'secure': True}]


def test_missing_settings_are_named(minio):
    with pytest.raises(waveform_storage.WaveformStorageError) as error:
        waveform_storage.connect(dict(SETTINGS, WAVEFORM_STORAGE_BUCKET_NAME='', WAVEFORM_STORAGE_HOST=''))
    assert 'WAVEFORM_STORAGE_HOST, WAVEFORM_STORAGE_BUCKET_NAME not set' in str(error.value)
    assert minio.made == []


def test_a_missing_bucket_is_an_error(minio):
    with pytest.raises(waveform_storage.WaveformStorageError, match='waveform bucket other does not exist'):
        waveform_storage.connect(dict(SETTINGS, WAVEFORM_STORAGE_BUCKET_NAME='other'))


def test_an_unreachable_bucket_is_an_error(minio):
    minio.error = OSError('connection refused')
    with pytest.raises(waveform_storage.WaveformStorageError, match='cannot reach waveform bucket waveforms'):
        waveform_storage.connect(SETTINGS)
