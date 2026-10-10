"""Regression tests for the four WebSocket access-control findings.

Each reproduces an exploit confirmed by hand against the local dev server
(plain Python + the `websockets` library, used as an ad-hoc Burp substitute
for WS traffic) before the fix. No pytest-asyncio dependency needed —
async_to_sync bridges channels.testing's coroutine API into a normal
sync test function, same as Channels' own test suite does it.
"""
import pytest
from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from rest_framework.authtoken.models import Token

from narratives.models import Story, StoryCollaborator
from outverse.asgi import application
from posts.models import Post
from reels.models import LiveSession, Reel
from users.models import UserBlock

ORIGIN_HEADER = [(b"origin", b"http://testserver")]


@pytest.fixture
def alice(django_user_model):
    return django_user_model.objects.create_user(username='alice', password='pass1234')


@pytest.fixture
def bob(django_user_model):
    return django_user_model.objects.create_user(username='bob', password='pass1234')


def _token(user):
    """Sync helper — must be called from sync (pytest) context, never from
    inside an async body(), or it raises SynchronousOnlyOperation."""
    tok, _ = Token.objects.get_or_create(user=user)
    return tok.key


# --- finding 1: anonymous sockets ignored post/reel/live visibility --------

@pytest.mark.django_db
def test_post_comments_ws_rejects_anonymous_on_a_subscribers_only_post(alice):
    post = Post.objects.create(user=alice, text='secret', visibility='subscribers')

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/posts/{post.id}/comments/', headers=ORIGIN_HEADER,
        )
        connected, _ = await comm.connect()
        assert connected is False
        await comm.disconnect()

    async_to_sync(body)()


@pytest.mark.django_db
def test_post_comments_ws_allows_the_owner(alice):
    post = Post.objects.create(user=alice, text='secret', visibility='subscribers')
    token = _token(alice)

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/posts/{post.id}/comments/?token={token}',
            headers=ORIGIN_HEADER,
        )
        connected, _ = await comm.connect()
        assert connected is True
        await comm.disconnect()

    async_to_sync(body)()


@pytest.mark.django_db
def test_reel_comments_ws_rejects_a_stranger_on_a_subscribers_only_reel(alice, bob):
    reel = Reel.objects.create(user=alice, caption='secret', visibility='subscribers')
    token = _token(bob)

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/reels/{reel.id}/comments/?token={token}',
            headers=ORIGIN_HEADER,
        )
        connected, _ = await comm.connect()
        assert connected is False
        await comm.disconnect()

    async_to_sync(body)()


@pytest.mark.django_db
def test_live_session_ws_rejects_a_stranger_on_a_private_session(alice, bob):
    session = LiveSession.objects.create(
        user=alice, title='private', stream_key='ws-test-key', is_public=False,
    )
    token = _token(bob)

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/live/{session.id}/?token={token}',
            headers=ORIGIN_HEADER,
        )
        connected, _ = await comm.connect()
        assert connected is False
        await comm.disconnect()

    async_to_sync(body)()


# --- finding 2: call signaling ignored blocks -------------------------------

@pytest.mark.django_db(transaction=True)
def test_signal_call_offer_is_dropped_between_blocked_users(alice, bob):
    UserBlock.objects.create(blocker=alice, blocked=bob)
    alice_token = _token(alice)
    bob_token = _token(bob)

    async def body():
        alice_comm = WebsocketCommunicator(
            application, f'/ws/signal/?token={alice_token}', headers=ORIGIN_HEADER,
        )
        assert (await alice_comm.connect())[0] is True
        await alice_comm.receive_json_from()  # signal.connected

        bob_comm = WebsocketCommunicator(
            application, f'/ws/signal/?token={bob_token}', headers=ORIGIN_HEADER,
        )
        assert (await bob_comm.connect())[0] is True
        await bob_comm.receive_json_from()  # signal.connected

        await bob_comm.send_json_to({
            'type': 'call.offer', 'to_user_id': alice.id, 'sdp': 'should-be-blocked',
        })
        assert await alice_comm.receive_nothing(timeout=1) is True

        await alice_comm.disconnect()
        await bob_comm.disconnect()

    async_to_sync(body)()


@pytest.mark.django_db(transaction=True)
def test_signal_call_offer_still_works_when_not_blocked(alice, bob):
    alice_token = _token(alice)
    bob_token = _token(bob)

    async def body():
        alice_comm = WebsocketCommunicator(
            application, f'/ws/signal/?token={alice_token}', headers=ORIGIN_HEADER,
        )
        assert (await alice_comm.connect())[0] is True
        await alice_comm.receive_json_from()

        bob_comm = WebsocketCommunicator(
            application, f'/ws/signal/?token={bob_token}', headers=ORIGIN_HEADER,
        )
        assert (await bob_comm.connect())[0] is True
        await bob_comm.receive_json_from()

        await bob_comm.send_json_to({
            'type': 'call.offer', 'to_user_id': alice.id, 'sdp': 'legit-offer',
        })
        msg = await alice_comm.receive_json_from(timeout=2)
        assert msg['type'] == 'call.offer' and msg['sdp'] == 'legit-offer'

        await alice_comm.disconnect()
        await bob_comm.disconnect()

    async_to_sync(body)()


# --- finding 3: merely-invited (not accepted) collaborators could join -----

@pytest.mark.django_db
def test_forge_ws_rejects_a_merely_invited_collaborator(alice, bob):
    story = Story.objects.create(
        title='private', premise='secret', owner=alice, visibility='invite_only',
    )
    StoryCollaborator.objects.create(story=story, user=bob, role='writer', status='invited')
    token = _token(bob)

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/forge/story/{story.id}/?token={token}',
            headers=ORIGIN_HEADER,
        )
        connected, _ = await comm.connect()
        assert connected is False
        await comm.disconnect()

    async_to_sync(body)()


@pytest.mark.django_db(transaction=True)
def test_forge_ws_allows_an_accepted_collaborator(alice, bob):
    story = Story.objects.create(
        title='private', premise='secret', owner=alice, visibility='invite_only',
    )
    StoryCollaborator.objects.create(story=story, user=bob, role='writer', status='accepted')
    token = _token(bob)

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/forge/story/{story.id}/?token={token}',
            headers=ORIGIN_HEADER,
        )
        connected, _ = await comm.connect()
        assert connected is True
        await comm.disconnect()

    async_to_sync(body)()


# --- finding 4: no rate limit on WS messages --------------------------------

@pytest.mark.django_db
def test_chat_send_is_rate_limited(alice, bob):
    from chat.models import Conversation
    conv = Conversation.for_users_created(alice.id, bob.id)[0]
    token = _token(alice)

    async def body():
        comm = WebsocketCommunicator(
            application, f'/ws/chat/{conv.id}/?token={token}', headers=ORIGIN_HEADER,
        )
        assert (await comm.connect())[0] is True
        await comm.receive_json_from()  # chat.connected

        statuses = []
        for i in range(32):
            await comm.send_json_to({'type': 'chat.send', 'text': f'msg {i}'})
            reply = await comm.receive_json_from(timeout=2)
            statuses.append(reply.get('type'))
        await comm.disconnect()
        return statuses

    statuses = async_to_sync(body)()
    assert statuses.count('chat.error') >= 1  # the rate_limited reply type
    assert statuses.count('chat.message') <= 30
