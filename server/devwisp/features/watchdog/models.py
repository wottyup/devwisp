from __future__ import annotations

from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Target(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=600)
    name: str = Field(min_length=1, max_length=120)
    level: Literal["observe"] = "observe"
    paused: bool = False
    progressMinutes: int = Field(default=10, ge=1, le=1440)
    diagnoseMinutes: int = Field(default=20, ge=2, le=2880)
    waitMinutes: int = Field(default=5, ge=1, le=1440)

    @model_validator(mode="after")
    def valid_thresholds(self):
        if self.diagnoseMinutes < self.progressMinutes:
            raise ValueError("Escalation cannot precede the progress reminder")
        return self

    @field_validator("key")
    @classmethod
    def valid_key(cls, value):
        kind, separator, identifier = value.partition(":")
        if not separator or not identifier or kind not in {"group", "thread", "run", "program"}:
            raise ValueError("Invalid watchdog target")
        if kind == "program" and identifier not in {"backend", "frontend"}:
            raise ValueError("Unknown local program")
        return value


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    instanceId: str | None = Field(default=None, max_length=100)
    paused: bool = True
    until: float | None = Field(default=None, gt=0)
    timezone: str = "UTC"
    briefingTime: str = Field(default="08:00", pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    targets: list[Target] = Field(default_factory=list, max_length=100)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value):
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Invalid timezone") from None
        return value

    @field_validator("targets")
    @classmethod
    def unique_targets(cls, values):
        if len({item.key for item in values}) != len(values):
            raise ValueError("Duplicate target")
        return values


class Configure(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expectedRevision: int = Field(ge=0)
    settings: Settings
