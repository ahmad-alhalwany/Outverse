"""WebSocket consumer for live post comment updates."""

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from chat.ws_auth import resolve_ws_user_id


@database_sync_to_async
def _can_view_post(post_id, user_id):
    """Same gate as PostViewSet.retrieve() in views.py — followers/subscribers-only
    posts must not stream their comments to a socket that couldn't read them over REST.
    """
    from django.contrib.auth import get_user_model

    from .models import Post
    from .views import can_view_post

    post = Post.objects.filter(pk=post_id).only('id', 'visibility', 'user_id', 'required_tier_id').first()
    if not post:
        return False
    viewer = get_user_model().objects.filter(pk=user_id).first() if user_id else None
    return can_view_post(post, viewer)


class PostCommentsConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        self.post_id = int(self.scope['url_route']['kwargs']['post_id'])
        self.viewer_id = await resolve_ws_user_id(self.scope)
        if not await _can_view_post(self.post_id, self.viewer_id):
            await self.close(code=4003)
            return
        self.group_name = f'post_comments_{self.post_id}'
        await self.channel_layer.group_add(self.group_name, self.channel_name)
        await self.accept()
        await self.send_json({
            'type': 'comments.connected',
            'post_id': self.post_id,
            'authenticated': self.viewer_id is not None,
        })

    async def disconnect(self, close_code):
        if hasattr(self, 'group_name'):
            await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def relay_comment_event(self, event):
        await self.send_json(event['payload'])
