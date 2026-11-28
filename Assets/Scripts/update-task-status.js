/** Update Task Status v2.0 — Note Toolbar / Execute JavaScript file
 * No Templater, JS Engine, or automatic Linter execution.
 */
const app = ntb.app;
const { Notice, TFolder, getFrontMatterInfo, parseYaml } = ntb.o;
const m = ntb.o.moment ?? globalThis.moment;

// Configuration: vault-relative paths, no trailing slash.
const CFG = {
  root: "Task",
  inbox: "Task/Inbox",
  archive: "Task/Archived",
  category: "[[Task]]",
  format: "YYYY-MM-DDTHH:mm:ssZ",
};

const S = {
  backlog: "[[Backlog]]",
  progress: "[[In Progress]]",
  completed: "[[Completed]]",
  cancelled: "[[Cancelled]]",
  archived: "[[Archived]]",
};

const K = {
  status: "task-status",
  done: "task-done",
  cancelled: "task-cancelled",
  archived: "task-archived"
};

const DATES = [K.done, K.cancelled, K.archived];
const SCHEDULE = ["task-scheduled-start", "task-scheduled-end", "task-due"];
const WATCH = ["categories", K.status, ...DATES, ...SCHEDULE];

const ACTIONS = {
  backlog: [
    ["Start Task", "progress"],
    ["Complete Task", "completed"],
    ["Cancel Task", "cancelled"]
  ],
  progress: [
    ["Move to Backlog", "backlog"],
    ["Complete Task", "completed"],
    ["Cancel Task", "cancelled"]
  ],
  completed: [
    ["Reopen Task", "reopen"],
    ["Archive Task", "archive"]
  ],
  cancelled: [
    ["Reopen Task", "reopen"],
    ["Archive Task", "archive"]
  ],
  archived: [],
};

const notify = (s, ms = 5000) => new Notice(s, ms);
const fail = (s) => { throw new Error(s); };
const file = app.workspace.getActiveFile();

if (!file || file.extension !== "md") {
  notify("No active Markdown note.");
  return;
}

if (typeof m !== "function") {
  notify("Obsidian Moment API unavailable.");
  return;
}

// ─────────────────────────────────────
// Execution Lock & Session Management
// ─────────────────────────────────────

// Lock only during actual file modifications.
const lockKey = Symbol.for(
  "note-toolbar.update-task-status.v2.1.locks"
);

const locks = globalThis[lockKey] ??= new WeakSet();

// Track the latest interaction for each Task.
const sessionKey = Symbol.for(
  "note-toolbar.update-task-status.v2.1.sessions"
);

const sessions = globalThis[sessionKey] ??= new WeakMap();

if (locks.has(file)) {
  notify("A task operation is already running.");
  return;
}

// A new invocation invalidates previous interactions.
const session = Symbol("task-session");

sessions.set(file, session);

// ─────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────

const within = (path, folder) => path.startsWith(folder + "/");

const empty = (v) =>
  v == null || (typeof v === "string" && !v.trim());

const state = (fm) =>
  Object.keys(S).find((k) => S[k] === fm[K.status]) ?? null;

const label = (k) => S[k]?.slice(2, -2) ?? "Unknown";

const now = () => m().format(CFG.format);

const value = (v) => v == null ? null : v;

// Compare only fields relevant to this action;
// never overwrite unrelated edits.
const signature = (fm) =>
  JSON.stringify(WATCH.map((k) => value(fm[k])));

const dateValue = (v, allowDate = false) => {
  if (v instanceof Date) {
    return Number.isFinite(v.getTime()) ? v.getTime() : null;
  }

  if (typeof v !== "string") return null;

  const s = v.trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);

  if (dateOnly && !allowDate) return null;

  if (
    !dateOnly &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(s)
  ) return null;

  // Reject out-of-range UTC offsets,
  // which some ISO parsers normalize silently.
  const offset = s.match(/([+-])(\d{2}):?(\d{2})$/);

  if (offset && (+offset[2] > 23 || +offset[3] > 59)) {
    return null;
  }

  const d = m(s, m.ISO_8601, true);

  return d.isValid() ? d.valueOf() : null;
};

