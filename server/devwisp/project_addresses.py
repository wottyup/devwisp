"""The paired host's editable project address book; no links are fetched here."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Identifier = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=128, pattern=r"^[a-zA-Z0-9_:-]+$")]
CellText = Annotated[str, StringConstraints(strict=True, max_length=100_000)]
ColumnName = Annotated[str, StringConstraints(strict=True, max_length=512)]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CellUpdate(Change):
    type: Literal["cell.update"]
    rowId: Identifier
    columnId: Identifier
    value: CellText
    expectedValue: CellText


class ColumnRename(Change):
    type: Literal["column.rename"]
    columnId: Identifier
    name: ColumnName
    expectedName: ColumnName


class RowAdd(Change):
    type: Literal["row.add"]
    id: Identifier


class ColumnAdd(Change):
    type: Literal["column.add"]
    id: Identifier
    name: ColumnName


class RowRemove(Change):
    type: Literal["row.remove"]
    rowId: Identifier
    expectedCells: dict[Identifier, CellText]


class ColumnRemove(Change):
    type: Literal["column.remove"]
    columnId: Identifier
    expectedName: ColumnName
    expectedValues: dict[Identifier, CellText]


AddressBookChange = Annotated[
    CellUpdate | ColumnRename | RowAdd | ColumnAdd | RowRemove | ColumnRemove,
    Field(discriminator="type"),
]


class AddressBookConflict(ValueError):
    pass


def _nonempty(values: dict[str, str]) -> dict[str, str]:
    return {key: value for key, value in values.items() if value}


class ProjectAddressBook:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self.connection = connection
        connection.execute("""CREATE TABLE IF NOT EXISTS project_address_book (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            revision INTEGER NOT NULL,
            payload TEXT NOT NULL,
            updated_at TEXT
        )""")
        initial = {"columns": [
            {"id": "project", "name": "项目名称"},
            {"id": "development", "name": "开发地址"},
            {"id": "notes", "name": "备注"},
        ], "rows": []}
        connection.execute(
            "INSERT OR IGNORE INTO project_address_book VALUES (1, 0, ?, NULL)",
            (json.dumps(initial, ensure_ascii=False),),
        )

    def read(self) -> dict[str, Any]:
        record = self.connection.execute(
            "SELECT revision, payload, updated_at FROM project_address_book WHERE id = 1"
        ).fetchone()
        return {**json.loads(record[1]), "revision": record[0], "updatedAt": record[2]}

    def apply(self, change: AddressBookChange) -> dict[str, Any]:
        self.connection.execute("BEGIN IMMEDIATE")
        try:
            book = self.read()
            before = json.dumps(book, ensure_ascii=False)
            self._apply(book, change)
            if json.dumps(book, ensure_ascii=False) != before:
                payload = {"columns": book["columns"], "rows": book["rows"]}
                self.connection.execute(
                    "UPDATE project_address_book SET revision = revision + 1, payload = ?, updated_at = ? WHERE id = 1",
                    (json.dumps(payload, ensure_ascii=False), datetime.now(timezone.utc).isoformat()),
                )
            result = self.read()
            self.connection.execute("COMMIT")
            return result
        except BaseException:
            self.connection.execute("ROLLBACK")
            raise

    @staticmethod
    def _apply(book: dict[str, Any], change: AddressBookChange) -> None:
        columns, rows = book["columns"], book["rows"]
        if isinstance(change, RowAdd):
            if not any(row["id"] == change.id for row in rows):
                rows.append({"id": change.id, "cells": {}})
            return
        if isinstance(change, ColumnAdd):
            if not any(column["id"] == change.id for column in columns):
                columns.append({"id": change.id, "name": change.name})
            return
        if isinstance(change, (CellUpdate, RowRemove)):
            row = next((row for row in rows if row["id"] == change.rowId), None)
            if row is None:
                if isinstance(change, RowRemove):
                    return  # A repeated removal is already complete.
                raise AddressBookConflict("该行已在其他页面删除。")
            if isinstance(change, RowRemove):
                if _nonempty(row["cells"]) != _nonempty(change.expectedCells):
                    raise AddressBookConflict("该行已在其他页面修改，尚未删除。")
                rows.remove(row)
                return
        column = next((column for column in columns if column["id"] == change.columnId), None)
        if column is None:
            if isinstance(change, ColumnRemove):
                return
            raise AddressBookConflict("该列已在其他页面删除。")
        if isinstance(change, CellUpdate):
            current = row["cells"].get(change.columnId, "")
            if current == change.value:
                return  # Safe retry after a lost acknowledgement.
            if current != change.expectedValue:
                raise AddressBookConflict("此单元格已在其他页面修改。")
            if change.value:
                row["cells"][change.columnId] = change.value
            else:
                row["cells"].pop(change.columnId, None)
        elif isinstance(change, ColumnRename):
            if column["name"] == change.name:
                return
            if column["name"] != change.expectedName:
                raise AddressBookConflict("列名已在其他页面修改。")
            column["name"] = change.name
        elif isinstance(change, ColumnRemove):
            values = {row["id"]: row["cells"].get(change.columnId, "") for row in rows}
            if column["name"] != change.expectedName or _nonempty(values) != _nonempty(change.expectedValues):
                raise AddressBookConflict("该列已在其他页面修改，尚未删除。")
            if len(columns) == 1:
                raise ValueError("请至少保留一列。")
            columns.remove(column)
            for row in rows:
                row["cells"].pop(change.columnId, None)


def install_project_addresses(app: FastAPI, connection: sqlite3.Connection) -> ProjectAddressBook:
    book = ProjectAddressBook(connection)
    router = APIRouter(prefix="/api/v1/project-addresses")

    @router.get("")
    async def read_addresses() -> JSONResponse:
        return JSONResponse(book.read(), headers={"Cache-Control": "no-store"})

    @router.post("/changes")
    async def change_addresses(body: AddressBookChange) -> dict[str, Any]:
        try:
            return book.apply(body)
        except AddressBookConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    app.include_router(router)
    return book
