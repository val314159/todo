const state = {
  tasks: [],
  filter: "all",
  priority: "all",
  sort: "due",
  query: "",
  view: "tasks",
  selectedTaskId: null,
};

const elts = {
  form: document.getElementById("taskForm"),
  editor: document.getElementById("taskEditor"),
  editingId: document.getElementById("editingId"),
  title: document.getElementById("titleInput"),
  priority: document.getElementById("priorityInput"),
  due: document.getElementById("dueInput"),
  dueTime: document.getElementById("dueTimeInput"),
  duration: document.getElementById("durationInput"),
  dependencySearch: document.getElementById("dependencySearchInput"),
  dependencyList: document.getElementById("dependencyList"),
  notes: document.getElementById("notesInput"),
  submit: document.getElementById("submitButton"),
  cancelEdit: document.getElementById("cancelEditButton"),
  reload: document.getElementById("reloadButton"),
  error: document.getElementById("errorBox"),
  search: document.getElementById("searchInput"),
  priorityFilter: document.getElementById("priorityFilter"),
  sort: document.getElementById("sortSelect"),
  clearCompleted: document.getElementById("clearCompletedButton"),
  tasksView: document.getElementById("tasksView"),
  summaryView: document.getElementById("summaryView"),
  viewMetric: document.getElementById("viewMetric"),
  summaryOverdue: document.getElementById("summaryOverdue"),
  summaryToday: document.getElementById("summaryToday"),
  summaryUpcoming: document.getElementById("summaryUpcoming"),
  summaryNoDate: document.getElementById("summaryNoDate"),
  summaryDone: document.getElementById("summaryDone"),
  summaryDoneBand: document.getElementById("summaryDoneBand"),
  summaryDetail: document.getElementById("summaryDetail"),
  list: document.getElementById("taskList"),
  empty: document.getElementById("emptyState"),
  noMatch: document.getElementById("noMatchState"),
  summary: document.getElementById("summaryLine"),
  allCount: document.getElementById("allCount"),
  activeCount: document.getElementById("activeCount"),
  doneCount: document.getElementById("doneCount"),
};

const formState = {
  dependencyIds: new Set(),
  dependencyQuery: "",
};

const priorityRank = { high: 0, medium: 1, low: 2 };
const priorityClass = {
  high: "border-red-200 bg-red-50 text-red-700",
  medium: "border-amber-200 bg-amber-50 text-amber-800",
  low: "border-emerald-200 bg-emerald-50 text-emerald-700",
};
const stateCycle = ["IDLE", "AWAITING", "RUNNING", "READY", "ERROR"];
const stateClass = {
  IDLE: "border-zinc-200 bg-white text-zinc-500",
  AWAITING: "border-sky-200 bg-sky-50 text-sky-700",
  RUNNING: "border-emerald-200 bg-emerald-50 text-emerald-700",
  READY: "border-teal-200 bg-teal-50 text-teal-700",
  ERROR: "border-red-200 bg-red-50 text-red-700",
  DONE: "border-zinc-300 bg-zinc-100 text-zinc-500",
};

function showError(message) {
  elts.error.textContent = message;
  elts.error.hidden = false;
}

