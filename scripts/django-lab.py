"""Offline adapter for disposable Django/DRF + SQLite test deployments.

prepare imports trusted code in a new directory. No target routes, selectors,
table names, example data, business actions, or expected results are provided.
The server protocol is private stdin/stdout, never an HTTP control endpoint.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import sys
import threading

PROTOCOL = 1
CATALOG = "jianshi-lab.json"
EXCLUDE = re.compile(r"^\.|^(?:node_modules|data|dist|out|output|build|venv|__pycache__|tests?(?:_.*)?|fixtures|uploads|media|coverage)$", re.I)
PRIVATE = re.compile(r"passw(?:or)?d|credential|private[_-]?key|secret|token|api[_-]?key|session|^__|(?:^|_)hash$", re.I)
FIELD = re.compile("[a-zA-Z][a-zA-Z0-9_]{0,62}")
OUTPUT = sys.stdout


def require(ok, message):
    if not ok:
        raise ValueError(message)


def pack(obj):
    return json.dumps(obj, ensure_ascii=True, sort_keys=True, separators=(",", ":"))


def emit(**data):
    print(pack(data), file=OUTPUT, flush=True)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def in_scope(path):
    if any(EXCLUDE.search(x) for x in path.parts):
        return False
    if path.name == "version.txt":
        return True
    if path.suffix.lower() in {".py", ".html", ".htm", ".mo", ".po", ".jinja", ".jinja2"}:
        return True
    return "static" in path.parts and path.suffix.lower() in {
        ".css", ".js", ".json", ".png", ".ico", ".jpg", ".svg", ".woff2", ".woff", ".ttf", ".webp", ".gif"
    }


def files(root):
    total = 0
    result = {}
    for dirname, dirs, names in os.walk(root, followlinks=False):
        parent = Path(dirname)
        dirs[:] = [d for d in dirs if not EXCLUDE.search(d)]
        for name in dirs + names:
            full = parent / name
            require(not full.is_symlink() and not full.is_junction(), "Linked path")
        for name in names:
            full = parent / name
            rel = full.relative_to(root)
            if not in_scope(rel):
                continue
            st = full.stat()
            total += st.st_size
            require(full.is_file() and st.st_nlink == 1 and st.st_size <= 2_097_152
                    and len(result) < 5000 and total <= 60 * 1024**2, "Invalid deployment payload")
            result[rel.as_posix()] = sha(full.read_bytes())
    require("manage.py" in result, "Django project root required")
    return result


def copy_files(root, dest, manifest):
    dest.mkdir()
    for rel, expected in manifest.items():
        source = root / rel
        target = dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        require(sha(target.read_bytes()) == expected, "Deployment changed while copying")
    require(files(dest) == manifest, "Deployment changed")
    (dest / "data").mkdir()


def settings_module(root):
    syntax = ast.parse((root / "manage.py").read_text(encoding="utf-8-sig"))
    for call in ast.walk(syntax):
        if isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) and call.func.attr == "setdefault":
            if len(call.args) == 2 and all(isinstance(x, ast.Constant) for x in call.args):
                if call.args[0].value == "DJANGO_SETTINGS_MODULE":
                    return call.args[1].value
    raise ValueError("Provide --settings for this project")


# This is a guard against accidental egress, not an OS sandbox. Only run trusted projects.
def offline(event, args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyaddr",
                 "socket.sendto", "socket.sendmsg"):
        raise OSError("Network access outside this lab is disabled")


def setup(root, module, database):
    require(re.fullmatch(r"\w+(?:\.\w+)*", module), "Settings module")
    os.chdir(root)
    sys.path.insert(0, str(root))
    sys.dont_write_bytecode = True
    os.environ["DJANGO_SETTINGS_MODULE"] = module
    # Initialize the mimetype table before enabling network guards.
    import mimetypes
    mimetypes.init()
    sys.addaudithook(offline)
    import django
    from django.conf import settings
    require(len(settings.DATABASES) == 1 and settings.DATABASES["default"]["ENGINE"] == "django.db.backends.sqlite3",
            "Only one local SQLite database is supported")
    settings.DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": database}}
    settings.SECRET_KEY = secrets.token_urlsafe(48)
    settings.DEBUG = False
    settings.ALLOWED_HOSTS = ["127.0.0.1"]
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    settings.MEDIA_ROOT = str(root / "data" / "media")
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    django.setup()
    from django.db import connection
    require(str(connection.settings_dict["NAME"]) == database, "Database mismatch")


def url_inventory():
    from django.urls import get_resolver, URLResolver
    from django.contrib.auth.views import LoginView

    paths = set()
    logins = set()
    rest = []

    def walk(nodes, prefix="", depth=0):
        require(depth <= 18, "URL tree too deep")
        for node in nodes:
            piece = str(node.pattern).removeprefix("^").removesuffix("$").removesuffix(r"\Z")
            if piece.startswith("admin/") or "format" in piece:
                continue
            path = prefix + piece
            if isinstance(node, URLResolver):
                walk(node.url_patterns, path, depth + 1)
                continue
            path = re.sub(r"<(?:int|uuid):\w+>|\(\?P<\w+>\[\^/\.\]\+\)|\(\?P<\w+>\\d\+\)", "{id}", path)
            if not re.fullmatch(r"/[a-zA-Z0-9/_{}-]{1,170}", path) or "//" in path or path.count("{id}") > 1:
                continue
            callback = node.callback
            if hasattr(callback, "actions") and hasattr(callback, "cls"):
                rest.append((path, callback.cls, callback.actions))
                continue
            if issubclass(getattr(callback, "view_class", object), LoginView) or node.name == "login":
                logins.add(path)
            elif not PRIVATE.search(path):
                paths.add(path)

    walk(get_resolver().url_patterns, "/")
    require(len(logins) == 1, "A unique login route is required")
    return sorted(paths), next(iter(logins)), rest


def resource_schema(cls, model, user):
    from django.db import models
    fields = {}
    foreign = []
    serializer = cls.serializer_class()
    for f in model._meta.concrete_fields:
        if isinstance(f, models.ForeignKey) and f.remote_field.model == user:
            foreign.append(f.column)
        if f.is_relation or f.primary_key or PRIVATE.search(f.name) or not FIELD.fullmatch(f.name):
            continue
        exposed = serializer.fields.get(f.name)
        if exposed is None or exposed.source != f.name or exposed.write_only or not FIELD.fullmatch(f.column):
            continue
        kind = ("flag" if isinstance(f, models.BooleanField) else
                "url" if isinstance(f, models.URLField) else
                "text" if isinstance(f, (models.CharField, models.TextField)) else None)
        if kind:
            fields[f.name] = dict(column=f.column, kind=kind, writable=not exposed.read_only)
    if len(foreign) != 1 or not isinstance(model._meta.pk, models.IntegerField):
        return
    if "id" not in serializer.fields or model._meta.pk.name != "id" or not fields:
        return
    return dict(name=model.__name__, table=model._meta.db_table, pk=model._meta.pk.column, owner=foreign[0], fields=fields)


def discover():
    from django.contrib.auth import get_user_model
    from django.conf import settings
    import django
    import rest_framework

    user = get_user_model()
    require(user.USERNAME_FIELD == "username" and user._meta.pk.name == "id", "Standard username login required")
    pages, login, rest = url_inventory()
    resources = []
    for path, cls, actions in rest:
        if actions.get("get") != "list" or "{id}" in path:
            continue
        model = getattr(getattr(getattr(cls, "serializer_class", None), "Meta", None), "model", None)
        if model is None:
            continue
        schema = resource_schema(cls, model, user)
        if not schema:
            continue
        endpoints = []
        for url, view, verbs in rest:
            if view is cls and (url == path or url.startswith(path.rstrip("/") + "/")):
                endpoints.extend(dict(path=url, method=verb.upper(), operation=op)
                                 for verb, op in verbs.items() if verb in ("get", "patch", "post"))
        resources.append(dict(**schema, collection=path, endpoints=sorted(endpoints, key=pack)))
    require(resources, "No owner-scoped REST resources found")
    return dict(framework="django-rest-sqlite", versions=[django.get_version(), rest_framework.VERSION],
                login=login, userTable=user._meta.db_table, csrf=settings.CSRF_COOKIE_NAME,
                pages=pages, resources=sorted(resources, key=pack))


def prepare(args):
    src, dest = args.source.resolve(strict=True), args.dest.resolve()
    require(not dest.exists() and not dest.is_relative_to(src), "Use a fresh directory outside the source tree")
    module = args.settings or settings_module(src)
    manifest = files(src)
    dest.mkdir(parents=True)
    # Importing a project can create caches or a task queue. Keep those out
    # of the sealed application and never copy them to a test instance.
    app = dest.with_name(dest.name + "-discovery")
    copy_files(src, app, manifest)
    setup(app, module, ":memory:")
    spec = dict(protocol=PROTOCOL, settings=module, payloadHash=sha(pack(manifest).encode()), fileCount=len(manifest),
                **discover())
    require(files(app) == manifest, "Application changed during preparation")
    copy_files(src, dest / "application", manifest)
    raw = (pack(spec) + "\n").encode()
    (dest / CATALOG).write_bytes(raw)
    emit(fileCount=len(manifest), sha256=sha(raw), resources=[s["name"] for s in spec["resources"]], pages=len(spec["pages"]))


def serve():
    config = json.loads(sys.stdin.buffer.readline(16_384))
    base = Path(config["lab"]).resolve(strict=True)
    work = Path.cwd()
    runtime = work / "site"
    db = work / "test.sqlite3"
    raw = (base / CATALOG).read_bytes()
    require(sha(raw) == config["catalog"], "Catalog changed")
    catalog = json.loads(raw)
    require(catalog["protocol"] == PROTOCOL, "Version mismatch")
    source = base / "application"
    manifest = files(source)
    require(sha(pack(manifest).encode()) == catalog["payloadHash"], "Rebuild deployment catalog")
    restart = config.get("restart") is True
    if restart:
        require(files(runtime) == manifest and db.is_file() and not db.is_symlink(), "Invalid instance")
    else:
        require(not db.exists() and not db.is_symlink(), "Only new test databases")
        copy_files(source, runtime, manifest)
    setup(runtime, catalog["settings"], str(db))
    from django.contrib.auth import get_user_model
    from django.core.management import call_command
    from django.core.handlers.wsgi import WSGIHandler
    from django.contrib.staticfiles.handlers import StaticFilesHandler
    from django.core.servers.basehttp import ThreadedWSGIServer, WSGIRequestHandler
    from django.db import connections

    require(all(catalog[k] == v for k, v in discover().items()), "Live schema differs from preview")
    users = config["users"]
    require(2 <= len(users) <= 4 and all(re.fullmatch(r"jslab[1-4]", x) for x in users), "Test accounts")
    if not restart:
        call_command("migrate", interactive=False, verbosity=0)
        for name, value in users.items():
            require(re.fullmatch(r"[0-9a-f]{48}", value), "Temporary password")
            get_user_model().objects.create_user(username=name, password=value)
    identities = dict(get_user_model().objects.filter(username__in=users, is_active=True,
                      is_superuser=False, is_staff=False).values_list("username", "pk"))
    require(len(identities) == len(users), "Account provisioning")
    connections.close_all()
    lock = threading.Lock()

    class Observed(WSGIHandler):
        def get_response(self, request):
            # After the original response. Never rewrite headers, bodies or authentication.
            response = super().get_response(request)
            trace = request.headers.get("X-Jianshi-Observation", "")
            user = getattr(request, "user", None)
            if re.fullmatch("[a-f0-9]{32}", trace):
                key = user.pk if user and user.is_authenticated else None
                with lock:
                    emit(event="request", trace=trace, user=key, status=response.status_code)
            return response

    class Quiet(WSGIRequestHandler):
        def log_message(self, *args):
            pass

    server = ThreadedWSGIServer(("127.0.0.1", 0), Quiet)
    server.set_app(StaticFilesHandler(Observed()))

    def stop_on_eof():
        sys.stdin.buffer.readline(100)
        server.shutdown()

    threading.Thread(target=stop_on_eof, daemon=True).start()
    emit(event="ready", users=identities, port=server.server_port)
    try:
        server.serve_forever(poll_interval=0.1)
    finally:
        server.server_close()
        connections.close_all()
    require(files(runtime) == manifest and files(source) == manifest, "Runtime source changed")
    emit(event="closed")


if __name__ == "__main__":
    sys.stdout = sys.stderr
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare_cmd = commands.add_parser("prepare")
    prepare_cmd.add_argument("source", type=Path)
    prepare_cmd.add_argument("dest", type=Path)
    prepare_cmd.add_argument("--settings")
    commands.add_parser("serve")
    opts = parser.parse_args()
    if opts.command == "prepare":
        prepare(opts)
    else:
        serve()
