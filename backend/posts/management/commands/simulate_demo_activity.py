import random

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand

from posts.models import Comment, Post, Reaction
from questions.llm import llm_text
from stories.models import Story

User = get_user_model()

# Fixed pool of @example.com demo accounts (same convention as
# create_sample_posts). Activity below is scoped to ONLY these accounts —
# both as actors and as targets — so it never touches real users' content,
# ad-bearing posts, or creator payout/engagement metrics.
DEMO_USERS = [
    {'username': 'sarah_mitchell', 'first_name': 'Sarah', 'last_name': 'Mitchell'},
    {'username': 'david_chen', 'first_name': 'David', 'last_name': 'Chen'},
    {'username': 'elena_rodriguez', 'first_name': 'Elena', 'last_name': 'Rodriguez'},
    {'username': 'marcus_okafor', 'first_name': 'Marcus', 'last_name': 'Okafor'},
    {'username': 'priya_sharma', 'first_name': 'Priya', 'last_name': 'Sharma'},
    {'username': 'jon_park', 'first_name': 'Jon', 'last_name': 'Park'},
]

FALLBACK_POSTS = [
    "Spent the afternoon chasing a weird idea about underwater cities — sketch coming soon.",
    "What if street lamps remembered every conversation held under them?",
    "Finally finished the piece I've been stuck on for a week. Feels good to let it go.",
    "Found an old voice memo from a year ago. My taste has changed so much.",
    "Today's prompt broke my brain in the best way.",
    "Rebuilt my morning pages habit — day 3, still weird, still worth it.",
]
FALLBACK_STORIES = [
    "coffee + a blank page",
    "still thinking about that last prompt",
    "golden hour, bad wifi, good mood",
    "deleted three drafts before this one",
]
FALLBACK_COMMENTS = [
    "this is so good",
    "ok wait I need to steal this energy",
    "the way you described this",
    "saving this for later",
    "this lived in my head rent free",
]
REACTION_TYPES = [choice[0] for choice in Reaction.REACTION_TYPES]


class Command(BaseCommand):
    help = (
        "Simulate organic-looking activity (new post, new story, or a "
        "reaction+comment) among a fixed pool of demo (@example.com) accounts "
        "only — never touches real users' content. Meant to be run manually "
        "once in a while, NOT wired into the cron sidecar: see docs/DEPLOY.md."
    )

    def add_arguments(self, parser):
        parser.add_argument('--count', type=int, default=1, help='Number of actions to perform')

    def handle(self, *args, **options):
        users = self._ensure_demo_users()
        for _ in range(options['count']):
            action = random.choice(['post', 'story', 'engage'])
            if action == 'post':
                self._do_post(users)
            elif action == 'story':
                self._do_story(users)
            else:
                self._do_engage(users)

    def _ensure_demo_users(self):
        users = []
        for data in DEMO_USERS:
            user, created = User.objects.get_or_create(
                username=data['username'],
                defaults={
                    'first_name': data['first_name'],
                    'last_name': data['last_name'],
                    'email': f"{data['username']}@example.com",
                },
            )
            if created:
                user.set_password('password123')
                user.save()
            users.append(user)
        return users

    def _do_post(self, users):
        user = random.choice(users)
        text = llm_text(
            "You write a single short, warm, slightly quirky social media caption "
            "for a creative social app. Max 25 words. No hashtags, no quotation marks.",
            "Write one original caption for a new post.",
            max_tokens=60,
        ) or random.choice(FALLBACK_POSTS)
        Post.objects.create(user=user, text=text)
        self.stdout.write(self.style.SUCCESS(f'{user.username} posted: {text[:60]}'))

    def _do_story(self, users):
        user = random.choice(users)
        text = llm_text(
            "You write a single short, casual story caption (like Instagram "
            "Stories) for a creative social app. Max 10 words. No hashtags, "
            "no quotation marks.",
            "Write one original story caption.",
            max_tokens=30,
        ) or random.choice(FALLBACK_STORIES)
        Story.objects.create(user=user, text=text)
        self.stdout.write(self.style.SUCCESS(f'{user.username} added a story: {text[:60]}'))

    def _do_engage(self, users):
        demo_emails = [u.email for u in users]
        post = Post.objects.filter(user__email__in=demo_emails).order_by('?').first()
        if not post:
            return self._do_post(users)
        others = [u for u in users if u.id != post.user_id]
        if not others:
            return
        actor = random.choice(others)
        Reaction.objects.get_or_create(
            post=post, user=actor, defaults={'type': random.choice(REACTION_TYPES)}
        )
        if random.random() < 0.6:
            text = llm_text(
                "You write one short, warm reaction comment for a social media "
                "post. Max 12 words. No quotation marks.",
                f"React to this post: {post.text[:200]}",
                max_tokens=25,
            ) or random.choice(FALLBACK_COMMENTS)
            Comment.objects.create(post=post, user=actor, text=text)
        self.stdout.write(self.style.SUCCESS(f'{actor.username} engaged with post #{post.id}'))
