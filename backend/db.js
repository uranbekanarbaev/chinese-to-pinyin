const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SAVE_ITEM_LIMIT = 100;
const VOCABULARY_LIMIT = 500;
const SPEECH_PORTION_LIMIT = 100;
const SPEECH_DAILY_LIMIT = 3000;

const validSchema = value => /^[a-z][a-z0-9_]{0,62}$/.test(value || '');
const utcDay = now => new Date(now).toISOString().slice(0, 10);
const table = (db, name) => db.kind === 'postgres' ? `${db.schema}.${name}` : name;

function openSqlite(file) {
  const db = new DatabaseSync(file);
  db.kind = 'sqlite';
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS vocabulary (user_id TEXT NOT NULL, text TEXT NOT NULL, pinyin TEXT NOT NULL, meaning TEXT NOT NULL, level TEXT, source TEXT, created_at INTEGER NOT NULL, PRIMARY KEY(user_id,text));
    CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, text TEXT NOT NULL, mode TEXT NOT NULL, correct INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, properties TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tts_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, chars INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,day));`);
  db.prepare("UPDATE vocabulary SET meaning='' WHERE lower(meaning) LIKE '%translation%not available%' OR lower(meaning) LIKE '%translation%could not%' OR lower(meaning) LIKE '%translation unavailable%'").run();
  return db;
}

async function openPostgres(connectionString) {
  const { Pool } = require('pg');
  const schema = process.env.CTP_DB_SCHEMA || 'ctp';
  if (!validSchema(schema)) throw new Error('CTP_DB_SCHEMA must be a simple lowercase PostgreSQL schema name');
  const pool = new Pool({ connectionString, max: 8, idleTimeoutMillis: 30_000 });
  try {
    await pool.query('SELECT 1');
    // The shared database owner provisions this schema once. The app role only owns its tables.
    await pool.query(`CREATE TABLE IF NOT EXISTS ${schema}.vocabulary (user_id TEXT NOT NULL, text TEXT NOT NULL, pinyin TEXT NOT NULL, meaning TEXT NOT NULL, level TEXT, source TEXT, created_at BIGINT NOT NULL, PRIMARY KEY(user_id,text))`);
    await pool.query(`CREATE TABLE IF NOT EXISTS ${schema}.attempts (id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, text TEXT NOT NULL, mode TEXT NOT NULL, correct BOOLEAN NOT NULL, created_at BIGINT NOT NULL)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS ${schema}.events (id BIGSERIAL PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, properties TEXT NOT NULL, created_at BIGINT NOT NULL)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS ${schema}.tts_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, chars INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,day))`);
    await pool.query(`UPDATE ${schema}.vocabulary SET meaning='' WHERE lower(meaning) LIKE '%translation%not available%' OR lower(meaning) LIKE '%translation%could not%' OR lower(meaning) LIKE '%translation unavailable%'`);
    return { kind: 'postgres', pool, schema, close: () => pool.end() };
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }
}

// SQLite remains a dependency-free local/test fallback. Production always supplies DATABASE_URL.
function openDb(file = process.env.CTP_DB_PATH) {
  if (process.env.DATABASE_URL && file !== ':memory:') return openPostgres(process.env.DATABASE_URL);
  return openSqlite(file || path.join(__dirname, 'local.sqlite'));
}

function validUser(id) { return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(id); }
function hanziCount(text) { return Array.from(text).filter(c => /[\u3400-\u9fff\uf900-\ufaff]/u.test(c)).length; }

function list(db, user) {
  if (db.kind !== 'postgres') return db.prepare('SELECT * FROM vocabulary WHERE user_id=? ORDER BY created_at DESC').all(user);
  return db.pool.query(`SELECT * FROM ${table(db, 'vocabulary')} WHERE user_id=$1 ORDER BY created_at DESC`, [user]).then(result => result.rows);
}

function speechUsage(db, user, now = Date.now()) {
  const finish = row => {
    const used = row ? Number(row.chars) : 0;
    const date = new Date(now);
    return { used, limit: SPEECH_DAILY_LIMIT, remaining: Math.max(0, SPEECH_DAILY_LIMIT - used), resetsAt: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString() };
  };
  if (db.kind !== 'postgres') return finish(db.prepare('SELECT chars FROM tts_usage WHERE user_id=? AND day=?').get(user, utcDay(now)));
  return db.pool.query(`SELECT chars FROM ${table(db, 'tts_usage')} WHERE user_id=$1 AND day=$2`, [user, utcDay(now)]).then(result => finish(result.rows[0]));
}

function reserveSpeech(db, user, chars, now = Date.now()) {
  if (db.kind !== 'postgres') {
    const result = db.prepare('INSERT INTO tts_usage(user_id,day,chars) VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET chars=chars+excluded.chars WHERE chars+excluded.chars<=?').run(user, utcDay(now), chars, SPEECH_DAILY_LIMIT);
    return Number(result.changes) > 0;
  }
  return db.pool.query(`INSERT INTO ${table(db, 'tts_usage')}(user_id,day,chars) VALUES($1,$2,$3) ON CONFLICT(user_id,day) DO UPDATE SET chars=${table(db, 'tts_usage')}.chars+EXCLUDED.chars WHERE ${table(db, 'tts_usage')}.chars+EXCLUDED.chars<=$4`, [user, utcDay(now), chars, SPEECH_DAILY_LIMIT]).then(result => result.rowCount > 0);
}

function releaseSpeech(db, user, chars, now = Date.now()) {
  if (db.kind !== 'postgres') return db.prepare('UPDATE tts_usage SET chars=MAX(0,chars-?) WHERE user_id=? AND day=?').run(chars, user, utcDay(now));
  return db.pool.query(`UPDATE ${table(db, 'tts_usage')} SET chars=GREATEST(0,chars-$1) WHERE user_id=$2 AND day=$3`, [chars, user, utcDay(now)]);
}

function normalizeItem(user, item) {
  if (!validUser(user)) return { error: 'Invalid local user ID', status: 400 };
  const text = String(item.text || '').trim();
  const count = hanziCount(text);
  if (!count) return { error: 'Save text with at least one Chinese character', status: 400 };
  if (Array.from(text).length > SAVE_ITEM_LIMIT) return { error: `Save up to ${SAVE_ITEM_LIMIT} characters at a time`, status: 400 };
  return { text, count };
}

function saveSqlite(db, user, item, input) {
  const current = list(db, user);
  const previous = current.find(row => row.text === input.text);
  const total = current.reduce((sum, row) => sum + hanziCount(row.text), 0) - (previous ? hanziCount(previous.text) : 0) + input.count;
  if (total > VOCABULARY_LIMIT) return { error: `Vocabulary limit: ${VOCABULARY_LIMIT} Chinese characters`, status: 409, used: total - input.count };
  db.prepare('INSERT INTO vocabulary (user_id,text,pinyin,meaning,level,source,created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,text) DO UPDATE SET pinyin=excluded.pinyin,meaning=excluded.meaning,level=excluded.level,source=excluded.source').run(user, input.text, String(item.pinyin || '').slice(0, 2000), String(item.meaning || '').slice(0, 2000), item.level || null, String(item.source || '').slice(0, 500), Date.now());
  return { ok: true, used: total, limit: VOCABULARY_LIMIT };
}

async function savePostgres(db, user, item, input) {
  const current = await list(db, user);
  const previous = current.find(row => row.text === input.text);
  const total = current.reduce((sum, row) => sum + hanziCount(row.text), 0) - (previous ? hanziCount(previous.text) : 0) + input.count;
  if (total > VOCABULARY_LIMIT) return { error: `Vocabulary limit: ${VOCABULARY_LIMIT} Chinese characters`, status: 409, used: total - input.count };
  await db.pool.query(`INSERT INTO ${table(db, 'vocabulary')} (user_id,text,pinyin,meaning,level,source,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,text) DO UPDATE SET pinyin=EXCLUDED.pinyin,meaning=EXCLUDED.meaning,level=EXCLUDED.level,source=EXCLUDED.source`, [user, input.text, String(item.pinyin || '').slice(0, 2000), String(item.meaning || '').slice(0, 2000), item.level || null, String(item.source || '').slice(0, 500), Date.now()]);
  return { ok: true, used: total, limit: VOCABULARY_LIMIT };
}

function save(db, user, item) {
  const input = normalizeItem(user, item);
  if (input.status) return input;
  return db.kind === 'postgres' ? savePostgres(db, user, item, input) : saveSqlite(db, user, item, input);
}

function remove(db, user, text) {
  if (db.kind !== 'postgres') return db.prepare('DELETE FROM vocabulary WHERE user_id=? AND text=?').run(user, text);
  return db.pool.query(`DELETE FROM ${table(db, 'vocabulary')} WHERE user_id=$1 AND text=$2`, [user, text]);
}

function attempts(db, user) {
  if (db.kind !== 'postgres') return db.prepare('SELECT * FROM attempts WHERE user_id=? ORDER BY created_at DESC LIMIT 300').all(user);
  return db.pool.query(`SELECT * FROM ${table(db, 'attempts')} WHERE user_id=$1 ORDER BY created_at DESC LIMIT 300`, [user]).then(result => result.rows);
}

function saveAttempt(db, user, text, mode, correct) {
  if (db.kind !== 'postgres') return db.prepare('INSERT INTO attempts(user_id,text,mode,correct,created_at) VALUES(?,?,?,?,?)').run(user, text, mode, correct ? 1 : 0, Date.now());
  return db.pool.query(`INSERT INTO ${table(db, 'attempts')}(user_id,text,mode,correct,created_at) VALUES($1,$2,$3,$4,$5)`, [user, text, mode, correct, Date.now()]);
}

function saveEvent(db, user, name, properties) {
  if (db.kind !== 'postgres') return db.prepare('INSERT INTO events(user_id,name,properties,created_at) VALUES(?,?,?,?)').run(validUser(user) ? user : null, name, properties, Date.now());
  return db.pool.query(`INSERT INTO ${table(db, 'events')}(user_id,name,properties,created_at) VALUES($1,$2,$3,$4)`, [validUser(user) ? user : null, name, properties, Date.now()]);
}

module.exports = { openDb, validUser, hanziCount, list, save, remove, attempts, saveAttempt, saveEvent, speechUsage, reserveSpeech, releaseSpeech, SAVE_ITEM_LIMIT, VOCABULARY_LIMIT, SPEECH_PORTION_LIMIT, SPEECH_DAILY_LIMIT };
