"""URL configuration for metrosetu project."""

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.urls import include, path, re_path


def spa_index_view(request):
    index_path = settings.FRONTEND_DIST_DIR / "index.html"
    if index_path.exists():
        return HttpResponse(index_path.read_text(encoding="utf-8"), content_type="text/html; charset=utf-8")
    return JsonResponse(
        {
            "service": "MetroSetu API",
            "endpoints": ["/api/stations", "/api/recommend", "/api/resolve-place", "/api/assistant"],
        }
    )


urlpatterns = [
    path("api/", include("commute.urls")),
    re_path(r"^(?!api/).*$", spa_index_view, name="spa_index"),
]
