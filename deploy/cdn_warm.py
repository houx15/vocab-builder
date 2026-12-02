"""Ask the Aliyun CDN to prefetch newly published content (预热, PushObjectCache).

The content is shared by every child, so the first one after a deploy should not wait while
the CDN fetches a new file from the bucket (a cold miss took 5+ s in the online e2e). Run on
the server by deploy.sh right after `vbadmin publish-content <dir> <keys-file>`; standard
library only. Keys and settings come from the server's .env, never from this repo:
  DNS_ACCESS_KEY_ID / DNS_ACCESS_KEY_SECRET  a RAM key allowed to call the CDN API
  OSS_CDN_DOMAIN, OSS_CDN_AUTH_KEY           the content CDN (no CDN configured: nothing to do)

  python3 cdn_warm.py <keys-file> [content-prefix]     (prefix default: content/)

Never fails the deploy: problems are printed and it exits 0.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

BATCH = 100  # PushObjectCache takes at most 100 URLs per call


def call(action: str, **params: str) -> dict:
    key, secret = os.environ["DNS_ACCESS_KEY_ID"], os.environ["DNS_ACCESS_KEY_SECRET"]
    q = {"Format": "JSON", "Version": "2018-05-10", "AccessKeyId": key, "SignatureMethod": "HMAC-SHA1",
         "Timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "SignatureVersion": "1.0",
         "SignatureNonce": str(uuid.uuid4()), "Action": action, **params}
    enc = lambda s: urllib.parse.quote(str(s), safe="~")  # noqa: E731
    query = "&".join(f"{enc(k)}={enc(v)}" for k, v in sorted(q.items()))
    sig = base64.b64encode(hmac.new((secret + "&").encode(), ("GET&%2F&" + enc(query)).encode(), hashlib.sha1).digest()).decode()
    try:
        with urllib.request.urlopen(f"https://cdn.aliyuncs.com/?{query}&Signature={enc(sig)}", timeout=30) as res:
            return json.loads(res.read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read() or b"{}")


def main() -> None:
    keys_file = sys.argv[1]
    prefix = sys.argv[2] if len(sys.argv) > 2 else "content/"
    domain = os.environ.get("OSS_CDN_DOMAIN", "").removeprefix("https://").removeprefix("http://").strip("/")
    if not domain or not os.environ.get("OSS_CDN_AUTH_KEY"):
        print("  cdn warm: no CDN configured, skipped")
        return
    if not os.environ.get("DNS_ACCESS_KEY_ID") or not os.environ.get("DNS_ACCESS_KEY_SECRET"):
        print("  cdn warm: no CDN API key (DNS_ACCESS_KEY_ID/SECRET), skipped")
        return
    with open(keys_file, encoding="utf-8") as f:
        # content-hashed files only: an unhashed index.json changes and must not be pinned in the CDN
        keys = [k.strip() for k in f if re.search(r"\.[0-9a-f]{8,}\.[a-z0-9]+$", k.strip())]
    if not keys:
        print("  cdn warm: nothing new")
        return
    quota = call("DescribeRefreshQuota")
    remain = int(quota.get("PreloadRemain", len(keys)))
    if remain < len(keys):
        print(f"  cdn warm: {len(keys)} files but only {remain} prefetches left today; warming the first {remain}")
        keys = keys[:remain]
    urls = [f"https://{domain}/{prefix}{urllib.parse.quote(k)}" for k in keys]
    tasks = []
    for i in range(0, len(urls), BATCH):
        res = call("PushObjectCache", ObjectPath="\n".join(urls[i:i + BATCH]))
        if "PushTaskId" not in res:
            print(f"  cdn warm: failed: {res.get('Code')} {res.get('Message')}")
            return
        tasks.append(res["PushTaskId"])
    print(f"  cdn warm: {len(urls)} files queued for prefetch (tasks {','.join(tasks)})")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never fail the deploy over prewarming
        print(f"  cdn warm: error: {e}")
