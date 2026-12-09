from django.contrib import admin
from django.db import connection
from django.http import HttpResponse, JsonResponse
from django.urls import path


def home(_request):
    return HttpResponse(
        "<!doctype html><title>Django on ITC-HOST</title>"
        "<body style='font:16px system-ui;margin:12vh auto;max-width:560px;padding:0 20px'>"
        f"<h1>Django is running</h1><p>Database: <b>{connection.vendor}</b>.</p>"
        "<p>Edit <code>config/urls.py</code> in your copy of this starter and deploy again.</p></body>"
    )


def health(_request):
    return JsonResponse({"ok": True})


urlpatterns = [path("", home), path("health", health), path("admin/", admin.site.urls)]