function clearError() {
  elts.error.hidden = true;
  elts.error.textContent = "";
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed with ${response.status}`);
  }
  return data;
}

async function loadTasks() {
  clearError();
  try {
    const data = await api("/api/tasks");
    state.tasks = data.tasks || [];
    renderDependencyChecklist();
    render();
  } catch (error) {
    showError(error.message);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function dateForInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return dateToInput(date);
}

function dateToInput(date) {
  const pad = (num) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function timeForInput(value, hasTime) {
  if (!value || !hasTime) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (num) => String(num).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dueLabel(value) {
  if (!value) return "No due date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

function dueLabelForTask(task) {
  if (!task.due_at) return "No due date";
  const date = new Date(task.due_at);
  if (Number.isNaN(date.getTime())) return task.due_at;
  if (!task.due_has_time) return dueLabel(task.due_at);
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function dueClass(task) {
  if (task.completed || !task.due_at) return "text-zinc-500";
  const time = new Date(task.due_at).getTime();
  if (Number.isNaN(time)) return "text-zinc-500";
  return time < Date.now() ? "text-red-700" : "text-zinc-500";
}

function durationLabel(minutes) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return "";
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (!hours) return `${mins}m`;
  if (!mins) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function titleClass(task) {
  if (task.state === "DONE") return "font-normal text-zinc-500 line-through";
  if (task.state === "RUNNING" || task.state === "ERROR") return "font-bold text-zinc-950";
  if (task.state === "AWAITING" || task.state === "READY") return "font-normal text-zinc-700";
  return "font-normal text-zinc-950";
}

function nextState(value) {
  const index = stateCycle.indexOf(value);
  if (index === -1) return "IDLE";
  return stateCycle[(index + 1) % stateCycle.length];
}

function matchesTask(task) {
  if (state.filter === "active" && task.completed) return false;
  if (state.filter === "completed" && !task.completed) return false;
  if (state.priority !== "all" && task.priority !== state.priority) return false;
  const query = state.query.trim().toLowerCase();
  if (!query) return true;
  const dependencies = (task.dependencies || [])
    .map((dependency) => `${dependency.title} ${dependency.state}`)
    .join(" ");
  return `${task.title} ${task.notes || ""} ${durationLabel(task.duration_minutes)} ${dependencies}`.toLowerCase().includes(query);
}

function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    if (state.sort === "priority") {
      return (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9)
        || String(a.title).localeCompare(String(b.title));
    }
    if (state.sort === "created") {
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    }
    if (state.sort === "title") {
      return String(a.title).localeCompare(String(b.title));
    }
    return String(a.due_at || "9999").localeCompare(String(b.due_at || "9999"))
      || (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9);
  });
}

function renderCounts() {
  const done = state.tasks.filter((task) => task.completed).length;
  const active = state.tasks.length - done;
  elts.allCount.textContent = state.tasks.length;
  elts.activeCount.textContent = active;
  elts.doneCount.textContent = done;
  elts.clearCompleted.disabled = done === 0;
  elts.clearCompleted.classList.toggle("opacity-50", done === 0);
  elts.clearCompleted.classList.toggle("cursor-not-allowed", done === 0);
}

function renderTabs() {
  document.querySelectorAll(".filter-tab").forEach((button) => {
    const selected = button.dataset.filter === state.filter;
    button.className = `filter-tab h-9 flex-1 rounded-md px-3 text-sm font-medium sm:flex-none ${selected ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`;
  });
  document.querySelectorAll(".view-tab").forEach((button) => {
    const selected = button.dataset.view === state.view;
    button.className = `view-tab inline-flex h-9 items-center gap-2 rounded px-3 text-sm font-semibold ${selected ? "bg-zinc-950 text-white shadow-sm" : "text-zinc-600 hover:bg-white"}`;
  });
}

function taskRow(task) {
  const checked = task.completed ? "checked" : "";
  const priority = escapeHtml(task.priority || "medium");
  const duration = durationLabel(task.duration_minutes);
  const durationChip = duration ? `<span class="text-zinc-500">${escapeHtml(duration)}</span>` : "";
  const notes = task.notes ? `<p class="mt-2 whitespace-pre-wrap break-words text-sm text-zinc-600">${escapeHtml(task.notes)}</p>` : "";
  const dependencies = task.dependencies || [];
  const dependencyLine = dependencies.length ? `
    <p class="mt-2 text-xs text-zinc-500">
      blocked by ${dependencies.map((dependency) => {
        const related = taskById(dependency.id);
        const label = related
          ? `${related.title} (${related.state})`
          : `${dependency.title || dependency.id} (${dependency.state || "UNKNOWN"})`;
        return `<span class="mr-2 whitespace-nowrap">${escapeHtml(label)}</span>`;
      }).join("")}
    </p>
  ` : "";
  return `
    <li class="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm" data-id="${escapeHtml(task.id)}">
      <div class="flex gap-3">
        <input type="checkbox" title="Mark done" class="task-toggle mt-1 h-5 w-5 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-900" ${checked}>
        <div class="min-w-0 flex-1">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <h3 class="break-words text-base ${titleClass(task)}">${escapeHtml(task.title)}</h3>
              <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <button type="button" title="Cycle task state" class="task-state inline-flex h-6 items-center rounded-md border px-2 font-semibold ${stateClass[task.state] || stateClass.IDLE}">
                  ${escapeHtml(task.state)}
                </button>
                <span class="inline-flex h-6 items-center rounded-md border px-2 font-semibold ${priorityClass[task.priority] || priorityClass.medium}">${priority}</span>
                <span class="${dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
                ${durationChip}
              </div>
              ${notes}
              ${dependencyLine}
            </div>
            <div class="flex shrink-0 gap-1">
              <button type="button" title="Edit task" class="task-edit grid h-9 w-9 place-items-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900">
                <i data-lucide="pencil" class="h-4 w-4"></i>
              </button>
              <button type="button" title="Delete task" class="task-delete grid h-9 w-9 place-items-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-red-50 hover:text-red-700 focus:outline-none focus:ring-2 focus:ring-red-700">
                <i data-lucide="trash-2" class="h-4 w-4"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    </li>
  `;
}

function render() {
  renderCounts();
  renderTabs();
  const visible = sortTasks(state.tasks.filter(matchesTask));
  elts.list.innerHTML = visible.map(taskRow).join("");
  const hasAnyTasks = state.tasks.length > 0;
  const hasVisibleTasks = visible.length > 0;
  setPanelVisible(elts.empty, !hasAnyTasks);
  setPanelVisible(elts.noMatch, hasAnyTasks && !hasVisibleTasks);
  const active = state.tasks.filter((task) => !task.completed).length;
  elts.summary.textContent = `${visible.length} shown, ${active} active`;
  elts.viewMetric.textContent = state.view === "summary"
    ? `${active} active, ${state.tasks.length} total`
    : `${visible.length} shown`;
  elts.tasksView.classList.toggle("hidden", state.view !== "tasks");
  elts.summaryView.classList.toggle("hidden", state.view !== "summary");
  elts.editor.classList.toggle("hidden", state.view === "summary");
  renderSummary(visible);
  if (window.lucide) lucide.createIcons();
}

function renderSummary(tasks) {
  const groups = {
    overdue: [],
    today: [],
    upcoming: [],
    noDate: [],
    done: [],
  };
  const now = new Date();
  const todayKey = dateToInput(now);

  for (const task of sortTasks(tasks)) {
    if (task.completed) {
      groups.done.push(task);
      continue;
    }
    if (!task.due_at) {
      groups.noDate.push(task);
      continue;
    }
    const due = new Date(task.due_at);
    if (Number.isNaN(due.getTime())) {
      groups.noDate.push(task);
      continue;
    }
    const dueKey = dateToInput(due);
    if (due.getTime() < now.getTime() && dueKey !== todayKey) groups.overdue.push(task);
    else if (dueKey === todayKey) groups.today.push(task);
    else groups.upcoming.push(task);
  }

  renderSummaryGroup(elts.summaryOverdue, groups.overdue, "Nothing overdue.");
  renderSummaryGroup(elts.summaryToday, groups.today, "Nothing due today.");
  renderSummaryGroup(elts.summaryUpcoming, groups.upcoming.slice(0, 12), "No upcoming dated tasks.");
  renderSummaryGroup(elts.summaryNoDate, groups.noDate, "No undated tasks.");
  renderSummaryGroup(elts.summaryDone, groups.done.slice(0, 12), "No completed tasks.");
  elts.summaryDoneBand.hidden = groups.done.length === 0;
  const visibleIds = new Set(tasks.map((task) => task.id));
  if (state.selectedTaskId && !visibleIds.has(state.selectedTaskId)) {
    state.selectedTaskId = null;
  }
  renderSummaryDetail();
}

function renderSummaryGroup(list, tasks, emptyText) {
  if (!tasks.length) {
    list.innerHTML = `<li class="rounded-md border border-dashed border-zinc-200 bg-white/70 px-3 py-2 text-sm text-zinc-500">${emptyText}</li>`;
    return;
  }
  list.innerHTML = tasks.map(summaryRow).join("");
}

function summaryRow(task) {
  const dependencies = task.dependencies || [];
  const blockers = dependencies.filter((dependency) => {
    const related = taskById(dependency.id);
    return related && related.state !== "DONE";
  }).length;
  const readinessChip = blockers
    ? `<span class="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">Blocked ${blockers}</span>`
    : dependencies.length && !task.completed
      ? `<span class="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">Ready</span>`
    : "";
  const duration = durationLabel(task.duration_minutes);
  const durationChip = duration ? `<span class="text-zinc-500">${escapeHtml(duration)}</span>` : "";
  const selected = task.id === state.selectedTaskId;
  return `
    <li class="summary-row group rounded-md border px-3 py-2 shadow-sm transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md ${selected ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-200 bg-white/90"}" data-id="${escapeHtml(task.id)}">
      <label class="flex cursor-pointer items-start gap-2">
        <input type="checkbox" title="Mark done" class="summary-toggle mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-900" ${task.completed ? "checked" : ""}>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold ${selected ? "text-white" : task.completed ? "text-zinc-500 line-through" : "text-zinc-950"}">${escapeHtml(task.title)}</span>
          <span class="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <span class="${selected ? "text-zinc-200" : dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
            ${durationChip}
            ${readinessChip}
          </span>
        </span>
      </label>
    </li>
  `;
}

function renderSummaryDetail() {
  const task = state.selectedTaskId ? taskById(state.selectedTaskId) : null;
  if (!task) {
    elts.summaryDetail.innerHTML = `
      <div class="flex min-h-32 items-center justify-center rounded-md border border-dashed border-zinc-200 bg-zinc-50 px-4 text-center text-sm text-zinc-500">
        Select a summary task to inspect it.
      </div>
    `;
    return;
  }
  const blockers = task.dependencies || [];
  const blockerLine = blockers.length
    ? blockers.map((dependency) => {
        const related = taskById(dependency.id);
        return related
          ? `<span class="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700">${escapeHtml(related.title)} (${escapeHtml(related.state)})</span>`
          : `<span class="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700">${escapeHtml(dependency.id)}</span>`;
      }).join("")
    : `<span class="text-sm text-zinc-500">No blockers.</span>`;
  const duration = durationLabel(task.duration_minutes);
  elts.summaryDetail.innerHTML = `
    <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="inline-flex h-6 items-center rounded-md border px-2 text-xs font-semibold ${stateClass[task.state] || stateClass.IDLE}">${escapeHtml(task.state)}</span>
          <span class="inline-flex h-6 items-center rounded-md border px-2 text-xs font-semibold ${priorityClass[task.priority] || priorityClass.medium}">${escapeHtml(task.priority || "medium")}</span>
          <span class="text-sm ${dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
          ${duration ? `<span class="text-sm text-zinc-500">${escapeHtml(duration)}</span>` : ""}
        </div>
        <h2 class="mt-2 break-words text-xl font-semibold text-zinc-950">${escapeHtml(task.title)}</h2>
        ${task.notes ? `<p class="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-700">${escapeHtml(task.notes)}</p>` : `<p class="mt-3 text-sm text-zinc-500">No notes.</p>`}
        <div class="mt-4">
          <h3 class="text-xs font-bold uppercase tracking-wide text-zinc-500">Blocked by</h3>
          <div class="mt-2 flex flex-wrap gap-2">${blockerLine}</div>
        </div>
      </div>
      <div class="flex shrink-0 gap-2">
        <button type="button" class="summary-edit inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50">
          <i data-lucide="pencil" class="h-4 w-4"></i>
          <span>Edit</span>
        </button>
        <button type="button" class="summary-complete inline-flex h-10 items-center gap-2 rounded-lg bg-zinc-950 px-3 text-sm font-semibold text-white hover:bg-zinc-800">
          <i data-lucide="${task.completed ? "rotate-ccw" : "check"}" class="h-4 w-4"></i>
          <span>${task.completed ? "Reopen" : "Done"}</span>
        </button>
      </div>
    </div>
  `;
}

function taskById(id) {
  return state.tasks.find((task) => task.id === id);
}

function selectedDependencyIds() {
  return [...formState.dependencyIds];
}

function setSelectedDependencyIds(selectedIds = []) {
  formState.dependencyIds = new Set(selectedIds);
}

function renderDependencyChecklist() {
  const editingId = elts.editingId.value;
  const query = formState.dependencyQuery.trim().toLowerCase();
  const candidates = state.tasks
    .filter((task) => task.id !== editingId)
    .filter((task) => {
      if (!query) return true;
      return `${task.title} ${task.state} ${dueLabelForTask(task)}`.toLowerCase().includes(query);
    });

  if (!state.tasks.some((task) => task.id !== editingId)) {
    elts.dependencyList.innerHTML = `<p class="px-3 py-2 text-sm text-zinc-500">No other tasks yet.</p>`;
    return;
  }

  if (!candidates.length) {
    elts.dependencyList.innerHTML = `<p class="px-3 py-2 text-sm text-zinc-500">No matching tasks.</p>`;
    return;
  }

  elts.dependencyList.innerHTML = candidates
    .map((task) => {
      const checked = formState.dependencyIds.has(task.id) ? "checked" : "";
      const due = task.due_at ? `<span class="text-zinc-500">${escapeHtml(dueLabelForTask(task))}</span>` : "";
      return `
        <label class="flex cursor-pointer items-start gap-2 border-b border-zinc-100 px-3 py-2 last:border-b-0 hover:bg-zinc-50">
          <input type="checkbox" class="dependency-toggle mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-900" value="${escapeHtml(task.id)}" ${checked}>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm text-zinc-900">${escapeHtml(task.title)}</span>
            <span class="mt-0.5 flex flex-wrap gap-2 text-xs text-zinc-500">
              <span>${escapeHtml(task.state)}</span>
              ${due}
            </span>
          </span>
        </label>
      `;
    })
    .join("");
}

function setPanelVisible(panel, visible) {
  panel.classList.toggle("hidden", !visible);
  panel.classList.toggle("flex", visible);
}

function formPayload() {
  const hasDueTime = Boolean(elts.due.value && elts.dueTime.value);
  const dueTime = hasDueTime ? `${elts.dueTime.value}:00` : "23:59:59";
  const dueAt = elts.due.value
    ? new Date(`${elts.due.value}T${dueTime}`).toISOString()
    : null;
  const duration = elts.duration.value === "" ? null : Number.parseInt(elts.duration.value, 10);
  return {
    title: elts.title.value.trim(),
    priority: elts.priority.value,
    due_at: dueAt,
    due_has_time: hasDueTime,
    duration_minutes: Number.isFinite(duration) && duration > 0 ? duration : null,
    dependency_ids: selectedDependencyIds(),
    notes: elts.notes.value.trim(),
  };
}

function resetForm() {
  elts.form.reset();
  elts.priority.value = "medium";
  elts.editingId.value = "";
  formState.dependencyQuery = "";
  elts.dependencySearch.value = "";
  setSelectedDependencyIds();
  renderDependencyChecklist();
  elts.submit.querySelector("span").textContent = "Add task";
  elts.cancelEdit.hidden = true;
  elts.title.focus();
  if (window.lucide) lucide.createIcons();
}

function editTask(task) {
  elts.editingId.value = task.id;
  elts.title.value = task.title;
  elts.priority.value = task.priority || "medium";
  elts.due.value = dateForInput(task.due_at);
  elts.dueTime.value = timeForInput(task.due_at, task.due_has_time);
  elts.duration.value = task.duration_minutes || "";
  formState.dependencyQuery = "";
  elts.dependencySearch.value = "";
  setSelectedDependencyIds((task.dependencies || []).map((dependency) => dependency.id));
  renderDependencyChecklist();
  elts.notes.value = task.notes || "";
  elts.submit.querySelector("span").textContent = "Save task";
  elts.cancelEdit.hidden = false;
  elts.title.focus();
  if (window.lucide) lucide.createIcons();
}

elts.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  const id = elts.editingId.value;
  const payload = formPayload();
  if (!payload.title) {
    showError("Task title is required.");
    return;
  }
  elts.submit.disabled = true;
  try {
    if (id) {
      await api(`/api/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    resetForm();
    await loadTasks();
  } catch (error) {
    showError(error.message);
  } finally {
    elts.submit.disabled = false;
  }
});

