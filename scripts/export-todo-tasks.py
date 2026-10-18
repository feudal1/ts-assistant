"""把 E:\\my_data\\todo_tasks.db 里的待做任务打成 JSON 数组，给 chat-proxy 在缓存为空时回填页面。"""
import json
import sqlite3

DB = r"E:\my_data\todo_tasks.db"


def main() -> None:
    con = sqlite3.connect(DB)
    cols = {row[1] for row in con.execute("PRAGMA table_info(todo_tasks)")}
    confirm = "awaiting_confirm" if "awaiting_confirm" in cols else "0"
    rows = con.execute(
        f"SELECT id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, {confirm} FROM todo_tasks"
    ).fetchall()
    tasks = []
    for row in rows:
        task = {
            "id": row[0],
            "title": row[1] or "",
            "note": row[2] or "",
            "completed": bool(row[4]),
            "createdAt": row[5] or 0,
            "awaitingConfirm": bool(row[7]),
        }
        if row[6] is not None:
            task["completedAt"] = row[6]
        if row[3]:
            task["imageDataUrl"] = row[3]
        tasks.append(task)
    print(json.dumps(tasks, ensure_ascii=False))


if __name__ == "__main__":
    main()
