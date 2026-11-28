const app = ntb.app;
const { Notice, MarkdownView } = ntb.o;

// ─────────────────────────────────────
// Validation
// ─────────────────────────────────────

const view = app.workspace.getActiveViewOfType(
  MarkdownView
);

const file = view?.file;
const editor = view?.editor;

if (!file || !editor || view.getMode() !== "source") {
  new Notice("Please open a note in editing mode.");
  return;
}

if (file.path.startsWith("Template/")) {
  new Notice("Cannot insert Bases into a template.");
  return;
}

// ─────────────────────────────────────
// Base Content
// ─────────────────────────────────────

const block = [
  "```base",
  "filters:",
  "  and:",
  "    - parent.contains(this.file.basename)",
  "views:",
  "  - type: table",
  "    name: Table",
  "```"
].join("\n");

const content = editor.getValue();

// Prevent duplicate insertion.
if (content.includes(block)) {
  new Notice("Child Notes already exists.");
  return;
}

// ─────────────────────────────────────
// Insert Base
// ─────────────────────────────────────

const separator = !content.length
  ? ""
  : content.endsWith("\n\n")
    ? ""
    : content.endsWith("\n")
      ? "\n"
      : "\n\n";

const lastLine = editor.lastLine();

editor.replaceRange(
  separator + block + "\n",
  {
    line: lastLine,
    ch: editor.getLine(lastLine).length
  }
);

new Notice("Child Notes inserted.");