"""The bucket waveform PNGs are uploaded to: its settings and client.

Waveforms go to the backend's own bucket, so the `WAVEFORM_STORAGE_*`
variables take the values of the backend's `AUDIO_SAMPLE_STORAGE_*` ones.
`connect()` checks them and the bucket, so a worker can refuse to start with
a clear message instead of failing in the middle of a batch.
"""

import os
from urllib.parse import urlsplit

REQUIRED = ('WAVEFORM_STORAGE_HOST', 'WAVEFORM_STORAGE_BUCKET_NAME',
            'WAVEFORM_STORAGE_BUCKET_ACCESS_KEY', 'WAVEFORM_STORAGE_BUCKET_SECRET_KEY')


class WaveformStorageError(Exception):
    pass


def endpoint(host):
    """The client's `(host[:port], secure)` for WAVEFORM_STORAGE_HOST, which
    may be a bare host or a URL (the backend's AUDIO_SAMPLE_STORAGE_HOST is
    `https://...`)."""
    if '://' not in host:
        return host, True
    parts = urlsplit(host)
    return parts.netloc, parts.scheme != 'http'


def connect(env=None):
    """The bucket client and bucket name, or WaveformStorageError when a
    setting is missing or the bucket cannot be reached."""
    env = os.environ if env is None else env
    missing = [name for name in REQUIRED if not env.get(name)]
    if missing:
        raise WaveformStorageError(
            f"{', '.join(missing)} not set; waveforms go to the backend's bucket, "
            "so use the values of its AUDIO_SAMPLE_STORAGE_* variables")
    from minio import Minio
    host, secure = endpoint(env['WAVEFORM_STORAGE_HOST'])
    bucket = env['WAVEFORM_STORAGE_BUCKET_NAME']
    client = Minio(host,
                   access_key=env['WAVEFORM_STORAGE_BUCKET_ACCESS_KEY'],
                   secret_key=env['WAVEFORM_STORAGE_BUCKET_SECRET_KEY'],
                   # Railway buckets want their region (or "auto"); a MinIO server needs none.
                   region=env.get('WAVEFORM_STORAGE_REGION') or None,
                   secure=secure)
    try:
        found = client.bucket_exists(bucket)
    except Exception as e:
        raise WaveformStorageError(f"cannot reach waveform bucket {bucket} at {host}: {e}") from e
    if not found:
        raise WaveformStorageError(f"waveform bucket {bucket} does not exist at {host}")
    return client, bucket
