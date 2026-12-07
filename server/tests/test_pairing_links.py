from __future__ import annotations

import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from devwisp.app import PairingAuth, PairingStateError
from devwisp.pairing_links import PAIRING_LINK_TTL_SECONDS, PairingLinks


class PairingLinksTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'devices.json'
        self.auth = PairingAuth(self.path)
        self.owner = self.auth.pair(self.auth.code)
        self.links = PairingLinks(self.auth)

    def tearDown(self):
        self.temp.cleanup()

    def create(self):
        return self.links.create(self.owner)['ticket']

    def test_only_a_paired_device_can_create_links(self):
        with self.assertRaises(HTTPException) as failure:
            self.links.create('unknown-device')
        self.assertEqual(failure.exception.status_code, 401)

    def test_qr_ticket_is_random_and_stored_as_a_hash_without_persistent_credentials(self):
        ticket = self.create()
        self.assertEqual(len(ticket), 43)
        self.assertNotEqual(ticket, self.owner)
        self.assertNotIn(ticket, repr(self.links.tickets))
        self.assertNotIn(self.owner, repr(self.links.tickets))
        self.assertNotIn(ticket, self.path.read_text())

    def test_redeeming_once_creates_a_distinct_durable_device_authorization(self):
        ticket = self.create()
        phone = self.links.redeem(ticket)
        self.assertNotEqual(phone, self.owner)
        self.assertTrue(PairingAuth(self.path).accepts(phone))
        self.assertEqual(self.links.status(ticket, self.owner), 'used')
        with self.assertRaises(HTTPException) as failure:
            self.links.redeem(ticket)
        self.assertEqual(failure.exception.status_code, 410)

    def test_refresh_invalidates_the_old_link_and_old_cleanup_does_not_revoke_the_new_one(self):
        old = self.create()
        new = self.create()
        self.links.revoke(old, self.owner)
        self.assertEqual(self.links.status(new, self.owner), 'active')
        with self.assertRaises(HTTPException):
            self.links.redeem(old)
        self.assertTrue(self.auth.accepts(self.links.redeem(new)))

    def test_expired_links_cannot_pair(self):
        with patch('devwisp.pairing_links.time.monotonic', return_value=100):
            ticket = self.create()
        with patch('devwisp.pairing_links.time.monotonic', return_value=100 + PAIRING_LINK_TTL_SECONDS):
            self.assertEqual(self.links.status(ticket, self.owner), 'expired')
            with self.assertRaises(HTTPException):
                self.links.redeem(ticket)

    def test_revoking_the_issuing_device_revokes_its_outstanding_links(self):
        ticket = self.create()
        self.auth.revoke(self.owner)
        with self.assertRaises(HTTPException):
            self.links.redeem(ticket)

    def test_one_paired_device_cannot_inspect_or_cancel_another_devices_link(self):
        ticket = self.create()
        other = self.auth.pair(self.auth.code)
        self.assertEqual(self.links.status(ticket, other), 'expired')
        self.links.revoke(ticket, other)
        self.assertEqual(self.links.status(ticket, self.owner), 'active')
        self.links.create(other)
        self.assertEqual(self.links.status(ticket, self.owner), 'active')

    def test_leaving_the_card_can_explicitly_cancel_a_ticket(self):
        ticket = self.create()
        self.links.revoke(ticket, self.owner)
        with self.assertRaises(HTTPException):
            self.links.redeem(ticket)

    def test_failed_persistence_keeps_ticket_retriable_and_creates_no_authorization(self):
        ticket = self.create()
        hashes = set(self.auth.token_hashes)
        with patch.object(self.auth, '_save_token_hashes', side_effect=PairingStateError('Disk full')):
            with self.assertRaises(PairingStateError):
                self.links.redeem(ticket)
        self.assertEqual(self.auth.token_hashes, hashes)
        self.assertEqual(self.links.status(ticket, self.owner), 'active')
        self.assertTrue(self.auth.accepts(self.links.redeem(ticket)))

    def test_concurrent_redeems_issue_only_one_authorization(self):
        ticket = self.create()
        def redeem(_):
            try: return self.links.redeem(ticket)
            except HTTPException: return None
        with ThreadPoolExecutor(max_workers=4) as pool:
            result = list(pool.map(redeem, range(4)))
        self.assertEqual(sum(value is not None for value in result), 1)
        self.assertEqual(len(self.auth.token_hashes), 2)

    def test_restarting_the_service_invalidates_ephemeral_tickets(self):
        ticket = self.create()
        restarted = PairingLinks(PairingAuth(self.path))
        with self.assertRaises(HTTPException):
            restarted.redeem(ticket)
