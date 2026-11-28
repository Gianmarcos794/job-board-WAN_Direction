"""Website tests: sign-up roles, the DCIT eligibility list, the read endpoints
the screens use, and the HTML pages. Each test makes its own users, so it does
not depend on what other test modules left in the database."""

import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.seed import seed


@pytest.fixture(scope="module", autouse=True)
def _seeded():
    seed(reset=True)
    yield


def uniq(prefix: str) -> str:
    return f"{prefix}{uuid.uuid4().hex[:8]}"


def signed_in(username: str, password: str) -> TestClient:
    c = TestClient(app)
    r = c.post("/login", data={"username": username, "password": password}, follow_redirects=False)
    assert r.status_code == 303 and "access_token" in r.cookies, r.text
    return c


def register(role: str = "graduate", resume: str = "") -> tuple[str, int]:
    name = uniq("u")
    r = TestClient(app).post(
        "/register",
        data={"username": name, "email": f"{name}@example.com", "password": "secret1",
              "role": role, "resume_text": resume},
        follow_redirects=False,
    )
    assert r.status_code == 303 and r.headers["location"].endswith("/login")
    me = signed_in(name, "secret1").get("/api/me").json()
    return name, me["user"]["id"]


def admin_id() -> int:
    return signed_in("admin", "admin-dev").get("/api/me").json()["user"]["id"]


def seeded_id(username: str, password: str) -> int:
    return signed_in(username, password).get("/api/me").json()["user"]["id"]


def open_listing_id() -> int:
    jobs = TestClient(app).get("/api/jobs").json()["jobs"]
    return next(j["id"] for j in jobs if j["title"] == "Junior Software Engineer")


api = TestClient(app)


# ------------------------------------------------------------ sign-up + /me
def test_signup_creates_the_chosen_role():
    gname, gid = register("graduate", "My resume")
    ename, eid = register("employer")
    g = signed_in(gname, "secret1").get("/api/me").json()
    e = signed_in(ename, "secret1").get("/api/me").json()
    assert g["user"]["role"] == "graduate" and g["user"]["resume_text"] == "My resume"
    assert e["user"]["role"] == "employer" and e["user"]["resume_text"] is None
    assert "password" not in g["user"]
    assert g["eligible"] is False  # not on the DCIT list until an admin adds them


def test_signup_rejects_unknown_role_and_short_password():
    c = TestClient(app)
    name = uniq("bad")
    r = c.post("/register", data={"username": name, "email": f"{name}@x.com",
                                  "password": "secret1", "role": "admin"}, follow_redirects=False)
    assert r.headers["location"].endswith("/register")  # refused, no admin sign-up
    r = c.post("/register", data={"username": name, "email": f"{name}@x.com",
                                  "password": "123", "role": "graduate"}, follow_redirects=False)
    assert r.headers["location"].endswith("/register")
    assert c.post("/login", data={"username": name, "password": "secret1"},
                  follow_redirects=False).headers["location"].endswith("/login")


def test_me_needs_a_login_cookie():
    r = TestClient(app).get("/api/me")
    assert r.status_code == 401 and "detail" in r.json()


# ------------------------------------------------ DCIT eligibility list (FR9)
def test_new_graduate_cannot_apply_until_admin_adds_them_to_the_list():
    name, gid = register("graduate", "Resume text")
    listing = open_listing_id()
    apply = lambda: api.post("/api/graduates/applications", json={
        "actor_id": gid, "listing_id": listing, "cover_letter": "Hello"})
    assert api.post("/api/graduates/subscribe", json={"actor_id": gid}).status_code == 403
    assert apply().status_code == 403

    aid = admin_id()
    r = api.post(f"/api/admin/graduates/{gid}/eligibility", json={"actor_id": aid, "eligible": True})
    assert r.status_code == 200 and r.json()["graduate"]["eligible"] is True
    assert signed_in(name, "secret1").get("/api/me").json()["eligible"] is True
    assert api.post("/api/graduates/subscribe", json={"actor_id": gid}).status_code == 200
    assert api.get("/api/graduates/subscription", params={"actor_id": gid}).json()["subscribed"] is True
    assert apply().status_code == 200

    # removing them blocks them again and drops their alert subscription
    r = api.post(f"/api/admin/graduates/{gid}/eligibility", json={"actor_id": aid, "eligible": False})
    assert r.json()["graduate"] == {**r.json()["graduate"], "eligible": False, "subscribed": False}
    assert api.get("/api/graduates/subscription", params={"actor_id": gid}).json() == {
        "ok": True, "subscribed": False, "eligible": False}


