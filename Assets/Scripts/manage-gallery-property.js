
const app = ntb.app;
const O = ntb.o;
const note = app.workspace.getActiveFile();

if (!note || note.extension !== "md") {
  new O.Notice("請先開啟一篇 Markdown 筆記");
  return;
}

// ===== 設定 =====
const PROPERTY_NAME = "gallery";

const GALLERY_LANGUAGES = new Set([
  "gallery",
  "simple-gallery",
  "obs-gallery",
  "media-gallery",
  "img-gallery",
  "litegal",
  "media-slider",
  "image-layout",
  "mediagallery"
]);

const IMAGE_EXT =
  /\.(png|jpe?g|gif|webp|svg|bmp|avif|tiff?|heic)$/i;

// ===== 讀取目前筆記 =====
const view = app.workspace.getActiveViewOfType(
  O.MarkdownView
);

const editor =
  view?.file?.path === note.path ? view.editor : null;

const content = editor
  ? editor.getValue()
  : await app.vault.read(note);

const found = new Map();

// ===== 偵測圖片 =====
function recordImage(rawValue, origin, line) {
  const raw = rawValue.trim();
  const remote = /^https?:\/\//i.test(raw);

  const linkpath = remote
    ? raw
    : raw.split("#")[0].trim();

  if (!remote && !IMAGE_EXT.test(linkpath)) return;

  let file = null;

  if (!remote) {
    const resolved =
      app.metadataCache.getFirstLinkpathDest(
        linkpath,
        note.path
      );

    if (
      resolved?.extension &&
      IMAGE_EXT.test(resolved.name)
    ) {
      file = resolved;
    } else {
      const exact = app.vault.getAbstractFileByPath(
        linkpath.replace(/^\//, "")
      );

      if (exact?.extension && IMAGE_EXT.test(exact.name)) {
        file = exact;
      }
    }
  }

  const path = remote ? raw : (file?.path ?? linkpath);
  const key =
    `${remote ? "url" : file ? "file" : "missing"}:${path}`;

  if (!found.has(key)) {
    found.set(key, {
      key,
      path,
      file,
      remote,
      missing: !remote && !file,
      origins: new Set(),
      lines: new Set()
    });
  }

  found.get(key).origins.add(origin);
  found.get(key).lines.add(line);
}

function scanLine(line, origin, lineNumber) {
  // Obsidian Wikilinks
  for (const match of line.matchAll(
    /!?\[\[([^\]\r\n]+)\]\]/g
  )) {
    recordImage(
      match[1].split("|")[0],
      origin,
      lineNumber
    );
  }

  // Markdown Images
  const md =
    /!\[[^\]\r\n]*\]\(\s*(?:<([^>\r\n]+)>|([^\s)\r\n]+))(?:\s+["'][^"'\r\n]*["'])?\s*\)/g;

  for (const match of line.matchAll(md)) {
    recordImage(
      match[1] || match[2],
      origin,
      lineNumber
    );
  }
}

