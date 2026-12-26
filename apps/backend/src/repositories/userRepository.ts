import { db } from "../config/database";
import { UserRow } from "../models/User";

const USER_PUBLIC_COLUMNS =
  "id, name, email, phone, blood_group, emergency_notes, role, is_active, auth_provider, google_id, avatar_url, avatar_public_id, deletion_requested_at, deletion_scheduled_for, deletion_reason, deletion_status, age, age_notice_ack, age_confirmed_18_plus, age_confirmed_at, consents, terms_accepted_at, email_verified_at, email_bounced_at, token_version, language, created_at";

export class UserRepository {
  static async findByEmail(email: string): Promise<UserRow | null> {
    const result = await db.query(
      "SELECT * FROM users WHERE email = $1 LIMIT 1;",
      [email.toLowerCase().trim()],
    );
    return result.rows[0] || null;
  }

  static async findById(id: string | number): Promise<UserRow | null> {
    const result = await db.query(
      "SELECT id, name, email, phone, blood_group, emergency_notes, role, is_active, auth_provider, google_id, avatar_url, avatar_public_id, deletion_requested_at, deletion_scheduled_for, deletion_reason, deletion_status, age, age_notice_ack, age_confirmed_18_plus, age_confirmed_at, consents, terms_accepted_at, password_changed_at, email_verified_at, email_bounced_at, token_version, language, created_at FROM users WHERE id = $1 LIMIT 1;",
      [id],
    );
    return result.rows[0] || null;
  }

  static async findByGoogleId(googleId: string): Promise<UserRow | null> {
    const result = await db.query(
      "SELECT * FROM users WHERE google_id = $1 LIMIT 1;",
      [googleId],
    );
    return result.rows[0] || null;
  }

  static async createGoogleUser(data: {
    name: string;
    email: string;
    googleId: string;
    avatarUrl?: string;
  }): Promise<UserRow> {
    const result = await db.query(
      `INSERT INTO users (name, email, google_id, auth_provider, avatar_url, role, email_verified_at)
       VALUES ($1, $2, $3, 'google', $4, 'user', CURRENT_TIMESTAMP)
       RETURNING ${USER_PUBLIC_COLUMNS};`,
      [
        data.name.trim(),
        data.email.toLowerCase().trim(),
        data.googleId,
        data.avatarUrl || null,
      ],
    );
    return result.rows[0];
  }

  static async createUser(data: {
    name: string;
    email: string;
    phone?: string | null;
    passwordHash: string;
  }): Promise<UserRow> {
    const result = await db.query(
      `INSERT INTO users (name, email, phone, password, auth_provider)
       VALUES ($1, $2, $3, $4, 'local')
       RETURNING ${USER_PUBLIC_COLUMNS};`,
      [
        data.name.trim(),
        data.email.toLowerCase().trim(),
        data.phone || null,
        data.passwordHash,
      ],
    );
    return result.rows[0];
  }

  static async createUserByAdmin(data: {
    name: string;
    email: string;
    phone?: string | null;
    passwordHash: string;
    role: "user" | "moderator" | "admin";
  }): Promise<UserRow> {
    const result = await db.query(
      `INSERT INTO users (
         name, email, phone, password, auth_provider, role,
         email_verified_at, age_confirmed_18_plus, age_confirmed_at, age_notice_ack
       )
       VALUES ($1, $2, $3, $4, 'local', $5, CURRENT_TIMESTAMP, TRUE, CURRENT_TIMESTAMP, TRUE)
       RETURNING ${USER_PUBLIC_COLUMNS};`,
      [
        data.name.trim(),
        data.email.toLowerCase().trim(),
        data.phone || null,
        data.passwordHash,
        data.role,
      ],
    );
    return result.rows[0];
  }

