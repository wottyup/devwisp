"""Authenticated configuration endpoints for shared web tools."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, SecretStr, StrictBool, StrictStr

from .web_tools import WebToolsError, WebToolsService
from .web_tools_settings import WebToolsSettingsError, WebToolsSettingsStore


class WebToolsSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')

    provider: Literal['none', 'searxng', 'tavily', 'deepseek'] | None = None
    endpoint: StrictStr | None = None
    allowPrivateNetwork: StrictBool | None = None
    apiKey: SecretStr | None = None


def install_web_tools(app: FastAPI, store: WebToolsSettingsStore, service: WebToolsService) -> None:
    router = APIRouter(prefix='/api/v1/web-tools')

    @router.get('/capabilities')
    async def capabilities():
        return {'engines': {'codex': {'search': True, 'fetch': True},
                            'claude-code': {'search': True, 'fetch': True},
                            'deepseek-harness': {'search': True, 'fetch': True},
                            'antigravity': {'search': True, 'fetch': True}}}

    @router.get('/settings')
    async def get_settings():
        try:
            return store.public_settings()
        except WebToolsSettingsError as error:
            return JSONResponse({'detail': str(error)}, status_code=400)

    @router.put('/settings')
    async def save_settings(body: WebToolsSettingsUpdate):
        fields = body.model_dump(exclude_unset=True)
        # Omitted key retains it; null or an empty string clears it.
        if isinstance(body.apiKey, SecretStr) and 'apiKey' in fields:
            fields['apiKey'] = body.apiKey.get_secret_value()
        try:
            return store.update(fields)
        except WebToolsSettingsError as error:
            return JSONResponse({'detail': str(error)}, status_code=400)

    @router.post('/test')
    async def test_connection():
        try:
            result = await service.search(['DevWisp'])
            return {'ok': True, 'sourceCount': len(result['webActivity']['sources'])}
        except WebToolsSettingsError as error:
            return JSONResponse({'ok': False, 'code': 'invalid_settings', 'detail': str(error)}, status_code=400)
        except WebToolsError as error:
            return JSONResponse({'ok': False, 'code': error.code, 'detail': error.message}, status_code=error.status)

    app.include_router(router)
