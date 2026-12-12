
const app = ntb.app;
const note = app.workspace.getActiveFile();

if (!note || note.extension !== "md") {
  new Notice("請先開啟一篇筆記");
} else {
  // 取得目前的 Cover
  const rawCover = ntb.getProperty("cover");
  const currentCover = String(rawCover ?? "").trim();

  // 取得 Vault 中的圖片
  const extensions = new Set([
    "png", "jpg", "jpeg", "webp", "gif", "svg", "avif"
  ]);

  const images = app.vault.getFiles()
    .filter(file =>
      extensions.has(file.extension.toLowerCase())
    );

  // 建立選單
  const entries = [];

  if (currentCover) {
    entries.push(
      {
        label: "📋 Copy Current Cover",
        value: { type: "copy" }
      },
      {
        label: "🗑️ Remove Cover",
        value: { type: "remove" }
      }
    );
  }

  // 將圖片加入選單
  for (const file of images) {
    entries.push({
      label: file.path,
      value: { type: "image", file }
    });
  }

  // 顯示選單
  const selected = await ntb.suggester(
    entries.map(item => item.label),
    entries.map(item => item.value),
    {
      label: currentCover
        ? `目前的 Cover：\`${currentCover}\``
        : "目前的 Cover：尚未設定",
      placeholder: "搜尋 Cover 圖片或選擇操作...",
      limit: 50,
      rendermd: false,
      class: "march-cover-picker"
    }
  );

  if (selected?.type === "copy") {
    // 複製目前的 Cover
    await activeWindow.navigator.clipboard.writeText(
      currentCover
    );

    new Notice("Cover 已複製到剪貼簿");

  } else if (selected?.type === "remove") {
    // 移除 Cover Property，不刪除圖片
    await ntb.setProperty("cover", null);

    new Notice("Cover 已移除");

  } else if (selected?.type === "image") {
    // 設定新 Cover
    const file = selected.file;

    const link = app.metadataCache.fileToLinktext(
      file,
      note.path
    );

    await ntb.setProperty("cover", `[[${link}]]`);

    new Notice(`Cover 已更新：${file.name}`);
  }
}
