/* HireBoard interactive UI wired to /api/* endpoints. */

(function () {
  "use strict";

  const root = document.getElementById("boardApp") || document.getElementById("adminApp");
  if (!root) return;

  const page = root.dataset.page;
  const actorId = Number(root.dataset.actorId);
  const role = root.dataset.role || "";
  const defaultResume = root.dataset.resume || "";

  const feedbackEl = document.getElementById("boardFeedback");
  const todayIso = new Date().toISOString().slice(0, 10);

  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(title, message) {
    const toastEl = document.getElementById("appToast");
    if (!toastEl || typeof bootstrap === "undefined") return;
    document.getElementById("toastTitle").textContent = title;
    document.getElementById("toastContent").textContent = message;
    bootstrap.Toast.getOrCreateInstance(toastEl).show();
  }

  function showFeedback(message, type = "success") {
    if (feedbackEl) {
      feedbackEl.className = `alert alert-${type} mt-3 mb-0`;
      feedbackEl.textContent = message;
    }
    showToast(type === "danger" ? "Action failed" : "HireBoard", message);
  }

  function extractError(data, fallback) {
    if (!data) return fallback;
    if (typeof data.detail === "string") return data.detail;
    if (data.detail && typeof data.detail === "object") {
      return data.detail.error || JSON.stringify(data.detail);
    }
    if (typeof data.error === "string") return data.error;
    return fallback;
  }

  async function api(url, options = {}) {
    const init = {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    };
    if (init.body && typeof init.body !== "string") {
      init.body = JSON.stringify(init.body);
    }
    const resp = await fetch(url, init);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(extractError(data, `Request failed (${resp.status})`));
    }
    return data;
  }

  function statusBadge(status) {
    return `<span class="status-badge status-${esc(status)}">${esc(status)}</span>`;
  }

  function isExpired(listing) {
    return listing.status === "published" && listing.deadline < todayIso;
  }

  async function loadNotifications() {
    const listEl = document.getElementById("notificationsList");
    const badgeEl = document.getElementById("notifBadge");
    if (!listEl) return;
    try {
      const data = await api(`/api/notifications?actor_id=${actorId}`);
      const items = data.notifications || [];
      if (badgeEl) badgeEl.textContent = String(items.length);
      if (!items.length) {
        listEl.innerHTML = `<div class="board-empty">No notifications yet.</div>`;
        return;
      }
      listEl.innerHTML = items
        .map(
          (n) => `
          <div class="board-card">
            <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
              <span class="badge text-bg-light border">${esc(n.kind)}</span>
              <small class="text-muted">${esc((n.created_at || "").replace("T", " ").slice(0, 19))}</small>
            </div>
            <p class="mb-0 text-dark">${esc(n.message)}</p>
          </div>`
        )
        .join("");
    } catch (err) {
      listEl.innerHTML = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`;
    }
  }

  // =========================================================================
  // GRADUATE / GENERAL BOARD
  // =========================================================================
  if (page === "board" && role !== "employer") {
    let jobsCache = [];
    const applyModalEl = document.getElementById("applyModal");
    const applyModal = applyModalEl && typeof bootstrap !== "undefined" ? new bootstrap.Modal(applyModalEl) : null;

    async function loadOpenJobs() {
      const el = document.getElementById("openJobsList");
      if (!el) return;
      try {
        const data = await api("/api/jobs");
        jobsCache = data.jobs || [];
        if (!jobsCache.length) {
          el.innerHTML = `<div class="board-empty">No open job listings right now.</div>`;
          return;
        }
        el.innerHTML = jobsCache
          .map((job) => {
            let actionHtml = "";
            if (job.apply_mode === "external") {
              actionHtml = `
                <a class="btn btn-sm btn-outline-dark" href="${esc(job.external_url)}" target="_blank" rel="noopener noreferrer">
                  Apply Externally ↗
                </a>`;
            } else if (role === "graduate") {
              actionHtml = `
                <button class="btn btn-sm btn-dark" type="button" data-action="open-apply" data-id="${job.id}">
                  Apply On-Platform
                </button>`;
            }
            return `
              <article class="board-card">
                <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                  <div>
                    <h2 class="h5 mb-0">${esc(job.title)}</h2>
                    <div class="text-muted small">${esc(job.company)}</div>
                  </div>
                  <div class="d-flex gap-2 align-items-center">
                    <span class="badge text-bg-light border">${job.apply_mode === "external" ? "External link" : "On-platform"}</span>
                    ${statusBadge(job.status)}
                  </div>
                </div>
                <p class="mb-3">${esc(job.description)}</p>
                <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <div class="meta-row">
                    <span>Deadline: <strong>${esc(job.deadline)}</strong></span>
                    <span>Listing #${job.id}</span>
                  </div>
                  <div>${actionHtml}</div>
                </div>
              </article>`;
          })
          .join("");
      } catch (err) {
        el.innerHTML = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`;
      }
    }

    async function loadMyApplications() {
      const el = document.getElementById("myApplicationsList");
      if (!el) return;
      try {
        const data = await api(`/api/graduates/applications?actor_id=${actorId}`);
        const apps = data.applications || [];
        if (!apps.length) {
          el.innerHTML = `<div class="board-empty">You have not submitted any applications yet.</div>`;
          return;
        }
        const jobById = Object.fromEntries(jobsCache.map((j) => [j.id, j]));
        el.innerHTML = apps
          .map((app) => {
            const job = jobById[app.listing_id];
            const title = job ? `${job.title} · ${job.company}` : `Listing #${app.listing_id}`;
            const reasonHtml = app.rejection_reason
              ? `<div class="alert alert-danger py-2 px-3 mt-2 mb-0 small"><strong>Rejection reason:</strong> ${esc(app.rejection_reason)}</div>`
              : "";
            return `
              <article class="board-card">
                <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                  <div>
                    <h3 class="h6 mb-0">${esc(title)}</h3>
                    <small class="text-muted">Application #${app.id}</small>
                  </div>
                  ${statusBadge(app.status)}
                </div>
                <p class="small mb-1"><strong>Cover letter:</strong> ${esc(app.cover_letter)}</p>
                ${app.resume_text ? `<p class="small mb-0 text-muted"><strong>Resume:</strong> ${esc(app.resume_text)}</p>` : ""}
                ${reasonHtml}
              </article>`;
          })
          .join("");
      } catch (err) {
        el.innerHTML = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`;
      }
    }

    async function loadPreferences() {
      const newListingEl = document.getElementById("prefNewListing");
      const appStatusEl = document.getElementById("prefAppStatus");
      if (!newListingEl || !appStatusEl) return;
      try {
        const data = await api(`/api/graduates/notification-preferences?actor_id=${actorId}`);
        const email = data.email || {};
        newListingEl.checked = Boolean(email.new_listing);
        appStatusEl.checked = Boolean(email.application_status);
      } catch (err) {
        showFeedback(err.message, "danger");
      }
    }

    async function savePreference(kind, enabled) {
      try {
        await api("/api/graduates/notification-preferences", {
          method: "PUT",
          body: { actor_id: actorId, kind, email: enabled },
        });
        showFeedback(`Updated email preference for ${kind.replace("_", " ")}.`);
      } catch (err) {
        showFeedback(err.message, "danger");
        await loadPreferences();
      }
    }

    document.getElementById("openJobsList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action='open-apply']");
      if (!btn || !applyModal) return;
      const listingId = Number(btn.dataset.id);
      const job = jobsCache.find((j) => j.id === listingId);
      document.getElementById("applyListingId").value = String(listingId);
      document.getElementById("applyModalTitle").textContent = job ? `Apply: ${job.title}` : "Apply for Job";
      document.getElementById("applyCoverLetter").value = "";
      document.getElementById("applyResume").value = defaultResume;
      applyModal.show();
    });

    document.getElementById("applyForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const listingId = Number(document.getElementById("applyListingId").value);
      const coverLetter = document.getElementById("applyCoverLetter").value.trim();
      const resumeText = document.getElementById("applyResume").value.trim();
      try {
        await api("/api/graduates/applications", {
          method: "POST",
          body: {
            listing_id: listingId,
            cover_letter: coverLetter,
            resume_text: resumeText || null,
            actor_id: actorId,
          },
        });
        applyModal?.hide();
        showFeedback("Application submitted!");
        await loadMyApplications();
      } catch (err) {
        showFeedback(err.message, "danger");
      }
    });

    document.getElementById("subscribeBtn")?.addEventListener("click", async () => {
      try {
        await api("/api/graduates/subscribe", {
          method: "POST",
          body: { actor_id: actorId },
        });
        showFeedback("Subscribed to new job listing alerts!");
      } catch (err) {
        showFeedback(err.message, "danger");
      }
    });

    document.getElementById("prefNewListing")?.addEventListener("change", (e) => {
      savePreference("new_listing", e.target.checked);
    });
    document.getElementById("prefAppStatus")?.addEventListener("change", (e) => {
      savePreference("application_status", e.target.checked);
    });

    async function refreshGraduateBoard() {
      await loadOpenJobs();
      if (role === "graduate") {
        await Promise.all([loadMyApplications(), loadNotifications(), loadPreferences()]);
      }
    }

    document.getElementById("refreshBoardBtn")?.addEventListener("click", refreshGraduateBoard);
    refreshGraduateBoard();
  }

  // =========================================================================
  // EMPLOYER WORKSPACE
  // =========================================================================
  if (page === "board" && role === "employer") {
    let myListings = [];
    let activeListingId = null;

    const resubmitModalEl = document.getElementById("resubmitModal");
    const resubmitModal = resubmitModalEl && typeof bootstrap !== "undefined" ? new bootstrap.Modal(resubmitModalEl) : null;

    // Set a sensible default deadline (+30 days)
    const deadlineInput = document.getElementById("listingDeadline");
    if (deadlineInput && !deadlineInput.value) {
      const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      deadlineInput.value = future;
    }

    function syncExternalUrlToggle(selectId, groupId, inputId) {
      const select = document.getElementById(selectId);
      const group = document.getElementById(groupId);
      const input = document.getElementById(inputId);
      if (!select || !group || !input) return;
      const update = () => {
        const isExt = select.value === "external";
        group.classList.toggle("d-none", !isExt);
        input.required = isExt;
      };
      select.addEventListener("change", update);
      update();
    }

    syncExternalUrlToggle("listingApplyMode", "externalUrlGroup", "listingExternalUrl");
    syncExternalUrlToggle("resubmitApplyMode", "resubmitExternalUrlGroup", "resubmitExternalUrl");

    async function loadEmployerListings() {
      const el = document.getElementById("employerListingsList");
      if (!el) return;
      try {
        const data = await api(`/api/employer/listings?actor_id=${actorId}`);
        myListings = data.listings || [];
        if (!myListings.length) {
          el.innerHTML = `<div class="board-empty">You haven't submitted any listings yet. Use the "+ Submit New Listing" tab to post one.</div>`;
          return;
        }
        el.innerHTML = myListings
          .map((item) => {
            const expiredTag = isExpired(item)
              ? `<span class="badge text-bg-secondary">Expired</span>`
              : "";
            const reasonHtml = item.rejection_reason
              ? `<div class="alert alert-danger py-2 px-3 mt-2 mb-2 small"><strong>Admin feedback:</strong> ${esc(item.rejection_reason)}</div>`
              : "";
            const actions = [];
            if (item.apply_mode === "collect") {
              actions.push(
                `<button class="btn btn-sm btn-dark" type="button" data-action="view-applicants" data-id="${item.id}">View Applicants</button>`
              );
            }
            if (item.status === "published") {
              actions.push(
                `<button class="btn btn-sm btn-outline-secondary" type="button" data-action="mark-filled" data-id="${item.id}">Mark Filled</button>`
              );
            }
            if (item.status === "rejected") {
              actions.push(
                `<button class="btn btn-sm btn-warning" type="button" data-action="open-resubmit" data-id="${item.id}">Revise &amp; Resubmit</button>`
              );
            }
            return `
              <article class="board-card">
                <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                  <div>
                    <h2 class="h5 mb-0">${esc(item.title)}</h2>
                    <div class="text-muted small">${esc(item.company)} · Listing #${item.id}</div>
                  </div>
                  <div class="d-flex gap-2 align-items-center">
                    <span class="badge text-bg-light border">${esc(item.apply_mode)}</span>
                    ${expiredTag}
                    ${statusBadge(item.status)}
                  </div>
                </div>
                <p class="mb-2">${esc(item.description)}</p>
                ${reasonHtml}
                <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2">
                  <div class="meta-row">
                    <span>Deadline: <strong>${esc(item.deadline)}</strong></span>
                    ${item.external_url ? `<span>URL: <a href="${esc(item.external_url)}" target="_blank" rel="noopener">${esc(item.external_url)}</a></span>` : ""}
                  </div>
                  <div class="d-flex flex-wrap gap-2">${actions.join("")}</div>
                </div>
              </article>`;
          })
          .join("");
      } catch (err) {
        el.innerHTML = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`;
      }
    }

    function lifecycleButtons(app) {
      const buttons = [];
      if (app.status === "submitted") {
        buttons.push(
          `<button class="btn btn-sm btn-primary" type="button" data-transition="review" data-app-id="${app.id}">Review</button>`
        );
      } else if (app.status === "reviewed") {
        buttons.push(
          `<button class="btn btn-sm btn-primary" type="button" data-transition="shortlist" data-app-id="${app.id}">Shortlist</button>`,
          `<button class="btn btn-sm btn-outline-danger" type="button" data-transition="reject" data-app-id="${app.id}">Reject</button>`
        );
      } else if (app.status === "shortlisted") {
        buttons.push(
          `<button class="btn btn-sm btn-success" type="button" data-transition="accept" data-app-id="${app.id}">Accept / Hire</button>`,
          `<button class="btn btn-sm btn-outline-danger" type="button" data-transition="reject" data-app-id="${app.id}">Reject</button>`
        );
      } else {
        buttons.push(`<span class="small text-muted">Final state</span>`);
      }
      buttons.push(
        `<button class="btn btn-sm btn-outline-dark" type="button" data-action="history" data-app-id="${app.id}">History</button>`
      );
      return buttons.join("");
    }

    async function loadApplicants(listingId) {
      activeListingId = listingId;
      const section = document.getElementById("applicantsSection");
      const heading = document.getElementById("applicantsHeading");
      const listEl = document.getElementById("applicantsList");
      const listing = myListings.find((l) => l.id === listingId);
      heading.textContent = listing ? `Applicants · ${listing.title}` : `Applicants · Listing #${listingId}`;
      section.classList.remove("d-none");
      listEl.innerHTML = `<div class="board-empty">Loading applicants…</div>`;
      try {
        const data = await api(`/api/listings/${listingId}/applicants?actor_id=${actorId}`);
        const apps = data.applicants || [];
        if (!apps.length) {
          listEl.innerHTML = `<div class="board-empty">No applications submitted for this listing yet.</div>`;
          return;
        }
        listEl.innerHTML = apps
          .map(
            (app) => `
            <div class="border rounded p-3 bg-light">
              <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                <div>
                  <strong>Application #${app.id}</strong>
                  <span class="text-muted small ms-2">Graduate ID #${app.graduate_id}</span>
                </div>
                ${statusBadge(app.status)}
              </div>
              <p class="small mb-1"><strong>Cover letter:</strong> ${esc(app.cover_letter)}</p>
              ${app.resume_text ? `<p class="small text-muted mb-2"><strong>Resume:</strong> ${esc(app.resume_text)}</p>` : ""}
              ${app.rejection_reason ? `<div class="small text-danger mb-2"><strong>Rejection reason:</strong> ${esc(app.rejection_reason)}</div>` : ""}
              <div class="d-flex flex-wrap align-items-center gap-2 mt-2">
                ${lifecycleButtons(app)}
              </div>
              <div id="historyBox-${app.id}" class="d-none mt-2 pt-2 border-top"></div>
            </div>`
          )
          .join("");
      } catch (err) {
        listEl.innerHTML = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`;
      }
    }

    async function loadHistory(appId, container) {
      container.classList.remove("d-none");
      container.innerHTML = `<small class="text-muted">Loading history…</small>`;
      try {
        const data = await api(`/api/applications/${appId}/history?actor_id=${actorId}`);
        const rows = data.history || [];
        if (!rows.length) {
          container.innerHTML = `<small class="text-muted">No status transitions recorded yet.</small>`;
          return;
        }
        container.innerHTML = `
          <div class="small fw-semibold">Status Change History</div>
          <ul class="history-list">
            ${rows
              .map(
                (c) =>
                  `<li><code>${esc(c.old_status)}</code> → <code>${esc(c.new_status)}</code> <span class="text-muted">(by user #${esc(c.changed_by)} at ${esc((c.changed_at || "").replace("T", " ").slice(0, 19))})</span></li>`
              )
              .join("")}
          </ul>`;
      } catch (err) {
        container.innerHTML = `<div class="text-danger small">${esc(err.message)}</div>`;
      }
    }

    document.getElementById("submitListingForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const applyMode = document.getElementById("listingApplyMode").value;
      try {
        const res = await api("/api/employer/listings", {
          method: "POST",
          body: {
            title: document.getElementById("listingTitle").value.trim(),
            company: document.getElementById("listingCompany").value.trim(),
            description: document.getElementById("listingDescription").value.trim(),
            apply_mode: applyMode,
            deadline: document.getElementById("listingDeadline").value,
            external_url: applyMode === "external" ? document.getElementById("listingExternalUrl").value.trim() : null,
            actor_id: actorId,
          },
        });
        e.target.reset();
        const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
        document.getElementById("listingDeadline").value = future;
        document.getElementById("externalUrlGroup").classList.add("d-none");
        showFeedback(`Listing #${res.listing_id} submitted (status: ${res.status}). An admin must publish it.`);
        await loadEmployerListings();
      } catch (err) {
        showFeedback(err.message, "danger");
      }
    });

    document.getElementById("employerListingsList")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      const listingId = Number(btn.dataset.id);

      if (action === "view-applicants") {
        await loadApplicants(listingId);
        document.getElementById("applicantsSection")?.scrollIntoView({ behavior: "smooth" });
      } else if (action === "mark-filled") {
        try {
          await api(`/api/employer/listings/${listingId}/filled`, {
            method: "POST",
            body: { actor_id: actorId },
          });
          showFeedback(`Listing #${listingId} marked as filled.`);
          await loadEmployerListings();
        } catch (err) {
          showFeedback(err.message, "danger");
        }
      } else if (action === "open-resubmit") {
        const item = myListings.find((l) => l.id === listingId);
        if (!item || !resubmitModal) return;
        document.getElementById("resubmitListingId").value = String(item.id);
        document.getElementById("resubmitTitle").value = item.title;
        document.getElementById("resubmitCompany").value = item.company;
        document.getElementById("resubmitDescription").value = item.description;
        document.getElementById("resubmitApplyMode").value = item.apply_mode;
        document.getElementById("resubmitDeadline").value = item.deadline;
        document.getElementById("resubmitExternalUrl").value = item.external_url || "";
        document.getElementById("resubmitApplyMode").dispatchEvent(new Event("change"));
        resubmitModal.show();
      }
    });

    document.getElementById("resubmitListingForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const listingId = Number(document.getElementById("resubmitListingId").value);
      const applyMode = document.getElementById("resubmitApplyMode").value;
      try {
        await api(`/api/employer/listings/${listingId}/resubmit`, {
          method: "POST",
          body: {
            title: document.getElementById("resubmitTitle").value.trim(),
            company: document.getElementById("resubmitCompany").value.trim(),
            description: document.getElementById("resubmitDescription").value.trim(),
            apply_mode: applyMode,
            deadline: document.getElementById("resubmitDeadline").value,
            external_url: applyMode === "external" ? document.getElementById("resubmitExternalUrl").value.trim() : null,
            actor_id: actorId,
          },
        });
        resubmitModal?.hide();
        showFeedback(`Listing #${listingId} resubmitted for admin review.`);
        await loadEmployerListings();
      } catch (err) {
        showFeedback(err.message, "danger");
      }
    });

    document.getElementById("applicantsList")?.addEventListener("click", async (e) => {
      const transBtn = e.target.closest("[data-transition]");
      if (transBtn) {
        const action = transBtn.dataset.transition;
        const appId = Number(transBtn.dataset.appId);
        let reason = null;
        if (action === "reject") {
          reason = window.prompt("Optional rejection reason for the applicant:", "");
          if (reason === null) return;
        }
        try {
          const res = await api(`/api/applications/${appId}/transition`, {
            method: "POST",
            body: { action, actor_id: actorId, reason: reason || null },
          });
          showFeedback(`Application #${appId} moved to ${res.application.status}.`);
          if (activeListingId) await loadApplicants(activeListingId);
        } catch (err) {
          showFeedback(err.message, "danger");
        }
        return;
      }

      const histBtn = e.target.closest("[data-action='history']");
      if (histBtn) {
        const appId = Number(histBtn.dataset.appId);
        const box = document.getElementById(`historyBox-${appId}`);
        if (box) await loadHistory(appId, box);
      }
    });

    document.getElementById("closeApplicantsBtn")?.addEventListener("click", () => {
      activeListingId = null;
      document.getElementById("applicantsSection")?.classList.add("d-none");
    });

    async function refreshEmployerBoard() {
      await Promise.all([loadEmployerListings(), loadNotifications()]);
      if (activeListingId) await loadApplicants(activeListingId);
    }

    document.getElementById("refreshBoardBtn")?.addEventListener("click", refreshEmployerBoard);
    refreshEmployerBoard();
  }

  // =========================================================================
  // ADMIN CONSOLE
  // =========================================================================
  if (page === "admin") {
    let lastExportData = null;
    let lastExportListingId = null;

    function renderAdminListingCard(item, { pendingView = false } = {}) {
      const expiredTag = isExpired(item)
        ? `<span class="badge text-bg-secondary">Expired</span>`
        : "";
      const actions = [];
      if (item.status === "pending" || item.status === "unpublished") {
        actions.push(
          `<button class="btn btn-sm btn-success" type="button" data-admin-action="publish" data-id="${item.id}">${item.status === "unpublished" ? "Republish" : "Publish"}</button>`
        );
      }
      if (item.status === "pending") {
        actions.push(
          `<button class="btn btn-sm btn-outline-danger" type="button" data-admin-action="reject" data-id="${item.id}">Reject</button>`
        );
      }
      if (item.status === "published") {
        actions.push(
          `<button class="btn btn-sm btn-outline-secondary" type="button" data-admin-action="unpublish" data-id="${item.id}">Unpublish</button>`,
          `<button class="btn btn-sm btn-outline-primary" type="button" data-admin-action="notify" data-id="${item.id}">Notify Subscribers</button>`
        );
      }
      if (!pendingView && item.status !== "rejected" && item.status !== "filled") {
        actions.push(
          `<button class="btn btn-sm btn-outline-dark" type="button" data-admin-action="deadline" data-id="${item.id}" data-deadline="${esc(item.deadline)}">Extend Deadline</button>`
        );
      }
      if (!pendingView) {
        actions.push(
          `<button class="btn btn-sm btn-dark" type="button" data-admin-action="export" data-id="${item.id}" data-title="${esc(item.title)}">Export Applicants</button>`
        );
      }

      return `
        <article class="board-card">
          <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
            <div>
              <h2 class="h5 mb-0">${esc(item.title)}</h2>
              <div class="text-muted small">${esc(item.company)} · Listing #${item.id} · Employer #${item.employer_id}</div>
            </div>
            <div class="d-flex gap-2 align-items-center">
              <span class="badge text-bg-light border">${esc(item.apply_mode)}</span>
              ${expiredTag}
              ${statusBadge(item.status)}
            </div>
          </div>
          <p class="mb-2">${esc(item.description)}</p>
          ${item.rejection_reason ? `<div class="small text-danger mb-2"><strong>Rejection reason:</strong> ${esc(item.rejection_reason)}</div>` : ""}
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2">
            <div class="meta-row">
              <span>Deadline: <strong>${esc(item.deadline)}</strong></span>
            </div>
            <div class="d-flex flex-wrap gap-2">${actions.join("")}</div>
          </div>
        </article>`;
    }

    async function loadAdminData() {
      const pendingEl = document.getElementById("adminPendingList");
      const allEl = document.getElementById("adminAllList");
      const badgeEl = document.getElementById("pendingCountBadge");
      try {
        const [pendingRes, allRes] = await Promise.all([
          api(`/api/admin/listings/pending?actor_id=${actorId}`),
          api(`/api/admin/listings?actor_id=${actorId}`),
        ]);
        const pending = pendingRes.listings || [];
        const all = allRes.listings || [];
        if (badgeEl) badgeEl.textContent = String(pending.length);
        pendingEl.innerHTML = pending.length
          ? pending.map((i) => renderAdminListingCard(i, { pendingView: true })).join("")
          : `<div class="board-empty">No pending listings awaiting review.</div>`;
        allEl.innerHTML = all.length
          ? all.map((i) => renderAdminListingCard(i)).join("")
          : `<div class="board-empty">No listings found.</div>`;
      } catch (err) {
        const errHtml = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`;
        if (pendingEl) pendingEl.innerHTML = errHtml;
        if (allEl) allEl.innerHTML = errHtml;
      }
    }

    async function handleAdminAction(btn) {
      const action = btn.dataset.adminAction;
      const listingId = Number(btn.dataset.id);

      try {
        if (action === "publish") {
          const res = await api(`/api/admin/listings/${listingId}/publish`, {
            method: "POST",
            body: { actor_id: actorId },
          });
          showFeedback(`Listing #${listingId} published (notified ${res.notified} subscriber(s)).`);
          await loadAdminData();
        } else if (action === "reject") {
          const reason = window.prompt("Reason for rejecting this listing (sent to employer):", "");
          if (reason === null) return;
          await api(`/api/admin/listings/${listingId}/reject`, {
            method: "POST",
            body: { actor_id: actorId, reason: reason || null },
          });
          showFeedback(`Listing #${listingId} rejected and employer notified.`);
          await loadAdminData();
        } else if (action === "unpublish") {
          await api(`/api/admin/listings/${listingId}/unpublish`, {
            method: "POST",
            body: { actor_id: actorId },
          });
          showFeedback(`Listing #${listingId} unpublished.`);
          await loadAdminData();
        } else if (action === "notify") {
          const res = await api(`/api/admin/listings/${listingId}/notify`, {
            method: "POST",
            body: { actor_id: actorId },
          });
          showFeedback(`Notified ${res.count} subscriber(s) about listing #${listingId}.`);
        } else if (action === "deadline") {
          const current = btn.dataset.deadline || todayIso;
          const nextDeadline = window.prompt(
            `Enter a new ISO deadline (YYYY-MM-DD) after ${current}:`,
            "2099-12-31"
          );
          if (!nextDeadline) return;
          await api(`/api/admin/listings/${listingId}/deadline`, {
            method: "POST",
            body: { actor_id: actorId, deadline: nextDeadline.trim() },
          });
          showFeedback(`Updated deadline for listing #${listingId} to ${nextDeadline.trim()}.`);
          await loadAdminData();
        } else if (action === "export") {
          const res = await api(`/api/admin/listings/${listingId}/export?actor_id=${actorId}`);
          lastExportData = res;
          lastExportListingId = listingId;
          const section = document.getElementById("adminExportSection");
          document.getElementById("adminExportHeading").textContent = `Applicant Package · ${btn.dataset.title || `Listing #${listingId}`}`;
          document.getElementById("adminExportJson").textContent = JSON.stringify(res, null, 2);
          const cardsEl = document.getElementById("adminApplicantsCards");
          const pkg = res.package || [];
          cardsEl.innerHTML = pkg.length
            ? pkg
                .map(
                  (app) => `
                  <div class="border rounded p-3 bg-light">
                    <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
                      <strong>Application #${app.id} <span class="text-muted fw-normal">(Graduate #${app.graduate_id})</span></strong>
                      ${statusBadge(app.status)}
                    </div>
                    <p class="small mb-1"><strong>Cover letter:</strong> ${esc(app.cover_letter)}</p>
                    ${app.resume_text ? `<p class="small text-muted mb-2"><strong>Resume:</strong> ${esc(app.resume_text)}</p>` : ""}
                    <button class="btn btn-sm btn-outline-dark" type="button" data-admin-history="${app.id}">View History</button>
                    <div id="adminHistory-${app.id}" class="d-none mt-2 pt-2 border-top"></div>
                  </div>`
                )
                .join("")
            : `<div class="board-empty">No applicants for this listing yet.</div>`;
          section.classList.remove("d-none");
          section.scrollIntoView({ behavior: "smooth" });
        }
      } catch (err) {
        showFeedback(err.message, "danger");
      }
    }

    root.addEventListener("click", async (e) => {
      const actionBtn = e.target.closest("[data-admin-action]");
      if (actionBtn) {
        await handleAdminAction(actionBtn);
        return;
      }
      const histBtn = e.target.closest("[data-admin-history]");
      if (histBtn) {
        const appId = Number(histBtn.dataset.adminHistory);
        const box = document.getElementById(`adminHistory-${appId}`);
        if (!box) return;
        box.classList.remove("d-none");
        box.innerHTML = `<small class="text-muted">Loading history…</small>`;
        try {
          const data = await api(`/api/applications/${appId}/history?actor_id=${actorId}`);
          const rows = data.history || [];
          box.innerHTML = rows.length
            ? `<ul class="history-list">${rows
                .map(
                  (c) =>
                    `<li><code>${esc(c.old_status)}</code> → <code>${esc(c.new_status)}</code> <span class="text-muted">(by user #${esc(c.changed_by)})</span></li>`
                )
                .join("")}</ul>`
            : `<small class="text-muted">No status transitions recorded yet.</small>`;
        } catch (err) {
          box.innerHTML = `<div class="text-danger small">${esc(err.message)}</div>`;
        }
      }
    });

    document.getElementById("downloadExportBtn")?.addEventListener("click", () => {
      if (!lastExportData) return;
      const blob = new Blob([JSON.stringify(lastExportData, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `listing-${lastExportListingId}-applicants.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("closeExportBtn")?.addEventListener("click", () => {
      document.getElementById("adminExportSection")?.classList.add("d-none");
    });

    document.getElementById("refreshAdminBtn")?.addEventListener("click", loadAdminData);
    loadAdminData();
  }
})();
