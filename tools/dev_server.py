#!/usr/bin/env python3
"""Lokaler Testserver: liefert die App aus und bildet die Funktionen aus supabase/setup.sql im Speicher nach.

Nur zum Ausprobieren (Gruppencode: testcode). Er ersetzt keinen Test der echten Datenbank.
Aufruf: python3 tools/dev_server.py [Port]
"""
import datetime as dt
import json
import os
import re
import secrets
import sys
import uuid
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
BERLIN = ZoneInfo('Europe/Berlin')
FIRST_WEEK = dt.date(2026, 11, 23)
CODE = 'testcode'
JPEG = re.compile(r'^/9j/[A-Za-z0-9+/]+={0,2}$')
members, sessions, photos, hearts = {}, {}, {}, set()
comments = {}  # id -> {'photo': id, 'member': id, 'body': str, 'at': datetime}
KEEP = int(os.environ.get('WB_KEEP', 300))
FULL = int(os.environ.get('WB_FULL', 380 * 1024 * 1024))


def current_week():
    return max(0, (dt.datetime.now(BERLIN).date() - FIRST_WEEK).days // 7)


def err(key):
    return {'error': key}


def new_session(mid):
    token = secrets.token_hex(32)
    sessions[token] = mid
    return {'token': token, 'id': mid, 'name': members[mid]['name']}


def find(name):
    return next((i for i, m in members.items() if m['name'].lower() == name.lower()), None)


def wb_join(p_code, p_name, p_pin):
    name = ' '.join(p_name.split())
    if p_code.strip().lower() != CODE:
        return err('code')
    if not 2 <= len(name) <= 20:
        return err('name')
    if not re.fullmatch(r'[0-9]{4}', p_pin):
        return err('pin_format')
    if find(name):
        return err('name_taken')
    mid = str(uuid.uuid4())
    members[mid] = {'name': name, 'pin': p_pin, 'fails': 0}
    return new_session(mid)


def wb_login(p_code, p_name, p_pin):
    if p_code.strip().lower() != CODE:
        return err('code')
    mid = find(p_name.strip())
    if not mid:
        return err('login')
    if members[mid]['fails'] >= 5:
        return err('locked')
    if members[mid]['pin'] != p_pin:
        members[mid]['fails'] += 1
        return err('login')
    members[mid]['fails'] = 0
    return new_session(mid)


def wb_logout(p_token):
    sessions.pop(p_token, None)
    return {'ok': True}


def wb_state(p_token):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    week = current_week()
    end = dt.datetime.combine(FIRST_WEEK + dt.timedelta(days=(week + 1) * 7), dt.time(), BERLIN)
    rows = sorted(photos.items(), key=lambda kv: (kv[1]['week'], kv[1]['at']), reverse=True)
    return {
        'me': me, 'week': week, 'first_week': FIRST_WEEK.isoformat(),
        'now': dt.datetime.now(BERLIN).isoformat(), 'deadline': end.isoformat(),
        'shrink': shrinkable()[:2],
        'full': sum(len(p['image']) + len(p['thumb']) for p in photos.values()) > FULL,
        'members': [{'id': i, 'name': m['name']} for i, m in members.items()],
        'photos': [{'id': i, 'member': p['member'], 'week': p['week'], 'caption': p['caption'], 'at': p['at'],
                    'hearts': sum(1 for h in hearts if h[0] == i), 'hearted': (i, me) in hearts} for i, p in rows],
    }


def shrinkable():
    rows = sorted(photos.items(), key=lambda kv: (kv[1]['week'], kv[1]['at']), reverse=True)[KEEP:]
    return [i for i, p in reversed(rows) if not p.get('small')]


def wb_shrink(p_token, p_id, p_image):
    if p_token not in sessions:
        return err('session')
    if p_id not in shrinkable():
        return err('image')
    if p_image is not None:
        if not (3000 <= len(p_image) <= 400000 and JPEG.match(p_image)):
            return err('image')
        if len(p_image) < len(photos[p_id]['image']):
            photos[p_id]['image'] = p_image
    photos[p_id]['small'] = True
    return {'ok': True}


def wb_images(p_token, p_ids, p_full):
    if p_token not in sessions:
        return err('session')
    if len(p_ids) > (1 if p_full else 40):
        return err('too_many')
    key = 'image' if p_full else 'thumb'
    return {'images': {i: photos[i][key] for i in p_ids if i in photos}}


def wb_upload(p_token, p_week, p_image, p_thumb, p_caption):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    week = current_week()
    if p_week != week:
        return err('week_over')
    if len(p_image) > 1500000 or len(p_thumb) > 200000 or not JPEG.match(p_image) or not JPEG.match(p_thumb):
        return err('image')
    for i in [i for i, p in photos.items() if p['member'] == me and p['week'] == week]:
        drop(i)
    pid = str(uuid.uuid4())
    photos[pid] = {'member': me, 'week': week, 'caption': p_caption.strip()[:140], 'image': p_image,
                   'thumb': p_thumb, 'at': dt.datetime.now(BERLIN).isoformat()}
    return {'id': pid}


def drop(pid):
    photos.pop(pid, None)
    hearts.difference_update({h for h in hearts if h[0] == pid})
    for cid in [c for c, v in comments.items() if v['photo'] == pid]:
        comments.pop(cid)


def wb_comments(p_token, p_id):
    if not sessions.get(p_token):
        return err('session')
    rows = sorted((c for c in comments.items() if c[1]['photo'] == p_id), key=lambda c: (c[1]['at'], c[0]))
    return {'comments': [{'id': cid, 'member': v['member'], 'body': v['body'], 'at': v['at'].isoformat()}
                         for cid, v in rows]}


def wb_comment(p_token, p_id, p_text):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    body = ' '.join(p_text.split())[:140]
    if not body:
        return err('empty')
    if p_id not in photos:
        return err('image')
    cid = str(uuid.uuid4())
    comments[cid] = {'photo': p_id, 'member': me, 'body': body, 'at': dt.datetime.now(dt.timezone.utc)}
    return {'id': cid}


def wb_comment_delete(p_token, p_id):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    if comments.get(p_id, {}).get('member') != me:
        return err('not_yours')
    comments.pop(p_id)
    return {'ok': True}


def wb_delete(p_token, p_id):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    if photos.get(p_id, {}).get('member') != me:
        return err('not_yours')
    drop(p_id)
    return {'ok': True}


def wb_heart(p_token, p_id):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    if (p_id, me) in hearts:
        hearts.remove((p_id, me))
    elif p_id in photos:
        hearts.add((p_id, me))
    return {'ok': True}


ideas, picks = {}, {}  # id -> {...}; Woche -> None oder {'title','hint','name'}


def votes_of(iid):
    return len(ideas[iid]['votes'])


def wb_ideas(p_token):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    week = current_week()
    order = sorted(ideas, key=lambda i: -votes_of(i))
    if week not in picks:
        picks[week] = None
        if order and votes_of(order[0]) >= 2:
            won = ideas.pop(order.pop(0))
            picks[week] = {'title': won['title'], 'hint': won['hint'], 'name': members[won['member']]['name']}
    return {'ideas': [{'id': i, 'member': ideas[i]['member'], 'title': ideas[i]['title'], 'hint': ideas[i]['hint'],
                       'votes': votes_of(i), 'voted': me in ideas[i]['votes']} for i in order],
            'picks': {str(w): p for w, p in picks.items() if p}}


def wb_idea_add(p_token, p_title, p_hint):
    me = sessions.get(p_token)
    title = ' '.join((p_title or '').split())
    if not me:
        return err('session')
    if not 3 <= len(title) <= 40:
        return err('idea_title')
    if sum(i['member'] == me for i in ideas.values()) >= 3:
        return err('idea_limit')
    iid = str(uuid.uuid4())
    ideas[iid] = {'member': me, 'title': title, 'hint': ' '.join((p_hint or '').split())[:100], 'votes': {me}}
    return {'id': iid}


def wb_idea_vote(p_token, p_id):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    if p_id in ideas:
        ideas[p_id]['votes'] ^= {me}
    return {'ok': True}


def wb_idea_delete(p_token, p_id):
    me = sessions.get(p_token)
    if not me:
        return err('session')
    if p_id not in ideas or ideas[p_id]['member'] != me:
        return err('not_yours')
    del ideas[p_id]
    return {'ok': True}


RPC = {f.__name__: f for f in (wb_join, wb_login, wb_logout, wb_state, wb_images, wb_upload, wb_delete, wb_heart, wb_shrink,
                               wb_comments, wb_comment, wb_comment_delete,
                               wb_ideas, wb_idea_add, wb_idea_vote, wb_idea_delete)}


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.webmanifest': 'application/manifest+json'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        if self.path.split('?')[0] != '/config.js':
            return super().do_GET()
        body = b"window.WB_CONFIG = { url: '', key: '' };"
        self.send_response(200)
        self.send_header('Content-Type', 'text/javascript')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        fn = RPC.get(self.path.removeprefix('/rest/v1/rpc/'))
        if not fn:
            return self.send_error(404)
        args = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        body = json.dumps(fn(**args)).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == '__main__':
    port = int(os.environ.get('PORT') or (sys.argv[1] if len(sys.argv) > 1 else 8765))
    ThreadingHTTPServer(('127.0.0.1', port), partial(Handler, directory=str(ROOT))).serve_forever()
