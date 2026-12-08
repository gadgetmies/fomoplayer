import path = require('path')
import type { Client as StorageClient } from 'minio'
import type { NotificationAudioSampleWithoutWaveform } from './db'
import { generateSampleWaveform } from '../shared/sample-waveform'
import { storageObjectPath } from '../shared/minio'
import { updateNotificationAudioSampleWaveform, queryNotificationAudioSamplesWithoutWaveform } from './db'

const PAGE_SIZE = 50

// The waveform image sits next to the sample in the bucket: notification-samples/<user>/<uuid>.waveform.png
const waveformObjectKeyFor = (sampleObjectKey: string) => {
  const { dir, name } = path.posix.parse(sampleObjectKey)
  return path.posix.join(dir, `${name}.waveform.png`)
}

// Renders the waveform of a sample's audio, stores the image in the bucket and records it with the sample's
// duration. Throws when the audio cannot be decoded or the image cannot be stored; the sample is left without one.
const storeSampleWaveform = async ({
  client,
  bucketName,
  sampleId,
  sampleObjectKey,
  audio,
}: {
  client: StorageClient
  bucketName: string
  sampleId: number
  sampleObjectKey: string
  audio: Buffer
}) => {
  const { png, durationMs } = await generateSampleWaveform(audio)
  const waveformObjectKey = waveformObjectKeyFor(sampleObjectKey)
  await client.putObject(bucketName, waveformObjectKey, png, png.length, { 'Content-Type': 'image/png' })
  const waveform = { waveformObjectKey, waveformUrl: storageObjectPath(waveformObjectKey), durationMs }
  await updateNotificationAudioSampleWaveform(sampleId, waveform)
  return waveform
}

const readObject = async (client: StorageClient, bucketName: string, objectKey: string) => {
  const chunks: Buffer[] = []
  for await (const chunk of await client.getObject(bucketName, objectKey)) chunks.push(chunk)
  return Buffer.concat(chunks)
}

// Renders and stores the waveforms of up to limit samples (of all users) that have none, in id order: samples
// uploaded before waveforms were rendered at upload, and ones whose rendering failed. Without apply it only lists
// them. A sample that fails is reported and skipped, so it does not stop the rest. onSample is told about each one.
const backfillSampleWaveforms = async ({
  client,
  bucketName,
  apply,
  limit = Infinity,
  onSample = () => {},
}: {
  client: StorageClient | null | undefined
  bucketName: string | null | undefined
  apply?: boolean
  limit?: number
  onSample?: (event: { sample: NotificationAudioSampleWithoutWaveform; status: string; durationMs?: number; error?: unknown }) => void
}) => {
  if (apply && (!client || !bucketName)) throw new Error('Object storage is not configured')
  let afterId = 0
  let seen = 0
  let stored = 0
  const failed: Array<{ id: number; fileType: string; filename: string; error: string }> = []
  while (seen < limit) {
    const samples = await queryNotificationAudioSamplesWithoutWaveform(afterId, Math.min(PAGE_SIZE, limit - seen))
    if (samples.length === 0) break
    for (const sample of samples) {
      afterId = sample.id
      seen++
      if (!apply) {
        onSample({ sample, status: 'pending' })
        continue
      }
      // Read from the current bucket, as the player and /api/storage do. The bucket name stored with a sample is the
      // one it was uploaded to: samples from before the move to the Railway bucket still name the old MinIO bucket,
      // which no longer exists, while their objects were copied over under the same keys.
      try {
        const audio = await readObject(client!, bucketName!, sample.objectKey) // both are set: checked above when `apply`
        const { durationMs } = await storeSampleWaveform({
          client: client!,
          bucketName: bucketName!,
          sampleId: sample.id,
          sampleObjectKey: sample.objectKey,
          audio,
        })
        stored++
        onSample({ sample, status: 'stored', durationMs })
      } catch (error) {
        failed.push({ id: sample.id, fileType: sample.fileType, filename: sample.filename, error: (error as Error).message })
        onSample({ sample, status: 'failed', error })
      }
    }
  }
  return { seen, stored, failed }
}

export { storeSampleWaveform, waveformObjectKeyFor, backfillSampleWaveforms, readObject }
