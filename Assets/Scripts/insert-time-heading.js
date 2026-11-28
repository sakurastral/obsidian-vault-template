const editor = ntb.app.workspace.activeEditor?.editor;

if (!editor) {
  new ntb.o.Notice("No active editor.");
  return;
}

const time = ntb.o.moment().format("HH:mm");

editor.replaceSelection(`\n## ${time}\n\n`);
editor.focus();