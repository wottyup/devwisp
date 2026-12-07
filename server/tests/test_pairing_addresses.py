from __future__ import annotations

import json
import socket
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from devwisp.pairing_addresses import _interfaces, pairing_addresses


class PairingAddressesTests(unittest.TestCase):
    def test_lan_and_overlay_interfaces_are_classified_without_container_addresses(self):
        interfaces = [
            ('lo', ['127.0.0.1'], False),
            ('enp6s18', ['192.168.15.22'], False),
            ('tun0', ['10.126.126.3'], True),
            ('Tailscale', ['100.64.0.1'], False),
            ('br-test', ['172.21.0.1'], False),
            ('docker0', ['172.17.0.1'], False),
            ('vEthernet (WSL)', ['172.25.0.1'], False),
            ('Ethernet', ['192.168.15.22', '169.254.1.2', '224.0.0.1', '0.0.0.0', 'invalid'], False),
        ]
        with patch('devwisp.pairing_addresses._interfaces', return_value=interfaces), patch.dict('os.environ', {'DEVWISP_TLS': '0'}):
            self.assertEqual(pairing_addresses(), [
                {'url': 'http://192.168.15.22:26546', 'kind': 'lan'},
                {'url': 'http://10.126.126.3:26546', 'kind': 'remote'},
                {'url': 'http://100.64.0.1:26546', 'kind': 'remote'},
            ])

    def test_private_10_network_is_lan_unless_interface_is_an_overlay(self):
        with patch('devwisp.pairing_addresses._interfaces', return_value=[('Ethernet', ['10.0.1.2'], False)]), patch.dict('os.environ', {'DEVWISP_TLS': '1'}):
            self.assertEqual(pairing_addresses(), [{'url': 'https://10.0.1.2:26546', 'kind': 'lan'}])

    def test_linux_interface_flags_classify_custom_point_to_point_names(self):
        output = [{'ifname': 'NodeBabyLink', 'flags': ['UP', 'POINTOPOINT'],
                   'addr_info': [{'family': 'inet', 'local': '10.222.222.1'}]}]
        with patch('devwisp.pairing_addresses.os.name', 'posix'), patch('devwisp.pairing_addresses.subprocess.run', return_value=SimpleNamespace(stdout=json.dumps(output))):
            self.assertEqual(_interfaces(), [('NodeBabyLink', ['10.222.222.1'], True)])

    def test_windows_uses_up_interfaces_from_existing_psutil_dependency(self):
        psutil = SimpleNamespace(net_if_stats=lambda: {'Wi-Fi': SimpleNamespace(isup=True), 'VPN': SimpleNamespace(isup=False)},
            net_if_addrs=lambda: {'Wi-Fi': [SimpleNamespace(family=socket.AF_INET, address='192.168.1.5')], 'VPN': []})
        with patch('devwisp.pairing_addresses.os.name', 'nt'), patch.dict('sys.modules', {'psutil': psutil}):
            self.assertEqual(_interfaces(), [('Wi-Fi', ['192.168.1.5'], False)])

    def test_missing_interface_tool_falls_back_to_existing_host_discovery(self):
        with patch('devwisp.pairing_addresses.os.name', 'posix'), patch('devwisp.pairing_addresses.subprocess.run', side_effect=FileNotFoundError), patch('devwisp.pairing_addresses.private_ipv4_addresses', return_value=['192.168.1.5']):
            self.assertEqual(_interfaces(), [('', ['192.168.1.5'], False)])
