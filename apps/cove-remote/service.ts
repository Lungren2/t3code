// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/extends-native-error -- Standalone Cove runs directly on Node without the T3 Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeSqlite from "node:sqlite";
import {
  coveLoginPattern,
  coveRepoPattern,
  type CoveAction,
  type CoveMessage,
  type CoveResult,
  type CoveRoom,
} from "../../packages/contracts/src/cove.ts";

export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, reason: string) {
    super(reason);
    this.status = status;
  }
}

type Identity = { login: string; id: number };
export interface Directory {
  identify(login: string): Promise<Identity>;
  repository(repo: string): Promise<number>;
  canWrite(repo: string, account: Identity): Promise<boolean>;
}

export function github(token: string): Directory {
  if (!token) throw new Error("Set COVE_GITHUB_TOKEN for repository permission checks.");
  async function get(path: string) {
    const response = await fetch("https://api.github.com" + path, {
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) throw new Refusal(403, "access");
    if (!response.ok) throw new Refusal(503, "github");
    return response.json();
  }
  return {
    async identify(login) {
      if (!coveLoginPattern.test(login)) throw new Refusal(400, "login");
      const user = await get("/users/" + login);
      if (
        !Number.isSafeInteger(user.id) ||
        user.type !== "User" ||
        user.login.toLowerCase() !== login.toLowerCase()
      )
        throw new Refusal(403, "access");
      return { login: user.login, id: user.id };
    },
    async repository(repo) {
      const data = await get("/repos/" + repo);
      if (
        !Number.isSafeInteger(data.id) ||
        data.full_name.toLowerCase() !== repo.toLowerCase() ||
        data.archived
      )
        throw new Refusal(403, "access");
      return data.id;
    },
    async canWrite(repo, account) {
      const data = await get("/repos/" + repo + "/collaborators/" + account.login + "/permission");
      return (
        data.user?.id === account.id && (data.permission === "write" || data.permission === "admin")
      );
    },
  };
}

const digest = (s: string) => NodeCrypto.createHash("sha256").update(s).digest("hex");
const id = () => NodeCrypto.randomUUID();
const valid = (value: unknown, limit: number): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= limit;
type RecordOfRoom = {
  id: string;
  owner: number;
  recipient: number;
  title: string;
  subjects: string;
  revision: number;
  ownerLogin: string;
  recipientLogin: string;
};
type Scoped = { repo: string; title: string; repoId: number };
function contribution(request: Extract<CoveAction, { type: "share" | "reply" }>, count: number) {
  const { text, messages = [] } = request;
  if (
    !Array.isArray(messages) ||
    typeof text !== "string" ||
    text.length > 8000 ||
    (!messages.length && !text.trim())
  )
    throw new Refusal(400, "invalid");
  if (messages.length > 2000) throw new Refusal(413, "size");
  const rows = messages.map((item: CoveMessage) => {
    if (
      !Number.isInteger(item?.subject) ||
      item.subject < 0 ||
      item.subject >= count ||
      (item.role !== "user" && item.role !== "assistant") ||
      !valid(item.text, 524288)
    )
      throw new Refusal(400, "invalid");
    return { subject: item.subject, role: item.role, text: item.text };
  });
  const json = JSON.stringify(rows);
  const bytes = Buffer.byteLength(json);
  if (bytes > 512 * 1024) throw new Refusal(413, "size");
  // Include the note in the room budget: it accompanies this transcript on every later read.
  return {
    text: text.trim(),
    json,
    bytes: bytes + Buffer.byteLength(JSON.stringify(text.trim())),
    hasMessages: rows.length > 0,
  };
}
const summary = (row: RecordOfRoom): CoveRoom => ({
  id: row.id,
  title: row.title,
  owner: row.ownerLogin,
  recipient: row.recipientLogin,
  next: row.revision % 2 ? row.recipientLogin : row.ownerLogin,
  revision: row.revision,
  subjects: (JSON.parse(row.subjects) as Scoped[]).map(({ repo, title }) => ({ repo, title })),
});

export function openCove(path: string, directory: Directory, now = Date.now) {
  const db = new NodeSqlite.DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, login TEXT, uid INTEGER, expires INTEGER);
    CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, login TEXT, uid INTEGER, key TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS proofs(device TEXT REFERENCES devices ON DELETE CASCADE, nonce TEXT, expires INTEGER, PRIMARY KEY(device,nonce));
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, owner INTEGER, recipient INTEGER, ownerLogin TEXT, recipientLogin TEXT, title TEXT, subjects TEXT, revision INTEGER);
    CREATE TABLE IF NOT EXISTS posts(room TEXT REFERENCES rooms ON DELETE CASCADE, revision INTEGER, author TEXT, text TEXT, PRIMARY KEY(room,revision));
    CREATE TABLE IF NOT EXISTS transcripts(room TEXT, revision INTEGER, messages TEXT NOT NULL, bytes INTEGER NOT NULL,
       PRIMARY KEY(room,revision), FOREIGN KEY(room,revision) REFERENCES posts(room,revision) ON DELETE CASCADE);
  `);
  function atomic<T>(fn: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const device = (key: string) => {
    const d = db
      .prepare("SELECT uid AS id,login,key FROM devices WHERE id=? AND expires>?")
      .get(key, now());
    if (!d) throw new Refusal(401, "device");
    return d as Identity & { key: string };
  };
  function append(
    key: string,
    revision: number,
    author: string,
    post: ReturnType<typeof contribution>,
  ) {
    db.prepare("INSERT INTO posts VALUES(?,?,?,?)").run(key, revision, author, post.text);
    if (!post.hasMessages) return;
    const used = db.prepare("SELECT sum(bytes) AS bytes FROM transcripts WHERE room=?").get(key);
    if (Number(used?.bytes ?? 0) + post.bytes > 2 * 1024 * 1024) throw new Refusal(413, "full");
    db.prepare("INSERT INTO transcripts VALUES(?,?,?,?)").run(key, revision, post.json, post.bytes);
  }
  const room = (key: string, user: number) => {
    if (!valid(key, 64)) throw new Refusal(400, "invalid");
    const result = db
      .prepare("SELECT * FROM rooms WHERE id=? AND (owner=? OR recipient=?)")
      .get(key, user, user);
    if (!result) throw new Refusal(404, "missing");
    return result as RecordOfRoom;
  };
  async function access(subjects: Scoped[], user: Identity, cache: Map<string, Promise<boolean>>) {
    for (const { repo, repoId } of subjects) {
      const key = repo + ":" + repoId;
      let check = cache.get(key);
      if (!check) {
        check = directory
          .repository(repo)
          .then((actual) => actual === repoId && directory.canWrite(repo, user));
        cache.set(key, check);
      }
      if (!(await check)) throw new Refusal(403, "access");
    }
  }
  function revoke(key: string) {
    return db.prepare("DELETE FROM devices WHERE id=?").run(key).changes;
  }
  return {
    close: () => db.close(),
    revoke,
    devices: () => db.prepare("SELECT id,login,expires FROM devices WHERE expires>?").all(now()),
    async invite(login: string) {
      const account = await directory.identify(login);
      const code = NodeCrypto.randomBytes(24).toString("base64url");
      db.prepare("DELETE FROM invites WHERE expires<=? OR uid=?").run(now(), account.id);
      db.prepare("INSERT INTO invites VALUES(?,?,?,?)").run(
        digest(code),
        account.login,
        account.id,
        now() + 600_000,
      );
      return code;
    },
    pair(code: string, key: string) {
      if (!valid(code, 64) || !valid(key, 180)) throw new Refusal(400, "invalid");
      let pub;
      try {
        pub = NodeCrypto.createPublicKey({
          key: Buffer.from(key, "base64"),
          format: "der",
          type: "spki",
        });
      } catch {
        throw new Refusal(400, "invalid");
      }
      if (pub.asymmetricKeyType !== "ec" || pub.asymmetricKeyDetails?.namedCurve !== "prime256v1")
        throw new Refusal(400, "invalid");
      return atomic(() => {
        const grant = db
          .prepare("DELETE FROM invites WHERE hash=? AND expires>? RETURNING uid,login")
          .get(digest(code), now());
        if (!grant || typeof grant.login !== "string" || typeof grant.uid !== "number")
          throw new Refusal(401, "code");
        const deviceId = id();
        db.prepare("INSERT INTO devices VALUES(?,?,?,?,?)").run(
          deviceId,
          grant.login,
          grant.uid,
          key,
          now() + 90 * 86_400_000,
        );
        return { deviceId, login: grant.login };
      });
    },
    async execute(payload: string, signature: string): Promise<CoveResult> {
      if (typeof payload !== "string" || !valid(signature, 120)) throw new Refusal(400, "invalid");
      const parsed = JSON.parse(payload);
      const { deviceId, nonce, at, action } = parsed ?? {};
      if (!valid(deviceId, 64) || !valid(nonce, 64) || !Number.isSafeInteger(at) || !action)
        throw new Refusal(400, "invalid");
      const actor = device(deviceId);
      const login = actor.login;
      if (
        !NodeCrypto.verify(
          "sha256",
          Buffer.from(payload),
          {
            key: Buffer.from(actor.key, "base64"),
            format: "der",
            type: "spki",
            dsaEncoding: "ieee-p1363",
          },
          Buffer.from(signature, "base64"),
        )
      )
        throw new Refusal(401, "device");
      if (Math.abs(at - now()) > 120_000) throw new Refusal(409, "clock");
      db.prepare("DELETE FROM proofs WHERE expires<?").run(now());
      if (
        !db.prepare("INSERT OR IGNORE INTO proofs VALUES(?,?,?)").run(deviceId, nonce, at + 120_000)
          .changes
      )
        throw new Refusal(409, "stale");
      const request: CoveAction = action;
      if (request.type === "disconnect") {
        revoke(deviceId);
        return { login };
      }
      const cache = new Map<string, Promise<boolean>>();
      if (request.type === "list") {
        const rows = db
          .prepare("SELECT * FROM rooms WHERE owner=? OR recipient=? ORDER BY rowid DESC")
          .all(actor.id, actor.id) as RecordOfRoom[];
        const rooms: CoveRoom[] = [];
        for (const row of rows) {
          try {
            await access(JSON.parse(row.subjects), actor, cache);
          } catch (error) {
            if (error instanceof Refusal && error.status === 403) continue;
            throw error;
          }
          if (db.prepare("SELECT 1 FROM rooms WHERE id=?").get(row.id)) rooms.push(summary(row));
        }
        device(deviceId);
        return { login, rooms };
      }
      if (request.type === "share") {
        if (
          !valid(request.title, 256) ||
          !valid(request.recipient, 39) ||
          !coveLoginPattern.test(request.recipient) ||
          !Array.isArray(request.subjects) ||
          request.subjects.length < 1 ||
          request.subjects.length > 64
        )
          throw new Refusal(400, "invalid");
        const post = contribution(request, request.subjects.length);
        const other = await directory.identify(request.recipient);
        if (
          other.id === actor.id ||
          !db.prepare("SELECT 1 FROM devices WHERE uid=? AND expires>?").get(other.id, now())
        )
          throw new Refusal(403, "recipient");
        const subjects: Scoped[] = [];
        const ids = new Map<string, number>();
        for (const item of request.subjects) {
          if (
            !valid(item?.title, 256) ||
            !valid(item.repo, 140) ||
            !coveRepoPattern.test(item.repo) ||
            /\/\.{1,2}$/.test(item.repo)
          )
            throw new Refusal(400, "invalid");
          const repo = item.repo.toLowerCase();
          let repoId = ids.get(repo);
          if (!repoId) {
            if (ids.size >= 12) throw new Refusal(400, "invalid");
            repoId = await directory.repository(repo);
            if (
              !(await directory.canWrite(repo, actor)) ||
              !(await directory.canWrite(repo, other))
            )
              throw new Refusal(403, "access");
            ids.set(repo, repoId);
          }
          subjects.push({ title: item.title, repo, repoId });
        }
        const key = id();
        atomic(() => {
          device(deviceId);
          db.prepare("INSERT INTO rooms VALUES(?,?,?,?,?,?,?,1)").run(
            key,
            actor.id,
            other.id,
            login,
            other.login,
            request.title,
            JSON.stringify(subjects),
          );
          append(key, 1, login, post);
        });
        return { login, room: summary(room(key, actor.id)) };
      }
      if (request.type !== "read" && request.type !== "reply" && request.type !== "remove")
        throw new Refusal(400, "invalid");
      const row = room(request.id, actor.id);
      if (request.type === "remove") {
        if (row.owner !== actor.id) throw new Refusal(403, "access");
        db.prepare("DELETE FROM rooms WHERE id=?").run(row.id);
        return { login };
      }
      await access(JSON.parse(row.subjects), actor, cache);
      device(deviceId);
      if (request.type === "reply") {
        if (!Number.isSafeInteger(request.revision)) throw new Refusal(400, "invalid");
        const post = contribution(request, summary(row).subjects.length);
        if (
          request.revision !== row.revision ||
          (row.revision % 2 ? row.recipient : row.owner) !== actor.id
        )
          throw new Refusal(409, "stale");
        atomic(() => {
          if (
            !db
              .prepare("UPDATE rooms SET revision=revision+1 WHERE id=? AND revision=?")
              .run(row.id, request.revision).changes
          )
            throw new Refusal(409, "stale");
          append(row.id, row.revision + 1, login, post);
        });
      }
      return {
        login,
        room: summary(room(row.id, actor.id)),
        posts: db
          .prepare(
            `SELECT author,text,revision,messages FROM posts LEFT JOIN transcripts USING(room,revision)
             WHERE room=? AND (messages IS NOT NULL OR revision > ? - 50) ORDER BY revision`,
          )
          .all(row.id, row.revision + (request.type === "reply" ? 1 : 0))
          .map((post) => ({
            author: String(post.author),
            text: String(post.text),
            revision: Number(post.revision),
            ...(typeof post.messages === "string"
              ? { messages: JSON.parse(post.messages) as CoveMessage[] }
              : {}),
          })),
      };
    },
  };
}
