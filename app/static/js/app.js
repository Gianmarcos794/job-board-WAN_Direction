/* HireBoard workspace: one role-aware page for graduates, employers and admins.
 *
 * It talks to the JSON API under /api. Identity comes from the login cookie
 * (GET /api/me); every other call passes the signed-in user's id as actor_id,
 * exactly as the API expects. All text that came from users is escaped before
 * it reaches the page.
 *
 * The lifecycle buttons are driven by the server: each applicant row carries
 * `allowed_actions`, which the State object for its status produced. The page
 * never decides for itself what a legal move is.
 */
(() => {
  "use strict";

  const root = document.getElementById("hb-root");
  if (!root) return;

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */
  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));

  /** Only http(s) links are ever put in an href (blocks javascript: URLs). */
  const safeUrl = (url) => (/^https?:\/\//i.test(String(url || "")) ? String(url) : "#");

  const todayIso = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local

  const fmtDate = (iso) => {
    if (!iso) return "";
    const d = new Date(`${iso}T00:00:00`);
    return Number.isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  };

  /** Timestamps from the API are UTC but may arrive without a zone marker. */
  const fmtDateTime = (iso) => {
    if (!iso) return "";
    const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
  };

  const daysLeft = (iso) => Math.ceil((new Date(`${iso}T23:59:59`) - new Date()) / 86400000);

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  /* ------------------------------------------------------------------ */
  /* Vocabulary                                                          */
  /* ------------------------------------------------------------------ */
  const APP_STATUS = {
    submitted: "Submitted",
    reviewed: "Reviewed",
    shortlisted: "Shortlisted",
    hired: "Hired",
    rejected: "Rejected",
  };
  const APP_STEPS = ["submitted", "reviewed", "shortlisted", "hired"];
  const APP_BLURB = {
    submitted: "Waiting for the employer to review your application.",
    reviewed: "The employer has reviewed your application.",
    shortlisted: "You have been shortlisted. The employer will be in touch.",
    hired: "Congratulations, you have been hired.",
    rejected: "The employer decided not to move forward with this application.",
  };
  const LISTING_STATUS = {
    pending: "Pending review",
    published: "Published",
    rejected: "Needs changes",
    unpublished: "Unpublished",
    filled: "Filled",
  };
  const ACTIONS = [
    // [action sent to the API, button label, past tense for messages]
    ["review", "Mark reviewed", "reviewed"],
    ["shortlist", "Shortlist", "shortlisted"],
    ["accept", "Hire", "hired"],
    ["reject", "Reject", "rejected"],
  ];
  const NOTE_KIND = {
    application_status: ["Application update", "st-reviewed"],
    new_listing: ["New job", "st-hired"],
    listing_rejected: ["Listing needs changes", "st-rejected"],
  };

  const appBadge = (status) =>
    `<span class="hb-badge st-${esc(status)}">${esc(APP_STATUS[status] || status)}</span>`;

  const listingBadge = (l) => {
    if (l.status === "published" && l.deadline_passed) {
      return '<span class="hb-badge ls-closed">Closed (deadline passed)</span>';
    }
    return `<span class="hb-badge ls-${esc(l.status)}">${esc(LISTING_STATUS[l.status] || l.status)}</span>`;
  };

  /** Submitted -> Reviewed -> Shortlisted -> Hired, with Rejected as a red end. */
  const stepper = (status) => {
    const at = APP_STEPS.indexOf(status);
    const rejected = status === "rejected";
    const steps = APP_STEPS.map((s, i) => {
      const cls = rejected ? "" : i < at ? "is-done" : i === at ? "is-current" : "";
      return `<li class="${cls}"><span class="hb-dot"></span><span>${esc(APP_STATUS[s])}</span></li>`;
    }).join("");
    const end = rejected ? '<li class="is-rejected"><span class="hb-dot"></span><span>Rejected</span></li>' : "";
    return `<ol class="hb-stepper${rejected ? " is-rejected" : ""}" aria-label="Application progress">${steps}${end}</ol>`;
  };

  /* ------------------------------------------------------------------ */
  /* API                                                                 */
  /* ------------------------------------------------------------------ */
  class ApiError extends Error {
    constructor(status, message, data) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }

  const messageFrom = (data, status) => {
    const d = data && data.detail;
    if (typeof d === "string") return d;
    if (d && typeof d === "object" && !Array.isArray(d)) return d.error || JSON.stringify(d);
    if (Array.isArray(d)) return d.map((x) => x.msg || JSON.stringify(x)).join("; ");
    return `Request failed (${status})`;
  };

  const state = {
    me: null,
    renderId: 0,
    demoIllegal: false, // lets an employer try illegal moves to see the 409
  };

  async function request(method, path, { params = {}, body } = {}) {
    const url = new URL(`/api${path}`, window.location.origin);
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
    });
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (res.status === 401) {
      window.location.assign("/login"); // session expired
      throw new ApiError(401, "Please sign in again.", data);
    }
    if (!res.ok) throw new ApiError(res.status, messageFrom(data, res.status), data);
    return data;
  }

  const api = {
    me: () => request("GET", "/me"),
    get: (path, params = {}) => request("GET", path, { params: { ...params, actor_id: state.me.id } }),
    post: (path, body = {}) => request("POST", path, { body: { ...body, actor_id: state.me.id } }),
    put: (path, body = {}) => request("PUT", path, { body: { ...body, actor_id: state.me.id } }),
  };

  async function refreshMe() {
    const data = await api.me();
    state.me = { ...data.user, eligible: data.eligible };
    return state.me;
  }

  /* ------------------------------------------------------------------ */
  /* Toast + modal                                                       */
  /* ------------------------------------------------------------------ */
  function toast(title, message, kind = "success") {
    const node = document.getElementById("appToast");
    if (!node || !window.bootstrap) { console.log(title, message); return; }
    node.className = `toast text-bg-${kind === "error" ? "danger" : kind}`;
    document.getElementById("toastTitle").textContent = title;
    document.getElementById("toastContent").textContent = message;
    window.bootstrap.Toast.getOrCreateInstance(node, { delay: kind === "error" ? 7000 : 4500 }).show();
  }

  const showError = (err, title = "That did not work") =>
    toast(title, err && err.message ? err.message : String(err), "error");

  function openModal({ title, body, submitLabel = "Save", onSubmit, onOpen, size = "", danger = false, hideCancel = false }) {
    const node = document.createElement("div");
    node.className = "modal fade";
    node.tabIndex = -1;
    node.setAttribute("aria-hidden", "true");
    node.innerHTML = `
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable ${size}">
        <form class="modal-content">
          <div class="modal-header">
            <h2 class="modal-title fs-5">${esc(title)}</h2>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            ${body}
            <div class="alert alert-danger mt-3 mb-0 d-none" role="alert" data-error></div>
          </div>
          <div class="modal-footer">
            ${hideCancel ? "" : '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>'}
            ${onSubmit ? `<button type="submit" class="btn ${danger ? "btn-danger" : "btn-hb"}">${esc(submitLabel)}</button>` : ""}
          </div>
        </form>
      </div>`;
    document.body.appendChild(node);
    const modal = new window.bootstrap.Modal(node);
    const form = node.querySelector("form");
    const errBox = node.querySelector("[data-error]");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!onSubmit) return;
      errBox.classList.add("d-none");
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        await onSubmit(new FormData(form), form);
        modal.hide();
      } catch (err) {
        errBox.textContent = err.message || String(err);
        errBox.classList.remove("d-none");
      } finally {
        submit.disabled = false;
      }
    });
    node.addEventListener("shown.bs.modal", () => {
      const first = node.querySelector("[autofocus], textarea, input:not([type=hidden]), select");
      if (first) first.focus();
    });
    node.addEventListener("hidden.bs.modal", () => node.remove());
    if (onOpen) onOpen(form);
    modal.show();
    return modal;
  }

  const confirmModal = ({ title, message, confirmLabel = "Confirm", danger = false, onConfirm }) =>
    openModal({
      title,
      body: `<p class="mb-0">${message}</p>`,
      submitLabel: confirmLabel,
      danger,
      onSubmit: onConfirm,
    });

  /* ------------------------------------------------------------------ */
  /* Shell: header + tabs                                                */
  /* ------------------------------------------------------------------ */
  const TABS = {
    graduate: [["jobs", "Jobs"], ["applications", "My applications"], ["notifications", "Notifications"], ["settings", "Settings"]],
    employer: [["listings", "My listings"], ["notifications", "Notifications"]],
    admin: [["listings", "Listings"], ["eligibility", "Eligibility list"]],
  };
  const SUBTITLE = {
    graduate: "Browse open roles, apply, and follow every decision.",
    employer: "Post roles, review applicants and move them through the process.",
    admin: "Review listings, manage the DCIT eligibility list and export applicants.",
  };

  const parseHash = () => {
    const [tab = "", arg = ""] = window.location.hash.replace(/^#\/?/, "").split("/");
    return [tab, arg];
  };

  function drawShell(tab, tabs) {
    const nav = tabs
      .map(([key, label]) => {
        const active = key === tab ? " is-active" : "";
        return `<a class="hb-tab${active}" href="#/${key}" ${active ? 'aria-current="page"' : ""}>${esc(label)}</a>`;
      })
      .join("");
    root.innerHTML = `
      <header class="hb-head">
        <div>
          <h1>Hi, ${esc(state.me.username)}</h1>
          <p class="hb-sub">${esc(SUBTITLE[state.me.role] || "")}</p>
        </div>
      </header>
      <nav class="hb-tabs" aria-label="Sections">${nav}</nav>
      <section id="hb-view" class="hb-view" aria-live="polite"><p class="hb-loading">Loading…</p></section>`;
    return document.getElementById("hb-view");
  }

  const emptyState = (title, text) =>
    `<div class="hb-empty"><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;

  const viewError = (err) =>
    `<div class="alert alert-danger" role="alert">${esc(err.message || err)} <button class="btn btn-sm btn-outline-dark ms-2" data-act="reload">Try again</button></div>`;

  /* ------------------------------------------------------------------ */
  /* Shared: notifications                                               */
  /* ------------------------------------------------------------------ */
  async function notificationsView(view) {
    const { notifications } = await api.get("/notifications");
    const items = [...notifications].sort((a, b) => b.id - a.id);
    if (!items.length) {
      view.innerHTML = emptyState("No notifications yet", "Updates about applications and new roles will show up here.");
      return;
    }
    view.innerHTML = `<ul class="hb-list">${items
      .map((n) => {
        const [label, cls] = NOTE_KIND[n.kind] || ["Notice", "st-submitted"];
        return `<li class="hb-card hb-note"><span class="hb-badge ${cls}">${esc(label)}</span><p>${esc(n.message)}</p></li>`;
      })
      .join("")}</ul>`;
  }

  /* ------------------------------------------------------------------ */
  /* Graduate                                                            */
  /* ------------------------------------------------------------------ */
  const grad = { jobs: [], apps: [], subscribed: false, query: "" };

  function eligibilityBanner() {
    if (state.me.eligible) return "";
    return `<div class="alert alert-warning hb-banner" role="status">
      <strong>You are not on the DCIT eligibility list yet.</strong>
      You can browse roles, but applying and job alerts unlock once an admin adds you.
    </div>`;
  }

  function drawJobs() {
    const list = document.getElementById("hb-joblist");
    if (!list) return;
    const q = grad.query.trim().toLowerCase();
    const appliedBy = new Map(grad.apps.map((a) => [a.listing_id, a]));
    const jobs = grad.jobs
      .filter((j) => !q || `${j.title} ${j.company} ${j.description}`.toLowerCase().includes(q))
      .sort((a, b) => a.deadline.localeCompare(b.deadline));
    if (!jobs.length) {
      list.innerHTML = emptyState(q ? "No roles match your search" : "No open roles right now", q ? "Try a different word." : "Check back soon, or turn on alerts.");
      return;
    }
    list.innerHTML = jobs
      .map((j) => {
        const left = daysLeft(j.deadline);
        const closing = left <= 7 ? `<span class="hb-badge ls-pending">${left <= 0 ? "Closes today" : `Closes in ${plural(left, "day")}`}</span>` : "";
        const applied = appliedBy.get(j.id);
        let action;
        if (applied) {
          action = `<span class="hb-applied">Applied</span> ${appBadge(applied.status)} <a class="hb-link" href="#/applications">Track it</a>`;
        } else if (j.apply_mode === "external") {
          action = `<a class="btn btn-outline-dark btn-sm" href="${esc(safeUrl(j.external_url))}" target="_blank" rel="noopener noreferrer">Apply on the employer's site ↗</a>
                    <span class="hb-hint">Handled off-platform, so it is not tracked here.</span>`;
        } else {
          action = `<button class="btn btn-hb btn-sm" data-act="apply" data-id="${j.id}" ${state.me.eligible ? "" : 'disabled title="Only DCIT-eligible graduates can apply"'}>Apply</button>`;
        }
        return `<article class="hb-card hb-job">
          <div class="hb-card-top">
            <div>
              <h3>${esc(j.title)}</h3>
              <div class="hb-meta">${esc(j.company)} · Apply by ${esc(fmtDate(j.deadline))}</div>
            </div>
            <div class="hb-badges">${closing}<span class="hb-badge ls-mode">${j.apply_mode === "external" ? "External" : "Apply here"}</span></div>
          </div>
          <p class="hb-desc">${esc(j.description)}</p>
          <div class="hb-card-actions">${action}</div>
        </article>`;
      })
      .join("");
  }

  async function gradJobs(view) {
    await refreshMe();
    const [jobs, apps, sub] = await Promise.all([
      api.get("/jobs"),
      api.get("/graduates/applications"),
      api.get("/graduates/subscription"),
    ]);
    grad.jobs = jobs.jobs;
    grad.apps = apps.applications;
    grad.subscribed = sub.subscribed;

    const alerts = !state.me.eligible
      ? ""
      : grad.subscribed
        ? '<p class="hb-hint mb-3">You are subscribed to job alerts.</p>'
        : `<div class="hb-callout mb-3"><span>Get an alert the moment a new role is published.</span>
             <button class="btn btn-outline-dark btn-sm" data-act="subscribe">Turn on alerts</button></div>`;

    view.innerHTML = `
      ${eligibilityBanner()}
      ${alerts}
      <div class="hb-toolbar">
        <input id="hb-search" class="form-control" type="search" placeholder="Search roles, companies, skills…" value="${esc(grad.query)}" aria-label="Search roles">
        <span class="hb-hint">${plural(grad.jobs.length, "open role")}</span>
      </div>
      <div id="hb-joblist" class="hb-list"></div>`;
    drawJobs();
    document.getElementById("hb-search").addEventListener("input", (e) => {
      grad.query = e.target.value;
      drawJobs();
    });
  }

  function applyModal(jobId) {
    const job = grad.jobs.find((j) => j.id === jobId);
    if (!job) return;
    openModal({
      title: `Apply: ${job.title}`,
      submitLabel: "Submit application",
      body: `
        <p class="hb-meta mb-3">${esc(job.company)} · Apply by ${esc(fmtDate(job.deadline))}</p>
        <div class="mb-3">
          <label class="form-label" for="f-cover">Cover letter</label>
          <textarea class="form-control" id="f-cover" name="cover_letter" rows="6" required placeholder="Why are you a good fit for this role?"></textarea>
        </div>
        <div class="mb-1">
          <label class="form-label" for="f-resume">Resume</label>
          <textarea class="form-control" id="f-resume" name="resume_text" rows="6" required placeholder="Paste your resume or CV text">${esc(state.me.resume_text || "")}</textarea>
        </div>`,
      onSubmit: async (fd) => {
        const result = await api.post("/graduates/applications", {
          listing_id: jobId,
          cover_letter: String(fd.get("cover_letter") || ""),
          resume_text: String(fd.get("resume_text") || ""),
        });
        toast("Application sent", `${job.title} · status: ${result.status}. You will be notified of every change.`);
        await render();
      },
    });
  }

  async function gradApplications(view) {
    const { applications } = await api.get("/graduates/applications");
    const items = [...applications].sort((a, b) => b.id - a.id);
    if (!items.length) {
      view.innerHTML = emptyState("No applications yet", "Apply to a role and you can follow its progress here.");
      return;
    }
    view.innerHTML = `<div class="hb-list">${items
      .map(
        (a) => `<article class="hb-card">
          <div class="hb-card-top">
            <div>
              <h3>${esc(a.listing_title || `Listing #${a.listing_id}`)}</h3>
              <div class="hb-meta">${esc(a.company || "")} · Application #${a.id}</div>
            </div>
            <div class="hb-badges">${appBadge(a.status)}</div>
          </div>
          ${stepper(a.status)}
          <p class="hb-desc">${esc(APP_BLURB[a.status] || "")}</p>
          ${a.status === "rejected" && a.rejection_reason ? `<div class="hb-reason"><strong>Feedback from the employer</strong><p>${esc(a.rejection_reason)}</p></div>` : ""}
        </article>`
      )
      .join("")}</div>`;
  }

  async function gradSettings(view) {
    await refreshMe();
    const [prefs, sub] = await Promise.all([
      api.get("/graduates/notification-preferences"),
      api.get("/graduates/subscription"),
    ]);
    const row = (kind, title, help) => `
      <div class="hb-setting">
        <div><strong>${esc(title)}</strong><p>${esc(help)}</p></div>
        <div class="form-check form-switch">
          <input class="form-check-input" type="checkbox" role="switch" id="pref-${kind}" data-act="pref" data-kind="${kind}" ${prefs.email[kind] ? "checked" : ""}>
          <label class="form-check-label" for="pref-${kind}">Email</label>
        </div>
      </div>`;
    view.innerHTML = `
      <div class="hb-card">
        <h3>Eligibility</h3>
        <p class="hb-desc">${state.me.eligible
          ? "You are on the DCIT eligibility list, so you can apply and subscribe."
          : "You are not on the DCIT eligibility list yet. An admin has to add you before you can apply or subscribe."}</p>
      </div>
      <div class="hb-card">
        <h3>Job alerts</h3>
        <p class="hb-desc">${sub.subscribed ? "You are subscribed. You are alerted when a new role is published." : "Turn on alerts to hear about new roles as they are published."}</p>
        ${!sub.subscribed ? `<button class="btn btn-hb btn-sm" data-act="subscribe" ${state.me.eligible ? "" : "disabled"}>Turn on alerts</button>` : ""}
      </div>
      <div class="hb-card">
        <h3>Notification emails</h3>
        <p class="hb-desc">In-app notifications are always kept. Choose which ones are also emailed to ${esc(state.me.email)}.</p>
        ${row("application_status", "Application status changes", "When an employer reviews, shortlists, hires or rejects.")}
        ${row("new_listing", "New roles", "When a new role is published.")}
      </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Listing form (employer)                                             */
  /* ------------------------------------------------------------------ */
  function listingFormBody(l = {}) {
    const mode = l.apply_mode || "collect";
    return `
      <div class="row g-3">
        <div class="col-md-7"><label class="form-label" for="l-title">Job title</label>
          <input class="form-control" id="l-title" name="title" required maxlength="120" value="${esc(l.title)}" autofocus></div>
        <div class="col-md-5"><label class="form-label" for="l-company">Company</label>
          <input class="form-control" id="l-company" name="company" required maxlength="120" value="${esc(l.company)}"></div>
        <div class="col-12"><label class="form-label" for="l-desc">Description</label>
          <textarea class="form-control" id="l-desc" name="description" rows="5" required>${esc(l.description)}</textarea></div>
        <div class="col-md-6"><label class="form-label" for="l-mode">How do people apply?</label>
          <select class="form-select" id="l-mode" name="apply_mode">
            <option value="collect" ${mode === "collect" ? "selected" : ""}>On HireBoard (we collect applications)</option>
            <option value="external" ${mode === "external" ? "selected" : ""}>On my own site (external link)</option>
          </select></div>
        <div class="col-md-6"><label class="form-label" for="l-deadline">Application deadline</label>
          <input class="form-control" type="date" id="l-deadline" name="deadline" required min="${todayIso()}" value="${esc(l.deadline)}"></div>
        <div class="col-12" id="l-url-wrap" ${mode === "external" ? "" : "hidden"}>
          <label class="form-label" for="l-url">Application link</label>
          <input class="form-control" type="url" id="l-url" name="external_url" placeholder="https://…" value="${esc(l.external_url)}">
          <div class="form-text">External listings are shown to graduates but hold no applications here.</div></div>
      </div>`;
  }

  function wireListingForm(form) {
    const mode = form.querySelector("#l-mode");
    const wrap = form.querySelector("#l-url-wrap");
    const url = form.querySelector("#l-url");
    const sync = () => {
      const external = mode.value === "external";
      wrap.hidden = !external;
      url.required = external;
    };
    mode.addEventListener("change", sync);
    sync();
  }

  const listingPayload = (fd) => {
    const mode = String(fd.get("apply_mode"));
    return {
      title: String(fd.get("title")).trim(),
      company: String(fd.get("company")).trim(),
      description: String(fd.get("description")).trim(),
      apply_mode: mode,
      deadline: String(fd.get("deadline")),
      external_url: mode === "external" ? String(fd.get("external_url")).trim() : null,
    };
  };

  /* ------------------------------------------------------------------ */
  /* Employer                                                            */
  /* ------------------------------------------------------------------ */
  const emp = { listings: [] };

  async function employerListings(view) {
    const { listings } = await api.get("/employer/listings");
    emp.listings = listings;
    const head = `<div class="hb-toolbar"><span class="hb-hint">${plural(listings.length, "listing")}</span>
      <button class="btn btn-hb" data-act="new-listing">+ New listing</button></div>`;
    if (!listings.length) {
      view.innerHTML = head + emptyState("You have not posted anything yet", "Create a listing. An admin reviews it before graduates can see it.");
      return;
    }
    view.innerHTML = head + `<div class="hb-list">${listings
      .map((l) => {
        let note = "";
        let actions = "";
        if (l.status === "pending") note = '<p class="hb-hint">Waiting for an admin to review it. Graduates cannot see it yet.</p>';
        if (l.status === "rejected") {
          note = `<div class="hb-reason"><strong>An admin asked for changes</strong><p>${esc(l.rejection_reason || "No reason was given.")}</p></div>`;
          actions += `<button class="btn btn-hb btn-sm" data-act="edit-listing" data-id="${l.id}">Edit &amp; resubmit</button>`;
        }
        if (l.status === "unpublished") note = '<p class="hb-hint">An admin took this listing down. Existing applications keep their status.</p>';
        if (l.status === "published" && l.deadline_passed) note = '<p class="hb-hint">The deadline has passed, so it is hidden from graduates and takes no new applications.</p>';
        if (l.status === "published") actions += `<button class="btn btn-outline-dark btn-sm" data-act="fill-listing" data-id="${l.id}">Mark as filled</button>`;
        if (l.apply_mode === "collect") {
          actions = `<a class="btn btn-dark btn-sm" href="#/listings/${l.id}">Applicants (${l.applicant_count})</a> ${actions}`;
        }
        return `<article class="hb-card">
          <div class="hb-card-top">
            <div><h3>${esc(l.title)}</h3>
              <div class="hb-meta">${esc(l.company)} · Deadline ${esc(fmtDate(l.deadline))} · ${l.apply_mode === "external" ? "External link" : "Applications on HireBoard"}</div></div>
            <div class="hb-badges">${listingBadge(l)}</div>
          </div>
          ${note}
          <div class="hb-card-actions">${actions}</div>
        </article>`;
      })
      .join("")}</div>`;
  }

  function newListingModal() {
    openModal({
      title: "New listing",
      submitLabel: "Submit for review",
      size: "modal-lg",
      body: listingFormBody(),
      onOpen: wireListingForm,
      onSubmit: async (fd) => {
        const result = await api.post("/employer/listings", listingPayload(fd));
        toast("Listing submitted", `It is ${result.status}. Graduates see it once an admin publishes it.`);
        await render();
      },
    });
  }

  function editListingModal(id) {
    const l = emp.listings.find((x) => x.id === id);
    if (!l) return;
    openModal({
      title: "Revise and resubmit",
      submitLabel: "Resubmit for review",
      size: "modal-lg",
      body: `${l.rejection_reason ? `<div class="hb-reason mb-3"><strong>Admin feedback</strong><p>${esc(l.rejection_reason)}</p></div>` : ""}${listingFormBody(l)}`,
      onOpen: wireListingForm,
      onSubmit: async (fd) => {
        await api.post(`/employer/listings/${id}/resubmit`, listingPayload(fd));
        toast("Resubmitted", "Your listing is back in the admin's review queue.");
        await render();
      },
    });
  }

  /* ---- applicants for one listing (employer acts, admin watches) ---- */
  async function applicantsView(view, listingId) {
    const data = await api.get(`/listings/${listingId}/applicants`);
    const l = data.listing;
    const canAct = state.me.role === "employer";
    const rows = [...data.applicants].sort((a, b) => b.id - a.id);

    const demo = canAct
      ? `<label class="hb-demo form-check form-switch">
           <input class="form-check-input" type="checkbox" role="switch" id="demo-illegal" data-act="demo" ${state.demoIllegal ? "checked" : ""}>
           <span class="form-check-label">Allow illegal moves, to see the server refuse them</span>
         </label>`
      : "";

    const cards = rows
      .map((a) => {
        const allowed = new Set(a.allowed_actions || []);
        const buttons = canAct
          ? ACTIONS.map(([action, label]) => {
              const legal = allowed.has(action);
              const clickable = legal || state.demoIllegal;
              const cls = legal ? (action === "reject" ? "btn-outline-danger" : "btn-hb") : "btn-outline-secondary hb-illegal";
              const hint = legal ? "" : ` title="Not allowed from ${esc(a.status)}"`;
              return `<button class="btn btn-sm ${cls}" data-act="transition" data-id="${a.id}" data-action="${action}" data-name="${esc(a.applicant_name)}" ${clickable ? "" : "disabled"}${hint}>${esc(label)}</button>`;
            }).join("")
          : "";
        const final = canAct && !allowed.size
          ? '<p class="hb-hint mb-0">This decision is final. There is no way to reopen it.</p>'
          : "";
        return `<article class="hb-card">
          <div class="hb-card-top">
            <div><h3>${esc(a.applicant_name || `Graduate #${a.graduate_id}`)}</h3>
              <div class="hb-meta">${esc(a.applicant_email || "")}${a.applicant_programme ? ` · ${esc(a.applicant_programme)}` : ""} · Application #${a.id}</div></div>
            <div class="hb-badges">${appBadge(a.status)}</div>
          </div>
          ${stepper(a.status)}
          <details class="hb-details"><summary>Cover letter</summary><div class="hb-pre">${esc(a.cover_letter)}</div></details>
          <details class="hb-details"><summary>Resume</summary><div class="hb-pre">${esc(a.resume_text)}</div></details>
          ${a.status === "rejected" && a.rejection_reason ? `<div class="hb-reason"><strong>Reason given to the applicant</strong><p>${esc(a.rejection_reason)}</p></div>` : ""}
          <div class="hb-card-actions">
            ${buttons}
            <button class="btn btn-sm btn-link" data-act="history" data-id="${a.id}" data-name="${esc(a.applicant_name)}">History</button>
          </div>
          ${final}
        </article>`;
      })
      .join("");

    view.innerHTML = `
      <a class="hb-back" href="#/listings">← Back to listings</a>
      <div class="hb-card hb-listing-head">
        <div class="hb-card-top">
          <div><h2>${esc(l.title)}</h2><div class="hb-meta">${esc(l.company)} · Deadline ${esc(fmtDate(l.deadline))}</div></div>
          <div class="hb-badges"><span class="hb-badge ls-${esc(l.status)}">${esc(LISTING_STATUS[l.status] || l.status)}</span></div>
        </div>
        <p class="hb-hint mb-0">${canAct ? "Only you, as the owner of this listing, can move applications forward." : "Read-only: admins can see applicants and history but cannot change an application's status."}</p>
        ${demo}
      </div>
      ${rows.length ? `<div class="hb-list">${cards}</div>` : emptyState("No applicants yet", "When graduates apply they will appear here.")}`;
  }

  async function transition(id, action, name) {
    const meta = ACTIONS.find((a) => a[0] === action);
    const done = async () => {
      toast(`Application #${id} is now ${meta[2]}`, `${name || "The applicant"} was notified in-app and by email.`);
      await render();
    };
    if (action === "reject") {
      openModal({
        title: `Reject ${name || "applicant"}`,
        submitLabel: "Reject application",
        danger: true,
        body: `<p>This decision is final and cannot be reopened.</p>
               <label class="form-label" for="f-reason">Reason for the applicant <span class="text-muted">(optional, they will see it)</span></label>
               <textarea class="form-control" id="f-reason" name="reason" rows="4" placeholder="e.g. We are looking for more experience with…"></textarea>`,
        onSubmit: async (fd) => {
          await api.post(`/applications/${id}/transition`, { action, reason: String(fd.get("reason") || "").trim() || null });
          await done();
        },
      });
      return;
    }
    try {
      await api.post(`/applications/${id}/transition`, { action });
      await done();
    } catch (err) {
      // 409 = illegal move, 403 = not the owner: the server said no, nothing changed.
      if (err.status === 409 || err.status === 403) toast("Refused by the server", err.message, "warning");
      else showError(err);
      await render();
    }
  }

  async function historyModal(id, name) {
    let rows;
    try {
      ({ history: rows } = await api.get(`/applications/${id}/history`));
    } catch (err) { showError(err); return; }
    const body = rows.length
      ? `<table class="table table-sm hb-history"><thead><tr><th>When</th><th>Change</th><th>By</th></tr></thead><tbody>${rows
          .map((r) => `<tr><td>${esc(fmtDateTime(r.changed_at))}</td><td>${appBadge(r.old_status)} → ${appBadge(r.new_status)}</td><td>${esc(r.changed_by_name || `user #${r.changed_by}`)}</td></tr>`)
          .join("")}</tbody></table>`
      : '<p class="mb-0">No status changes yet. It is still <strong>submitted</strong>.</p>';
    openModal({ title: `History: ${name || `application #${id}`}`, body, hideCancel: true, size: "modal-lg" });
  }

  /* ------------------------------------------------------------------ */
  /* Admin                                                               */
  /* ------------------------------------------------------------------ */
  const adm = { listings: [], filter: null, grads: [], gradQuery: "" };
  const FILTERS = [["all", "All"], ["pending", "Pending"], ["published", "Published"], ["unpublished", "Unpublished"], ["rejected", "Rejected"], ["filled", "Filled"]];

  function drawAdminListings() {
    const box = document.getElementById("hb-adminlist");
    if (!box) return;
    const items = adm.listings.filter((l) => adm.filter === "all" || l.status === adm.filter);
    document.querySelectorAll("[data-filter]").forEach((b) => b.classList.toggle("is-active", b.dataset.filter === adm.filter));
    if (!items.length) {
      box.innerHTML = emptyState("Nothing here", adm.filter === "pending" ? "No listings are waiting for review." : "No listings with this status.");
      return;
    }
    box.innerHTML = items
      .map((l) => {
        const a = [];
        if (l.status === "pending") a.push(`<button class="btn btn-hb btn-sm" data-act="publish" data-id="${l.id}">Publish</button>`, `<button class="btn btn-outline-danger btn-sm" data-act="reject-listing" data-id="${l.id}">Reject…</button>`);
        if (l.status === "published") a.push(`<button class="btn btn-outline-dark btn-sm" data-act="unpublish" data-id="${l.id}">Unpublish</button>`, `<button class="btn btn-outline-dark btn-sm" data-act="resend" data-id="${l.id}">Re-send alert</button>`);
        if (l.status === "unpublished") a.push(`<button class="btn btn-hb btn-sm" data-act="publish" data-id="${l.id}">Publish again</button>`);
        if (l.status === "published" || l.status === "unpublished") a.push(`<button class="btn btn-outline-dark btn-sm" data-act="extend" data-id="${l.id}">Extend deadline</button>`);
        if (l.apply_mode === "collect" && l.status !== "pending" && l.status !== "rejected") {
          a.push(`<a class="btn btn-dark btn-sm" href="#/listings/${l.id}">Applicants (${l.applicant_count})</a>`,
                 `<button class="btn btn-outline-dark btn-sm" data-act="export" data-id="${l.id}" data-format="csv">Export CSV</button>`,
                 `<button class="btn btn-outline-dark btn-sm" data-act="export" data-id="${l.id}" data-format="json">Export JSON</button>`);
        }
        return `<article class="hb-card">
          <div class="hb-card-top">
            <div><h3>${esc(l.title)}</h3>
              <div class="hb-meta">${esc(l.company)} · posted by ${esc(l.employer_name || `#${l.employer_id}`)} · Deadline ${esc(fmtDate(l.deadline))} · ${l.apply_mode === "external" ? "External link" : "On HireBoard"}</div></div>
            <div class="hb-badges">${listingBadge(l)}</div>
          </div>
          <p class="hb-desc">${esc(l.description)}</p>
          ${l.status === "rejected" && l.rejection_reason ? `<div class="hb-reason"><strong>Reason sent to the employer</strong><p>${esc(l.rejection_reason)}</p></div>` : ""}
          <div class="hb-card-actions">${a.join(" ")}</div>
        </article>`;
      })
      .join("");
  }

  async function adminListings(view) {
    const { listings } = await api.get("/admin/listings");
    adm.listings = listings;
    const pending = listings.filter((l) => l.status === "pending").length;
    if (!adm.filter) adm.filter = pending ? "pending" : "all";
    const chips = FILTERS.map(([key, label]) => {
      const n = key === "all" ? listings.length : listings.filter((l) => l.status === key).length;
      return `<button class="hb-chip" data-act="filter" data-filter="${key}">${esc(label)} <span>${n}</span></button>`;
    }).join("");
    view.innerHTML = `<div class="hb-chips" role="group" aria-label="Filter listings">${chips}</div><div id="hb-adminlist" class="hb-list"></div>`;
    drawAdminListings();
  }

  function rejectListingModal(id) {
    const l = adm.listings.find((x) => x.id === id);
    openModal({
      title: `Reject: ${l ? l.title : "listing"}`,
      submitLabel: "Reject listing",
      danger: true,
      body: `<p>The employer is notified and can revise and resubmit it.</p>
             <label class="form-label" for="f-why">What needs to change?</label>
             <textarea class="form-control" id="f-why" name="reason" rows="4" placeholder="e.g. Please add the salary range and required skills."></textarea>`,
      onSubmit: async (fd) => {
        await api.post(`/admin/listings/${id}/reject`, { reason: String(fd.get("reason") || "").trim() || null });
        toast("Listing rejected", "The employer was told what to change.");
        await render();
      },
    });
  }

  function extendModal(id) {
    const l = adm.listings.find((x) => x.id === id);
    if (!l) return;
    openModal({
      title: `Extend deadline: ${l.title}`,
      submitLabel: "Extend",
      body: `<p class="hb-meta">Current deadline: ${esc(fmtDate(l.deadline))}</p>
             <label class="form-label" for="f-dl">New deadline</label>
             <input class="form-control" type="date" id="f-dl" name="deadline" required min="${esc(l.deadline)}" value="${esc(l.deadline)}">
             <div class="form-text">It must be after the current one. A closed listing becomes visible again.</div>`,
      onSubmit: async (fd) => {
        await api.post(`/admin/listings/${id}/deadline`, { deadline: String(fd.get("deadline")) });
        toast("Deadline extended", `Now closes ${fmtDate(String(fd.get("deadline")))}.`);
        await render();
      },
    });
  }

  /* ---- export (FR20) ---- */
  const csvCell = (v) => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  function download(filename, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportApplicants(id, format) {
    const { package: rows } = await api.get(`/admin/listings/${id}/export`);
    const base = `applicants-listing-${id}`;
    if (format === "json") {
      download(`${base}.json`, JSON.stringify(rows, null, 2), "application/json");
    } else {
      const cols = [
        ["id", "application_id"], ["applicant_name", "name"], ["applicant_email", "email"],
        ["applicant_programme", "programme"], ["status", "status"], ["rejection_reason", "rejection_reason"],
        ["cover_letter", "cover_letter"], ["resume_text", "resume"],
      ];
      const head = cols.map(([, h]) => h).join(",");
      const body = rows.map((r) => cols.map(([k]) => csvCell(r[k])).join(",")).join("\n");
      download(`${base}.csv`, `${head}\n${body}\n`, "text/csv");
    }
    toast("Export ready", `${plural(rows.length, "applicant")} exported as ${format.toUpperCase()}.`);
  }

  /* ---- eligibility list (FR9) ---- */
  function drawGraduates() {
    const box = document.getElementById("hb-gradlist");
    if (!box) return;
    const q = adm.gradQuery.trim().toLowerCase();
    const rows = adm.grads.filter((g) => !q || `${g.username} ${g.email}`.toLowerCase().includes(q));
    if (!rows.length) {
      box.innerHTML = emptyState("No graduates found", q ? "Try a different search." : "Graduates appear here after they register.");
      return;
    }
    box.innerHTML = `<div class="hb-tablewrap"><table class="table hb-table">
      <thead><tr><th>Graduate</th><th>Programme</th><th>Status</th><th></th></tr></thead><tbody>${rows
        .map(
          (g) => `<tr>
            <td><strong>${esc(g.username)}</strong><div class="hb-meta">${esc(g.email)}</div></td>
            <td>${esc(g.programme || "Not set")}</td>
            <td>${g.eligible ? '<span class="hb-badge st-hired">On the list</span>' : '<span class="hb-badge ls-closed">Not eligible</span>'}${g.subscribed ? ' <span class="hb-badge ls-mode">Alerts on</span>' : ""}</td>
            <td class="text-end">${g.eligible
              ? `<button class="btn btn-outline-danger btn-sm" data-act="eligibility" data-id="${g.id}" data-eligible="false">Remove</button>`
              : `<button class="btn btn-hb btn-sm" data-act="eligibility" data-id="${g.id}" data-eligible="true">Add to DCIT list</button>`}</td>
          </tr>`
        )
        .join("")}</tbody></table></div>`;
  }

  async function adminEligibility(view) {
    const { graduates } = await api.get("/admin/graduates");
    adm.grads = graduates;
    const n = graduates.filter((g) => g.eligible).length;
    view.innerHTML = `
      <div class="hb-callout mb-3"><span>Only graduates on this list can subscribe to alerts or apply. ${plural(n, "graduate")} on the list.</span></div>
      <div class="hb-toolbar"><input id="hb-gradsearch" class="form-control" type="search" placeholder="Search graduates…" value="${esc(adm.gradQuery)}" aria-label="Search graduates"></div>
      <div id="hb-gradlist"></div>`;
    drawGraduates();
    document.getElementById("hb-gradsearch").addEventListener("input", (e) => {
      adm.gradQuery = e.target.value;
      drawGraduates();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Click handling (one delegated listener)                             */
  /* ------------------------------------------------------------------ */
  const guarded = (fn) => async (...args) => {
    try { await fn(...args); } catch (err) { if (!(err instanceof ApiError) || err.status !== 401) showError(err); }
  };

  const HANDLERS = {
    reload: () => render(),
    apply: (d) => applyModal(Number(d.id)),
    subscribe: async () => {
      await api.post("/graduates/subscribe");
      toast("Alerts are on", "You will be notified when a new role is published.");
      await render();
    },
    pref: async (d, el) => {
      try {
        await api.put("/graduates/notification-preferences", { kind: d.kind, email: el.checked });
        toast("Saved", `${el.checked ? "Emails on" : "Emails off (in-app only)"} for this kind of update.`);
      } catch (err) { el.checked = !el.checked; throw err; }
    },
    "new-listing": () => newListingModal(),
    "edit-listing": (d) => editListingModal(Number(d.id)),
    "fill-listing": (d) => {
      const l = emp.listings.find((x) => x.id === Number(d.id));
      confirmModal({
        title: "Mark as filled?",
        message: `<strong>${esc(l ? l.title : "This listing")}</strong> will close and disappear from graduates' view. Applications keep their current status.`,
        confirmLabel: "Mark as filled",
        onConfirm: async () => {
          await api.post(`/employer/listings/${d.id}/filled`);
          toast("Listing closed", "It is marked as filled.");
          await render();
        },
      });
    },
    demo: (d, el) => { state.demoIllegal = el.checked; return render(); },
    transition: (d) => transition(Number(d.id), d.action, d.name),
    history: (d) => historyModal(Number(d.id), d.name),
    filter: (d) => { adm.filter = d.filter; drawAdminListings(); },
    publish: async (d) => {
      const r = await api.post(`/admin/listings/${d.id}/publish`);
      toast("Published", `${plural(r.notified, "subscriber")} notified.`);
      await render();
    },
    "reject-listing": (d) => rejectListingModal(Number(d.id)),
    unpublish: (d) => {
      const l = adm.listings.find((x) => x.id === Number(d.id));
      confirmModal({
        title: "Unpublish this listing?",
        message: `<strong>${esc(l ? l.title : "It")}</strong> will be hidden from graduates. Existing applications keep their status.`,
        confirmLabel: "Unpublish",
        danger: true,
        onConfirm: async () => {
          await api.post(`/admin/listings/${d.id}/unpublish`);
          toast("Unpublished", "The listing is hidden from graduates.");
          await render();
        },
      });
    },
    resend: async (d) => {
      const r = await api.post(`/admin/listings/${d.id}/notify`);
      toast("Alert re-sent", `${plural(r.count, "subscriber")} notified.`);
    },
    extend: (d) => extendModal(Number(d.id)),
    export: (d) => exportApplicants(Number(d.id), d.format),
    eligibility: async (d) => {
      const eligible = d.eligible === "true";
      const r = await api.post(`/admin/graduates/${d.id}/eligibility`, { eligible });
      toast(eligible ? "Added to the DCIT list" : "Removed from the list", `${r.graduate.username} ${eligible ? "can now apply and subscribe" : "can no longer apply or subscribe"}.`);
      await render();
    },
  };

  root.addEventListener("click", (e) => {
    // Clicking the tab you are already on refreshes it (the hash would not change).
    const tabLink = e.target.closest("a.hb-tab.is-active");
    if (tabLink && tabLink.getAttribute("href") === window.location.hash) {
      e.preventDefault();
      guarded(render)();
      return;
    }
    const target = e.target.closest("[data-act]");
    if (!target || target.dataset.act === "demo" || target.dataset.act === "pref") return;
    const handler = HANDLERS[target.dataset.act];
    if (handler) guarded(handler)(target.dataset, target);
  });
  root.addEventListener("change", (e) => {
    const target = e.target.closest("[data-act='demo'], [data-act='pref']");
    if (target) guarded(HANDLERS[target.dataset.act])(target.dataset, target);
  });

  /* ------------------------------------------------------------------ */
  /* Routing                                                             */
  /* ------------------------------------------------------------------ */
  const VIEWS = {
    graduate: { jobs: gradJobs, applications: gradApplications, notifications: notificationsView, settings: gradSettings },
    employer: {
      listings: (view, arg) => (arg ? applicantsView(view, arg) : employerListings(view)),
      notifications: notificationsView,
    },
    admin: {
      listings: (view, arg) => (arg ? applicantsView(view, arg) : adminListings(view)),
      eligibility: adminEligibility,
    },
  };

  async function render() {
    const id = ++state.renderId;
    const tabs = TABS[state.me.role];
    if (!tabs) {
      root.innerHTML = `<div class="hb-card"><h3>Your account is not set up for the job board</h3>
        <p class="hb-desc">It has no graduate or employer role. Please <a href="/logout">sign out</a> and register again, choosing graduate or employer.</p></div>`;
      return;
    }
    const [tab, arg] = parseHash();
    if (!tabs.some(([key]) => key === tab)) {
      window.location.hash = `#/${tabs[0][0]}`;
      return; // hashchange renders again
    }
    const view = drawShell(tab, tabs);
    try {
      await VIEWS[state.me.role][tab](view, arg);
    } catch (err) {
      if (id === state.renderId && !(err instanceof ApiError && err.status === 401)) view.innerHTML = viewError(err);
    }
  }

  window.addEventListener("hashchange", () => guarded(render)());

  (async () => {
    try {
      await refreshMe();
    } catch (err) {
      return; // 401 already redirected to /login
    }
    await guarded(render)();
  })();
})();
