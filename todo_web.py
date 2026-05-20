import os
import sqlite3
from datetime import datetime, timezone

import bottle
from mtd.lib.task_store import connect, create_task, get_task, list_tasks, normalize_state, update_task


HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8080"))
ROOT = os.getenv("ROOT", "./public")
PRIORITIES = ("low", "medium", "high")

app = bottle.Bottle()


def no_cache(fn=None, *a1):
    def _no_cache():
        response = bottle.response
        response.set_header("Cache-Control", "no-store, no-cache, must-revalidate, private")
        response.set_header("Pragma", "no-cache")
        response.set_header("Expires", "0")
        return None

    _no_cache()
    return lambda *a, **kw: _no_cache() or fn(*a, **kw)


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def require_json():
    payload = bottle.request.json
    if payload is None:
        raise bottle.HTTPError(400, "Expected a JSON request body.\n")
    if not isinstance(payload, dict):
        raise bottle.HTTPError(400, "Expected a JSON object.\n")
    return payload


def json_response(payload, status=200):
    bottle.response.status = status
    bottle.response.content_type = "application/json"
    return payload


def normalize_title(value):
    title = str(value or "").strip()
    if not title:
        raise bottle.HTTPError(400, "Task title is required.\n")
    if len(title) > 180:
        raise bottle.HTTPError(400, "Task title must be 180 characters or less.\n")
    return title


def normalize_priority(value):
    priority = str(value or "medium").strip().lower()
    if priority not in PRIORITIES:
        raise bottle.HTTPError(400, "Priority must be low, medium, or high.\n")
    return priority


def normalize_notes(value):
    notes = str(value or "").strip()
    if len(notes) > 1200:
        raise bottle.HTTPError(400, "Notes must be 1200 characters or less.\n")
    return notes


def normalize_due_at(value):
    if value in (None, ""):
        return None
    due_at = str(value).strip()
    if len(due_at) > 80:
        raise bottle.HTTPError(400, "Due date is too long.\n")
    return due_at


def normalize_duration(value):
    if value in (None, ""):
        return None
    try:
        duration = int(value)
    except (TypeError, ValueError):
        raise bottle.HTTPError(400, "Duration must be a number of minutes.\n")
    if duration <= 0:
        return None
    if duration > 60 * 24 * 30:
        raise bottle.HTTPError(400, "Duration is too long.\n")
    return duration


def normalize_dependency_ids(value, task_id=None):
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise bottle.HTTPError(400, "Dependencies must be a list.\n")
    dependency_ids = []
    seen = set()
    for raw_id in value:
        dependency_id = str(raw_id or "").strip()
        if not dependency_id or dependency_id == task_id or dependency_id in seen:
            continue
        seen.add(dependency_id)
        dependency_ids.append(dependency_id)
    return dependency_ids


def row_to_task(task):
    priority = task.get("priority") if task.get("priority") in PRIORITIES else "medium"
    state = task.get("state") or "IDLE"
    return {
        "id": task["id"],
        "title": task.get("title") or task["id"],
        "state": state,
        "completed": state == "DONE",
        "priority": priority,
        "due_at": task.get("deadline"),
        "due_has_time": bool(task.get("due_has_time")),
        "duration_minutes": task.get("duration_minutes"),
        "notes": task.get("notes") or "",
        "created_at": task.get("created_at"),
        "updated_at": task.get("updated_at"),
        "dependencies": [
            {"id": rel["id"], "title": rel["id"], "state": "UNKNOWN", "kind": rel.get("kind", "depends_on")}
            for rel in task.get("depends_on", [])
        ],
    }


@app.error(400)
@app.error(404)
@app.error(500)
@no_cache
def error_json(error):
    bottle.response.content_type = "application/json"
    body = error.body
    if isinstance(body, dict):
        return body + "\n"
    return str(body or error.status) + "\n"


@app.get("<path:path><leaf>.<ext:re:html>")
@app.get("<path:path><leaf>.<ext:re:js>")
@no_cache
def htmlfile(path="", leaf="index", ext=None):
    try:
        with open(f"{ROOT}/{path}/{leaf}.{ext}") as f:
            for line in f.readlines():
                yield line.replace("BUST_CACHE", f"q={now_iso()}")
    except FileNotFoundError:
        raise bottle.HTTPError(404, "File does not exist.\n")


@app.get("<path:path>")
@no_cache
def staticfile(path):
    if path.endswith("/"):
        return bottle.redirect(f"{path}index.html?q={now_iso()}")
    return bottle.static_file(path, root=ROOT)


