import { afterAll, beforeAll, describe, it, expect } from "vitest";
import pg from "pg";
import { readFile, readdir } from "node:fs/promises";
const adminUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!adminUrl)(
  "real PostgreSQL migration and permission boundaries",
  () => {
    let admin: pg.Client;
    let db: pg.Client;
    const name = `enso_test_${Date.now()}`;
    const owner = "00000000-0000-4000-8000-000000000001",
      other = "00000000-0000-4000-8000-000000000002",
      session = "00000000-0000-4000-8000-000000000003";
    beforeAll(async () => {
      admin = new pg.Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`create database ${name}`);
      const url = new URL(adminUrl!);
      url.pathname = `/${name}`;
      db = new pg.Client({ connectionString: url.toString() });
      await db.connect();
      const bootstrap = (
        await readFile(new URL("./bootstrap.sql", import.meta.url), "utf8")
      )
        .replace(
          "create role anon nologin;",
          () =>
            "do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin;end if;end$$;",
        )
        .replace(
          "create role authenticated nologin;",
          () =>
            "do $$begin if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin;end if;end$$;",
        );
      await db.query(bootstrap);
      const migrations = new URL("../supabase/migrations/", import.meta.url);
      const files = (await readdir(migrations))
        .filter((file) => file.endsWith(".sql"))
        .sort();
      for (const file of files) {
        await db.query(await readFile(new URL(file, migrations), "utf8"));
      }
      await db.query(
        await readFile(
          new URL("./backup-permissions.sql", import.meta.url),
          "utf8",
        ),
      );
      await db.query("insert into auth.users(id) values($1),($2)", [
        owner,
        other,
      ]);
      await db.query("insert into public.therapist(user_id) values($1)", [
        owner,
      ]);
      await db.query(
        "insert into public.app_sessions(session_id,user_id) values($1,$2)",
        [session, owner],
      );
    }, 30000);
    afterAll(async () => {
      await db?.end();
      if (admin) {
        await admin.query(`drop database if exists ${name} with (force)`);
        await admin.end();
      }
    });
    async function asRole(
      role: string,
      user: string,
      aal: string,
      fn: () => Promise<void>,
      sid = session,
    ) {
      await db.query("begin");
      try {
        await db.query(`set local role ${role}`);
        await db.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({
            sub: user || undefined,
            aal,
            session_id: sid,
            role,
          }),
        ]);
        await fn();
      } finally {
        await db.query("rollback");
      }
    }
    it("enables RLS on every application table", async () => {
      const r = await db.query(
        "select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity",
      );
      expect(r.rows).toEqual([]);
    });
    it("denies anonymous reads, writes and RPC execution", async () => {
      await asRole("anon", other, "aal1", async () => {
        await expect(db.query("select * from public.clients")).rejects.toThrow(
          "permission denied",
        );
      });
      await asRole("anon", other, "aal1", async () => {
        await expect(
          db.query("select public.commit_workspace(0,'{}')"),
        ).rejects.toThrow("permission denied");
      });
    });
    it("denies AAL1 and wrong therapist identities at RLS", async () => {
      for (const [id, aal] of [
        [owner, "aal1"],
        [other, "aal2"],
      ])
        await asRole("authenticated", id, aal, async () => {
          expect(
            (await db.query("select * from public.clients")).rowCount,
          ).toBe(0);
          expect(
            (await db.query("select public.is_therapist() ok")).rows[0].ok,
          ).toBe(false);
        });
    });
    it("denies writes for an unauthorized authenticated user", async () => {
      await asRole("authenticated", other, "aal2", async () => {
        await expect(
          db.query(
            "insert into public.clients(id,code,status,payload) values(gen_random_uuid(),'ENSO-9999','active','{\"v\":1}')",
          ),
        ).rejects.toThrow("row-level security");
      });
    });
    it("permits owner with MFA and a live session", async () => {
      await asRole("authenticated", owner, "aal2", async () => {
        expect(
          (await db.query("select public.is_therapist() ok")).rows[0].ok,
        ).toBe(true);
        const snapshot = (await db.query("select public.read_workspace() s"))
          .rows[0].s;
        expect(snapshot.clients).toEqual([]);
        expect(snapshot.revision).toBe(0);
      });
    });
    it("denies expired sessions and cannot revive them", async () => {
      await db.query(
        "update public.app_sessions set last_seen_at=now()-interval '16 minutes' where session_id=$1",
        [session],
      );
      await asRole("authenticated", owner, "aal2", async () => {
        expect(
          (await db.query("select public.is_therapist() ok")).rows[0].ok,
        ).toBe(false);
        expect(
          (await db.query("select public.authorize_session($1) ok", [session]))
            .rows[0].ok,
        ).toBe(false);
      });
      await asRole("authenticated", owner, "aal2", async () => {
        await expect(
          db.query("update public.app_sessions set last_seen_at=now()"),
        ).rejects.toThrow("permission denied");
      });
      await db.query(
        "update public.app_sessions set last_seen_at=now() where session_id=$1",
        [session],
      );
    });
    it("denies revoked and unrelated sessions", async () => {
      await db.query(
        "update public.app_sessions set revoked_at=now() where session_id=$1",
        [session],
      );
      await asRole("authenticated", owner, "aal2", async () =>
        expect(
          (await db.query("select public.is_therapist() ok")).rows[0].ok,
        ).toBe(false),
      );
      await db.query(
        "update public.app_sessions set revoked_at=null where session_id=$1",
        [session],
      );
      await asRole(
        "authenticated",
        owner,
        "aal2",
        async () =>
          expect(
            (await db.query("select public.is_therapist() ok")).rows[0].ok,
          ).toBe(false),
        "00000000-0000-4000-8000-000000000099",
      );
    });
    it("commits atomically and rejects stale revisions", async () => {
      await asRole("authenticated", owner, "aal2", async () => {
        const payload = {
          clients: [],
          appointments: [],
          notes: [],
          versions: [],
          submissions: [],
        };
        expect(
          (await db.query("select public.commit_workspace(0,$1) n", [payload]))
            .rows[0].n,
        ).toBe("1");
        await expect(
          db.query("select public.commit_workspace(0,$1)", [payload]),
        ).rejects.toThrow("Revision conflict");
      });
    });
    it("prevents note version overwrite and audit alteration", async () => {
      await asRole("authenticated", owner, "aal2", async () => {
        await expect(
          db.query("update public.note_versions set payload='{}'"),
        ).rejects.toThrow("permission denied");
      });
      await asRole("authenticated", owner, "aal2", async () => {
        await expect(db.query("delete from public.audit_log")).rejects.toThrow(
          "permission denied",
        );
      });
    });
    it("rejects non-hour durations and overlapping appointments at database level", async () => {
      await db.query(
        "insert into public.clients(id,code,status,payload) values($1,'ENSO-0001','active','{\"v\":1}')",
        [owner],
      );
      const a =
        "insert into public.appointments(id,client_id,starts_at,ends_at,status,source,payload) values(gen_random_uuid(),$1,'2026-12-07T10:00:00Z',$2,'confirmed','manual','{}')";
      await expect(
        db.query(a, [owner, "2026-12-07T10:30:00Z"]),
      ).rejects.toThrow("check constraint");
      await db.query(a, [owner, "2026-12-07T11:00:00Z"]);
      await expect(
        db.query(a, [owner, "2026-12-07T11:00:00Z"]),
      ).rejects.toThrow("exclusion constraint");
    });
    it("keeps storage private and prevents cross-client paths", async () => {
      expect(
        (
          await db.query(
            "select public from storage.buckets where id='clinical'",
          )
        ).rows[0].public,
      ).toBe(false);
      await asRole("authenticated", other, "aal2", async () => {
        await expect(
          db.query(
            "insert into storage.objects(bucket_id,name) values('clinical',$1)",
            [`${owner}/random`],
          ),
        ).rejects.toThrow("row-level security");
      });
      await asRole("authenticated", owner, "aal2", async () => {
        await expect(
          db.query(
            "insert into storage.objects(bucket_id,name) values('clinical','00000000-0000-4000-8000-000000000099/random')",
          ),
        ).rejects.toThrow("Client unavailable");
      });
    });
    it("restricts the scheduled integration principal to its dedicated read projection", async () => {
      await asRole("service_role", "", "aal2", async () => {
        const projection = (
          await db.query("select public.read_integration_workspace() s")
        ).rows[0].s;
        expect(projection.notes).toEqual([]);
        expect(projection.versions).toEqual([]);
        const payload = {
          clients: [],
          appointments: [],
          notes: [{}],
          versions: [],
          submissions: [],
        };
        await expect(
          db.query("select public.commit_workspace(0,$1)", [payload]),
        ).rejects.toThrow("Integration write denied");
      });
    });
    it("allows an idempotent integration-only commit without access to note ciphertext", async () => {
      await asRole("service_role", "", "aal2", async () => {
        const payload = {
          clients: [],
          appointments: [],
          notes: [],
          versions: [],
          submissions: [],
        };
        expect(
          (await db.query("select public.commit_workspace(0,$1) n", [payload]))
            .rows[0].n,
        ).toBe("1");
      });
    });

    it("allows an atomic swap of two appointment slots without a transient conflict", async () => {
      const existing = (
        await db.query(
          "select id from public.appointments where starts_at='2026-12-07T10:00:00Z' limit 1",
        )
      ).rows[0].id;
      const otherId = "00000000-0000-4000-8000-000000000088";
      await db.query(
        "insert into public.appointments(id,client_id,starts_at,ends_at,status,source,payload) values($1,$2,'2026-12-07T11:00:00Z','2026-12-07T12:00:00Z','confirmed','manual','{}')",
        [otherId, owner],
      );
      await db.query("begin");
      try {
        await db.query(
          "update public.appointments set starts_at='2026-12-07T11:00:00Z',ends_at='2026-12-07T12:00:00Z' where id=$1",
          [existing],
        );
        await db.query(
          "update public.appointments set starts_at='2026-12-07T10:00:00Z',ends_at='2026-12-07T11:00:00Z' where id=$1",
          [otherId],
        );
        await db.query("set constraints all immediate");
      } finally {
        await db.query("rollback");
      }
    });
    it("rejects retention deletion before policy expiry and completes an eligible purge", async () => {
      const clientId = "00000000-0000-4000-8000-000000000077";
      await db.query(
        "insert into public.clients(id,code,status,payload) values($1,'ENSO-0077','archived','{\"v\":1}')",
        [clientId],
      );
      await db.query(
        `update public.practice_settings set settings=jsonb_set(settings,'{retentionDays}','1')`,
      );
      await asRole("authenticated", owner, "aal2", async () => {
        await expect(
          db.query("select public.prepare_client_purge($1,'ENSO-0077')", [
            clientId,
          ]),
        ).rejects.toThrow("Retention policy");
      });
      await db.query(
        "update public.clients set archived_at=now()-interval '2 days' where id=$1",
        [clientId],
      );
      await asRole("authenticated", owner, "aal2", async () => {
        expect(
          (
            await db.query(
              "select public.prepare_client_purge($1,'ENSO-0077') paths",
              [clientId],
            )
          ).rows[0].paths,
        ).toEqual([]);
        await db.query("select public.finish_client_purge($1)", [clientId]);
        expect(
          (
            await db.query("select * from public.clients where id=$1", [
              clientId,
            ])
          ).rowCount,
        ).toBe(0);
        expect(
          (
            await db.query(
              "select * from public.audit_log where entity_id=$1 and action='client_purge_completed'",
              [clientId],
            )
          ).rowCount,
        ).toBe(1);
      });
    });
    it("commits a new active client and the matched intake as one scheduled change", async () => {
      const clientId = "00000000-0000-4000-8000-000000000081";
      const submissionId = "00000000-0000-4000-8000-000000000082";
      const client = {
        id: clientId,
        code: "ENSO-0081",
        status: "active",
        created_at: "2026-12-01T00:00:00Z",
        payload: { v: 1 },
      };
      const submission = {
        id: submissionId,
        client_id: clientId,
        status: "matched",
        external_id: "fictional/form/response",
        received_at: "2026-12-01T00:00:00Z",
        payload: { v: 1 },
      };
      await asRole("service_role", "", "aal2", async () => {
        expect(
          (
            await db.query("select public.commit_workspace(0,$1) n", [
              {
                clients: [client],
                submissions: [submission],
                appointments: [],
                notes: [],
                versions: [],
              },
            ])
          ).rows[0].n,
        ).toBe("1");
        expect(
          (
            await db.query(
              "select client_id from public.form_submissions where id=$1",
              [submissionId],
            )
          ).rows[0].client_id,
        ).toBe(clientId);
      });
      await asRole("service_role", "", "aal2", async () => {
        await expect(
          db.query("select public.commit_workspace(0,$1)", [
            {
              clients: [client],
              submissions: [],
              appointments: [],
              notes: [],
              versions: [],
            },
          ]),
        ).rejects.toThrow("Integration write denied");
      });
    });
    it("retains overlapping Google confirmations and blocks a competing new manual appointment", async () => {
      await asRole("authenticated", owner, "aal2", async () => {
        const insert = `insert into public.appointments(id,starts_at,ends_at,status,source,external_id,payload) values (gen_random_uuid(),'2026-12-26T10:00:00Z','2026-12-26T11:00:00Z','confirmed',$1,$2,'{}')`;
        await db.query(insert, ["calendar", "fixture/a"]);
        await db.query(insert, ["calendar", "fixture/b"]);
        await db.query("set constraints all immediate");
        expect(
          (
            await db.query(
              "select count(*) n from public.appointments where external_id like 'fixture/%'",
            )
          ).rows[0].n,
        ).toBe("2");
        await expect(db.query(insert, ["manual", null])).rejects.toThrow(
          "Manual appointment overlaps",
        );
      });
    });
    it("preserves client documents and enforces the client on session references", async () => {
      const clientId = "00000000-0000-4000-8000-000000000061";
      const otherId = "00000000-0000-4000-8000-000000000062";
      const appointmentId = "00000000-0000-4000-8000-000000000063";
      await db.query(
        `insert into public.clients(id,code,status,payload) values ($1,'ENSO-0061','active','{"v":1}'), ($2,'ENSO-0062','active','{"v":1}')`,
        [clientId, otherId],
      );
      await db.query(
        `insert into public.appointments(id,client_id,starts_at,ends_at,status,source,payload) values ($1,$2,'2026-12-03T10:00:00Z','2026-12-03T11:00:00Z','completed','manual','{}')`,
        [appointmentId, clientId],
      );
      await asRole("authenticated", owner, "aal2", async () => {
        const general = await db.query(
          `insert into public.attachments(client_id,object_path,payload) values ($1,$2,'{}') returning appointment_id`,
          [clientId, `${clientId}/general`],
        );
        expect(general.rows[0].appointment_id).toBeNull();
        const sessionDoc = await db.query(
          `insert into public.attachments(client_id,appointment_id,object_path,payload) values ($1,$2,$3,'{}') returning appointment_id`,
          [clientId, appointmentId, `${clientId}/session`],
        );
        expect(sessionDoc.rows[0].appointment_id).toBe(appointmentId);
        await db.query("savepoint verify_client");
        await expect(
          db.query(
            `insert into public.attachments(client_id,appointment_id,object_path,payload) values ($1,$2,$3,'{}')`,
            [otherId, appointmentId, `${otherId}/mismatch`],
          ),
        ).rejects.toThrow("foreign key");
        await db.query("rollback to savepoint verify_client");
        await expect(
          db.query("update public.appointments set client_id=$1 where id=$2", [
            otherId,
            appointmentId,
          ]),
        ).rejects.toThrow("foreign key");
      });
    });
    it("permits only one of two concurrent commits from the same revision", async () => {
      const revision = (
        await db.query("select revision from public.workspace_revision")
      ).rows[0].revision;
      const url = new URL(adminUrl!);
      url.pathname = `/${name}`;
      async function writer() {
        const client = new pg.Client({ connectionString: url.toString() });
        await client.connect();
        try {
          await client.query("begin");
          await client.query("set local role authenticated");
          await client.query(
            "select set_config('request.jwt.claims',$1,true)",
            [
              JSON.stringify({
                sub: owner,
                aal: "aal2",
                role: "authenticated",
                session_id: session,
              }),
            ],
          );
          await client.query("select public.commit_workspace($1,$2)", [
            revision,
            {
              clients: [],
              appointments: [],
              notes: [],
              versions: [],
              submissions: [],
            },
          ]);
          await client.query("commit");
          return true;
        } catch (e) {
          await client.query("rollback");
          throw e;
        } finally {
          await client.end();
        }
      }
      const results = await Promise.allSettled([writer(), writer()]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    });
  },
);
