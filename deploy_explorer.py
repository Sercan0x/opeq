import base64
import hashlib
import json
import mimetypes
import os
import re
import sys

import deploy_site as DS

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
LIB = os.path.join(WEB, "lib")
HERE = os.path.join(ROOT, "explorer")
SCRIPT = "opeq-explorer"
DATABASE = "opeq-explorer"
HOST = "explorer.opeq.io"
CRON = "*/2 * * * *"


def lib_closure(start):
    seen, todo = set(), [start]
    while todo:
        n = todo.pop()
        if n in seen:
            continue
        seen.add(n)
        with open(os.path.join(LIB, n), encoding="utf-8") as f:
            todo += re.findall(r'from "\./([a-z0-9]+\.js)"', f.read())
    return sorted(seen)


def assets():
    files = {}
    board = os.path.join(WEB, "lab", "board")
    files["/explorer.html"] = os.path.join(board, "explorer.html")
    for n in ("explorer.js", "explorer.css", "app.css"):
        files["/" + n] = os.path.join(board, n)
    for n in lib_closure("pqmatch.js") + lib_closure("script.js"):
        files["/lib/" + n] = os.path.join(LIB, n)
    for n in ("logo.svg", "mark.svg"):
        files["/assets/" + n] = os.path.join(WEB, "assets", n)
    return files


def upload_assets(files):
    manifest, blobs = {}, {}
    for path, full in files.items():
        with open(full, "rb") as f:
            data = f.read()
        h = hashlib.sha256(data + path.encode()).hexdigest()[:32]
        manifest[path] = {"hash": h, "size": len(data)}
        blobs[h] = (path, data)
    sess = DS.call("POST", f"/accounts/{DS.ACCOUNT}/workers/scripts/{SCRIPT}/assets-upload-session", {"manifest": manifest})["result"]
    jwt = sess["jwt"]
    buckets = sess.get("buckets") or []
    print(f"assets: {len(manifest)} files, {sum(len(b) for b in buckets)} to upload")
    for bucket in buckets:
        parts = []
        for h in bucket:
            path, data = blobs[h]
            parts.append((h, h, mimetypes.guess_type(path)[0] or "application/octet-stream", base64.b64encode(data)))
        raw, ctype = DS.multipart(parts)
        res = DS.call("POST", f"/accounts/{DS.ACCOUNT}/workers/assets/upload?base64=true", raw=raw, ctype=ctype, auth=jwt)
        if res.get("result", {}).get("jwt"):
            jwt = res["result"]["jwt"]
    return jwt


def database():
    found = [d for d in DS.call("GET", f"/accounts/{DS.ACCOUNT}/d1/database?name={DATABASE}")["result"] if d["name"] == DATABASE]
    db = found[0]["uuid"] if found else DS.call("POST", f"/accounts/{DS.ACCOUNT}/d1/database", {"name": DATABASE})["result"]["uuid"]
    if not found:
        print("created D1", DATABASE)
    with open(os.path.join(HERE, "schema.sql")) as f:
        for stmt in [s.strip() for s in f.read().split(";") if s.strip()]:
            DS.call("POST", f"/accounts/{DS.ACCOUNT}/d1/database/{db}/query", {"sql": stmt})
    return db


def run_key():
    with open(os.path.expanduser("~/.opeq-explorer-key")) as f:
        return f.read().strip()


def deploy():
    db = database()
    jwt = upload_assets(assets())
    with open(os.path.join(HERE, "_headers")) as f:
        headers = f.read()
    meta = {
        "main_module": "worker.js",
        "compatibility_date": "2026-09-01",
        "bindings": [{"type": "d1", "name": "DB", "id": db}, {"type": "assets", "name": "ASSETS"}, {"type": "secret_text", "name": "RUN_KEY", "text": run_key()}],
        "assets": {"jwt": jwt, "config": {"html_handling": "auto-trailing-slash", "not_found_handling": "none", "run_worker_first": True, "_headers": headers}},
        "observability": {"enabled": True},
    }
    parts = [("metadata", None, "application/json", json.dumps(meta))]
    with open(os.path.join(HERE, "worker.js"), "rb") as f:
        parts.append(("worker.js", "worker.js", "application/javascript+module", f.read()))
    for n in lib_closure("pqindex.js"):
        with open(os.path.join(LIB, n), "rb") as f:
            parts.append((f"lib/{n}", f"lib/{n}", "application/javascript+module", f.read()))
    raw, ctype = DS.multipart(parts)
    DS.call("PUT", f"/accounts/{DS.ACCOUNT}/workers/scripts/{SCRIPT}", raw=raw, ctype=ctype)
    DS.call("PUT", f"/accounts/{DS.ACCOUNT}/workers/scripts/{SCRIPT}/schedules", [{"cron": CRON}])
    print("deployed worker", SCRIPT, "with", len(parts) - 2, "library modules, cron", CRON)


def domain():
    zone = DS.call("GET", f"/zones?name={DS.ZONE}")["result"][0]
    for d in DS.call("GET", f"/accounts/{DS.ACCOUNT}/workers/domains?hostname={HOST}")["result"]:
        if d["hostname"] == HOST and d["service"] != SCRIPT:
            DS.call("DELETE", f"/accounts/{DS.ACCOUNT}/workers/domains/{d['id']}")
            print("unbound", HOST, "from", d["service"])
    DS.call("PUT", f"/accounts/{DS.ACCOUNT}/workers/domains", {"hostname": HOST, "service": SCRIPT, "zone_id": zone["id"], "environment": "production"})
    print("bound", HOST, "to", SCRIPT)


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else "deploy"
    if step == "deploy":
        deploy()
    elif step == "domain":
        domain()
    else:
        raise SystemExit("usage: deploy_explorer.py [deploy|domain]")
