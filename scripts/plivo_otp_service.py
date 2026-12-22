#!/usr/bin/env python3
"""
Lightweight Plivo Verify helper.

Usage:
  export PLIVO_AUTH_ID="..."
  export PLIVO_AUTH_TOKEN="..."
  export PLIVO_VERIFY_APP_UUID="..."

  # Send OTP to one or more numbers
  python3 scripts/plivo_otp_service.py send --to +91XXXXXXXXXX

  # Validate OTP
  python3 scripts/plivo_otp_service.py verify --session <session_uuid> --otp <code>
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

PLIVO_API_BASE = "https://api.plivo.com/v1/Account"


def get_env(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


def plivo_request(auth_id: str, auth_token: str, url: str, payload: dict) -> dict:
    encoded = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url=url,
        data=encoded,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    credentials = f"{auth_id}:{auth_token}".encode("utf-8")
    auth_header = "Basic " + base64.b64encode(credentials).decode("utf-8")
    request.add_header("Authorization", auth_header)

    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Plivo API error {error.code}: {body}") from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"Network error while calling Plivo: {error}") from error


def send_otp(recipients: list[str], channel: str) -> int:
    auth_id = get_env("PLIVO_AUTH_ID")
    auth_token = get_env("PLIVO_AUTH_TOKEN")
    app_uuid = get_env("PLIVO_VERIFY_APP_UUID")
    endpoint = f"{PLIVO_API_BASE}/{auth_id}/Verify/Session/"

    print(f"Sending OTP via channel={channel} to {len(recipients)} recipient(s)...")
    all_ok = True
    for recipient in recipients:
        payload = {
            "recipient": recipient,
            "app_uuid": app_uuid,
            "channel": channel,
        }
        try:
            response = plivo_request(auth_id, auth_token, endpoint, payload)
            print(
                json.dumps(
                    {
                        "recipient": recipient,
                        "status": "ok",
                        "session_uuid": response.get("session_uuid"),
                        "message": response.get("message"),
                    },
                    indent=2,
                )
            )
        except RuntimeError as error:
            all_ok = False
            print(
                json.dumps(
                    {"recipient": recipient, "status": "error", "error": str(error)},
                    indent=2,
                ),
                file=sys.stderr,
            )

    return 0 if all_ok else 1


def verify_otp(session_uuid: str, otp: str) -> int:
    auth_id = get_env("PLIVO_AUTH_ID")
    auth_token = get_env("PLIVO_AUTH_TOKEN")
    endpoint = f"{PLIVO_API_BASE}/{auth_id}/Verify/Session/{urllib.parse.quote(session_uuid)}/"
    payload = {"otp": otp}
    response = plivo_request(auth_id, auth_token, endpoint, payload)
    print(json.dumps(response, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Plivo Verify OTP helper")
    subparsers = parser.add_subparsers(dest="command", required=True)

    send_parser = subparsers.add_parser("send", help="Send OTP to one or more recipients")
    send_parser.add_argument(
        "--to",
        nargs="+",
        required=True,
        help="Destination numbers in E.164 format",
    )
    send_parser.add_argument(
        "--channel",
        choices=["sms", "voice"],
        default="sms",
        help="OTP delivery channel",
    )

    verify_parser = subparsers.add_parser("verify", help="Verify an OTP against a session")
    verify_parser.add_argument("--session", required=True, help="Plivo Verify session_uuid")
    verify_parser.add_argument("--otp", required=True, help="OTP code to validate")

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "send":
        return send_otp(args.to, args.channel)

    if args.command == "verify":
        return verify_otp(args.session, args.otp)

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