// ===== 掃描內文及 Gallery Code Blocks =====
const lines = content.split(/\r?\n/);
let frontmatter = false;
let fence = null;

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const trimmed = line.replace(/^\uFEFF/, "").trim();

  if (i === 0 && trimmed === "---") {
    frontmatter = true;
    continue;
  }

  if (frontmatter) {
    if (trimmed === "---" || trimmed === "...") {
      frontmatter = false;
    }
    continue;
  }

  if (fence) {
    const close =
      /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);

    if (
      close &&
      close[1][0] === fence.marker &&
      close[1].length >= fence.length
    ) {
      fence = null;
      continue;
    }

    if (fence.isGallery) {
      scanLine(
        line,
        `Code Block（${fence.language}）`,
        i + 1
      );
    }
    continue;
  }

  const open =
    /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);

  if (open) {
    const language =
      (open[2].trim().split(/\s+/)[0] || "").toLowerCase();

    fence = {
      marker: open[1][0],
      length: open[1].length,
      language,
      isGallery: GALLERY_LANGUAGES.has(language)
    };

    continue;
  }

  // 排除一般內文中的單行 Inline Code
  const prose = line.replace(/(`+)(.*?)\1/g, "");
  scanLine(prose, "內文", i + 1);
}

// ===== 準備同步資料 =====
const entries = [...found.values()];
const valid = entries.filter(image => !image.missing);

// 預設勾選所有有效圖片
const selection = new Set(
  valid.map(image => image.key)
);

const oldRaw =
  app.metadataCache.getFileCache(note)
    ?.frontmatter?.[PROPERTY_NAME];

const oldValues = Array.isArray(oldRaw)
  ? oldRaw.map(String)
  : typeof oldRaw === "string"
    ? [oldRaw]
    : [];

// 將現有 Property 連結轉成可比較的 ID
function oldKey(value) {
  const raw = String(value).trim();

  if (/^https?:\/\//i.test(raw)) {
    return `url:${raw}`;
  }

  const match = /^\[\[([^\]]+)\]\]$/.exec(raw);
  if (!match) return null;

  const name = match[1]
    .split("|")[0]
    .split("#")[0]
    .trim();

  const dest =
    app.metadataCache.getFirstLinkpathDest(
      name,
      note.path
    );

  return `file:${dest?.path ?? name}`;
}

const previouslyIndexed = new Set(
  oldValues.map(oldKey).filter(Boolean)
);


function selectedValues() {
  return valid
    .filter(image => selection.has(image.key))
    .map(image => {
      if (image.remote) return image.path;

      const linktext = app.metadataCache.fileToLinktext(
        image.file,
        note.path,
        false
      );

      return `[[${linktext}]]`;
    });
}


// 將 Vault 圖片轉為可顯示的 URI
function imageUrl(image) {
  return image.remote
    ? image.path
    : app.vault.getResourcePath(image.file);
}

// ===== 大圖預覽 =====
function showLargePreview(image) {
  if (image.missing) return;

  const preview = new O.Modal(app);

  preview.onOpen = () => {
    const el = preview.contentEl;
    el.empty();

    el.createEl("h4", {
      text: image.path
    });

    const img = el.createEl("img");

    img.src = imageUrl(image);
    img.alt = image.path;

    img.style.cssText = [
      "display:block",
      "max-width:100%",
      "max-height:75vh",
      "object-fit:contain",
      "margin:auto"
    ].join(";");

    img.onerror = () => {
      img.remove();
      el.createEl("p", {
        text: "圖片無法載入，請檢查檔案或網址。"
      });
    };
  };

  preview.open();
}

// ===== 選取圖片與縮圖視窗 =====
const confirmedValues = await new Promise(resolve => {
  const modal = new O.Modal(app);
  let answer = null;

  modal.onOpen = () => {
    const el = modal.contentEl;
    el.empty();

    modal.modalEl.style.width = "min(900px, 94vw)";

    el.createEl("h3", {
      text: "Scan & Sync Gallery References"
    });

    el.createEl("p", {
      text:
        `共找到 ${entries.length} 張不重複圖片；` +
        `${valid.length} 張可選。`
    });

    const description = el.createEl("p", {
      text:
        `僅掃描一般內文及 Gallery Code Block。` +
        `勾選的圖片將取代 ${PROPERTY_NAME} Property` +
        `（原有 ${oldValues.length} 筆）。`
    });

    description.style.color = "var(--text-muted)";

    // ===== 工具列 =====
    const tools = el.createDiv();

    tools.style.cssText = [
      "display:flex",
      "align-items:center",
      "gap:8px",
      "flex-wrap:wrap",
      "margin:12px 0"
    ].join(";");

    const all = tools.createEl("button", {
      text: "全選"
    });

    const none = tools.createEl("button", {
      text: "取消全選"
    });

    const existing = tools.createEl("button", {
      text: "僅選已有索引"
    });

    const count = tools.createEl("span");

    count.style.cssText = [
      "margin-left:auto",
      "color:var(--text-muted)",
      "font-size:var(--font-small)"
    ].join(";");

    // ===== 圖片縮圖網格 =====
    const cards = el.createDiv();

    cards.style.cssText = [
      "display:grid",
      "grid-template-columns:repeat(auto-fill,minmax(150px,1fr))",
      "gap:10px",
      "max-height:50vh",
      "overflow-y:auto",
      "padding:4px",
      "margin:8px 0"
    ].join(";");

    const checkboxes = new Map();

    function refresh() {
      for (const [key, cb] of checkboxes) {
        cb.checked = selection.has(key);
      }

      const values = selectedValues();

      count.textContent =
        `已選 ${values.length} / ${valid.length}`;

      save.textContent = values.length
        ? `同步 ${values.length} 張`
        : "清空 gallery";

      save.disabled =
        !values.length && !oldValues.length;

      info.textContent = values.length
        ? "只會同步勾選的項目；未勾選的舊索引會被移除。"
        : oldValues.length
          ? "目前沒有勾選圖片。確認後將刪除 gallery Property。"
          : "目前沒有勾選圖片。";
    }

    // ===== 建立每張圖片卡片 =====
    for (const image of entries) {
      const card = cards.createDiv();

      card.style.cssText = [
        "border:1px solid var(--background-modifier-border)",
        "border-radius:8px",
        "padding:8px",
        "min-width:0"
      ].join(";");

      const picture = card.createDiv();

      picture.style.cssText = [
        "height:120px",
        "background:var(--background-secondary)",
        "border-radius:6px",
        "display:flex",
        "align-items:center",
        "justify-content:center",
        "overflow:hidden",
        "margin-bottom:8px"
      ].join(";");

      // 顯示圖片
      if (!image.missing) {
        const img = picture.createEl("img");

        img.src = imageUrl(image);
        img.alt = image.path;
        img.loading = "lazy";
        img.title = "點擊放大預覽";

        img.style.cssText = [
          "width:100%",
          "height:100%",
          "object-fit:contain",
          "cursor:zoom-in"
        ].join(";");

        img.addEventListener("click", () =>
          showLargePreview(image)
        );

        img.onerror = () => {
          picture.empty();

          const error = picture.createEl("span", {
            text: "無法預覽"
          });

          error.style.color = "var(--text-muted)";
        };
      } else {
        const missing = picture.createEl("span", {
          text: "找不到圖片"
        });

        missing.style.color = "var(--text-error)";
      }

      // ===== 選取框 =====
      const label = card.createEl("label");

      label.style.cssText = [
        "display:flex",
        "align-items:flex-start",
        "gap:6px",
        "cursor:pointer"
      ].join(";");

      const checkbox = label.createEl("input");

      checkbox.type = "checkbox";
      checkbox.checked = selection.has(image.key);
      checkbox.disabled = image.missing;

      if (!image.missing) {
        checkboxes.set(image.key, checkbox);
      }

      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          selection.add(image.key);
        } else {
          selection.delete(image.key);
        }
        refresh();
      });

      const name = label.createEl("span", {
        text: image.path.split("/").pop()
      });

      name.style.cssText = [
        "font-size:var(--font-small)",
        "overflow-wrap:anywhere"
      ].join(";");

      name.title = image.path;

      // ===== 來源與行數 =====
      const origin = card.createDiv({
        text:
          `來源：${[...image.origins].join("、")}`
      });

      origin.style.cssText = [
        "font-size:var(--font-smallest)",
        "color:var(--text-muted)",
        "margin-top:5px",
        "overflow-wrap:anywhere"
      ].join(";");

      const line = card.createDiv({
        text: `行數：${[...image.lines].join(", ")}`
      });

      line.style.cssText = [
        "font-size:var(--font-smallest)",
        "color:var(--text-muted)"
      ].join(";");

      // ===== 索引狀態 =====
      const status = card.createDiv({
        text: image.missing
          ? "找不到檔案，不可選"
          : previouslyIndexed.has(image.key)
            ? "已在 gallery"
            : "尚未加入 gallery"
      });

      status.style.cssText = [
        "font-size:var(--font-smallest)",
        "margin-top:3px",
        `color:${
          image.missing
            ? "var(--text-error)"
            : "var(--text-muted)"
        }`
      ].join(";");
    }

    if (!entries.length) {
      cards.createEl("p", {
        text: "目前沒有找到圖片。"
      });
    }

    // ===== 批次選取 =====
    all.addEventListener("click", () => {
      selection.clear();

      for (const image of valid) {
        selection.add(image.key);
      }

      refresh();
    });

    none.addEventListener("click", () => {
      selection.clear();
      refresh();
    });

    existing.addEventListener("click", () => {
      selection.clear();

      for (const image of valid) {
        if (previouslyIndexed.has(image.key)) {
          selection.add(image.key);
        }
      }

      refresh();
    });

    // ===== 確認區 =====
    const info = el.createEl("p");

    info.style.cssText = [
      "font-size:var(--font-small)",
      "color:var(--text-muted)"
    ].join(";");

    const actions = el.createDiv();

    actions.style.cssText = [
      "display:flex",
      "justify-content:flex-end",
      "gap:8px",
      "margin-top:12px"
    ].join(";");

    const cancel = actions.createEl("button", {
      text: "取消"
    });

    cancel.addEventListener("click", () =>
      modal.close()
    );

    const save = actions.createEl("button", {
      text: "同步"
    });

    save.addClass("mod-cta");

    save.addEventListener("click", () => {
      answer = selectedValues();
      modal.close();
    });

    refresh();
  };

  modal.onClose = () => {
    modal.contentEl.empty();
    resolve(answer);
  };

  modal.open();
});

if (confirmedValues === null) return;

// ===== 檢查筆記是否被修改 =====
if (editor && editor.getValue() !== content) {
  new O.Notice(
    "筆記內容已改變，請重新掃描再同步。",
    6000
  );
  return;
}

if ((await app.vault.read(note)) !== content) {
  new O.Notice(
    "磁碟上的筆記內容與掃描時不同，請儲存後重新執行。",
    6000
  );
  return;
}

// ===== 檢查是否需要同步 =====
if (
  JSON.stringify(oldValues) ===
  JSON.stringify(confirmedValues)
) {
  new O.Notice(
    "gallery 已經是選取的內容，沒有需要更新的項目。"
  );
  return;
}

// ===== 寫入 gallery Property =====
try {
  await app.fileManager.processFrontMatter(
    note,
    fm => {
      if (confirmedValues.length) {
        fm[PROPERTY_NAME] = confirmedValues;
      } else {
        delete fm[PROPERTY_NAME];
      }
    }
  );

  new O.Notice(
    `已將 ${confirmedValues.length} 張圖片` +
    `同步到 ${PROPERTY_NAME} Property。`
  );
} catch (err) {
  console.error("Gallery sync failed", err);

  new O.Notice(
    `gallery 同步失敗：${err.message || err}`,
    8000
  );
}