def test_eligibility_list_is_admin_only_and_graduate_only():
    _, gid = register("graduate")
    _, eid = register("employer")
    for who in (gid, eid):
        assert api.get("/api/admin/graduates", params={"actor_id": who}).status_code == 403
        assert api.post(f"/api/admin/graduates/{gid}/eligibility",
                        json={"actor_id": who, "eligible": True}).status_code == 403
    aid = admin_id()
    assert api.post("/api/admin/graduates/99999/eligibility",
                    json={"actor_id": aid, "eligible": True}).status_code == 404
    assert api.post(f"/api/admin/graduates/{eid}/eligibility",
                    json={"actor_id": aid, "eligible": True}).status_code == 404  # employers are not graduates
    rows = api.get("/api/admin/graduates", params={"actor_id": aid}).json()["graduates"]
    assert any(r["id"] == gid and r["eligible"] is False for r in rows)
    assert all("password" not in r for r in rows)


# ----------------------------------------------- applicant lifecycle for the UI
def test_application_views_carry_what_the_screens_need():
    gid = seeded_id("grad.dcit", "grad-dev")
    emp = seeded_id("employer", "employer-dev")
    listing = open_listing_id()
    # grad.dcit may already have an application from another module; use a fresh eligible graduate
    name, nid = register("graduate", "Fresh resume")
    api.post(f"/api/admin/graduates/{nid}/eligibility", json={"actor_id": admin_id(), "eligible": True})
    app_id = api.post("/api/graduates/applications", json={
        "actor_id": nid, "listing_id": listing, "cover_letter": "Hi"}).json()["application_id"]

    mine = api.get("/api/graduates/applications", params={"actor_id": nid}).json()["applications"]
    assert mine[0]["listing_title"] == "Junior Software Engineer" and mine[0]["company"] == "Acme Soft"

    def row():
        data = api.get(f"/api/listings/{listing}/applicants", params={"actor_id": emp}).json()
        return next(a for a in data["applicants"] if a["id"] == app_id), data

    r, data = row()
    assert data["listing"]["title"] == "Junior Software Engineer"
    assert r["applicant_name"] == name and r["applicant_email"] == f"{name}@example.com"
    assert r["allowed_actions"] == ["review"]  # straight from the State object

    api.post(f"/api/applications/{app_id}/transition", json={"actor_id": emp, "action": "review"})
    assert row()[0]["allowed_actions"] == ["shortlist", "reject"]
    api.post(f"/api/applications/{app_id}/transition", json={"actor_id": emp, "action": "shortlist"})
    assert row()[0]["allowed_actions"] == ["accept", "reject"]
    api.post(f"/api/applications/{app_id}/transition", json={"actor_id": emp, "action": "accept"})
    assert row()[0]["allowed_actions"] == []  # hired is final

    hist = api.get(f"/api/applications/{app_id}/history", params={"actor_id": emp}).json()["history"]
    assert [h["new_status"] for h in hist] == ["reviewed", "shortlisted", "hired"]
    assert all(h["changed_by_name"] == "employer" for h in hist)


