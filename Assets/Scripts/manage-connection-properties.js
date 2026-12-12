
/*
 * Note Toolbar — Manage Connection Properties v3.0
 *
 * Supported properties:
 *   parent / related / references
 *
 * Arguments:
 *   property: "references"
 *   scanMode: "all" | "auto" | "none"
 *   ( Example: `property: "references", scanMode: "all"` )
 *
 * Features:
 *   - Heading grouping
 *   - Vault autocomplete
 *   - Existing property management
 *   - Duplicate detection
 *   - Markdown URL preservation
 *   - Property-specific recommendations
 */

(async () => {
  const app = ntb.app;
  const { Modal, Setting, Notice } = ntb.o;
  const file = app.workspace.getActiveFile();

  // ===== 參數設定 =====

  const params =
    typeof input !== "undefined" && input
      ? input
      : {};

  const PROPERTY = String(
    params.property ?? "references"
  ).trim().toLowerCase();

  const SCAN_MODE = String(
    params.scanMode ?? "all"
  ).trim().toLowerCase();

  const MAX_SUGGESTIONS = 8;

  // ===== Property 設定 =====

  const CONFIG = {
    parent: {
      title: "Parent",
      allowUrl: false,
      allowAttachments: false,
      headings:
        /^(parent|parents|parent notes?|上層|上層筆記|上層連結|父層|父筆記|所屬主題)$/,
    },

    related: {
      title: "Related",
      allowUrl: false,
      allowAttachments: false,
      headings:
        /^(related|related notes?|related links?|see also|相關|相關筆記|相關連結|相關主題|延伸筆記|延伸閱讀)$/,
    },

    references: {
      title: "References",
      allowUrl: true,
      allowAttachments: true,
      headings:
        /^(references?|sources?|resources?|bibliography|further reading|參考資料|參考文獻|參考文件|參考連結|資料來源|來源與參考|引用資料|延伸閱讀|相關連結)$/,
    },
  };

  if (!Object.hasOwn(CONFIG, PROPERTY)) {
    new Notice(`不支援的 Property：${PROPERTY}`);
    return;
  }

  if (!["all", "auto", "none"].includes(SCAN_MODE)) {
    new Notice(`不支援的 scanMode：${SCAN_MODE}`);
    return;
  }

  const config = CONFIG[PROPERTY];

  if (!file || file.extension !== "md") {
    new Notice("請先開啟 Markdown 筆記");
    return;
  }

  // ===== 連結識別 =====

  const isMarkdownUrl = (value) =>
    /^\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)$/.test(value);

  const isPlainUrl = (value) =>
    /^https?:\/\/\S+$/.test(value);

  const isWiki = (value) =>
    /^\[\[[^\]\n]+\]\]$/.test(value);

  const getWikiTarget = (value) =>
    value.slice(2, -2).split("|")[0].trim();

  const resolveWiki = (value) => {
    if (!isWiki(value)) return null;

    const target = getWikiTarget(value);
    const path = target.split("#")[0];

    if (!path) return file;

    return app.metadataCache.getFirstLinkpathDest(
      path,
      file.path
    );
  };

  // 裸網址與 Markdown URL 使用相同識別 Key。
  // 可解析的 Wikilink 則使用實際檔案路徑，
  // 避免完整路徑與最短路徑重複。

  const identity = (value) => {
    const md = value.match(
      /^\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\)$/
    );

    if (md) return `url:${md[1]}`;

    if (isPlainUrl(value)) {
      return `url:${value}`;
    }

    if (isWiki(value)) {
      const target = getWikiTarget(value);
      const resolved = resolveWiki(value);
      const hashIndex = target.indexOf("#");

      const subpath =
        hashIndex >= 0
          ? target.slice(hashIndex)
          : "";

      if (resolved) {
        return `wiki:${resolved.path}${subpath}`;
      }

      return `wiki:${target}`;
    }

    return `text:${value}`;
  };

  const displayName = (value) => {
    if (isMarkdownUrl(value)) {
      return value.match(/^\[([^\]]+)\]/)[1];
    }

    if (isWiki(value)) {
      const [target, alias] =
        value.slice(2, -2).split(/\|(.+)/, 2);

      return (
        alias?.trim() ||
        target.split("/").pop()
      );
    }

    return value;
  };

  // ===== 連結驗證 =====

  const isAllowed = (value) => {
    if (isMarkdownUrl(value) || isPlainUrl(value)) {
      return config.allowUrl;
    }

    if (!isWiki(value)) return false;

    const target = getWikiTarget(value);
    const resolved = resolveWiki(value);

    // 避免將目前筆記加入自己的關聯
    if (
      target.startsWith("#") ||
      resolved?.path === file.path
    ) {
      return false;
    }

    if (config.allowAttachments) {
      return true;
    }

    // Parent / Related 只允許 Markdown 筆記
    if (resolved) {
      return resolved.extension === "md";
    }

    // 允許尚未建立的筆記連結，
    // 但排除常見附件副檔名
    return !/\.(pdf|png|jpe?g|gif|webp|svg|zip|mp3|mp4|mov|docx?|xlsx?|pptx?)(?:#|$)/i
      .test(target);
  };

  // ===== Heading 識別 =====

  const isTargetHeading = (title) => {
    const name = title
      .replace(/^\s*\d+\s*[｜|.、:：-]\s*/, "")
      .replace(/\s+#+\s*$/, "")
      .trim()
      .toLowerCase();

    return config.headings.test(name);
  };

  // ===== Candidates =====

  const groups = new Map();
  const candidates = new Map();

  const addCandidate = (
    value,
    label,
    heading,
    type,
    inTargetSection = false
  ) => {
    value = value.trim();

    if (!value) return;

    // 既有屬性值不強制過濾，避免意外遺失資料
    if (type !== "existing" && !isAllowed(value)) {
      return;
    }

    const key = identity(value);
    const old = candidates.get(key);

    if (old) {
      // 相同 URL 優先保留 Markdown 名稱
      if (
        isMarkdownUrl(value) &&
        !isMarkdownUrl(old.value)
      ) {
        old.value = value;
        old.label = label;
      }

      old.inTargetSection ||= inTargetSection;
      return;
    }

    const item = {
      key,
      value,
      label,
      heading,
      type,
      inTargetSection,
    };

    candidates.set(key, item);

    if (!groups.has(heading)) {
      groups.set(heading, []);
    }

    groups.get(heading).push(item);
  };

  // ===== 掃描筆記 =====

  let targetOnly = false;

  if (SCAN_MODE !== "none") {
    const markdown = await app.vault.cachedRead(file);

    const body = markdown.replace(
      /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,
      ""
    );

    const lines = body.split(/\r?\n/);
    const visibleLines = [];

    let fenceChar = null;
    let fenceLength = 0;

    // 排除 fenced code block

    for (const raw of lines) {
      const fence = raw.match(
        /^\s{0,3}(`{3,}|~{3,})/
      );

      if (fence) {
        const token = fence[1];

        if (!fenceChar) {
          fenceChar = token[0];
          fenceLength = token.length;
        } else if (
          token[0] === fenceChar &&
          token.length >= fenceLength
        ) {
          fenceChar = null;
          fenceLength = 0;
        }

        continue;
      }

      if (!fenceChar) {
        visibleLines.push(raw);
      }
    }

    const headingRegex =
      /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

    const hasTargetHeading = visibleLines.some(
      (line) => {
        const h = line.match(headingRegex);
        return h && isTargetHeading(h[2]);
      }
    );

    targetOnly =
      SCAN_MODE === "auto" && hasTargetHeading;

    let heading = "未分類";
    let targetLevel = null;

    const markdownUrlRegex =
      /(!?)\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

    for (const raw of visibleLines) {
      const h = raw.match(headingRegex);

      if (h) {
        const level = h[1].length;
        heading = h[2].trim();

        if (isTargetHeading(heading)) {
          targetLevel = level;
        } else if (
          targetLevel !== null &&
          level <= targetLevel
        ) {
          targetLevel = null;
        }

        continue;
      }

      if (targetOnly && targetLevel === null) {
        continue;
      }

      // 排除 inline code
      const line = raw.replace(
        /`+[^`\n]*`+/g,
        ""
      );

      const groupName =
        /^\s*\[\^[^\]]+\]:/.test(line)
          ? "註腳來源"
          : heading;

      const inTargetSection =
        targetLevel !== null;

      // ===== Wikilink =====

      for (const m of line.matchAll(
        /(!?)\[\[([^\]\n]+)\]\]/g
      )) {
        // 排除 Embed
        if (m[1]) continue;

        const [target, alias] =
          m[2].split(/\|(.+)/, 2);

        if (!target.trim()) continue;

        addCandidate(
          `[[${target.trim()}]]`,
          alias?.trim() || target.trim(),
          groupName,
          "wiki",
          inTargetSection
        );
      }

      if (!config.allowUrl) continue;

      // ===== Markdown URL =====

      for (const m of line.matchAll(
        markdownUrlRegex
      )) {
        if (m[1]) continue;

        addCandidate(
          m[0],
          m[2],
          groupName,
          "url",
          inTargetSection
        );
      }

      // ===== 純文字 URL =====

      const plainLine = line
        .replace(markdownUrlRegex, " ")
        .replace(/!?\[\[[^\]\n]+\]\]/g, " ");

      for (const m of plainLine.matchAll(
        /https?:\/\/[^\s<>\])]+/g
      )) {
        const url = m[0].replace(
          /[.,;!?，。；]+$/,
          ""
        );

        addCandidate(
          url,
          url,
          groupName,
          "url",
          inTargetSection
        );
      }
    }
  }

  // ===== 讀取既有 Property =====

  const fm = app.metadataCache
    .getFileCache(file)?.frontmatter;

  const rawValues = fm?.[PROPERTY];

  const existing = (
    Array.isArray(rawValues)
      ? rawValues
      : rawValues
        ? [rawValues]
        : []
  )
    .map(String)
    .map((v) => v.trim())
    .filter(Boolean);

  for (const value of existing) {
    const key = identity(value);
    const item = candidates.get(key);

    if (!item) {
      addCandidate(
        value,
        displayName(value),
        SCAN_MODE === "none"
          ? `原有 ${PROPERTY}`
          : `原有 ${PROPERTY}（本文未找到）`,
        "existing"
      );
    } else {
      // 保留原有連結格式及 alias。
      // 但裸網址可以升級成具名稱的 Markdown URL。
      if (
        !isPlainUrl(value) ||
        !isMarkdownUrl(item.value)
      ) {
        item.value = value;
        item.label = displayName(value);
      }
    }
  }

  const selected = new Set(
    existing.map(identity)
  );

  const manual = new Map();

  // ===== Vault Files =====

  const allFiles = (
    config.allowAttachments
      ? app.vault.getFiles()
      : app.vault.getMarkdownFiles()
  ).filter((f) => f.path !== file.path);

  const toWiki = (target) =>
    `[[${app.metadataCache.fileToLinktext(
      target,
      file.path,
      true
    )}]]`;

  // ===== Modal =====

  const modal = new Modal(app);

  modal.setTitle(`管理 ${config.title}`);

  const scanDescription =
    SCAN_MODE === "none"
      ? "管理既有屬性值"
      : targetOnly
        ? `已掃描 ${config.title} 對應章節`
        : "已掃描全文";

  const inputDescription = config.allowUrl
    ? "也可以手動加入網址或 Vault 檔案。"
    : "也可以手動加入 Vault 筆記。";

  modal.contentEl.createEl("p", {
    text: `${scanDescription}；${inputDescription}`,
  });

  // ===== 操作按鈕 =====

  const tools = modal.contentEl.createDiv({
    cls: "modal-button-container",
  });

  const recommend = tools.createEl("button", {
    text:
      PROPERTY === "references"
        ? "勾選建議來源"
        : "勾選建議連結",
  });

  const clear = tools.createEl("button", {
    text: "取消全部勾選",
  });

  recommend.disabled = SCAN_MODE === "none";

  const counter = modal.contentEl.createEl("p");

  counter.style.color = "var(--text-muted)";

  const toggleMap = new Map();
  const settingMap = new Map();

  const updateCount = () => {
    counter.setText(
      `已勾選 ${selected.size + manual.size} 項`
    );
  };

  const refresh = () => {
    for (const [key, toggle] of toggleMap) {
      toggle.setValue(selected.has(key));
    }

    updateCount();
  };

  // ===== 建議連結 =====

  recommend.onclick = () => {
    let count = 0;

    for (const item of candidates.values()) {
      if (!item.inTargetSection) continue;
      if (!isAllowed(item.value)) continue;

      let recommended = false;

      if (PROPERTY === "references") {
        const attachment =
          /\.(pdf|png|jpe?g|gif|webp|svg|zip)(?:[#?\])]|$)/i
            .test(item.value);

        const tool =
          /(工具|檢測|下載|tools?)/i
            .test(item.heading);

        const sourceNote =
          item.type === "wiki" &&
          /^(CLIP｜|NOTE｜)/.test(
            getWikiTarget(item.value)
              .split("#")[0]
              .split("/")
              .pop()
          );

        recommended =
          !attachment &&
          !tool &&
          (item.type === "url" || sourceNote);
      } else {
        recommended = item.type === "wiki";
      }

      if (recommended) {
        if (!selected.has(item.key)) {
          count++;
        }

        selected.add(item.key);
      }
    }

    refresh();

    new Notice(
      count
        ? `已勾選 ${count} 個建議項目`
        : "沒有其他建議項目可勾選"
    );
  };

  // ===== 掃描清單 =====

  const foundList = modal.contentEl.createDiv();

  Object.assign(foundList.style, {
    maxHeight: "36vh",
    overflowY: "auto",
    paddingRight: "6px",
  });

  for (const [name, items] of groups) {
    foundList.createEl("h4", {
      text: name,
    });

    for (const item of items) {
      const setting = new Setting(foundList)
        .setName(item.label)
        .setDesc(item.value);

      settingMap.set(item.key, setting);

      setting.addToggle((toggle) => {
        toggleMap.set(item.key, toggle);

        toggle.setValue(
          selected.has(item.key)
        );

        toggle.onChange((on) => {
          if (on) {
            selected.add(item.key);
          } else {
            selected.delete(item.key);
          }

          updateCount();
        });
      });
    }
  }

  if (!candidates.size) {
    foundList.createEl("p", {
      text:
        SCAN_MODE === "none"
          ? "目前沒有既有屬性值，可以手動新增。"
          : "沒有掃描到連結，可以手動新增。",
    });
  }

  // ===== 手動新增 =====

  const section = modal.contentEl.createDiv();

  section.style.marginTop = "14px";

  const header = section.createDiv();

  Object.assign(header.style, {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  });

  header.createEl("h4", {
    text: "手動新增",
  });

  const plus = header.createEl("button", {
    text: "+",
  });

  plus.title = config.allowUrl
    ? "搜尋 Vault 檔案或貼上網址"
    : "搜尋 Vault 筆記";

  const manualList = section.createDiv();
  const inputArea = section.createDiv();

  Object.assign(inputArea.style, {
    position: "relative",
    marginTop: "8px",
  });

  const inputRow = inputArea.createDiv();

  Object.assign(inputRow.style, {
    display: "flex",
    alignItems: "center",
    gap: "8px",
  });

  // 不使用 input 作為變數名稱，
  // 避免與 Note Toolbar 的參數物件衝突。

  const searchInput = inputRow.createEl("input");

  searchInput.type = "text";

  searchInput.placeholder = config.allowUrl
    ? "搜尋 Vault 檔案或貼上 [名稱](網址)…"
    : "搜尋 Vault 筆記或輸入 [[連結]]…";

  Object.assign(searchInput.style, {
    flex: "1",
    minWidth: "0",
  });

  const addButton = inputRow.createEl("button", {
    text: "加入",
  });

  // ===== Autocomplete Dropdown =====

  const dropdown = inputArea.createDiv();

  Object.assign(dropdown.style, {
    display: "none",
    position: "absolute",
    bottom: "100%",
    left: "0",
    right: "0",
    zIndex: "30",
    maxHeight: "240px",
    overflowY: "auto",
    border:
      "1px solid var(--background-modifier-border)",
    background: "var(--background-primary)",
    borderRadius: "8px",
    boxShadow: "var(--shadow-s)",
  });

  // ===== 手動清單 =====

  function renderManual() {
    manualList.empty();

    for (const [key, value] of manual) {
      const row = manualList.createDiv();

      Object.assign(row.style, {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
        padding: "10px 2px",
        borderBottom:
          "1px solid var(--background-modifier-border)",
      });

      const label = row.createDiv();

      Object.assign(label.style, {
        minWidth: "0",
        overflowWrap: "anywhere",
      });

      const display = displayName(value);

      label.createEl("div", {
        text: display,
      });

      if (display !== value) {
        const detail = label.createEl("small", {
          text: value,
        });

        detail.style.color = "var(--text-muted)";
      }

      const remove = row.createEl("button", {
        text: "×",
      });

      remove.title = "移除此項";

      remove.onclick = () => {
        manual.delete(key);
        renderManual();
        updateCount();
      };
    }
  }

  clear.onclick = () => {
    selected.clear();
    manual.clear();

    renderManual();
    refresh();
  };

  // ===== Vault Autocomplete =====

  const getMatches = (text) => {
    const q = text
      .toLowerCase()
      .replace(/^\[\[/, "")
      .replace(/\]\]$/, "")
      .trim();

    if (
      !q ||
      /^https?:\/\//.test(q) ||
      isMarkdownUrl(text)
    ) {
      return [];
    }

    return allFiles
      .map((f) => {
        const base = f.basename.toLowerCase();
        const name = f.name.toLowerCase();
        const path = f.path.toLowerCase();

        const score =
          base === q ||
          name === q ||
          path === q
            ? 0
            : base.startsWith(q)
              ? 1
              : name.startsWith(q)
                ? 2
                : base.includes(q)
                  ? 3
                  : path.includes(q)
                    ? 4
                    : 99;

        return { f, score };
      })
      .filter((x) => x.score < 99)
      .sort(
        (a, b) =>
          a.score - b.score ||
          a.f.path.localeCompare(b.f.path)
      )
      .slice(0, MAX_SUGGESTIONS)
      .map((x) => x.f);
  };

  let matches = [];
  let active = 0;

  const hideDropdown = () => {
    dropdown.style.display = "none";
  };

  // ===== 新增連結 =====

  const addValue = (text) => {
    const value = text.trim();

    if (!value) return;

    if (!isAllowed(value)) {
      new Notice(
        config.allowUrl
          ? "無法加入此連結，請確認連結格式"
          : `${config.title} 只接受其他筆記的 Wikilink`
      );

      return;
    }

    const key = identity(value);

    if (candidates.has(key)) {
      const item = candidates.get(key);

      if (
        isMarkdownUrl(value) ||
        (isWiki(value) && value.includes("|"))
      ) {
        item.value = value;
        item.label = displayName(value);

        const setting = settingMap.get(key);

        setting
          ?.setName(item.label)
          .setDesc(item.value);
      }

      selected.add(key);

      refresh();

      new Notice("連結已在上方清單中，已勾選");
    } else if (!manual.has(key)) {
      manual.set(key, value);

      renderManual();
      updateCount();
    } else {
      if (
        isMarkdownUrl(value) ||
        (isWiki(value) && value.includes("|"))
      ) {
        manual.set(key, value);
      }

      renderManual();
      updateCount();
    }

    searchInput.value = "";
    matches = [];

    hideDropdown();
    searchInput.focus();
  };

  // ===== 顯示 Autocomplete =====

  const renderSuggestions = () => {
    dropdown.empty();

    if (!matches.length) {
      hideDropdown();
      return;
    }

    dropdown.style.display = "block";

    matches.forEach((target, i) => {
      const option = dropdown.createEl("button");

      option.type = "button";

      Object.assign(option.style, {
        display: "block",
        width: "100%",
        textAlign: "left",
        height: "auto",
        padding: "8px 12px",
        whiteSpace: "normal",
        border: "none",
        borderRadius: "0",
        boxShadow: "none",
        background:
          i === active
            ? "var(--background-modifier-hover)"
            : "transparent",
      });

      option.createEl("div", {
        text: target.name,
      });

      const path = option.createEl("small", {
        text: target.path,
      });

      path.style.color = "var(--text-muted)";

      option.addEventListener(
        "mouseenter",
        () => {
          active = i;

          for (const [index, element] of
            [...dropdown.children].entries()) {
            element.style.background =
              index === active
                ? "var(--background-modifier-hover)"
                : "transparent";
          }
        }
      );

      option.addEventListener(
        "mousedown",
        (event) => {
          event.preventDefault();
        }
      );

      option.addEventListener(
        "click",
        () => {
          addValue(toWiki(target));
        }
      );
    });
  };

  const updateSuggestions = () => {
    matches = getMatches(searchInput.value);
    active = 0;

    renderSuggestions();
  };

  searchInput.addEventListener(
    "input",
    updateSuggestions
  );

  searchInput.addEventListener("blur", () => {
    setTimeout(() => {
      if (
        !inputArea.contains(
          modal.contentEl.ownerDocument.activeElement
        )
      ) {
        hideDropdown();
      }
    }, 150);
  });

  plus.onclick = () => {
    searchInput.focus();
    updateSuggestions();
  };

  // ===== 輸入提交 =====

  const submitInput = () => {
    const text = searchInput.value.trim();

    if (!text) return;

    if (
      isMarkdownUrl(text) ||
      isPlainUrl(text) ||
      isWiki(text)
    ) {
      addValue(text);
    } else if (matches.length) {
      addValue(toWiki(matches[active]));
    } else {
      new Notice(
        config.allowUrl
          ? "請選擇 Vault 檔案，或輸入 URL / [名稱](URL) / [[連結]]"
          : "請選擇 Vault 筆記，或輸入 [[連結]]"
      );
    }
  };

  addButton.onclick = submitInput;

  searchInput.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "ArrowDown" &&
        matches.length
      ) {
        event.preventDefault();

        active =
          (active + 1) % matches.length;

        renderSuggestions();
      } else if (
        event.key === "ArrowUp" &&
        matches.length
      ) {
        event.preventDefault();

        active =
          (active + matches.length - 1) %
          matches.length;

        renderSuggestions();
      } else if (event.key === "Enter") {
        event.preventDefault();

        submitInput();
      } else if (
        event.key === "Escape" &&
        dropdown.style.display !== "none"
      ) {
        event.preventDefault();
        event.stopPropagation();

        matches = [];

        hideDropdown();
      }
    }
  );

  // ===== 儲存 =====

  const footer = modal.contentEl.createDiv({
    cls: "modal-button-container",
  });

  footer.createEl("button", {
    text: "取消",
  }).onclick = () => modal.close();

  const save = footer.createEl("button", {
    text: `更新 ${config.title}`,
    cls: "mod-cta",
  });

  save.onclick = async () => {
    save.disabled = true;

    try {
      const values = [
        ...[...selected]
          .map((key) => candidates.get(key)?.value)
          .filter(Boolean),
        ...manual.values(),
      ];

      // 只更新指定 Property，
      // 不影響其他 Properties 或筆記正文。

      await app.fileManager.processFrontMatter(
        file,
        (frontmatter) => {
          frontmatter[PROPERTY] = values;
        }
      );

      modal.close();

      new Notice(
        `${PROPERTY} 已更新（${values.length} 筆）`
      );
    } catch (error) {
      console.error(
        "Manage Connection Properties",
        error
      );

      new Notice(
        "更新失敗，請查看開發者主控台"
      );

      save.disabled = false;
    }
  };

  renderManual();
  updateCount();
  modal.open();
})();
