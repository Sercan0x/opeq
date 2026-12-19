import json
import re
import os
import sys

from deploy_site import ACCOUNT, ZONE, call, multipart

ROOT = os.path.dirname(os.path.abspath(__file__))
WORKER = os.path.join(ROOT, "rpc", "worker.js")
UPSTREAM_FILE = os.path.expanduser("~/.opeq-rpc")
EVM_FILE = os.path.expanduser("~/.opeq-evm-rpc")
SCRIPT = "opeq-rpc"
HOST = "rpc.opeq.io"


def upstream():
    if not os.path.exists(UPSTREAM_FILE):
        return None
    if os.stat(UPSTREAM_FILE).st_mode & 0o077:
        raise SystemExit(f"{UPSTREAM_FILE} must be readable only by you: chmod 600 {UPSTREAM_FILE}")
    urls = [line.strip() for line in open(UPSTREAM_FILE) if line.strip().startswith("https://")]
    if not urls:
        raise SystemExit(f"{UPSTREAM_FILE} has no https:// line")
    return ",".join(urls)


def evm_upstream():
    if not os.path.exists(EVM_FILE):
        return None
    if os.stat(EVM_FILE).st_mode & 0o077:
        raise SystemExit(f"{EVM_FILE} must be readable only by you: chmod 600 {EVM_FILE}")
    out = {}
    for line in open(EVM_FILE):
        parts = line.split()
        if len(parts) == 2 and parts[0].isdigit() and parts[1].startswith("https://"):
            out.setdefault(parts[0], []).append(parts[1])
    return json.dumps(out) if out else None


def deploy():
    bindings = [
        {"type": "ratelimit", "name": "LIMIT", "namespace_id": "4101", "simple": {"limit": 300, "period": 60}},
        {"type": "ratelimit", "name": "SEND_LIMIT", "namespace_id": "4102", "simple": {"limit": 30, "period": 60}},
    ]
    bindings.append({"type": "ratelimit", "name": "GLOBAL", "namespace_id": "4103", "simple": {"limit": 6000, "period": 60}})
    bindings.append({"type": "ratelimit", "name": "CG_LIMIT", "namespace_id": "4104", "simple": {"limit": 60, "period": 60}})
    up = upstream()
    if up:
        bindings.append({"type": "secret_text", "name": "UPSTREAM", "text": up})
    elif "--public" not in sys.argv:
        raise SystemExit(f"{UPSTREAM_FILE} is missing; deploying now would drop the private upstream. Pass --public only if that is what you want")
    evm = evm_upstream()
    if not evm and "--public-evm" not in sys.argv:
        raise SystemExit(f"{EVM_FILE} is missing; the EVM routes would fall back to the same public RPCs the wallet uses as its second source. Pass --public-evm only if that is what you want")
    if evm:
        from urllib.parse import urlparse
        checks = {"mainnet.base.org", "arb1.arbitrum.io", "rpc.mainnet.chain.robinhood.com", "ethereum-rpc.publicnode.com", "rpc.elysium.kinetiq.xyz", "rpc-qnd.inkonchain.com", "bsc-dataseed.bnbchain.org", "rpc.mainnet.arc.io"}
        same = sorted(c for c, urls in json.loads(evm).items() for u in urls if urlparse(u).hostname in checks or (c == "56" and re.search(r"(^|\.)(bnbchain\.org|binance\.org|defibit\.io|ninicoin\.io)$", urlparse(u).hostname or "")))
        if same:
            raise SystemExit(f"chains {same} use the wallet's own second-source RPC as the upstream; the two sources would no longer be independent")
        missing = sorted({"1", "8453", "42161", "4663", "57073", "56", "99901", "5042"} - set(json.loads(evm)))
        if missing and "--public-evm" not in sys.argv:
            raise SystemExit(f"{EVM_FILE} has no private endpoint for chains {missing}; add them or pass --public-evm")
        bindings.append({"type": "secret_text", "name": "EVM_UPSTREAM", "text": evm})
    cg_file = os.path.expanduser("~/.opeq-coingecko-key")
    if os.path.exists(cg_file):
        if os.stat(cg_file).st_mode & 0o077:
            raise SystemExit(f"{cg_file} must be readable only by you: chmod 600 {cg_file}")
        cg = open(cg_file).read().strip()
        if not cg or any(c.isspace() for c in cg):
            raise SystemExit(f"{cg_file} must hold the CoinGecko API key on one line (prefix it with demo: for a Demo key)")
        bindings.append({"type": "secret_text", "name": "COINGECKO_KEY", "text": cg})
    elif "--no-coingecko" not in sys.argv:
        raise SystemExit(f"{cg_file} is missing; deploying now would drop the CoinGecko key and the wallet's token check. Pass --no-coingecko only if that is what you want")
    meta = {"main_module": "worker.js", "compatibility_date": "2026-09-01", "bindings": bindings, "observability": {"enabled": False}}
    with open(WORKER, "rb") as f:
        code = f.read()
    raw, ctype = multipart([("metadata", None, "application/json", json.dumps(meta)), ("worker.js", "worker.js", "application/javascript+module", code)])
    call("PUT", f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}", raw=raw, ctype=ctype)
    print("deployed worker", SCRIPT, "upstream:", f"{len(up.split(','))} private endpoint(s)" if up else "public mainnet RPC (no ~/.opeq-rpc yet)")
    print("evm upstream:", f"private endpoints for chains {sorted(json.loads(evm))}" if evm else "public RPCs (no ~/.opeq-evm-rpc)")


def domain():
    zone = call("GET", f"/zones?name={ZONE}")["result"][0]
    call("PUT", f"/accounts/{ACCOUNT}/workers/domains", {"hostname": HOST, "service": SCRIPT, "zone_id": zone["id"], "environment": "production"})
    print("bound", HOST)


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else "deploy"
    if step == "deploy":
        deploy()
    elif step == "domain":
        domain()
    else:
        raise SystemExit("usage: deploy_rpc.py [deploy|domain]")
