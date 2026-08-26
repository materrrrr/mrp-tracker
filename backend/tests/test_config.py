from __future__ import annotations

import pytest

from app.config import normalise_database_url


@pytest.mark.parametrize(
    "given, expected",
    [
        # What Neon, Render, Railway and Heroku hand out.
        (
            "postgresql://user:pw@ep-cool-name-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
            "postgresql+psycopg://user:pw@ep-cool-name-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
        ),
        (
            "postgres://user:pw@dpg-abc123.oregon-postgres.render.com/mrp",
            "postgresql+psycopg://user:pw@dpg-abc123.oregon-postgres.render.com/mrp",
        ),
    ],
)
def test_provider_urls_get_the_driver_added(given, expected):
    assert normalise_database_url(given) == expected


def test_a_url_that_already_names_a_driver_is_untouched():
    url = "postgresql+psycopg://user:pw@host/mrp"
    assert normalise_database_url(url) == url


def test_another_driver_is_not_hijacked():
    # Someone deliberately choosing psycopg2 should get psycopg2.
    url = "postgresql+psycopg2://user:pw@host/mrp"
    assert normalise_database_url(url) == url


def test_sqlite_is_untouched():
    assert normalise_database_url("sqlite:///./mrp.db") == "sqlite:///./mrp.db"
    assert normalise_database_url("sqlite:////data/mrp.db") == "sqlite:////data/mrp.db"


def test_the_query_string_survives():
    # Neon requires sslmode=require; losing it turns into a confusing TLS error.
    out = normalise_database_url("postgresql://u:p@host/db?sslmode=require&application_name=mrp")
    assert out.endswith("?sslmode=require&application_name=mrp")


def test_a_password_containing_the_scheme_is_not_mangled():
    url = "postgres://user:postgres%3A%2F%2Fweird@host/db"
    assert normalise_database_url(url) == (
        "postgresql+psycopg://user:postgres%3A%2F%2Fweird@host/db"
    )
