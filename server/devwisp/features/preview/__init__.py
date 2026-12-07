"""S4 preview module. Mount with the existing application's authorization adapter."""

from .router import PreviewPrincipal, create_preview_router
from .service import PreviewError, PreviewService

__all__ = ["PreviewPrincipal", "PreviewService", "PreviewError", "create_preview_router"]