@app.get("/api/tasks")
@no_cache
def list_tasks_route():
    with connect() as con:
        tasks = list_tasks(con)
    tasks = [task for task in tasks if not task.get("deleted")]
    order = {"high": 0, "medium": 1, "low": 2}
    tasks = sorted(
        tasks,
        key=lambda t: (
            t.get("state") == "DONE",
            t.get("deadline") or "9999",
            order.get(t.get("priority"), 3),
            t.get("title") or t["id"],
        ),
    )
    return json_response({"tasks": [row_to_task(task) for task in tasks]})


@app.post("/api/tasks")
@no_cache
def create_task_route():
    payload = require_json()
    title = normalize_title(payload.get("title"))
    priority = normalize_priority(payload.get("priority"))
    notes = normalize_notes(payload.get("notes"))
    due_at = normalize_due_at(payload.get("due_at"))
    duration = normalize_duration(payload.get("duration_minutes"))
    dependency_ids = normalize_dependency_ids(payload.get("dependency_ids"))

    task_payload = {
        "title": title,
        "notes": notes,
        "state": "IDLE",
        "deadline": due_at,
        "deleted": False,
        "due_has_time": bool(payload.get("due_has_time")) if due_at else False,
        "duration_minutes": duration,
        "depends_on": [{"id": dependency_id, "kind": "depends_on"} for dependency_id in dependency_ids],
        "priority": priority,
        "source": "todo_web.py",
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "python_class": "ManualTask",
    }
    with connect() as con:
        try:
            task_id = create_task(con, task_payload)
            task = get_task(con, task_id)
        except sqlite3.IntegrityError as exc:
            raise bottle.HTTPError(400, f"Invalid dependency: {exc}\n")
    return json_response({"task": row_to_task(task)}, status=201)


@app.patch("/api/tasks/<task_id>")
@no_cache
def update_task_route(task_id):
    payload = require_json()
    update = {"id": task_id}

    if "title" in payload:
        update["title:replace"] = normalize_title(payload.get("title"))
    if "priority" in payload:
        update["priority:replace"] = normalize_priority(payload.get("priority"))
    if "notes" in payload:
        update["notes:replace"] = normalize_notes(payload.get("notes"))
    if "due_at" in payload:
        due_at = normalize_due_at(payload.get("due_at"))
        update["deadline:replace"] = due_at
        update["due_has_time:replace"] = bool(payload.get("due_has_time")) if due_at else False
    if "duration_minutes" in payload:
        update["duration_minutes:replace"] = normalize_duration(payload.get("duration_minutes"))
    if "dependency_ids" in payload:
        dependency_ids = normalize_dependency_ids(payload.get("dependency_ids"), task_id=task_id)
        update["depends_on:replace"] = [
            {"id": dependency_id, "kind": "depends_on"}
            for dependency_id in dependency_ids
        ]
    if "completed" in payload:
        update["state:replace"] = "DONE" if bool(payload.get("completed")) else "IDLE"
    if "state" in payload:
        try:
            update["state:replace"] = normalize_state(payload.get("state"))
        except ValueError as exc:
            raise bottle.HTTPError(400, f"{exc}\n")

    update["updated_at:replace"] = now_iso()
    with connect() as con:
        try:
            update_task(con, update)
            task = get_task(con, task_id)
        except sqlite3.IntegrityError as exc:
            raise bottle.HTTPError(400, f"Invalid dependency: {exc}\n")
        except ValueError as exc:
            if str(exc).startswith("task not found"):
                raise bottle.HTTPError(404, "Task not found.\n")
            raise bottle.HTTPError(400, f"{exc}\n")

    return json_response({"task": row_to_task(task)})


@app.delete("/api/tasks/<task_id>")
@no_cache
def delete_task(task_id):
    with connect() as con:
        try:
            update_task(con, {
                "id": task_id,
                "deleted:replace": True,
                "deleted_at:replace": now_iso(),
                "updated_at:replace": now_iso(),
            })
        except ValueError as exc:
            if str(exc).startswith("task not found"):
                raise bottle.HTTPError(404, "Task not found.\n")
            raise bottle.HTTPError(400, f"{exc}\n")
    return json_response({"deleted": task_id})


@app.post("/api/tasks/clear-completed")
@no_cache
def clear_completed():
    with connect() as con:
        deleted = [
            task["id"]
            for task in list_tasks(con)
            if task.get("state") == "DONE" and not task.get("deleted")
        ]
        stamp = now_iso()
        for task_id in deleted:
            update_task(con, {
                "id": task_id,
                "deleted:replace": True,
                "deleted_at:replace": stamp,
                "updated_at:replace": stamp,
            })
    return json_response({"deleted": deleted})


def main():
    bottle.run(app=app, host=HOST, port=PORT, debug=True, reloader=False)


if __name__ == "__main__":
    main()