elts.form.addEventListener("click", (event) => {
  const datePreset = event.target.closest(".date-preset");
  if (datePreset) {
    if (datePreset.dataset.dateClear) {
      elts.due.value = "";
      elts.dueTime.value = "";
      return;
    }
    const date = new Date();
    date.setDate(date.getDate() + Number.parseInt(datePreset.dataset.dateDays, 10));
    elts.due.value = dateToInput(date);
    return;
  }

  const timePreset = event.target.closest(".time-preset");
  if (timePreset) {
    elts.dueTime.value = timePreset.dataset.timeClear ? "" : timePreset.dataset.timeValue;
    return;
  }

  const durationPreset = event.target.closest(".duration-preset");
  if (durationPreset) {
    elts.duration.value = durationPreset.dataset.durationClear ? "" : durationPreset.dataset.durationMinutes;
  }
});

elts.dependencySearch.addEventListener("input", () => {
  formState.dependencyQuery = elts.dependencySearch.value;
  renderDependencyChecklist();
});

elts.dependencyList.addEventListener("change", (event) => {
  if (!event.target.classList.contains("dependency-toggle")) return;
  if (event.target.checked) {
    formState.dependencyIds.add(event.target.value);
  } else {
    formState.dependencyIds.delete(event.target.value);
  }
});

