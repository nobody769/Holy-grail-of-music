"""Tiny database layer: SQLite file by default, Postgres when DATABASE_URL is set."""
import os
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from werkzeug.security import generate_password_hash

DATA_DIR = Path(os.environ.get("DATA_DIR") or Path(__file__).resolve().parent.parent / "data")
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()

TABLES = """
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id {serial}, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pw TEXT NOT NULL,
  is_main INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 0,
  session_no INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS songs (
  id {serial}, video_id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, artist TEXT NOT NULL,
  duration INTEGER, added_by TEXT NOT NULL, added_at TEXT NOT NULL);
"""


class DB:
    def __init__(self, conn, postgres):
        self.conn, self.postgres = conn, postgres

    def run(self, sql, *args):
        return self.conn.execute(sql.replace("?", "%s") if self.postgres else sql, args)

    def all(self, sql, *args):
        return [dict(r) for r in self.run(sql, *args).fetchall()]

    def one(self, sql, *args):
        row = self.run(sql, *args).fetchone()
        return dict(row) if row else None


@contextmanager
def connect():
    """One transaction: commits on success, rolls back on error."""
    if DATABASE_URL:
        import psycopg
        from psycopg.rows import dict_row

        # prepare_threshold=None keeps this working behind connection poolers.
        conn = psycopg.connect(DATABASE_URL, row_factory=dict_row, prepare_threshold=None)
    else:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DATA_DIR / "grail.db", timeout=20)
        conn.row_factory = sqlite3.Row
    try:
        yield DB(conn, bool(DATABASE_URL))
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()


def init():
    """Create tables, the cookie-signing key and the first admin/admin account."""
    serial = "SERIAL PRIMARY KEY" if DATABASE_URL else "INTEGER PRIMARY KEY AUTOINCREMENT"
    with connect() as db:
        for statement in TABLES.format(serial=serial).split(";"):
            if statement.strip():
                db.run(statement)
        db.run("INSERT INTO settings (k, v) VALUES ('secret', ?) ON CONFLICT (k) DO NOTHING",
               secrets.token_hex(32))
        if not db.one("SELECT id FROM users WHERE is_main = 1"):
            db.run("INSERT INTO users (username, name, pw, is_main, must_change) VALUES (?, ?, ?, 1, 1)",
                   "admin", "Admin", generate_password_hash("admin"))
        return db.one("SELECT v FROM settings WHERE k = 'secret'")["v"]


def reset_admin():
    """Forgot the main password? Puts the main account back to admin/admin."""
    init()
    with connect() as db:
        db.run("DELETE FROM users WHERE username = 'admin' AND is_main = 0")
        db.run("UPDATE users SET username = 'admin', pw = ?, must_change = 1, session_no = session_no + 1 "
               "WHERE is_main = 1", generate_password_hash("admin"))
