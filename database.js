const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = new Database(path.join(__dirname, 'studychat.db'));
db.pragma('journal_mode = WAL');
function initDatabase() {
  db.exec(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE, phone_number TEXT UNIQUE, password_hash TEXT NOT NULL, total_points INTEGER DEFAULT 0, phone_verified INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.exec(`CREATE TABLE IF NOT EXISTS activities (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, subject TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 0, points INTEGER NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id))`);
  db.exec(`CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL, receiver_id INTEGER NOT NULL, content TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, read INTEGER DEFAULT 0, FOREIGN KEY (sender_id) REFERENCES users(id), FOREIGN KEY (receiver_id) REFERENces users(id))`);
  db.exec(`CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, unit_name TEXT NOT NULL, unit_code TEXT, notes_content TEXT NOT NULL, topics_covered TEXT, difficulty_level TEXT DEFAULT 'intermediate', generated_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id))`);
  db.exec(`CREATE TABLE IF NOT EXISTS call_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, caller_id INTEGER NOT NULL, receiver_id INTEGER NOT NULL, call_type TEXT NOT NULL, status TEXT DEFAULT 'initiated', started_at DATETIME DEFAULT CURRENT_TIMESTAMP, ended_at DATETIME, duration_seconds INTEGER DEFAULT 0, FOREIGN KEY (caller_id) REFERENCES users(id), FOREIGN KEY (receiver_id) REFERENces users(id))`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone_number)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_activities_user ON activities(user_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_call_sessions_both ON call_sessions(caller_id, receiver_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_call_sessions_status ON call_sessions(status)`);
}
module.exports = { db, initDatabase, bcrypt };