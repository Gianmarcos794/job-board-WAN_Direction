"""The DCIT eligibility list kept by the admin team (FR9).

A graduate is eligible when their programme is DCIT, so "adding to the list"
sets the programme and "removing" clears it. Removing also drops their alert
subscription, because only eligible graduates may subscribe.
"""

from __future__ import annotations

from typing import Any

from sqlmodel import Session, select

from app.database import engine
from app.models.subscription import Subscription
from app.models.user import User
from app.services.board_auth import get_user, public_user
from app.services.listings import ELIGIBLE_PROGRAMMES, is_eligible

ELIGIBLE_PROGRAMME = "DCIT"
assert ELIGIBLE_PROGRAMME in ELIGIBLE_PROGRAMMES


def _fail(status_code: int, error: str) -> dict[str, Any]:
    return {"ok": False, "status_code": status_code, "error": error}


def _admin_only(admin_id: int) -> dict[str, Any] | None:
    user = get_user(admin_id)
    if not user or user["role"] != "admin":
        return _fail(403, "admin only")
    return None


def _graduate_row(user: User, subscribed: bool) -> dict[str, Any]:
    data = public_user(user)
    return {
        "id": data["id"],
        "username": data["username"],
        "email": data["email"],
        "programme": data["programme"],
        "eligible": is_eligible(data),
        "subscribed": subscribed,
    }


def list_graduates(admin_id: int) -> dict[str, Any]:
    failure = _admin_only(admin_id)
    if failure:
        return failure
    with Session(engine) as session:
        grads = session.exec(
            select(User).where(User.role == "graduate").order_by(User.id)
        ).all()
        subscribed = {s.graduate_id for s in session.exec(select(Subscription)).all()}
        return {
            "ok": True,
            "graduates": [_graduate_row(g, g.id in subscribed) for g in grads],
        }


def set_eligibility(admin_id: int, graduate_id: int, eligible: bool) -> dict[str, Any]:
    failure = _admin_only(admin_id)
    if failure:
        return failure
    with Session(engine) as session:
        grad = session.get(User, graduate_id)
        if grad is None or grad.role != "graduate":
            return _fail(404, "graduate not found")
        grad.programme = ELIGIBLE_PROGRAMME if eligible else None
        session.add(grad)
        if not eligible:
            sub = session.exec(
                select(Subscription).where(Subscription.graduate_id == graduate_id)
            ).one_or_none()
            if sub is not None:
                session.delete(sub)
        session.commit()
        session.refresh(grad)
        subscribed = (
            session.exec(
                select(Subscription).where(Subscription.graduate_id == graduate_id)
            ).one_or_none()
            is not None
        )
        return {"ok": True, "graduate": _graduate_row(grad, subscribed)}
