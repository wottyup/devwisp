"""Explicit per-turn permissions for DevWisp's shared web tools."""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, StrictBool


class WebToolsPolicy(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True)

    search: StrictBool
    fetch: StrictBool


def display_policy_snapshot(value: Any) -> dict[str, bool] | None:
    """Return a safe persisted policy for display, or omit unknown data."""
    if (not isinstance(value, dict) or set(value) != {'search', 'fetch'}
            or type(value['search']) is not bool or type(value['fetch']) is not bool):
        return None
    return {'search': value['search'], 'fetch': value['fetch']}


def policy_snapshot(value: WebToolsPolicy | dict[str, Any] | None) -> dict[str, bool]:
    if value is None:
        return {'search': False, 'fetch': False}
    if isinstance(value, WebToolsPolicy):
        return value.model_dump()
    return WebToolsPolicy.model_validate(value).model_dump()


def enabled(value: WebToolsPolicy | dict[str, Any] | None) -> bool:
    policy = policy_snapshot(value)
    return policy['search'] or policy['fetch']
