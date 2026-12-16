"""In-memory sliding-window rate limiting middleware.

Note: Suitable for single-instance local and development deployments.
Before public multi-worker production deployment, replace the in-memory store
with a shared distributed store (e.g., Redis) or enforce limits at an API gateway.
"""

import threading
import time
from collections import defaultdict, deque
from collections.abc import Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Sliding-window per-client rate limiter for API endpoints."""

    def __init__(
        self,
        app: object,
        *,
        enabled: bool = True,
        max_requests: int = 120,
        window_seconds: int = 60,
        exempt_paths: tuple[str, ...] = ("/api/health", "/docs", "/redoc", "/openapi.json"),
    ) -> None:
        super().__init__(app)  # type: ignore[arg-type]
        self.enabled = enabled
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.exempt_paths = exempt_paths
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _client_key(self, request: Request) -> str:
        forwarded_for = request.headers.get("x-forwarded-for")
        if forwarded_for:
            return forwarded_for.split(",")[0].strip()
        if request.client and request.client.host:
            return request.client.host
        return "unknown"

    def reset(self) -> None:
        """Clear tracked request timestamps."""
        with self._lock:
            self._hits.clear()

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], object]
    ) -> Response:
        if (
            not self.enabled
            or request.method == "OPTIONS"
            or request.url.path in self.exempt_paths
        ):
            return await call_next(request)  # type: ignore[return-value]

        now = time.monotonic()
        cutoff = now - self.window_seconds
        client_id = self._client_key(request)

        with self._lock:
            bucket = self._hits[client_id]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": "Rate limit exceeded. Please retry shortly.",
                        "retry_after_seconds": retry_after,
                    },
                    headers={
                        "Retry-After": str(retry_after),
                        "X-RateLimit-Limit": str(self.max_requests),
                        "X-RateLimit-Remaining": "0",
                    },
                )

            bucket.append(now)
            remaining = max(0, self.max_requests - len(bucket))

        response = await call_next(request)  # type: ignore[misc]
        response.headers["X-RateLimit-Limit"] = str(self.max_requests)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        return response  # type: ignore[return-value]
