"""Discover useful browser addresses without advertising container-only networks."""
from __future__ import annotations

import ipaddress
import json
import os
import re
import socket
import subprocess

from .tls import private_ipv4_addresses


def _interfaces() -> list[tuple[str, list[str], bool]]:
    if os.name == "nt":
        try:
            import psutil
            stats = psutil.net_if_stats()
            return [(name, [a.address for a in addresses if a.family == socket.AF_INET], False)
                    for name, addresses in psutil.net_if_addrs().items()
                    if name in stats and stats[name].isup]
        except (ImportError, OSError):
            pass
    else:
        try:
            result = subprocess.run(["ip", "-j", "-4", "addr", "show", "up"],
                                    capture_output=True, text=True, timeout=3, check=True)
            return [(entry["ifname"], [a["local"] for a in entry.get("addr_info", [])
                                      if a.get("family") == "inet"],
                     "POINTOPOINT" in entry.get("flags", [])) for entry in json.loads(result.stdout)]
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            pass
    return [("", private_ipv4_addresses(), False)]


def pairing_addresses() -> list[dict[str, str]]:
    scheme = "https" if os.environ.get("DEVWISP_TLS") == "1" else "http"
    addresses: dict[str, dict[str, str]] = {}
    for name, ips, point_to_point in _interfaces():
        # These networks belong to containers/VMs, not phones on the host LAN.
        if re.match(r"^(lo$|docker|br-|veth|virbr|vmnet|vboxnet)", name, re.I) or "vethernet" in name.lower():
            continue
        overlay = point_to_point or bool(re.search(r"tun|tap|tailscale|zerotier|easytier|kotier|wireguard|vpn|^wg\d", name, re.I))
        for value in ips:
            try:
                ip = ipaddress.IPv4Address(value)
            except ipaddress.AddressValueError:
                continue
            if ip.is_loopback or ip.is_link_local or ip.is_unspecified or ip.is_multicast or ip.is_reserved:
                continue
            kind = "remote" if overlay or ip.is_global else "lan"
            url = f"{scheme}://{ip}:26546"
            addresses[url] = {"url": url, "kind": kind}
    return sorted(addresses.values(), key=lambda item: (item["kind"] != "lan", item["url"]))[:16]