const validPast = (v) => {
  const t = dateValue(v);
  return t !== null && t <= Date.now();
};

const showValue = (v) =>
  empty(v)
    ? "(empty)"
    : v instanceof Date
      ? (
        Number.isFinite(v.getTime())
          ? v.toISOString()
          : "Invalid Date"
      )
      : JSON.stringify(v);

const cleanLabel = (s) =>
  String(s)
    .replace(/[\r\n]/g, " ")
    .replace(/[\\`*_[\]<>]/g, "\\$&");

// ─────────────────────────────────────
// Task Identity Validation
// ─────────────────────────────────────

function assertFile(path) {
  if (
    file.path !== path ||
    app.vault.getAbstractFileByPath(path) !== file
  ) {
    fail("Task was moved or deleted. Run the action again.");
  }

  if (!within(path, CFG.root)) {
    fail(`Task must be inside ${CFG.root}/.`);
  }
}

function assertIdentity(fm, path) {
  assertFile(path);

  const cats = Array.isArray(fm.categories)
    ? fm.categories
    : [fm.categories];

  if (!cats.includes(CFG.category)) {
    fail(`Missing Task category: ${CFG.category}`);
  }
}

async function read(path = file.path) {
  assertFile(path);

  const info = getFrontMatterInfo(
    await app.vault.read(file)
  );

  assertFile(path);

  if (!info.exists) {
    fail("This note has no YAML Properties.");
  }

  const fm = parseYaml(info.frontmatter);

  if (!fm || typeof fm !== "object" || Array.isArray(fm)) {
    fail("Invalid YAML Properties.");
  }

  assertIdentity(fm, path);

  return fm;
}

// ─────────────────────────────────────
// Properties and Date Validation
// ─────────────────────────────────────

function inspect(fm, path) {
  const errors = [];
  const warnings = [];

  const st = state(fm);
  const archivedPath = within(path, CFG.archive);
  const has = (k) => !empty(fm[k]);

  if (!st) {
    errors.push("Missing or unknown task-status.");
  }

  // Validate lifecycle dates.
  for (const k of DATES) {
    if (has(k) && !validPast(fm[k])) {
      errors.push(`${k}: invalid or future date/time.`);
    }
  }

  // Backlog / In Progress
  if (st === "backlog" || st === "progress") {
    for (const k of DATES) {
      if (has(k)) {
        errors.push(`${k} must be empty for ${label(st)}.`);
      }
    }
  }

  // Completed / Cancelled
  if (st === "completed" || st === "cancelled") {
    const required =
      st === "completed" ? K.done : K.cancelled;

    const other =
      st === "completed" ? K.cancelled : K.done;

    if (!has(required)) {
      errors.push(`${required} is required.`);
    }

    if (has(other)) {
      errors.push(`${other} must be empty.`);
    }

    if (has(K.archived)) {
      errors.push(`${K.archived} must be empty.`);
    }
  }

  // Archived
  if (st === "archived") {
    if (has(K.done) === has(K.cancelled)) {
      errors.push(
        "Archived Task must have exactly one completion/cancellation date."
      );
    }

    if (!has(K.archived)) {
      errors.push(`${K.archived} is required.`);
    }

    const end =
      dateValue(fm[K.done]) ?? dateValue(fm[K.cancelled]);

    const archive = dateValue(fm[K.archived]);

    if (
      end !== null &&
      archive !== null &&
      archive < end
    ) {
      errors.push(
        "Archive time precedes completion/cancellation."
      );
    }

    if (!archivedPath) {
      errors.push(
        `Archived Task is outside ${CFG.archive}/.`
      );
    }

  } else if (st && archivedPath) {
    errors.push(
      "Non-archived Task is inside the archive folder."
    );
  }

  // Scheduling warnings
  for (const k of SCHEDULE) {
    if (has(k) && dateValue(fm[k], true) === null) {
      warnings.push(`${k}: invalid date/time.`);
    }
  }

  const [start, end, due] = SCHEDULE.map(
    (k) => dateValue(fm[k], true)
  );

  // Date-only deadlines include the full local calendar day.
  const dueEnd =
    typeof fm[SCHEDULE[2]] === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(fm[SCHEDULE[2]]) &&
    due !== null
      ? m(fm[SCHEDULE[2]], "YYYY-MM-DD", true)
          .endOf("day")
          .valueOf()
      : due;

  const scheduledEnd =
    typeof fm[SCHEDULE[1]] === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(fm[SCHEDULE[1]]) &&
    end !== null
      ? m(fm[SCHEDULE[1]], "YYYY-MM-DD", true)
          .endOf("day")
          .valueOf()
      : end;

  if (
    start !== null &&
    scheduledEnd !== null &&
    start > scheduledEnd
  ) {
    warnings.push("Scheduled start is after scheduled end.");
  }

  if (
    end !== null &&
    dueEnd !== null &&
    end > dueEnd
  ) {
    warnings.push("Scheduled end is after due date.");
  }

  return {
    errors: [...new Set(errors)],
    warnings
  };
}

// ─────────────────────────────────────
// User Interface
// ─────────────────────────────────────

async function choose(items, heading) {
  return ntb.suggester(
    items.map(([text]) => text),
    items.map(([, key]) => key),
    {
      label: heading,
      placeholder: "Select an action…",
      rendermd: false,
      allowCustomInput: false,
    }
  );
}

async function confirm(
  heading,
  text,
  verb = "Confirm"
) {
  const { Modal, Setting } = ntb.o;

  await new Promise((resolve) =>
    setTimeout(resolve, 0)
  );

  return new Promise((resolve) => {
    let confirmed = false;

    class TaskConfirmModal extends Modal {
      onOpen() {
        const { contentEl } = this;

        contentEl.empty();

        this.setTitle(heading);

        // Description
        const message = contentEl.createDiv({
          text: text
        });

        message.style.whiteSpace = "pre-wrap";
        message.style.paddingTop = "1em";
        message.style.paddingBottom = "1em";

        // Action buttons
        new Setting(contentEl)
          .addButton((btn) =>
            btn
              .setButtonText(verb)
              .setCta()
              .onClick(() => {
                confirmed = true;
                this.close();
              })
          )
          .addButton((btn) =>
            btn
              .setButtonText("Cancel")
              .onClick(() => {
                confirmed = false;
                this.close();
              })
          );
      }

      onClose() {
        this.contentEl.empty();
        resolve(confirmed);
      }
    }

    new TaskConfirmModal(app).open();
  });
}

async function inputDate(
  key,
  existing,
  minimum = null
) {
  const { Modal, Setting } = ntb.o;

  const LOCAL_FORMAT = "YYYY-MM-DDTHH:mm:ss";

  const TITLES = {
    [K.done]: "Completion Time",
    [K.cancelled]: "Cancellation Time",
    [K.archived]: "Archive Time"
  };

  const title = TITLES[key] ?? key;

  // Allow the previous modal to finish closing.
  await new Promise((resolve) =>
    setTimeout(resolve, 0)
  );

  return new Promise((resolve) => {
    let result = null;

    class TaskDatePickerModal extends Modal {
      onOpen() {
        const { contentEl } = this;

        contentEl.empty();

        this.setTitle(`Set ${title}`);

        // Description
        contentEl.createEl("p", {
          text: `Select the actual ${title.toLowerCase()}.`
        });

        // Date & Time Picker
        const input = contentEl.createEl("input", {
          type: "datetime-local",
          attr: {
            step: "1",
            "aria-label": title
          }
        });

        input.style.width = "100%";
        input.style.boxSizing = "border-box";
        input.style.marginBottom = "12px";

        // Maximum allowed time: now
        input.max = m().format(LOCAL_FORMAT);

        // Minimum allowed time
        if (minimum !== null) {
          input.min = m(
            Math.ceil(minimum / 1000) * 1000
          ).format(LOCAL_FORMAT);
        }

        // Preserve the existing date if parseable.
        const existingTime = dateValue(existing);

        if (existingTime !== null) {
          input.value = m(existingTime)
            .format(LOCAL_FORMAT);
        }

        // Display validation errors inside the modal.
        const errorEl = contentEl.createDiv();

        errorEl.style.color = "var(--text-error)";
        errorEl.style.fontSize = "var(--font-ui-small)";
        errorEl.style.whiteSpace = "pre-wrap";
        errorEl.setAttribute("aria-live", "polite");

        // Clear error when the value changes.
        input.addEventListener("input", () => {
          errorEl.textContent = "";
        });

        // Validate and save the selected date.
        const save = () => {
          const text = input.value;

          input.max = m().format(LOCAL_FORMAT);

          if (!text) {
            errorEl.textContent =
              "Please select a date and time.";

            return;
          }

          const t = dateValue(text);

          if (t === null) {
            errorEl.textContent =
              "Invalid date or time.";

            return;
          }

          if (t > Date.now()) {
            errorEl.textContent =
              "Date and time cannot be in the future.";

            return;
          }

          if (
            minimum !== null &&
            t < minimum
          ) {
            errorEl.textContent =
              "Date and time cannot be earlier than " +
              m(minimum).format("YYYY-MM-DD HH:mm:ss") +
              ".";

            return;
          }

          // Convert to the existing Task date format.
          result = m(t).format(CFG.format);

          this.close();
        };

        // Action buttons
        new Setting(contentEl)
          .addButton((btn) =>
            btn
              .setButtonText("Confirm")
              .setCta()
              .onClick(save)
          )
          .addButton((btn) =>
            btn
              .setButtonText("Cancel")
              .onClick(() => {
                result = null;
                this.close();
              })
          );
      }

      onClose() {
        this.contentEl.empty();
        resolve(result);
      }
    }

    new TaskDatePickerModal(app).open();
  });
}

// ─────────────────────────────────────
// File Destination Validation
// ─────────────────────────────────────

function destinationFor(folder) {
  return `${folder}/${file.name}`;
}

function checkDestination(path, originalPath) {
  if (path === originalPath) return;

  const folder = path.slice(
    0,
    path.lastIndexOf("/")
  );

  if (
    !(app.vault.getAbstractFileByPath(folder) instanceof TFolder)
  ) {
    fail(`Destination folder not found: ${folder}`);
  }

  const existing = app.vault.getAbstractFileByPath(path);

  const caseConflict = app.vault.getAllLoadedFiles().some(
    (f) =>
      f !== file &&
      f.path.toLowerCase() === path.toLowerCase()
  );

  if (existing || caseConflict) {
    fail(`Destination already exists: ${path}`);
  }
}

function apply(fm, patch) {
  for (const [key, val] of Object.entries(patch)) {
    fm[key] = val;
  }
}

// ─────────────────────────────────────
// Safe Commit and Rollback
// ─────────────────────────────────────

// Revalidate immediately before writing and
// again inside processFrontMatter.
//
// A move and a YAML update cannot form
// one atomic Obsidian transaction.

// ─────────────────────────────────────
// Execution Lock Wrapper
// ─────────────────────────────────────

async function commit(
  before,
  originalPath,
  patch,
  destination = originalPath
) {
  // Ignore outdated interactions.
  if (sessions.get(file) !== session) {
    return false;
  }

  // Prevent concurrent file modifications.
  if (locks.has(file)) {
    notify("A task operation is already running.");
    return false;
  }

  locks.add(file);

  try {
    return await commitChanges(
      before,
      originalPath,
      patch,
      destination
    );
  } finally {
    // Always release the lock after file operations.
    locks.delete(file);
  }
}

// ─────────────────────────────────────
// Safe Commit and Rollback
// ─────────────────────────────────────

async function commitChanges(
  before,
  originalPath,
  patch,
  destination = originalPath
) {
  const beforeSig = signature(before);
  const fresh = await read(originalPath);

  if (signature(fresh) !== beforeSig) {
    fail("Task Properties changed. Run the action again.");
  }

  const expected = { ...fresh, ...patch };
  const expectedSig = signature(expected);

  const issues = inspect(expected, destination).errors;

  if (issues.length) {
    fail(`Result would be invalid:\n${issues.join("\n")}`);
  }

  // No-op detection.
  if (
    beforeSig === expectedSig &&
    destination === originalPath
  ) {
    notify("No changes needed.");
    return false;
  }

  checkDestination(destination, originalPath);

  const moving = destination !== originalPath;

  try {
    // Move file first, if necessary.
    if (moving) {
      await app.fileManager.renameFile(
        file,
        destination
      );
    }

    assertFile(destination);

    // Update Properties.
    if (beforeSig !== expectedSig) {
      await app.fileManager.processFrontMatter(
        file,
        (fm) => {
          assertIdentity(fm, destination);

          if (signature(fm) !== beforeSig) {
            fail(
              "Task Properties changed during the operation."
            );
          }

          apply(fm, patch);
        }
      );
    } else {
      const afterMove = await read(destination);

      if (signature(afterMove) !== beforeSig) {
        fail("Task Properties changed during the move.");
      }
    }

  } catch (error) {

    // Attempt to rollback file location.
    if (moving && file.path === destination) {
      try {
        const current = await read(destination);

        // Do not move back if the Properties actually
        // changed (e.g. Sync, partial save).
        if (signature(current) !== beforeSig) {
          fail(
            "Properties changed; automatic rollback is unsafe."
          );
        }

        checkDestination(originalPath, destination);

        await app.fileManager.renameFile(
          file,
          originalPath
        );

      } catch (rollbackError) {
        console.error(
          "Task rollback failed",
          error,
          rollbackError
        );

        fail(
          `Operation failed; rollback unavailable.\n` +
          `Original: ${originalPath}\n` +
          `Current: ${file.path}\n` +
          `Inspect Properties manually.`
        );
      }

      fail(
        `Operation failed; file moved back. ${error.message ?? error}`
      );
    }

    if (moving && file.path !== originalPath) {
      fail(
        `Operation failed.\n` +
        `Original: ${originalPath}\n` +
        `Current: ${file.path}\n` +
        `Inspect manually.`
      );
    }

    throw error;
  }

  return true;
}

// ─────────────────────────────────────
// Repair Task
// ─────────────────────────────────────

// Repair only status/lifecycle dates/path.
// Scheduling issues are warnings.

async function repair(fm, path, issues) {
  const proceed = await choose(
    [
      ["Repair Task", "repair"],
      ["Cancel / No changes", "no"]
    ],
    `Task data needs attention:\n\n${
      issues.map((x) => `- ${x}`).join("\n")
    }`
  );

  if (proceed !== "repair") return;

  let st = state(fm);

  // Missing or invalid status.
  if (!st) {
    st = await choose(
      Object.keys(S).map((k) => [label(k), k]),
      "Select the correct existing task status."
    );

    if (!Object.hasOwn(S, st)) return;
  }

  const patch = {
    [K.status]: S[st],
    [K.done]: null,
    [K.cancelled]: null,
    [K.archived]: null
  };

  // Repair Completed / Cancelled dates.
  if (st === "completed" || st === "cancelled") {
    const key =
      st === "completed" ? K.done : K.cancelled;

    patch[key] = validPast(fm[key])
      ? fm[key]
      : await inputDate(key, fm[key]);

    if (patch[key] === null) return;
  }

  // Repair Archived dates.
  if (st === "archived") {
    const validDone = validPast(fm[K.done]);
    const validCancel = validPast(fm[K.cancelled]);

    let key;

    if (validDone !== validCancel) {
      key = validDone ? K.done : K.cancelled;
    } else {
      key = await choose(
        [
          ["Completed before archive", K.done],
          ["Cancelled before archive", K.cancelled]
        ],
        "Which outcome is correct? The other date will be cleared."
      );

      if (![K.done, K.cancelled].includes(key)) {
        return;
      }
    }

    patch[key] = validPast(fm[key])
      ? fm[key]
      : await inputDate(key, fm[key]);

    if (patch[key] === null) return;

    const end = dateValue(patch[key]);

    patch[K.archived] =
      validPast(fm[K.archived]) &&
      dateValue(fm[K.archived]) >= end
        ? fm[K.archived]
        : await inputDate(
            K.archived,
            fm[K.archived],
            end
          );

    if (patch[K.archived] === null) return;
  }

  // Fix inconsistent paths only.
  // This does not restore a correctly archived Task.
  const dest =
    st === "archived" && !within(path, CFG.archive)
      ? destinationFor(CFG.archive)
      : st !== "archived" && within(path, CFG.archive)
        ? destinationFor(CFG.inbox)
        : path;

  // Generate a preview of all proposed changes.
  const changes = Object.entries(patch)
    .filter(
      ([k, v]) =>
        JSON.stringify(value(fm[k])) !==
        JSON.stringify(value(v))
    )
    .map(
      ([k, v]) =>
        `- ${k}: ${cleanLabel(showValue(fm[k]))} → ${cleanLabel(showValue(v))}`
    );

  if (dest !== path) {
    changes.push(`- Move to: ${cleanLabel(dest)}`);
  }

  if (!changes.length) {
    notify("No repairs needed.");
    return;
  }

  checkDestination(dest, path);

  // Require confirmation before applying repairs.
  if (
    !(await confirm(
      "Apply repair?",
      changes.join("\n"),
      "Apply Repair"
    ))
  ) {
    return;
  }

  if (await commit(fm, path, patch, dest)) {
    notify(
      "Task repaired. Run Update Task Status again."
    );
  }
}

// ─────────────────────────────────────
// Main
// ─────────────────────────────────────

try {
  const path = file.path;
  const fm = await read(path);

  const { errors, warnings } = inspect(fm, path);

  // Scheduling warnings do not block normal operations.
  if (warnings.length) {
    notify(
      `Task scheduling warnings (not changed):\n${
        warnings.join("\n")
      }`,
      10000
    );
  }

  // Repair invalid Properties before status changes.
  if (errors.length) {
    await repair(fm, path, errors);
    return;
  }

  const st = state(fm);

  // Protect correctly archived Tasks.
  if (st === "archived") {
    notify("This Task is already archived.");
    return;
  }

  // Show only valid actions for the current status.
  const action = await choose(
    ACTIONS[st],
    `Current status: ${label(st)}` +
    (
      warnings.length
        ? `\n\nWarnings: ${warnings.join("; ")}`
        : ""
    )
  );

  // Cancel or invalid selection.
  if (!ACTIONS[st].some(([, key]) => key === action)) {
    return;
  }

  // Cancel Task confirmation.
  if (
    action === "cancelled" &&
    !(await confirm(
      "Cancel Task?",
      "This will mark the Task as Cancelled and record the cancellation time.",
      "Cancel Task"
    ))
  ) {
    return;
  }

  // Reopen Task confirmation.
  if (
    action === "reopen" &&
    !(await confirm(
      "Reopen Task?",
      `This will clear the ${
        st === "completed"
          ? "completion"
          : "cancellation"
      } time and set In Progress.`,
      "Reopen Task"
    ))
  ) {
    return;
  }

  let patch;
  let dest = path;

  // Archive Task.
  if (action === "archive") {
    dest = destinationFor(CFG.archive);

    checkDestination(dest, path);

    if (
      !(await confirm(
        "Archive Task?",
        `The Task will be archived and moved to:\n\n${cleanLabel(dest)}`,
        "Archive Task"
      ))
    ) {
      return;
    }

    patch = {
      [K.status]: S.archived,
      [K.archived]: now()
    };

  } else {

    // Normal status transition.
    const target =
      action === "reopen" ? "progress" : action;

    const stamp = now();

    patch = {
      [K.status]: S[target],
      [K.done]: target === "completed" ? stamp : null,
      [K.cancelled]: target === "cancelled" ? stamp : null,
      [K.archived]: null
    };
  }

  // Commit changes.
  if (await commit(fm, path, patch, dest)) {
    notify(
      action === "archive"
        ? "Task archived and moved."
        : `Task marked as ${label(state(patch))}.`
    );
  }

} catch (error) {
  console.error("Update Task Status v2:", error);

  notify(
    error.message ?? String(error),
    10000
  );

} finally {
  // Clean up only the current interaction.
  if (sessions.get(file) === session) {
    sessions.delete(file);
  }
}