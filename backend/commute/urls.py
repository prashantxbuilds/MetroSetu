"""URL routing for commute API."""

from django.urls import re_path
from . import views

urlpatterns = [
    re_path(r"^stations/?$", views.stations_view, name="stations"),
    re_path(r"^recommend/?$", views.recommend_view, name="recommend"),
    re_path(r"^resolve-place/?$", views.resolve_place_view, name="resolve_place"),
    re_path(r"^assistant/?$", views.assistant_view, name="assistant"),
]
