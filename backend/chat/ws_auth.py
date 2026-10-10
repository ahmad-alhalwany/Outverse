from urllib.parse import parse_qs

from channels.db import database_sync_to_async


def _query_params(scope):
    query = scope.get('query_string', b'').decode()
    return parse_qs(query)


def parse_user_id_from_token(scope):
    """Resolve user id from `?token=` (DRF authtoken). Sync — call via resolve_ws_user_id."""
    params = _query_params(scope)
    token_key = params.get('token', [None])[0]
    if not token_key:
        return None
    from rest_framework.authtoken.models import Token

    try:
        return int(Token.objects.select_related('user').get(key=token_key).user_id)
    except Token.DoesNotExist:
        return None


@database_sync_to_async
def resolve_ws_user_id(scope):
    """Async-safe token lookup for websocket consumers."""
    return parse_user_id_from_token(scope)


def _check_ws_rate_limit(key, limit, window_seconds):
    from django.core.cache import cache

    count = cache.get(key, 0)
    if count >= limit:
        return True
    cache.set(key, count + 1, timeout=window_seconds)
    return False


@database_sync_to_async
def ws_rate_limited(scope_name, identity, limit, window_seconds):
    """True if `identity` (a user id) has sent more than `limit` WS messages of
    `scope_name` in the trailing `window_seconds`. A fixed-window counter via
    Django's cache — the WS equivalent of ScopedEndpointThrottle for HTTP.
    REST endpoints go through ThrottleMixin; nothing enforced this on
    WebSocket consumers, which accept messages with no rate limit at all.
    """
    key = f'ws_throttle:{scope_name}:{identity}'
    return _check_ws_rate_limit(key, limit, window_seconds)
