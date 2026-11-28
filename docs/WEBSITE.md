# The HireBoard website

Sign in at `/login` (or register at `/register`). Everyone lands in one
role-aware workspace: `/app` for graduates and employers, `/admin` for admins.
It is plain HTML + JavaScript served by FastAPI (`app/templates/workspace.html`,
`app/static/js/app.js`), so there is no build step. It calls the same JSON API
that `/docs` documents.

## Demo accounts (username / password)

| Role | Username | Password | Notes |
| --- | --- | --- | --- |
| Graduate (DCIT) | `grad.dcit` | `grad-dev` | On the eligibility list and subscribed to alerts |
| Graduate (not eligible) | `grad.other` | `grad-dev` | Can browse, cannot apply or subscribe |
| Employer | `employer` | `employer-dev` | Owns the seeded listings |
| Employer 2 | `employer2` | `employer-dev` | Used to show ownership checks |
| Admin | `admin` | `admin-dev` | |

New sign-ups choose **Graduate** or **Employer**. A new graduate can browse, but
an admin must add them to the DCIT list (Admin → Eligibility list) before they
can apply or subscribe.

## Screens and the requirements they cover

| Screen | Who | Requirements |
| --- | --- | --- |
| Jobs (search, apply, alerts) | Graduate | FR8, FR9, FR10, FR13, FR14, FR18 |
| My applications (progress stepper, employer feedback) | Graduate | FR2, FR5, FR21 |
| Notifications | Graduate, Employer | FR7, FR12 (listing feedback) |
| Settings (email per kind of update, alerts) | Graduate | FR22, FR7 |
| My listings (new, edit and resubmit, mark filled) | Employer | FR11, FR12, FR13, FR16 |
| Applicants (review, shortlist, hire, reject, history) | Employer | **FR1 to FR6**, FR19, NFR8 |
| Applicants (read only) + history | Admin | FR6, FR20, NFR5 |
| Listings (publish, reject, unpublish, extend, export) | Admin | FR11, FR12, FR15, FR18, FR20 |
| Eligibility list | Admin | FR9 |

## Where the State pattern shows

On **Applicants**, each button row comes from the server: the API returns
`allowed_actions` for every application, produced by that application's State
object (`ApplicationState.allowed_actions()`). From *Submitted* only **Mark
reviewed** is live; from *Shortlisted* only **Hire** and **Reject**; from
*Hired* or *Rejected* nothing is, and there is no reopen button.

Turn on **Allow illegal moves, to see the server refuse them** and click a
greyed-out button. The server answers 409 with a message naming the current
status and the allowed actions, and nothing changes.

## Presentation script (about 3 minutes)

1. Sign in as `grad.other`: the "not on the eligibility list" banner and the disabled Apply button (FR9).
2. Sign in as `admin`, open **Eligibility list**, and add a new graduate you registered (FR9).
3. As that graduate: **Apply** with a cover letter and resume (FR8).
4. As `employer`: open **Applicants**. Show only *Mark reviewed* is live (FR1).
5. Switch on the illegal-moves toggle and click **Hire**: the server refuses with 409 (FR1, NFR8).
6. Review, shortlist, then **Reject** with a reason. Open **History** (FR5, FR6).
7. As the graduate: the stepper shows *Rejected*, the employer's feedback appears, and Notifications has one entry per change (FR5, FR7).
8. As `employer2`, open `#/listings/1` in the address bar: refused, because they do not own it (FR3, FR19).
9. As `admin`: **Export CSV** of the applicants, then **Unpublish**. The graduate keeps their application's status (FR17).

## Known limits

- **Demo auth.** The page signs in with a cookie, but the JSON API still trusts the
  `actor_id` it is given (the starter's design). Someone calling the API directly
  could pass another user's id. Real token checks on every API call would close this.
- Email is only logged by the server (`LoggingEmailSender`); plug a real sender into
  `app/services/email.py` to deliver it.
- Closing at the deadline is worked out from the date when listings are read, not by a timer.
