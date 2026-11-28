# COMP 3613 Job Board (Phase 2 starter)

Flawed baseline **0.2.0** built on [uwidcit/faststart](https://github.com/uwidcit/faststart) (`96ccfce`).

FastStart provides the SSR shell, JWT cookie auth, SQLModel, `manage.py`, and Render/Docker wiring. The job-board scenario adds domain models/services and a JSON API under `/api` (see `/docs`).

## Quick start

```text
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # Windows: Copy-Item .env.example .env
python manage.py init
python manage.py run
```

Open http://127.0.0.1:5000 — SSR auth shell; scenario JSON under `/api` and OpenAPI at `/docs`.

## Seeded API accounts

| Email | Password | Role |
| --- | --- | --- |
| `admin@example.com` | `admin-dev` | admin |
| `grad.dcit@example.com` | `grad-dev` | graduate (DCIT) |
| `grad.other@example.com` | `grad-dev` | graduate (OTHER) |
| `employer@example.com` | `employer-dev` | employer |
| `employer2@example.com` | `employer-dev` | employer |

JSON login: `POST /api/auth/login` with `{"email","password"}`.

## Student brief

See [`ASSIGNMENT.md`](ASSIGNMENT.md) and [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md).

## The website

Sign in at `/login`, or register at `/register` as a graduate or an employer. Graduates, employers and admins each get their own screens in one workspace (`/app`, `/admin`). See [`docs/WEBSITE.md`](docs/WEBSITE.md) for demo accounts, which screen covers which requirement, and a presentation script.

## Tests

```bash
python -m pytest tests -q
```