elts.list.addEventListener("change", async (event) => {
  if (!event.target.classList.contains("task-toggle")) return;
  const row = event.target.closest("li[data-id]");
  if (!row) return;
  clearError();
  try {
    await api(`/api/tasks/${encodeURIComponent(row.dataset.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ state: event.target.checked ? "DONE" : "RUNNING" }),
    });
    await loadTasks();
  } catch (error) {
    event.target.checked = !event.target.checked;
    showError(error.message);
  }
});

elts.list.addEventListener("click", async (event) => {
  const row = event.target.closest("li[data-id]");
  if (!row) return;
  const task = state.tasks.find((item) => item.id === row.dataset.id);
  if (!task) return;

  if (event.target.closest(".task-edit")) {
    editTask(task);
    return;
  }

  if (event.target.closest(".task-state")) {
    clearError();
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ state: nextState(task.state) }),
      });
      await loadTasks();
    } catch (error) {
      showError(error.message);
    }
    return;
  }

  if (event.target.closest(".task-delete")) {
    if (!confirm("Delete this task?")) return;
    clearError();
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      if (elts.editingId.value === task.id) resetForm();
      await loadTasks();
    } catch (error) {
      showError(error.message);
    }
  }
});

document.querySelectorAll(".filter-tab").forEach((button) => {
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    render();
  });
});

document.querySelectorAll(".view-tab").forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    render();
  });
});

elts.search.addEventListener("input", () => {
  state.query = elts.search.value;
  render();
});

elts.priorityFilter.addEventListener("change", () => {
  state.priority = elts.priorityFilter.value;
  render();
});

elts.sort.addEventListener("change", () => {
  state.sort = elts.sort.value;
  render();
});

elts.clearCompleted.addEventListener("click", async () => {
  const done = state.tasks.filter((task) => task.completed).length;
  if (!done || !confirm(`Delete ${done} completed task${done === 1 ? "" : "s"}?`)) return;
  clearError();
  try {
    await api("/api/tasks/clear-completed", { method: "POST", body: "{}" });
    resetForm();
    await loadTasks();
  } catch (error) {
    showError(error.message);
  }
});

elts.summaryView.addEventListener("change", async (event) => {
  if (!event.target.classList.contains("summary-toggle")) return;
  const row = event.target.closest("li[data-id]");
  if (!row) return;
  clearError();
  try {
    await api(`/api/tasks/${encodeURIComponent(row.dataset.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ state: event.target.checked ? "DONE" : "RUNNING" }),
    });
    await loadTasks();
  } catch (error) {
    event.target.checked = !event.target.checked;
    showError(error.message);
  }
});

elts.summaryView.addEventListener("click", async (event) => {
  if (event.target.closest(".summary-toggle")) return;

  if (event.target.closest(".summary-edit")) {
    const task = state.selectedTaskId ? taskById(state.selectedTaskId) : null;
    if (!task) return;
    state.view = "tasks";
    editTask(task);
    render();
    return;
  }

  if (event.target.closest(".summary-complete")) {
    const task = state.selectedTaskId ? taskById(state.selectedTaskId) : null;
    if (!task) return;
    clearError();
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ state: task.completed ? "RUNNING" : "DONE" }),
      });
      await loadTasks();
    } catch (error) {
      showError(error.message);
    }
    return;
  }

  const row = event.target.closest(".summary-row[data-id]");
  if (!row) return;
  state.selectedTaskId = row.dataset.id;
  render();
});

elts.reload.addEventListener("click", loadTasks);
elts.cancelEdit.addEventListener("click", resetForm);

resetForm();
loadTasks();
