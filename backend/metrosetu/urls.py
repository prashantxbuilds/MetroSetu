"""URL configuration for metrosetu project."""

from django.urls import include, path

urlpatterns = [
    path("api/", include("commute.urls")),
]