def test_blank_cover_letter_or_resume_is_refused():
    """FR8: both fields are required."""
    _, gid = register("graduate")  # no resume on file
    api.post(f"/api/admin/graduates/{gid}/eligibility", json={"actor_id": admin_id(), "eligible": True})
    listing = open_listing_id()
    post = lambda **kw: api.post("/api/graduates/applications", json={
        "actor_id": gid, "listing_id": listing, **kw})
    assert post(cover_letter="   ", resume_text="CV").status_code == 400
    assert post(cover_letter="Hi").status_code == 400  # no resume anywhere
    assert post(cover_letter="Hi", resume_text="   ").status_code == 400
    assert post(cover_letter="Hi", resume_text="CV").status_code == 200


# ----------------------------------------------------- listing read endpoints
def test_employer_listings_are_private_and_show_every_status():
    emp = seeded_id("employer", "employer-dev")
    emp2 = seeded_id("employer2", "employer-dev")
    mine = api.get("/api/employer/listings", params={"actor_id": emp}).json()["listings"]
    titles = {l["title"]: l for l in mine}
    assert titles["Junior Software Engineer"]["status"] == "published"
    assert titles["QA Intern"]["status"] == "pending"  # not visible to graduates, visible to its owner
    assert all(l["employer_id"] == emp for l in mine)
    assert all("applicant_count" in l and "deadline_passed" in l for l in mine)
    others = api.get("/api/employer/listings", params={"actor_id": emp2}).json()["listings"]
    assert all(l["employer_id"] == emp2 for l in others)
    _, gid = register("graduate")
    assert api.get("/api/employer/listings", params={"actor_id": gid}).status_code == 403
    assert api.get("/api/employer/listings", params={"actor_id": admin_id()}).status_code == 403


def test_expired_listing_is_flagged_closed_for_its_owner():
    emp2 = seeded_id("employer2", "employer-dev")
    mine = api.get("/api/employer/listings", params={"actor_id": emp2}).json()["listings"]
    expired = next(l for l in mine if l["title"] == "Expired Analyst Role")
    assert expired["status"] == "published" and expired["deadline_passed"] is True and expired["open"] is False


def test_admin_listings_filter_and_access():
    aid = admin_id()
    everything = api.get("/api/admin/listings", params={"actor_id": aid}).json()["listings"]
    assert {"published", "pending"} <= {l["status"] for l in everything}
    assert all(l["employer_name"] for l in everything)
    pending = api.get("/api/admin/listings", params={"actor_id": aid, "status": "pending"}).json()["listings"]
    assert pending and all(l["status"] == "pending" for l in pending)
    assert api.get("/api/admin/listings", params={"actor_id": aid, "status": "bogus"}).status_code == 400
    assert api.get("/api/admin/listings", params={"actor_id": seeded_id("employer", "employer-dev")}).status_code == 403


def test_subscription_status_is_for_graduates():
    assert api.get("/api/graduates/subscription",
                   params={"actor_id": seeded_id("employer", "employer-dev")}).status_code == 403


# ------------------------------------------------------------------- pages
def test_pages_render_and_are_protected():
    anon = TestClient(app)
    assert anon.get("/app").status_code == 401
    assert 'id="hb-root"' not in anon.get("/login").text
    login_page = anon.get("/login").text
    assert "demo-chip" in login_page and "grad.dcit" in login_page
    register_page = anon.get("/register").text
    assert 'name="role"' in register_page and 'value="employer"' in register_page
    assert "Open roles right now" in anon.get("/").text

    grad = signed_in("grad.dcit", "grad-dev")
    page = grad.get("/app")
    assert page.status_code == 200 and 'id="hb-root"' in page.text and 'data-role="graduate"' in page.text
    assert "/static/js/app.js?v=" in page.text
    assert grad.get("/static/js/app.js").status_code == 200

    emp = signed_in("employer", "employer-dev")
    assert 'data-role="employer"' in emp.get("/app").text

    admin = signed_in("admin", "admin-dev")
    redirect = admin.get("/app", follow_redirects=False)
    assert redirect.status_code == 303 and redirect.headers["location"].endswith("/admin")
    assert 'data-role="admin"' in admin.get("/admin").text
    assert grad.get("/admin", follow_redirects=False).status_code == 401
