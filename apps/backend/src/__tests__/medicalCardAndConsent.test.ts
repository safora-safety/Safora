import {
  decryptMedicalCardPayload,
  encryptMedicalCardPayload,
  MedicalCardService,
} from "../services/medicalCardService";
import { SosRepository } from "../repositories/sosRepository";
import { db } from "../config/database";
import { UserModel } from "../models/User";

describe("V2 Phase 6 — Medical Card (MED-1) & Age/Consent (AGE-1)", () => {
  const prevKey = process.env.MEDICAL_CARD_ENC_KEY;
  const prevEnv = process.env.NODE_ENV;

  beforeAll(() => {
    process.env.MEDICAL_CARD_ENC_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  afterAll(() => {
    if (prevKey === undefined) delete process.env.MEDICAL_CARD_ENC_KEY;
    else process.env.MEDICAL_CARD_ENC_KEY = prevKey;
    process.env.NODE_ENV = prevEnv;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.NODE_ENV = prevEnv;
    process.env.MEDICAL_CARD_ENC_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  it("encrypts and decrypts medical card with AES-256-GCM, random IVs, and userId AAD", () => {
    const sample = {
      bloodGroup: "O+",
      allergies: "Penicillin",
      conditions: "Asthma",
      medications: "Salbutamol",
      notes: "Carry spare inhaler",
    };

    const enc1 = encryptMedicalCardPayload(sample, 42);
    const enc2 = encryptMedicalCardPayload(sample, 42);

    expect(enc1.iv).not.toBe(enc2.iv);
    expect(enc1.payloadEnc).not.toContain("Penicillin");
    expect(enc1.payloadEnc).not.toContain("Asthma");

    const dec = decryptMedicalCardPayload(
      {
        payload_enc: enc1.payloadEnc,
        iv: enc1.iv,
        tag: enc1.tag,
        key_version: enc1.keyVersion,
      },
      42,
    );
    expect(dec.bloodGroup).toBe("O+");
    expect(dec.allergies).toBe("Penicillin");
    expect(dec.conditions).toBe("Asthma");
    expect(dec.medications).toBe("Salbutamol");
    expect(dec.notes).toBe("Carry spare inhaler");
  });

  it("rejects ciphertext swapped to a different user_id (AAD binding)", () => {
    const enc = encryptMedicalCardPayload({ bloodGroup: "A+" }, 10);
    expect(() =>
      decryptMedicalCardPayload(
        {
          payload_enc: enc.payloadEnc,
          iv: enc.iv,
          tag: enc.tag,
          key_version: enc.keyVersion,
        },
        99,
      ),
    ).toThrow();
  });

  it("rejects tampered medical card ciphertext (GCM authentication)", () => {
    const enc = encryptMedicalCardPayload({ bloodGroup: "A+" }, 10);
    const badTag = Buffer.from(enc.tag, "base64");
    badTag[0] ^= 0xff;
    expect(() =>
      decryptMedicalCardPayload(
        {
          payload_enc: enc.payloadEnc,
          iv: enc.iv,
          tag: badTag.toString("base64"),
          key_version: enc.keyVersion,
        },
        10,
      ),
    ).toThrow();
  });

  it("fails loudly in production when MEDICAL_CARD_ENC_KEY is missing or malformed", () => {
    process.env.NODE_ENV = "production";
    delete process.env.MEDICAL_CARD_ENC_KEY;
    expect(() => encryptMedicalCardPayload({ bloodGroup: "O+" }, 1)).toThrow(
      /MEDICAL_CARD_ENC_KEY/i,
    );

    process.env.MEDICAL_CARD_ENC_KEY = "not-a-valid-32-byte-key";
    expect(() => encryptMedicalCardPayload({ bloodGroup: "O+" }, 1)).toThrow(
      /32 bytes/i,
    );
  });

  it("Scenario S9: participating accepted verified guardian (FCM sent/delivered/acked) can view active real SOS card", async () => {
    const enc = encryptMedicalCardPayload(
      { bloodGroup: "B+", allergies: "Dust" },
      10,
    );
    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 700,
      user_id: 10,
      user_name: "Meera",
      status: "dispatched",
      is_test: false,
    } as any);

    const dbSpy = jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] } as any)
      .mockResolvedValueOnce({
        rows: [
          {
            payload_enc: enc.payloadEnc,
            iv: enc.iv,
            tag: enc.tag,
            key_version: enc.keyVersion,
          },
        ],
      } as any);

    const res = await MedicalCardService.getCardForSos({
      sosId: 700,
      requesterId: 20,
      requesterRole: "user",
    });

    const participantSql = String(dbSpy.mock.calls[0][0]);
    expect(participantSql).toContain("ad.channel = 'fcm'");
    expect(participantSql).toContain("email_verified_at IS NOT NULL");
    expect(res.audited).toBe(false);
    expect(res.subjectName).toBe("Meera");
    expect(res.card?.bloodGroup).toBe("B+");
    expect(res.card?.allergies).toBe("Dust");
  });

  it("Scenario S9: non-participating or unverified/revoked guardian receives 403", async () => {
    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 701,
      user_id: 10,
      status: "dispatched",
      is_test: false,
    } as any);
    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);

    await expect(
      MedicalCardService.getCardForSos({
        sosId: 701,
        requesterId: 99,
        requesterRole: "user",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("Scenario S9: staff view on active non-drill SOS writes staff_audit_log with outcome", async () => {
    const enc = encryptMedicalCardPayload({ bloodGroup: "AB-" }, 10);
    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 702,
      user_id: 10,
      user_name: "Asha",
      status: "acknowledged",
      is_test: false,
    } as any);

    const dbSpy = jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({
        rows: [
          {
            payload_enc: enc.payloadEnc,
            iv: enc.iv,
            tag: enc.tag,
            key_version: enc.keyVersion,
          },
        ],
      } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    const res = await MedicalCardService.getCardForSos({
      sosId: 702,
      requesterId: 1,
      requesterRole: "admin",
    });

    expect(res.audited).toBe(true);
    expect(res.card?.bloodGroup).toBe("AB-");
    expect(String(dbSpy.mock.calls[1][0])).toContain("INSERT INTO staff_audit_log");
    expect(String((dbSpy.mock.calls[1][1] as any[])?.[2])).toContain('"outcome":"ok"');
  });

  it("blocks BOTH staff and guardians on drill SOS, and non-owners on resolved SOS", async () => {
    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 703,
      user_id: 10,
      status: "dispatched",
      is_test: true,
    } as any);
    await expect(
      MedicalCardService.getCardForSos({
        sosId: 703,
        requesterId: 1,
        requesterRole: "admin",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 703,
      user_id: 10,
      status: "dispatched",
      is_test: true,
    } as any);
    await expect(
      MedicalCardService.getCardForSos({
        sosId: 703,
        requesterId: 20,
        requesterRole: "user",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 704,
      user_id: 10,
      status: "resolved",
      is_test: false,
    } as any);
    await expect(
      MedicalCardService.getCardForSos({
        sosId: 704,
        requesterId: 20,
        requesterRole: "user",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("UserModel.fromRow exposes AGE-1 18+ boolean and unbundled consents", () => {
    const user = UserModel.fromRow({
      id: 5,
      name: "Riya",
      email: "riya@example.com",
      role: "user",
      age_confirmed_18_plus: true,
      age_confirmed_at: "2026-12-25T06:00:00.000Z",
      consents: { location: true, microphone: false, notifications: true, sms: true },
      created_at: "2026-12-25T06:00:00.000Z",
    });
    expect(user.ageConfirmed18Plus).toBe(true);
    expect(user.ageConfirmedAt).toBe("2026-12-25T06:00:00.000Z");
    expect(user.consents).toEqual({
      location: true,
      microphone: false,
      notifications: true,
      sms: true,
    });
  });
});
