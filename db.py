"""SQLite 存取：每一次練習存成一筆紀錄。錄音檔不保存。"""
import json
import sqlite3
from contextlib import closing
from datetime import datetime


def _connect(path):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    return conn


def init(path):
    with closing(_connect(path)) as conn, conn:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS records (
                   id INTEGER PRIMARY KEY AUTOINCREMENT,
                   created_at TEXT NOT NULL,
                   title TEXT NOT NULL,
                   score REAL NOT NULL,
                   is_demo INTEGER NOT NULL,
                   report TEXT NOT NULL
               )"""
        )
        # owner 區分不同瀏覽器的紀錄；舊版資料庫在這裡補上欄位
        columns = [row["name"] for row in conn.execute("PRAGMA table_info(records)")]
        if "owner" not in columns:
            conn.execute("ALTER TABLE records ADD COLUMN owner TEXT NOT NULL DEFAULT ''")


def add(path, owner, title, report):
    now = datetime.now().isoformat(timespec="seconds")
    with closing(_connect(path)) as conn, conn:
        cur = conn.execute(
            "INSERT INTO records (owner, created_at, title, score, is_demo, report) VALUES (?, ?, ?, ?, ?, ?)",
            (owner, now, title, report["score"], int(report["is_demo"]), json.dumps(report, ensure_ascii=False)),
        )
        return cur.lastrowid


def all_records(path, owner):
    with closing(_connect(path)) as conn:
        rows = conn.execute("SELECT * FROM records WHERE owner = ? ORDER BY created_at, id", (owner,)).fetchall()
    return [
        {
            "id": r["id"],
            "created_at": r["created_at"],
            "date": r["created_at"][:10],
            "title": r["title"],
            "score": r["score"],
            "is_demo": bool(r["is_demo"]),
            "report": json.loads(r["report"]),
        }
        for r in rows
    ]


def clear(path, owner):
    with closing(_connect(path)) as conn, conn:
        conn.execute("DELETE FROM records WHERE owner = ?", (owner,))
