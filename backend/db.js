const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
function openDb(file = path.join(__dirname, 'local.sqlite')) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS vocabulary (user_id TEXT NOT NULL, text TEXT NOT NULL, pinyin TEXT NOT NULL, meaning TEXT NOT NULL, level TEXT, source TEXT, created_at INTEGER NOT NULL, PRIMARY KEY(user_id,text));
    CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, text TEXT NOT NULL, mode TEXT NOT NULL, correct INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, properties TEXT NOT NULL, created_at INTEGER NOT NULL);`);
  db.prepare("UPDATE vocabulary SET meaning='' WHERE lower(meaning) LIKE '%translation%not available%' OR lower(meaning) LIKE '%translation%could not%' OR lower(meaning) LIKE '%translation unavailable%'").run();
  return db;
}
function validUser(id) { return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(id); }
function hanziCount(text) { return Array.from(text).filter(c => /[\u3400-\u9fff\uf900-\ufaff]/u.test(c)).length; }
function list(db, user) { return db.prepare('SELECT * FROM vocabulary WHERE user_id=? ORDER BY created_at DESC').all(user); }
function save(db, user, item) {
  if (!validUser(user)) return { error: 'Invalid local user ID', status: 400 };
  const text = String(item.text || '').trim();
  const count = hanziCount(text);
  if (!count || count > 500 || text.length > 2000) return { error: 'Save 1–500 Chinese characters', status: 400 };
  const current = list(db, user);
  const previous = current.find(row => row.text === text);
  const total = current.reduce((s, row) => s + hanziCount(row.text), 0) - (previous ? hanziCount(previous.text) : 0) + count;
  if (total > 500) return { error: 'Vocabulary limit: 500 Chinese characters', status: 409, used: total - count };
  db.prepare('INSERT INTO vocabulary (user_id,text,pinyin,meaning,level,source,created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,text) DO UPDATE SET pinyin=excluded.pinyin,meaning=excluded.meaning,level=excluded.level,source=excluded.source').run(user, text, String(item.pinyin || '').slice(0, 2000), String(item.meaning || '').slice(0, 2000), item.level || null, String(item.source || '').slice(0, 500), Date.now());
  return { ok: true, used: total, limit: 500 };
}
module.exports = { openDb, validUser, hanziCount, list, save };