  static async updateUser(
    id: string | number,
    data: {
      name?: string;
      email?: string;
      phone?: string | null;
      blood_group?: string | null;
      emergency_notes?: string | null;
      fcm_token?: string | null;
      google_id?: string | null;
      avatar_url?: string | null;
      avatar_public_id?: string | null;
      deletion_requested_at?: Date | string | "CURRENT_TIMESTAMP" | null;
      deletion_scheduled_for?: Date | string | null;
      deletion_reason?: string | null;
      deletion_status?: "none" | "pending_review" | "cancelled";
      auth_provider?: string | null;
      password?: string | null;
      password_changed_at?: Date | string | "CURRENT_TIMESTAMP" | null;
      age?: number | null;
      age_notice_ack?: boolean | null;
      age_confirmed_18_plus?: boolean | null;
      age_confirmed_at?: Date | string | "CURRENT_TIMESTAMP" | null;
      consents?: Record<string, boolean> | null;
      terms_accepted_at?: Date | string | "CURRENT_TIMESTAMP" | null;
      email_verified_at?: Date | string | "CURRENT_TIMESTAMP" | null;
      email_bounced_at?: Date | string | "CURRENT_TIMESTAMP" | null;
      language?: string | null;
    },
  ): Promise<UserRow | null> {
    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (data.name !== undefined) {
      fields.push(`name = $${idx++}`);
      values.push(data.name.trim());
    }
    if (data.email !== undefined) {
      fields.push(`email = $${idx++}`);
      values.push(data.email.toLowerCase().trim());
    }
    if (data.phone !== undefined) {
      fields.push(`phone = $${idx++}`);
      values.push(data.phone ? data.phone.trim() : null);
    }
    if (data.blood_group !== undefined) {
      fields.push(`blood_group = $${idx++}`);
      values.push(data.blood_group ? data.blood_group.trim() : null);
    }
    if (data.emergency_notes !== undefined) {
      fields.push(`emergency_notes = $${idx++}`);
      values.push(data.emergency_notes ? data.emergency_notes.trim() : null);
    }
    if (data.fcm_token !== undefined) {
      fields.push(`fcm_token = $${idx++}`);
      values.push(data.fcm_token ? data.fcm_token.trim() : null);
    }
    if (data.google_id !== undefined) {
      fields.push(`google_id = $${idx++}`);
      values.push(data.google_id);
    }
    if (data.avatar_url !== undefined) {
      fields.push(`avatar_url = $${idx++}`);
      values.push(data.avatar_url);
    }
    if (data.avatar_public_id !== undefined) {
      fields.push(`avatar_public_id = $${idx++}`);
      values.push(data.avatar_public_id);
    }
    if (data.deletion_requested_at === "CURRENT_TIMESTAMP") {
      fields.push(`deletion_requested_at = CURRENT_TIMESTAMP`);
    } else if (data.deletion_requested_at !== undefined) {
      fields.push(`deletion_requested_at = $${idx++}`);
      values.push(
        data.deletion_requested_at ? new Date(data.deletion_requested_at) : null,
      );
    }
    if (data.deletion_scheduled_for !== undefined) {
      fields.push(`deletion_scheduled_for = $${idx++}`);
      values.push(
        data.deletion_scheduled_for
          ? new Date(data.deletion_scheduled_for)
          : null,
      );
    }
    if (data.deletion_reason !== undefined) {
      fields.push(`deletion_reason = $${idx++}`);
      values.push(data.deletion_reason);
    }
    if (data.deletion_status !== undefined) {
      fields.push(`deletion_status = $${idx++}`);
      values.push(data.deletion_status);
    }
    if (data.auth_provider !== undefined) {
      fields.push(`auth_provider = $${idx++}`);
      values.push(data.auth_provider);
    }
    if (data.password !== undefined) {
      fields.push(`password = $${idx++}`);
      values.push(data.password);
    }
    if (data.password_changed_at === "CURRENT_TIMESTAMP") {
      fields.push(`password_changed_at = CURRENT_TIMESTAMP`);
    } else if (data.password_changed_at !== undefined) {
      fields.push(`password_changed_at = $${idx++}`);
      values.push(
        data.password_changed_at ? new Date(data.password_changed_at) : null,
      );
    }
    if (data.age !== undefined) {
      fields.push(`age = $${idx++}`);
      values.push(data.age != null ? Number(data.age) : null);
    }
    if (data.age_notice_ack !== undefined) {
      fields.push(`age_notice_ack = $${idx++}`);
      values.push(Boolean(data.age_notice_ack));
    }
    if (data.age_confirmed_18_plus !== undefined) {
      fields.push(`age_confirmed_18_plus = $${idx++}`);
      values.push(Boolean(data.age_confirmed_18_plus));
    }
    if (data.age_confirmed_at === "CURRENT_TIMESTAMP") {
      fields.push(`age_confirmed_at = CURRENT_TIMESTAMP`);
    } else if (data.age_confirmed_at !== undefined) {
      fields.push(`age_confirmed_at = $${idx++}`);
      values.push(
        data.age_confirmed_at ? new Date(data.age_confirmed_at) : null,
      );
    }
    if (data.consents !== undefined) {
      fields.push(
        `consents = COALESCE(consents, '{}'::jsonb) || $${idx++}::jsonb`,
      );
      values.push(JSON.stringify(data.consents || {}));
    }
    if (data.terms_accepted_at === "CURRENT_TIMESTAMP") {
      fields.push(`terms_accepted_at = CURRENT_TIMESTAMP`);
    } else if (data.terms_accepted_at !== undefined) {
      fields.push(`terms_accepted_at = $${idx++}`);
      values.push(
        data.terms_accepted_at ? new Date(data.terms_accepted_at) : null,
      );
    }
    if (data.email_verified_at === "CURRENT_TIMESTAMP") {
      fields.push(`email_verified_at = CURRENT_TIMESTAMP`);
    } else if (data.email_verified_at !== undefined) {
      fields.push(`email_verified_at = $${idx++}`);
      values.push(
        data.email_verified_at ? new Date(data.email_verified_at) : null,
      );
    }
    if (data.email_bounced_at === "CURRENT_TIMESTAMP") {
      fields.push(`email_bounced_at = CURRENT_TIMESTAMP`);
    } else if (data.email_bounced_at !== undefined) {
      fields.push(`email_bounced_at = $${idx++}`);
      values.push(
        data.email_bounced_at ? new Date(data.email_bounced_at) : null,
      );
    }
    if (data.language !== undefined) {
      fields.push(`language = $${idx++}`);
      values.push(data.language || "en");
    }

    if (fields.length === 0) {
      return this.findById(id);
    }

    values.push(id);
    const query = `
      UPDATE users
      SET ${fields.join(", ")}
      WHERE id = $${idx}
      RETURNING ${USER_PUBLIC_COLUMNS};
    `;

    const result = await db.query(query, values);
    return result.rows[0] || null;
  }

