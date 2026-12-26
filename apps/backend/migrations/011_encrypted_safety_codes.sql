-- V2: Encrypted per-user Calculator Duress PIN and Chat Duress Codeword backup.
-- Stored strictly as opaque AES-256-GCM envelopes using MEDICAL_CARD_ENC_KEY.
-- Never returned in admin/staff user listings or logs.

ALTER TABLE users ADD COLUMN IF NOT EXISTS duress_pin_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS duress_codeword_enc TEXT;
