import { ChatService } from "../services/chatService";
import { JourneyRepository } from "../repositories/journeyRepository";
import { SosRepository } from "../repositories/sosRepository";
import { db } from "../config/database";

describe("V2 Phase 7 — Staged Chat (CHT-1..3)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("CHT-2: blocks opening direct chat when users are not mutually accepted contacts", async () => {
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ has_block: false, accepted_cnt: 1 }] } as any);

    await expect(
      ChatService.openOrGetThread({
        kind: "direct",
        peerUserId: 20,
        requesterId: 10,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("CHT-2: blocks direct chat when either user blocked the other", async () => {
    const querySpy = jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ has_block: true, accepted_cnt: 0 }] } as any);

    await expect(ChatService.areMutualContacts(10, 20)).resolves.toBe(false);
    const sql = String(querySpy.mock.calls[0]?.[0] || "");
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("guardian_blocks");
    expect(sql).toContain("gb.guardian_user_id = $1 AND gb.blocked_user_id = $2");
    expect(sql).toContain("gb.guardian_user_id = $2 AND gb.blocked_user_id = $1");
  });

  it("CHT-1: blocks staff from reading journey threads", async () => {
    jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
      id: 50,
      user_id: 10,
      status: "active",
    } as any);
    jest.spyOn(SosRepository, "isUserGuardian").mockResolvedValueOnce(false);

    await expect(
      ChatService.openOrGetThread({
        kind: "journey",
        refId: 50,
        requesterId: 1,
        requesterRole: "admin",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("CHT-1: blocks staff from joining drill SOS threads", async () => {
    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 60,
      user_id: 10,
      status: "dispatched",
      is_test: true,
    } as any);

    await expect(
      ChatService.openOrGetThread({
        kind: "sos",
        refId: 60,
        requesterId: 1,
        requesterRole: "admin",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("CHT-1: rejects messages longer than 500 chars on walk/SOS threads", async () => {
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            kind: "sos",
            ref_id: 60,
            closed_at: null,
          },
        ],
      } as any)
      .mockResolvedValueOnce({ rows: [] } as any); // alert_deliveries paged guardians
    jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
      id: 60,
      user_id: 10,
      status: "dispatched",
      is_test: false,
    } as any);
    jest.spyOn(SosRepository, "findGuardianUserIds").mockResolvedValueOnce([]);

    await expect(
      ChatService.sendMessage({
        threadId: "11111111-1111-4111-8111-111111111111",
        senderId: 10,
        clientId: "22222222-2222-4222-8222-222222222222",
        kind: "text",
        body: "a".repeat(501),
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("CHT-1: rejects new messages on threads closed >24h after session ended", async () => {
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          kind: "journey",
          ref_id: 50,
          closed_at: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    } as any);
    jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
      id: 50,
      user_id: 10,
      status: "completed",
    } as any);
    jest.spyOn(SosRepository, "findGuardianUserIds").mockResolvedValueOnce([]);

    await expect(
      ChatService.sendMessage({
        threadId: "11111111-1111-4111-8111-111111111111",
        senderId: 10,
        clientId: "22222222-2222-4222-8222-222222222222",
        kind: "text",
        body: "hello",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("CHT-2: reporting a message creates an open abuse_flag entry", async () => {
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({
        rows: [
          {
            id: 55,
            thread_id: "11111111-1111-4111-8111-111111111111",
            sender_id: 20,
          },
        ],
      } as any)
      .mockResolvedValueOnce({
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            kind: "direct",
            user_a: 10,
            user_b: 20,
          },
        ],
      } as any)
      .mockResolvedValueOnce({ rows: [{ has_block: false, accepted_cnt: 2 }] } as any)
      .mockResolvedValueOnce({ rows: [] } as any) // no existing open flag
      .mockResolvedValueOnce({ rows: [{ id: 888 }] } as any);

    const res = await ChatService.reportMessage(55, 10, "Harassment");
    expect(res).toEqual({ flagId: 888 });
  });

  it("C1: listContacts hides email for non-mutual contacts and masks incoming blocked rows", async () => {
    const dbSpy = jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          peer_id: 20,
          name: "Mutual Friend",
          email: "mutual@example.com",
          outgoing_status: "accepted",
          incoming_status: "accepted",
          created_at: "2026-12-25T00:00:00.000Z",
        },
        {
          peer_id: 30,
          name: "Pending Stranger",
          email: "victim@example.com",
          outgoing_status: "pending",
          incoming_status: null,
          created_at: "2026-12-25T00:00:00.000Z",
        },
      ],
    } as any);

    const contacts = await ChatService.listContacts(10);
    expect(String(dbSpy.mock.calls[0][0])).toContain("in_c.status <> 'blocked'");
    expect(contacts[0].email).toBe("mutual@example.com");
    expect(contacts[0].isMutual).toBe(true);
    expect(contacts[1].email).toBeUndefined();
    expect(contacts[1].isMutual).toBe(false);
  });

  it("C2: blocks accepted guardian excluded from journey.trusted_contact_ids", async () => {
    jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
      id: 51,
      user_id: 10,
      status: "active",
      trusted_contact_ids: [22], // guardian 20 excluded
    } as any);
    jest.spyOn(SosRepository, "isUserGuardian").mockResolvedValue(true);

    await expect(
      ChatService.openOrGetThread({
        kind: "journey",
        refId: 51,
        requesterId: 20,
        requesterRole: "user",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("ensureMutualContactForGuardian inserts mutual accepted rows while respecting blocks and rejecting self/invalid IDs", async () => {
    const dbSpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);

    await ChatService.ensureMutualContactForGuardian(10, 10);
    await ChatService.ensureMutualContactForGuardian(0, 20);
    expect(dbSpy).not.toHaveBeenCalled();

    await ChatService.ensureMutualContactForGuardian(10, 20);
    expect(dbSpy).toHaveBeenCalledTimes(1);
    const sql = String(dbSpy.mock.calls[0][0]);
    expect(sql).toContain("INSERT INTO contacts");
    expect(sql).toContain("cb.status = 'blocked'");
    expect(sql).toContain("guardian_blocks");
    expect(sql).toContain("WHERE contacts.status = 'pending'");
    expect(dbSpy.mock.calls[0][1]).toEqual([10, 20]);
  });

  it("syncAcceptedGuardiansForUser backfills accepted trusted_contacts into mutual chat contacts without overriding blocks", async () => {
    const dbSpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);

    await ChatService.syncAcceptedGuardiansForUser(0);
    expect(dbSpy).not.toHaveBeenCalled();

    await ChatService.syncAcceptedGuardiansForUser(10);
    expect(dbSpy).toHaveBeenCalledTimes(1);
    const sql = String(dbSpy.mock.calls[0][0]);
    expect(sql).toContain("FROM trusted_contacts tc");
    expect(sql).toContain("tc.status = 'accepted'");
    expect(sql).toContain("cb.status = 'blocked'");
    expect(sql).toContain("guardian_blocks");
    expect(sql).toContain("WHERE contacts.status = 'pending'");
    expect(dbSpy.mock.calls[0][1]).toEqual([10]);
  });
});
