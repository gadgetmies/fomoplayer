-- Preview and sample fingerprints now live only in the analyser's local
-- database (analyser/local_fingerprints.sql); production keeps the
-- "fingerprinted, by version" rows in the *_fingerprint_meta tables and the
-- uploaded matches. No backend code reads these tables any more. Dropping a
-- table unlinks its files, so this takes seconds and frees the disk space
-- at once. The policy on the sample table is dropped with it.

DROP TABLE IF EXISTS store__track_preview_fingerprint;
DROP TABLE IF EXISTS user_notification_audio_sample_fingerprint;
