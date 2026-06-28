/* ==========================================================================
   PROMPT CODEX — popup.js
   ComfyUI prompt word archive. 階層グループ + ワード管理 + D&D + 検索 + 総括生成
   ========================================================================== */

(() => {
  "use strict";

  /* ------------------------------------------------------------ utilities */

  const uid = () =>
    "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);

  const escapeHtml = (str) =>
    String(str).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));

  function debounce(fn, wait) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), wait);
    };
  }

  /* ------------------------------------------------------------- factories */

  function createWord(text = "新しいワード", note = "") {
    return { id: uid(), type: "word", text, note, selected: false };
  }

  function createGroup(name = "新しいグループ") {
    return { id: uid(), type: "group", name, collapsed: false, children: [] };
  }

  function defaultTree() {
    const character = createGroup("キャラクター");
    const upper = createGroup("上半身");
    upper.children.push(
      createWord("white blouse", "白い半袖ブラウス"),
      createWord("ribbon", "首元の小さなリボン")
    );
    const accessory = createGroup("装飾品");
    accessory.children.push(createWord("hair ornament", "髪飾り"));
    const lower = createGroup("下半身");
    lower.children.push(createWord("pleated skirt", "プリーツスカート"));
    character.children.push(upper, accessory, lower);

    const background = createGroup("背景");
    background.children.push(
      createWord("nerv hq interior", "司令部内観のような近未来空間"),
      createWord("sephirot motif", "幾何学的な背景装飾")
    );

    const light = createGroup("光");
    light.children.push(
      createWord("rim light", "輪郭を縁取る逆光"),
      createWord("god rays", "雲間から差し込む光線")
    );

    return [character, background, light];
  }

  /* ------------------------------------------------------------------ state */

  const state = {
    tree: [],
    search: "",
    // 検索中に強制展開する前の collapsed 状態を退避
    collapsedBeforeSearch: null,
  };

  const STORAGE_KEY = "promptCodexTree";

  function hasChromeStorage() {
    return typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;
  }

  function loadState() {
    return new Promise((resolve) => {
      if (!hasChromeStorage()) {
        resolve(defaultTree());
        return;
      }
      chrome.storage.local.get([STORAGE_KEY], (res) => {
        const tree = res && res[STORAGE_KEY];
        if (tree && Array.isArray(tree) && tree.length) {
          resolve(tree);
        } else {
          resolve(defaultTree());
        }
      });
    });
  }

  const saveState = debounce(() => {
    if (!hasChromeStorage()) return;
    chrome.storage.local.set({ [STORAGE_KEY]: state.tree });
  }, 250);

  /* -------------------------------------------------------- tree traversal */

  // id でノードと親配列・インデックスを探す（深さ優先）
  function findNodeLocation(children, id, parentChildren = null) {
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      if (node.id === id) {
        return { node, parentChildren: parentChildren || children, index: i, siblings: children };
      }
      if (node.type === "group") {
        const found = findNodeLocation(node.children, id, node.children);
        if (found) return found;
      }
    }
    return null;
  }

  function findGroupById(children, id) {
    for (const node of children) {
      if (node.type === "group") {
        if (node.id === id) return node;
        const found = findGroupById(node.children, id);
        if (found) return found;
      }
    }
    return null;
  }

  // node(group) が targetId を子孫として含むか（自分自身への移動防止用）
  function containsDescendant(node, targetId) {
    if (node.type !== "group") return false;
    for (const child of node.children) {
      if (child.id === targetId) return true;
      if (child.type === "group" && containsDescendant(child, targetId)) return true;
    }
    return false;
  }

  function removeNodeById(children, id) {
    for (let i = 0; i < children.length; i++) {
      if (children[i].id === id) {
        return children.splice(i, 1)[0];
      }
      if (children[i].type === "group") {
        const removed = removeNodeById(children[i].children, id);
        if (removed) return removed;
      }
    }
    return null;
  }

  function collectSelectedWordsInOrder(children, out = []) {
    for (const node of children) {
      if (node.type === "word") {
        if (node.selected) out.push(node.text);
      } else if (node.type === "group") {
        collectSelectedWordsInOrder(node.children, out);
      }
    }
    return out;
  }

  function countSelectedDescendants(node) {
    if (node.type === "word") return node.selected ? 1 : 0;
    let n = 0;
    for (const child of node.children) n += countSelectedDescendants(child);
    return n;
  }

  function countAllWords(node) {
    if (node.type === "word") return 1;
    let n = 0;
    for (const child of node.children) n += countAllWords(child);
    return n;
  }

  function setSelectedRecursive(node, value) {
    if (node.type === "word") {
      node.selected = value;
    } else {
      for (const child of node.children) setSelectedRecursive(child, value);
    }
  }

  function nodeMatchesSearch(node, query) {
    if (!query) return true;
    if (node.type === "word") {
      return (
        node.text.toLowerCase().includes(query) ||
        (node.note || "").toLowerCase().includes(query)
      );
    }
    if (node.name.toLowerCase().includes(query)) return true;
    return node.children.some((c) => nodeMatchesSearch(c, query));
  }

  /* ---------------------------------------------------------------- DOM refs */

  const $groupTree = document.getElementById("groupTree");
  const $emptyState = document.getElementById("emptyState");
  const $noResultsState = document.getElementById("noResultsState");
  const $summaryText = document.getElementById("summaryText");
  const $summaryChips = document.getElementById("summaryChips");
  const $wordCount = document.getElementById("wordCount");
  const $searchInput = document.getElementById("searchInput");
  const $clearSearchBtn = document.getElementById("clearSearchBtn");
  const $addGroupBtn = document.getElementById("addGroupBtn");
  const $exportBtn = document.getElementById("exportBtn");
  const $importBtn = document.getElementById("importBtn");
  const $importFile = document.getElementById("importFile");
  const $copyBtn = document.getElementById("copyBtn");
  const $toast = document.getElementById("toast");
  const $confirmDialog = document.getElementById("confirmDialog");
  const $confirmMsg = document.getElementById("confirmMsg");
  const $confirmOkBtn = document.getElementById("confirmOkBtn");
  const $confirmCancelBtn = document.getElementById("confirmCancelBtn");

  /* --------------------------------------------------------- toast helper */

  let toastTimer = null;
  function showToast(msg) {
    $toast.textContent = msg;
    $toast.hidden = false;
    requestAnimationFrame(() => $toast.classList.add("show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      $toast.classList.remove("show");
      setTimeout(() => { $toast.hidden = true; }, 240);
    }, 1700);
  }

  /* ---------------------------------------------------- confirm dialog */

  function showConfirm(msg) {
    return new Promise((resolve) => {
      $confirmMsg.textContent = msg;
      $confirmDialog.hidden = false;
      requestAnimationFrame(() => $confirmDialog.classList.add("show"));

      const cleanup = () => {
        $confirmDialog.classList.remove("show");
        setTimeout(() => { $confirmDialog.hidden = true; }, 220);
        $confirmOkBtn.removeEventListener("click", onOk);
        $confirmCancelBtn.removeEventListener("click", onCancel);
        document.removeEventListener("keydown", onKey);
      };

      const onOk = () => { cleanup(); resolve(true); };
      const onCancel = () => { cleanup(); resolve(false); };
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); onCancel(); }
        if (e.key === "Enter") { e.preventDefault(); onOk(); }
      };

      $confirmOkBtn.addEventListener("click", onOk);
      $confirmCancelBtn.addEventListener("click", onCancel);
      document.addEventListener("keydown", onKey);
      $confirmOkBtn.focus();
    });
  }

  /* ------------------------------------------------------- FLIP animation
     再レンダリング前後の要素位置を比較し、滑らかな移動アニメーションを適用する
     (First-Last-Invert-Play)。並べ替え・折り畳み・追加削除すべてに効く。      */

  function captureRects(root) {
    const map = new Map();
    root.querySelectorAll("[data-flip-id]").forEach((el) => {
      map.set(el.getAttribute("data-flip-id"), el.getBoundingClientRect());
    });
    return map;
  }

  function playFlip(root, firstRects) {
    root.querySelectorAll("[data-flip-id]").forEach((el) => {
      const id = el.getAttribute("data-flip-id");
      const first = firstRects.get(id);
      if (!first) return;
      const last = el.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      el.style.transition = "none";
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      requestAnimationFrame(() => {
        el.style.transition = `transform ${getComputedStyle(document.documentElement).getPropertyValue("--dur") || "280ms"} cubic-bezier(0.22,1,0.36,1)`;
        el.style.transform = "";
      });
    });
  }

  function withFlip(renderFn) {
    const firstRects = captureRects($groupTree);
    renderFn();
    playFlip($groupTree, firstRects);
  }

  /* -------------------------------------------------------------- render */

  function render() {
    withFlip(renderTreeOnly);
    updateSummary();
    saveState();
  }

  function renderTreeOnly() {
    const query = state.search.trim().toLowerCase();
    $groupTree.innerHTML = "";

    if (state.tree.length === 0) {
      $emptyState.hidden = false;
      $noResultsState.hidden = true;
      return;
    }
    $emptyState.hidden = true;

    let anyVisible = false;
    state.tree.forEach((node) => {
      const visible = nodeMatchesSearch(node, query);
      if (visible) anyVisible = true;
      const el = renderGroupNode(node, 0, query);
      if (!visible) el.style.display = "none";
      $groupTree.appendChild(el);
    });

    $noResultsState.hidden = !query || anyVisible;
  }

  function renderGroupNode(node, depth, query) {
    const isSearching = !!query;
    const selectedCount = countSelectedDescendants(node);
    const totalCount = countAllWords(node);
    const forceOpen = isSearching && nodeMatchesSearch(node, query) && selectedOrTextMatches(node, query);
    const collapsed = isSearching ? !forceOpen && false : node.collapsed;
    // 検索中は常に展開して結果を見せる
    const effectiveCollapsed = isSearching ? false : node.collapsed;

    const wrap = document.createElement("div");
    wrap.className = "group-node" + (effectiveCollapsed ? " collapsed" : "");
    wrap.setAttribute("data-flip-id", node.id);
    wrap.setAttribute("data-id", node.id);
    wrap.setAttribute("data-type", "group");
    wrap.setAttribute("data-depth", Math.min(depth, 2));

    if (totalCount > 0) {
      if (selectedCount === totalCount) wrap.classList.add("all-selected");
      else if (selectedCount > 0) wrap.classList.add("some-selected");
    }

    const header = document.createElement("div");
    header.className = "group-header";
    header.draggable = true;

    const toggleBtn = document.createElement("button");
    toggleBtn.className = "group-toggle";
    toggleBtn.title = "折り畳み";
    toggleBtn.innerHTML = '<svg viewBox="0 0 10 10"><polygon points="0,1 10,1 5,8"/></svg>';
    toggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      node.collapsed = !node.collapsed;
      render();
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "group-name";
    nameSpan.innerHTML = highlightMatch(node.name, query);
    nameSpan.title = node.name;

    const clickHandler = makeClickHandler(
      () => toggleSelectAllInGroup(node),
      () => startEditGroupName(node, nameSpan)
    );
    nameSpan.addEventListener("click", clickHandler);

    header.appendChild(toggleBtn);
    header.appendChild(nameSpan);

    if (effectiveCollapsed && selectedCount > 0) {
      const badge = document.createElement("span");
      badge.className = "hint-badge";
      badge.textContent = selectedCount;
      badge.title = `${selectedCount}件の選択ワードがこのグループ内にあります`;
      header.appendChild(badge);
    }

    if (totalCount > 0) {
      const countSpan = document.createElement("span");
      countSpan.className = "group-count";
      countSpan.textContent = `${selectedCount}/${totalCount}`;
      header.appendChild(countSpan);
    }

    const actions = document.createElement("div");
    actions.className = "group-actions";
    actions.appendChild(makeIconBtn("＋語", "ワードを追加", () => startAddWord(node, childrenInner)));
    actions.appendChild(makeIconBtn("＋組", "サブグループを追加", () => startAddSubgroup(node, childrenInner)));
    actions.appendChild(makeIconBtn("×", "グループを削除", () => deleteGroup(node), true));
    header.appendChild(actions);

    attachGroupDragHandlers(header, wrap, node);
    wrap.appendChild(header);

    const childrenWrap = document.createElement("div");
    childrenWrap.className = "group-children-wrap";
    const childrenInnerOuter = document.createElement("div");
    childrenInnerOuter.className = "group-children-inner";
    const childrenInner = document.createElement("div");
    childrenInner.className = "group-children";
    childrenInner.setAttribute("data-children-of", node.id);

    renderChildrenInto(childrenInner, node, depth, query);

    childrenInnerOuter.appendChild(childrenInner);
    childrenWrap.appendChild(childrenInnerOuter);
    wrap.appendChild(childrenWrap);

    return wrap;
  }

  function selectedOrTextMatches(node, query) {
    // forceOpen 判定の補助（現状は nodeMatchesSearch と同義。将来拡張用に分離）
    return nodeMatchesSearch(node, query);
  }

  function renderChildrenInto(container, groupNode, depth, query) {
    const subgroups = groupNode.children.filter((c) => c.type === "group");
    const words = groupNode.children.filter((c) => c.type === "word");

    // ワード行（サブグループより上に配置）
    const wordsRow = document.createElement("div");
    wordsRow.className = "words-row";
    wordsRow.setAttribute("data-words-of", groupNode.id);
    words.forEach((w) => {
      const visible = nodeMatchesSearch(w, query);
      const chip = renderWordChip(w, groupNode, query);
      if (!visible) chip.style.display = "none";
      wordsRow.appendChild(chip);
    });
    attachWordDropZone(wordsRow, groupNode);
    container.appendChild(wordsRow);

    // サブグループ（ワードの下に配置）
    subgroups.forEach((sg) => {
      const visible = nodeMatchesSearch(sg, query);
      const el = renderGroupNode(sg, depth + 1, query);
      if (!visible) el.style.display = "none";
      container.appendChild(el);
    });

    // 追加行
    const addRow = document.createElement("div");
    addRow.className = "add-row";
    const addWordBtn = document.createElement("button");
    addWordBtn.className = "add-inline-btn";
    addWordBtn.textContent = "＋ ワード追加";
    addWordBtn.addEventListener("click", () => startAddWord(groupNode, container));
    addRow.appendChild(addWordBtn);
    container.appendChild(addRow);
  }

  function makeIconBtn(label, title, onClick, danger) {
    const b = document.createElement("button");
    b.className = "icon-btn" + (danger ? " danger" : "");
    b.title = title;
    b.textContent = label;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  function highlightMatch(text, query) {
    const safe = escapeHtml(text);
    if (!query) return safe;
    const idx = safe.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return safe;
    return (
      safe.slice(0, idx) +
      '<mark class="hit">' + safe.slice(idx, idx + query.length) + "</mark>" +
      safe.slice(idx + query.length)
    );
  }

  /* ----------------------------------------------------------- word chip */

  function renderWordChip(word, parentGroup, query) {
    const chip = document.createElement("div");
    chip.className = "word-chip" + (word.selected ? " selected" : "");
    chip.setAttribute("data-flip-id", word.id);
    chip.setAttribute("data-id", word.id);
    chip.setAttribute("data-type", "word");
    chip.setAttribute("data-parent", parentGroup.id);
    chip.draggable = true;

    const textEl = document.createElement("span");
    textEl.className = "word-chip-text";
    textEl.innerHTML = highlightMatch(word.text, query);
    chip.appendChild(textEl);

    if (word.note) {
      const noteEl = document.createElement("span");
      noteEl.className = "word-chip-note";
      noteEl.innerHTML = highlightMatch(word.note, query);
      chip.title = word.note;
      chip.appendChild(noteEl);
    }

    const delBtn = document.createElement("button");
    delBtn.className = "word-chip-del";
    delBtn.textContent = "×";
    delBtn.title = "削除";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteWord(word.id);
    });
    chip.appendChild(delBtn);

    const clickHandler = makeClickHandler(
      () => { word.selected = !word.selected; render(); },
      () => startEditWord(word, chip)
    );
    chip.addEventListener("click", (e) => {
      if (e.target === delBtn) return;
      clickHandler(e);
    });

    attachWordDragHandlers(chip, word, parentGroup);

    return chip;
  }

  /* ---------------------------------------------------- single/double click
     同一要素への素早い二回クリックを「ダブルクリック」として判定し、
     シングル/ダブルの挙動を分離するヘルパー。                              */

  function makeClickHandler(onSingle, onDouble, delay = 260) {
    let timer = null;
    return function (e) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        onDouble(e);
      } else {
        timer = setTimeout(() => {
          timer = null;
          onSingle(e);
        }, delay);
      }
    };
  }

  function toggleSelectAllInGroup(node) {
    const total = countAllWords(node);
    if (total === 0) return;
    const selected = countSelectedDescendants(node);
    const newValue = selected < total; // 一部のみ選択 or 未選択 -> 全選択 / 全選択済み -> 全解除
    setSelectedRecursive(node, newValue);
    render();
  }

  /* ------------------------------------------------------------ group ops */

  function startEditGroupName(node, nameSpan) {
    const input = document.createElement("input");
    input.className = "group-name-input";
    input.type = "text";
    input.value = node.name;
    nameSpan.replaceWith(input);
    input.focus();
    input.select();

    const commit = () => {
      const val = input.value.trim();
      node.name = val || node.name;
      render();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); commit(); }
      if (e.key === "Escape") { e.preventDefault(); render(); }
    });
    input.addEventListener("blur", commit);
    input.addEventListener("click", (e) => e.stopPropagation());
  }

  function startAddSubgroup(parentGroup, container) {
    insertInlineInput(container, "新しいグループ名…", (val) => {
      const g = createGroup(val);
      parentGroup.children.unshift(g);
      parentGroup.collapsed = false;
      render();
    });
  }

  function addTopLevelGroup() {
    insertInlineInput($groupTree, "新しいグループ名…", (val) => {
      state.tree.unshift(createGroup(val));
      render();
    }, true);
  }

  function insertInlineInput(container, placeholder, onCommit, prepend) {
    const existing = container.querySelector(".add-inline-input");
    if (existing) { existing.focus(); return; }
    const input = document.createElement("input");
    input.className = "add-inline-input";
    input.type = "text";
    input.placeholder = placeholder;
    if (prepend) container.insertBefore(input, container.firstChild);
    else container.insertBefore(input, container.firstChild);
    input.focus();

    let done = false;
    const commit = () => {
      if (done) return;
      const val = input.value.trim();
      done = true;
      input.remove();
      if (val) onCommit(val);
    };
    const cancel = () => {
      if (done) return;
      done = true;
      input.remove();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commit(); }
      if (e.key === "Escape") { e.preventDefault(); cancel(); }
    });
    input.addEventListener("blur", () => commit());
  }

  async function deleteGroup(node) {
    const total = countAllWords(node);
    const subCount = countGroupsRecursive(node) - 1;
    const msg = total > 0 || subCount > 0
      ? `「${node.name}」と内部の${subCount}個のサブグループ・${total}個のワードを削除します。よろしいですか？`
      : `「${node.name}」を削除します。よろしいですか？`;
    const ok = await showConfirm(msg);
    if (!ok) return;
    removeNodeById(state.tree, node.id);
    render();
  }

  function countGroupsRecursive(node) {
    let n = node.type === "group" ? 1 : 0;
    if (node.type === "group") {
      for (const c of node.children) n += countGroupsRecursive(c);
    }
    return n;
  }

  /* ------------------------------------------------------------- word ops */

  function startAddWord(parentGroup, container) {
    const wordsRow = container.querySelector(`[data-words-of="${parentGroup.id}"]`) || container;
    insertInlineInput(wordsRow, "ワードを入力して Enter…", (val) => {
      parentGroup.children.push(createWord(val, ""));
      parentGroup.collapsed = false;
      render();
    });
  }

  async function deleteWord(id) {
    const loc = findNodeLocation(state.tree, id);
    const wordName = loc ? loc.node.text : "このワード";
    const ok = await showConfirm(`「${wordName}」を削除します。よろしいですか？`);
    if (!ok) return;
    removeNodeById(state.tree, id);
    render();
  }

  function deselectWordByText(text) {
    const key = text.trim().toLowerCase();
    if (!key) return;
    // ツリー全体から一致するワードをすべて選択解除
    deselectMatchingWords(state.tree, key);
    render();
  }

  function deselectMatchingWords(children, key) {
    for (const node of children) {
      if (node.type === "word") {
        if (node.text.trim().toLowerCase() === key && node.selected) {
          node.selected = false;
        }
      } else if (node.type === "group") {
        deselectMatchingWords(node.children, key);
      }
    }
  }

  function startEditWord(word, chipEl) {
    const form = document.createElement("div");
    form.className = "word-edit-form";
    form.innerHTML = `
      <input class="edit-text" type="text" value="${escapeHtml(word.text)}" placeholder="ワード" />
      <textarea class="edit-note" rows="2" placeholder="注釈（任意）">${escapeHtml(word.note || "")}</textarea>
      <div class="word-edit-actions">
        <button class="word-edit-cancel" type="button">キャンセル</button>
        <button class="word-edit-save" type="button">保存</button>
      </div>
    `;
    chipEl.replaceWith(form);
    const textInput = form.querySelector(".edit-text");
    const noteInput = form.querySelector(".edit-note");
    textInput.focus();
    textInput.select();

    const commit = () => {
      const val = textInput.value.trim();
      word.text = val || word.text;
      word.note = noteInput.value.trim();
      render();
    };
    form.querySelector(".word-edit-save").addEventListener("click", commit);
    form.querySelector(".word-edit-cancel").addEventListener("click", () => render());
    form.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey && e.target === textInput) { e.preventDefault(); commit(); }
      if (e.key === "Escape") { e.preventDefault(); render(); }
    });
  }

  /* ===================================================================
     DRAG & DROP
     - ワード: 同一グループ内での並べ替えのみ可能
     - グループ: 兄弟内の並べ替え、または別グループの内部への移動が可能
     視覚効果: dragging中は半透明+オレンジ枠、挿入位置にグロー付きインジケータ線、
     再レンダリング後は FLIP で滑らかにスライド。
     =================================================================== */

  let dragInfo = null; // { id, kind: 'word'|'group', node, parentGroupId }
  let currentIndicator = null;

  function clearIndicator() {
    if (currentIndicator && currentIndicator.parentNode) {
      currentIndicator.remove();
    }
    currentIndicator = null;
  }

  function makeIndicator() {
    const div = document.createElement("div");
    div.className = "drop-indicator";
    return div;
  }

  /* ----------------------------------------------------------- word D&D */

  function attachWordDragHandlers(chip, word, parentGroup) {
    chip.addEventListener("dragstart", (e) => {
      dragInfo = { id: word.id, kind: "word", node: word, parentGroupId: parentGroup.id };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", word.id);
      requestAnimationFrame(() => chip.classList.add("dragging"));
    });
    chip.addEventListener("dragend", () => {
      chip.classList.remove("dragging");
      clearIndicator();
      dragInfo = null;
    });
    chip.addEventListener("dragover", (e) => {
      if (!dragInfo || dragInfo.kind !== "word") return;
      if (dragInfo.parentGroupId !== parentGroup.id) return; // ワードはグループ内のみ
      e.preventDefault();
      e.stopPropagation();
      clearIndicator();
      const rect = chip.getBoundingClientRect();
      const before = e.clientX < rect.left + rect.width / 2;
      currentIndicator = makeIndicator();
      chip.parentNode.insertBefore(currentIndicator, before ? chip : chip.nextSibling);
    });
    chip.addEventListener("drop", (e) => {
      if (!dragInfo || dragInfo.kind !== "word") return;
      if (dragInfo.parentGroupId !== parentGroup.id) return;
      e.preventDefault();
      e.stopPropagation();
      reorderWordWithinGroup(parentGroup, dragInfo.id, word.id, e);
      clearIndicator();
    });
  }

  function attachWordDropZone(rowEl, groupNode) {
    // 空きスペースへのドロップ（末尾への移動）にも対応
    rowEl.addEventListener("dragover", (e) => {
      if (!dragInfo || dragInfo.kind !== "word") return;
      if (dragInfo.parentGroupId !== groupNode.id) return;
      e.preventDefault();
    });
    rowEl.addEventListener("drop", (e) => {
      if (!dragInfo || dragInfo.kind !== "word") return;
      if (dragInfo.parentGroupId !== groupNode.id) return;
      if (e.target !== rowEl) return; // chip 自身の drop ハンドラに処理を譲る
      e.preventDefault();
      moveWordToEnd(groupNode, dragInfo.id);
      clearIndicator();
    });
  }

  function reorderWordWithinGroup(groupNode, draggedId, targetId, e) {
    if (draggedId === targetId) return;
    const children = groupNode.children;
    const fromIdx = children.findIndex((c) => c.id === draggedId);
    if (fromIdx === -1) return;
    const [moved] = children.splice(fromIdx, 1);
    let toIdx = children.findIndex((c) => c.id === targetId);
    if (toIdx === -1) toIdx = children.length;
    // ドロップ位置(マウスX)で前/後どちらに挿すか判定するため、呼び出し元の rect 計算結果を再利用
    const rect = e.currentTarget.getBoundingClientRect ? e.currentTarget.getBoundingClientRect() : null;
    const before = rect ? e.clientX < rect.left + rect.width / 2 : true;
    children.splice(before ? toIdx : toIdx + 1, 0, moved);
    render();
  }

  function moveWordToEnd(groupNode, draggedId) {
    const children = groupNode.children;
    const idx = children.findIndex((c) => c.id === draggedId);
    if (idx === -1) return;
    const [moved] = children.splice(idx, 1);
    children.push(moved);
    render();
  }

  /* ---------------------------------------------------------- group D&D */

  function attachGroupDragHandlers(headerEl, wrapEl, node) {
    headerEl.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      const loc = findNodeLocation(state.tree, node.id);
      dragInfo = {
        id: node.id,
        kind: "group",
        node,
        parentChildren: loc ? loc.parentChildren : state.tree,
      };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", node.id);
      requestAnimationFrame(() => wrapEl.classList.add("dragging"));
    });

    headerEl.addEventListener("dragend", (e) => {
      e.stopPropagation();
      wrapEl.classList.remove("dragging");
      document.querySelectorAll(".drag-over-self").forEach((el) => el.classList.remove("drag-over-self"));
      clearIndicator();
      dragInfo = null;
    });

    headerEl.addEventListener("dragover", (e) => {
      if (!dragInfo) return;
      e.preventDefault();
      e.stopPropagation();

      if (dragInfo.kind === "group") {
        if (dragInfo.id === node.id) return;
        if (containsDescendant(dragInfo.node, node.id)) return; // 自分の子孫には移動不可

        const rect = headerEl.getBoundingClientRect();
        const offsetY = e.clientY - rect.top;
        const zone = rect.height;
        document.querySelectorAll(".drag-over-self").forEach((el) => el.classList.remove("drag-over-self"));
        clearIndicator();

        if (offsetY < zone * 0.28) {
          // 上部 = このグループの直前に並べ替え
          currentIndicator = makeIndicator();
          wrapEl.parentNode.insertBefore(currentIndicator, wrapEl);
        } else if (offsetY > zone * 0.72) {
          // 下部 = このグループの直後に並べ替え
          currentIndicator = makeIndicator();
          wrapEl.parentNode.insertBefore(currentIndicator, wrapEl.nextSibling);
        } else {
          // 中央 = このグループの内部へ移動（A→Bの内部移動）
          wrapEl.classList.add("drag-over-self");
        }
      } else if (dragInfo.kind === "word") {
        // ワードはグループ間移動不可。ヘッダー上のドロップは無視。
      }
    });

    headerEl.addEventListener("drop", (e) => {
      if (!dragInfo || dragInfo.kind !== "group") return;
      if (dragInfo.id === node.id) return;
      if (containsDescendant(dragInfo.node, node.id)) return;
      e.preventDefault();
      e.stopPropagation();

      const rect = headerEl.getBoundingClientRect();
      const offsetY = e.clientY - rect.top;
      const zone = rect.height;

      const removed = removeNodeById(state.tree, dragInfo.id);
      if (!removed) { clearIndicator(); return; }

      if (offsetY < zone * 0.28 || offsetY > zone * 0.72) {
        // 兄弟として並べ替え
        const loc = findNodeLocation(state.tree, node.id) ||
          { parentChildren: findParentChildrenOf(node.id) || state.tree };
        const targetChildren = loc.parentChildren;
        let idx = targetChildren.findIndex((c) => c.id === node.id);
        if (idx === -1) idx = targetChildren.length;
        targetChildren.splice(offsetY < zone * 0.28 ? idx : idx + 1, 0, removed);
      } else {
        // node の内部へ移動
        node.children.unshift(removed);
        node.collapsed = false;
      }

      document.querySelectorAll(".drag-over-self").forEach((el) => el.classList.remove("drag-over-self"));
      clearIndicator();
      render();
    });
  }

  function findParentChildrenOf(id) {
    // ルート直下にある場合の fallback 探索
    if (state.tree.some((c) => c.id === id)) return state.tree;
    function search(children) {
      for (const c of children) {
        if (c.type === "group") {
          if (c.children.some((cc) => cc.id === id)) return c.children;
          const found = search(c.children);
          if (found) return found;
        }
      }
      return null;
    }
    return search(state.tree);
  }

  // ルート(group-tree)自体へのドロップ = 最上位への移動 / 並べ替え
  $groupTree.addEventListener("dragover", (e) => {
    if (!dragInfo || dragInfo.kind !== "group") return;
    // グループヘッダー上での dragover は各ヘッダーのハンドラが stopPropagation で処理するため、
    // ここに到達するのは group-tree の空き領域上のみ
    e.preventDefault();
    document.querySelectorAll(".drag-over-self").forEach((el) => el.classList.remove("drag-over-self"));
    clearIndicator();
    currentIndicator = makeIndicator();
    // 最後のグループノードの後ろにインジケータを挿入（末尾への追加を示す）
    const groupNodes = $groupTree.querySelectorAll(":scope > .group-node");
    const lastGroup = groupNodes.length > 0 ? groupNodes[groupNodes.length - 1] : null;
    if (lastGroup) {
      lastGroup.insertAdjacentElement("afterend", currentIndicator);
    } else {
      $groupTree.appendChild(currentIndicator);
    }
  });
  $groupTree.addEventListener("drop", (e) => {
    if (!dragInfo || dragInfo.kind !== "group") return;
    // グループヘッダー上のドロップは stopPropagation によりここに到達しない
    e.preventDefault();
    e.stopPropagation();
    const removed = removeNodeById(state.tree, dragInfo.id);
    if (!removed) { clearIndicator(); return; }
    // インジケータの位置を基準に挿入位置を決定
    if (currentIndicator && currentIndicator.parentNode === $groupTree) {
      const ref = currentIndicator.previousElementSibling;
      if (ref && ref.classList.contains("group-node") && ref.hasAttribute("data-id")) {
        const refId = ref.getAttribute("data-id");
        const loc = findNodeLocation(state.tree, refId);
        if (loc) {
          const idx = loc.parentChildren.findIndex((c) => c.id === refId);
          loc.parentChildren.splice(idx + 1, 0, removed);
        } else {
          state.tree.push(removed);
        }
      } else {
        state.tree.unshift(removed);
      }
    } else {
      state.tree.push(removed);
    }
    document.querySelectorAll(".drag-over-self").forEach((el) => el.classList.remove("drag-over-self"));
    clearIndicator();
    render();
  });

  /* ===================================================================
     SUMMARY（総括） — 選択ワードを重複排除して最終プロンプトを生成
     重複判定: 前後空白を除去し大文字小文字を無視して比較。
     表記は最初に出現したワードのものを採用する。
     =================================================================== */

  function updateSummary() {
    const ordered = collectSelectedWordsInOrder(state.tree);
    const seen = new Set();
    const deduped = [];
    for (const raw of ordered) {
      const t = raw.trim();
      if (!t) continue;
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(t);
    }

    $summaryText.value = deduped.join(", ");
    $wordCount.textContent = `${deduped.length} words`;

    $summaryChips.innerHTML = "";
    deduped.forEach((w) => {
      const chip = document.createElement("span");
      chip.className = "summary-chip";
      chip.textContent = w;
      chip.title = "クリックで選択解除";
      chip.addEventListener("click", () => deselectWordByText(w));
      $summaryChips.appendChild(chip);
    });
  }

  /* ===================================================================
     SEARCH（検索） — ワード本文 + 注釈を対象に部分一致検索
     =================================================================== */

  $searchInput.addEventListener(
    "input",
    debounce(() => {
      state.search = $searchInput.value;
      $clearSearchBtn.hidden = state.search.length === 0;
      withFlip(renderTreeOnly);
    }, 120)
  );

  $clearSearchBtn.addEventListener("click", () => {
    $searchInput.value = "";
    state.search = "";
    $clearSearchBtn.hidden = true;
    withFlip(renderTreeOnly);
    $searchInput.focus();
  });

  /* ===================================================================
     EXPORT / IMPORT（書き出し・読み込み）
     =================================================================== */

  function exportJson() {
    const payload = {
      app: "prompt-codex",
      version: 1,
      exportedAt: new Date().toISOString(),
      tree: state.tree,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    a.href = url;
    a.download = `prompt-codex-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("JSONを書き出しました");
  }

  function sanitizeImportedNode(node) {
    if (!node || typeof node !== "object") return null;
    if (node.type === "word") {
      return createWordFromImport(node);
    }
    if (node.type === "group" || Array.isArray(node.children)) {
      const g = createGroup(typeof node.name === "string" ? node.name : "グループ");
      g.collapsed = !!node.collapsed;
      g.id = typeof node.id === "string" ? node.id : g.id;
      const kids = Array.isArray(node.children) ? node.children : [];
      g.children = kids.map(sanitizeImportedNode).filter(Boolean);
      return g;
    }
    return null;
  }

  function createWordFromImport(node) {
    const w = createWord(
      typeof node.text === "string" ? node.text : "word",
      typeof node.note === "string" ? node.note : ""
    );
    w.id = typeof node.id === "string" ? node.id : w.id;
    w.selected = !!node.selected;
    return w;
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const rawTree = Array.isArray(data) ? data : data.tree;
        if (!Array.isArray(rawTree)) throw new Error("invalid format");
        const cleaned = rawTree.map(sanitizeImportedNode).filter(Boolean);
        if (cleaned.length === 0) throw new Error("empty");
        if (state.tree.length > 0) {
          if (!confirm("現在のデータを上書きして読み込みます。よろしいですか？")) return;
        }
        state.tree = cleaned;
        showToast("JSONを読み込みました");
        render();
      } catch (err) {
        alert("読み込みに失敗しました。ファイル形式を確認してください。");
        console.error(err);
      }
    };
    reader.readAsText(file);
  }

  /* ===================================================================
     INIT
     =================================================================== */

  $addGroupBtn.addEventListener("click", addTopLevelGroup);
  $exportBtn.addEventListener("click", exportJson);
  $importBtn.addEventListener("click", () => $importFile.click());
  $importFile.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) importJson(file);
    e.target.value = "";
  });
  $copyBtn.addEventListener("click", async () => {
    const text = $summaryText.value;
    if (!text) { showToast("選択中のワードがありません"); return; }
    try {
      await navigator.clipboard.writeText(text);
      showToast("コピーしました");
    } catch (err) {
      $summaryText.select();
      document.execCommand("copy");
      showToast("コピーしました");
    }
  });

  (async function init() {
    state.tree = await loadState();
    render();
  })();
})();
