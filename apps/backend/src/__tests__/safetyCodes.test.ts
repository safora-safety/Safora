import {
  isTrivialCodeword,
  isTrivialDuressPin,
  SafetyCodesService,
} from "../services/safetyCodesService";
import { db } from "../config/database";

describe("SafetyCodesService (encrypted duress PIN & chat codeword backup)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("rejects trivial PINs and short/trivial codewords", () => {
    expect(isTrivialDuressPin("1234")).toBe(true);
    expect(isTrivialDuressPin("9999")).toBe(true);
    expect(isTrivialDuressPin("4321")).toBe(true);
    expect(isTrivialDuressPin("12a4")).toBe(true);
    expect(isTrivialDuressPin("4829")).toBe(false);
    expect(isTrivialDuressPin("739205")).toBe(false);

    expect(isTrivialCodeword("help me")).toBe(true);
    expect(isTrivialCodeword("red red red")).toBe(true);
    expect(isTrivialCodeword("short one")).toBe(true);
    expect(isTrivialCodeword("send me the blue umbrella photo")).toBe(false);
  });

  it("encrypts with AES-256-GCM, stores ciphertext only, and decrypts only for owning user", async () => {
    let storedPinEnc: string | null = null;
    let storedCodeEnc: string | null = null;

    jest.spyOn(db, "query").mockImplementation((async (sql: string, params?: any[]) => {
      if (sql.includes("UPDATE users SET")) {
        storedPinEnc = params?.[0] ?? null;
        storedCodeEnc = params?.[1] ?? null;
        return { rows: [] } as any;
      }
      if (sql.includes("SELECT duress_pin_enc")) {
        return {
          rows: [
            {
              duress_pin_enc: storedPinEnc,
              duress_codeword_enc: storedCodeEnc,
            },
          ],
        } as any;
      }
      return { rows: [] } as any;
    }) as any);

    const saved = await SafetyCodesService.updateForUser(42, {
      duressPin: "4829",
      duressCodeword: "Send me the blue umbrella photo!",
    });

    // Ciphertext must NEVER contain plaintext
    expect(storedPinEnc).toBeTruthy();
    expect(storedPinEnc).not.toContain("4829");
    expect(storedCodeEnc).toBeTruthy();
    expect(storedCodeEnc).not.toContain("umbrella");

    // Same owner decrypts cleanly
    expect(saved.duressPin).toBe("4829");
    expect(saved.duressCodeword).toBe("send me the blue umbrella photo");

    // Different user ID fails AAD authentication and returns null
    const otherUser = await SafetyCodesService.getForUser(99);
    expect(otherUser.duressPin).toBeNull();
    expect(otherUser.duressCodeword).toBeNull();
  });
});