  static async findAll(
    options: {
      search?: string;
      role?: string;
      limit?: number;
      offset?: number;
      nameOnlySearch?: boolean;
    } = {},
  ): Promise<UserRow[]> {
    const { search, role, limit = 50, offset = 0, nameOnlySearch = false } = options;
    const conditions: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (search && search.trim()) {
      const escapedSearch = search.trim().replace(/[\\%_]/g, "\\$&");
      conditions.push(
        nameOnlySearch
          ? `name ILIKE $${idx} ESCAPE '\\'`
          : `(name ILIKE $${idx} ESCAPE '\\' OR email ILIKE $${idx} ESCAPE '\\' OR phone ILIKE $${idx} ESCAPE '\\')`,
      );
      values.push(`%${escapedSearch}%`);
      idx++;
    }

    if (role && role !== "all") {
      conditions.push(`role = $${idx}`);
      values.push(role);
      idx++;
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    values.push(limit);
    const limitParam = `$${idx++}`;
    values.push(offset);
    const offsetParam = `$${idx++}`;

    const query = `
      SELECT ${USER_PUBLIC_COLUMNS}
      FROM users
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT ${limitParam} OFFSET ${offsetParam};
    `;

    const result = await db.query(query, values);
    return result.rows;
  }

  static async countAll(
    options: { search?: string; role?: string; nameOnlySearch?: boolean } = {},
  ): Promise<number> {
    const { search, role, nameOnlySearch = false } = options;
    const conditions: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (search && search.trim()) {
      const escapedSearch = search.trim().replace(/[\\%_]/g, "\\$&");
      conditions.push(
        nameOnlySearch
          ? `name ILIKE $${idx} ESCAPE '\\'`
          : `(name ILIKE $${idx} ESCAPE '\\' OR email ILIKE $${idx} ESCAPE '\\' OR phone ILIKE $${idx} ESCAPE '\\')`,
      );
      values.push(`%${escapedSearch}%`);
      idx++;
    }

    if (role && role !== "all") {
      conditions.push(`role = $${idx}`);
      values.push(role);
      idx++;
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await db.query(
      `SELECT COUNT(*)::int as count FROM users ${whereClause};`,
      values,
    );
    return result.rows[0]?.count || 0;
  }

  static async updateRole(
    id: string | number,
    role: string,
    bumpTokenVersion = false,
  ): Promise<UserRow | null> {
    const result = bumpTokenVersion
      ? await db.query(
          `UPDATE users
           SET role = $1,
               token_version = token_version + 1
           WHERE id = $2
           RETURNING ${USER_PUBLIC_COLUMNS};`,
          [role, id],
        )
      : await db.query(
          `UPDATE users
           SET role = $1
           WHERE id = $2
           RETURNING ${USER_PUBLIC_COLUMNS};`,
          [role, id],
        );
    return result.rows[0] || null;
  }

  static async updateStatus(
    id: string | number,
    isActive: boolean,
  ): Promise<UserRow | null> {
    const result = isActive
      ? await db.query(
          `UPDATE users
           SET is_active = TRUE
           WHERE id = $1
           RETURNING ${USER_PUBLIC_COLUMNS};`,
          [id],
        )
      : await db.query(
          `UPDATE users
           SET is_active = FALSE,
               token_version = token_version + 1
           WHERE id = $1
           RETURNING ${USER_PUBLIC_COLUMNS};`,
          [id],
        );
    return result.rows[0] || null;
  }

  static async incrementTokenVersion(
    id: string | number,
  ): Promise<number | null> {
    const result = await db.query(
      `UPDATE users
       SET token_version = token_version + 1
       WHERE id = $1
       RETURNING token_version;`,
      [id],
    );
    return result.rows[0] ? Number(result.rows[0].token_version) : null;
  }

  static async markEmailBounced(email: string): Promise<boolean> {
    const result = await db.query(
      `UPDATE users
       SET email_bounced_at = COALESCE(email_bounced_at, CURRENT_TIMESTAMP)
       WHERE email = $1;`,
      [email.toLowerCase().trim()],
    );
    return (result.rowCount ?? 0) > 0;
  }

  static async deleteUser(id: string | number): Promise<boolean> {
    const result = await db.query(`DELETE FROM users WHERE id = $1;`, [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
