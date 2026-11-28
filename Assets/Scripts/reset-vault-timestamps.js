/**
 * Reset Vault Timestamps v1.0
 *
 * Initialization utility for Obsidian Vault Template.
 * Requires Note Toolbar.
 * No Templater or JS Engine dependency.
 */

const app = ntb.app;

const {
  Notice,
  Modal,
  Setting,
  getFrontMatterInfo,
  parseYaml
} = ntb.o;

const m = ntb.o.moment ?? globalThis.moment;

// ─────────────────────────────────────
// Configuration
// ─────────────────────────────────────

const CFG = {
  format: "YYYY-MM-DDTHH:mm:ssZ",

  properties: [
    "created",
    "modified"
  ],

  // Optional vault-relative folders to exclude.
  excludeFolders: [
    // "Template",
    // "Journal",
    // "Assets"
  ]
};

const notify = (message, duration = 5000) =>
  new Notice(message, duration);

// ─────────────────────────────────────
// Execution Lock
// ─────────────────────────────────────

const lockKey = Symbol.for(
  "note-toolbar.reset-vault-timestamps.lock"
);

if (globalThis[lockKey]) {
  notify("A timestamp reset is already running.");
  return;
}

// ─────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────

function isExcluded(file) {
  return CFG.excludeFolders.some((folder) =>
    file.path.startsWith(
      folder.replace(/\/+$/, "") + "/"
    )
  );
}

function isValidDate(value) {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime());
  }

  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    return false;
  }

  return m(
    value.trim(),
    m.ISO_8601,
    true
  ).isValid();
}

async function readProperties(file) {
  const content = await app.vault.read(file);

  const info = getFrontMatterInfo(content);

  if (!info.exists) {
    return {};
  }

  const fm = parseYaml(info.frontmatter) ?? {};

  if (
    typeof fm !== "object" ||
    Array.isArray(fm)
  ) {
    throw new Error("Invalid YAML Properties.");
  }

  return fm;
}

function getEligibleProperties(fm) {
  return CFG.properties.filter(
    (key) => isValidDate(fm[key])
  );
}

// ─────────────────────────────────────
// Confirmation Modal
// ─────────────────────────────────────

async function confirmReset(stats) {
  return new Promise((resolve) => {
    let confirmed = false;

    class ResetTimestampModal extends Modal {
      onOpen() {
        const { contentEl } = this;

        contentEl.empty();

        this.setTitle("Reset Vault Timestamps?");

        const description = contentEl.createDiv({
          text:
            "This operation will reset existing " +
            "created and modified dates to the current time."
        });

        description.style.paddingTop = "1em";

        const summary = contentEl.createDiv();

        summary.style.paddingTop = "1em";
        summary.style.paddingBottom = "1em";

        const list = summary.createEl("ul");

        list.createEl("li", {
          text: `Total Markdown notes: ${stats.total}`
        });

        list.createEl("li", {
          text: `Notes to update: ${stats.eligible}`
        });

        list.createEl("li", {
          text: `Properties to reset: ${stats.properties}`
        });

        list.createEl("li", {
          text: `Notes to skip: ${stats.skipped}`
        });

        list.createEl("li", {
          text: `Scan failures: ${stats.failed}`
        });

        // Warning
        const warning = contentEl.createDiv({
          text:
            "Original timestamps will be overwritten. " +
            "This is intended for initializing a fresh " +
            "template vault. Please make a backup first."
        });

        warning.style.color = "var(--text-warning)";
        warning.style.paddingBottom = "1em";

        // Action buttons
        new Setting(contentEl)
          .addButton((btn) =>
            btn
              .setButtonText("Reset Timestamps")
              .setWarning()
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

    new ResetTimestampModal(app).open();
  });
}

// ─────────────────────────────────────
// Main
// ─────────────────────────────────────

let ownsLock = false;

try {
  if (typeof m !== "function") {
    throw new Error("Moment API unavailable.");
  }

  const files = app.vault.getMarkdownFiles();

  const candidates = [];

  let scanFailed = 0;

  // ───────────────────────────────────
  // Scan Notes
  // ───────────────────────────────────

  for (const file of files) {
    if (isExcluded(file)) {
      continue;
    }

    try {
      const fm = await readProperties(file);

      const keys = getEligibleProperties(fm);

      if (keys.length) {
        candidates.push({
          file,
          path: file.path,
          keys,
          snapshot: JSON.stringify(
            keys.map((key) => fm[key])
          )
        });
      }

    } catch (error) {
      scanFailed++;

      console.error(
        `Failed to read ${file.path}:`,
        error
      );
    }
  }

  if (!candidates.length) {
    notify("No eligible timestamps found.");
    return;
  }

  const stats = {
    total: files.length,

    eligible: candidates.length,

    properties: candidates.reduce(
      (sum, item) => sum + item.keys.length,
      0
    ),

    skipped:
      files.length -
      candidates.length -
      scanFailed,

    failed: scanFailed
  };

  // ───────────────────────────────────
  // Confirmation
  // ───────────────────────────────────

  if (!(await confirmReset(stats))) {
    notify("Timestamp reset cancelled.");
    return;
  }

  // Acquire the lock only after confirmation.
  if (globalThis[lockKey]) {
    notify("A timestamp reset is already running.");
    return;
  }

  globalThis[lockKey] = true;
  ownsLock = true;

  // Use one timestamp for the entire vault.
  const now = m().format(CFG.format);

  let updated = 0;
  let skipped = stats.skipped;
  let failed = scanFailed;

  const skippedMarker = Symbol("skip-file");

  // ───────────────────────────────────
  // Batch Update
  // ───────────────────────────────────

  notify(
    `Resetting timestamps for ${candidates.length} notes...`
  );

  for (const item of candidates) {
    const { file, path, keys, snapshot } = item;

    try {
      // Skip files moved or deleted after scanning.
      if (
        file.path !== path ||
        app.vault.getAbstractFileByPath(path) !== file
      ) {
        skipped++;
        continue;
      }

      await app.fileManager.processFrontMatter(
        file,
        (fm) => {

          // Skip if timestamps changed after scanning.
          const current = JSON.stringify(
            keys.map((key) => fm[key])
          );

          if (current !== snapshot) {
            throw skippedMarker;
          }

          // Avoid unnecessary file writes.
          if (keys.every((key) => fm[key] === now)) {
            throw skippedMarker;
          }

          for (const key of keys) {
            fm[key] = now;
          }
        }
      );

      updated++;

    } catch (error) {
      if (error === skippedMarker) {
        skipped++;
        continue;
      }

      failed++;

      console.error(
        `Failed to update ${file.path}:`,
        error
      );
    }
  }

  // ───────────────────────────────────
  // Result
  // ───────────────────────────────────

  notify(
    [
      "Timestamp reset complete.",
      "",
      `Updated: ${updated}`,
      `Skipped: ${skipped}`,
      `Failed: ${failed}`,
      "",
      `New timestamp: ${now}`
    ].join("\n"),
    10000
  );

} catch (error) {
  console.error(
    "Reset Vault Timestamps:",
    error
  );

  notify(
    error.message ?? String(error),
    10000
  );

} finally {
  if (ownsLock) {
    delete globalThis[lockKey];
  }
}