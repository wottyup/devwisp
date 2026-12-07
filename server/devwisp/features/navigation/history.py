"""Adapt a bounded page of authoritative, rendered messages.

The host supplies the same canonical IDs/text used by its history renderer,
after assistant merging, structured questions and attachment extraction. Raw
engine turns are deliberately not parsed again here. The host must reject
history without stable source IDs before declaring a complete index.
"""
from __future__ import annotations

from collections.abc import Iterable

from .index import Message, MessageIndex


def rendered_messages(page: Iterable[dict], *, translations: dict[str, str] | None = None, ordinal_start: int = 0) -> list[Message]:
    translations = translations or {}
    result = []
    for item in page:
        if len(result) >= MessageIndex.MAX_BATCH:
            raise ValueError("History pages are limited to 128 messages")
        message_id, turn_id = item.get("id"), item.get("turnId")
        role, text = item.get("role"), item.get("text")
        if (not isinstance(message_id, str) or not message_id
                or turn_id is not None and (not isinstance(turn_id, str) or not turn_id)
                or role not in ("user", "assistant") or not isinstance(text, str)):
            raise ValueError("Canonical text, role and stable message/turn IDs are required")
        translation = translations.get(message_id)
        if translation is not None and not isinstance(translation, str):
            raise ValueError("Translations must retain their canonical message identity")
        result.append(Message(message_id, turn_id, role, text, translation, ordinal_start + len(result)))
    return result
