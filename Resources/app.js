const $ = s => document.querySelector(s);
const editor = $("#editor"), menu = $("#menu");
const native = (op, data = {}) => webkit.messageHandlers.app.postMessage({ op, ...data });

let doc = null;           // { path, front, name }
let dirty = false, timer = null, saving = Promise.resolve(true);
let lastRange = null;
let currentProject = null;  // projeto escolhido na tela inicial

document.execCommand("defaultParagraphSeparator", false, "p");

/* ---------- Windows e Linux (Electron) ---------- */

const isElectron = !!window.acervo;
if (isElectron) {
  document.body.classList.add("electron");
  // Os atalhos nas dicas usam Ctrl no lugar de ⌘.
  if (window.acervo.platform !== "darwin") {
    for (const el of document.querySelectorAll("[title],[placeholder]")) {
      for (const name of ["title", "placeholder"]) {
        const value = el.getAttribute(name);
        if (value) el.setAttribute(name, value.replace("⇧⌘", "Ctrl+Shift+").replace("⌘", "Ctrl+"));
      }
    }
  }
}

// Pede um texto. O Electron não tem a caixa prompt() do navegador.
function ask(question, value = "") {
  if (!isElectron) return Promise.resolve(prompt(question, value));
  return new Promise(done => {
    const box = document.createElement("dialog");
    box.className = "ask";
    box.innerHTML = '<form method="dialog"><label></label><input spellcheck="false"><footer><button value="no" formnovalidate>Cancelar</button><button value="ok">OK</button></footer></form>';
    box.querySelector("label").textContent = question;
    const input = box.querySelector("input");
    input.value = value;
    input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); box.close("ok"); } });
    box.addEventListener("close", () => { done(box.returnValue === "ok" ? input.value : null); box.remove(); });
    document.body.append(box);
    box.showModal();
    input.select();
  });
}

/* ---------- Documento ---------- */

const isSheet = () => doc?.kind === "sheet";
const titleText = () => (isSheet() ? Sheet.title() : editor.querySelector("h1")?.textContent.trim()) || doc?.name || "Sem título";
const markdown = () => isSheet() ? Sheet.markdownTable() : doc.front + htmlToMarkdown(editor);
const content = () => isSheet() ? Sheet.csv() : markdown();

function load(path, text, name) {
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const front = text.match(/^---\n[\s\S]*?\n---\n+/)?.[0] || "";
  doc = { path, front, name, kind: "note" };
  document.body.classList.remove("sheet", "graph");
  setTimeout(updateLocal);
  editor.innerHTML = markdownToHTML(text.slice(front.length)) || "<h1><br></h1><p><br></p>";
  ensureTail();
  dirty = false;
  document.body.classList.remove("at-home");
  setReading(false);
  $("#status").textContent = "";
  lastRange = null;
  window.scrollTo(0, 0);
  native("title", { title: titleText() });
  buildOutline();
}

async function newNote() {
  if (!await flush()) return;
  const today = new Date().toLocaleDateString("pt-BR");
  load(null, `# \n\n${today}\n`, "Sem título");
  editor.innerHTML = `<h1><br></h1><p>${today}</p><p><br></p>`;
  doc.project = currentProject;
  caret(editor.firstChild);
}

function loadSheet(path, text, name) {
  doc = { path, name, kind: "sheet", front: "" };
  dirty = false;
  document.body.classList.remove("at-home", "graph");
  document.body.classList.add("sheet");
  setReading(false);
  $("#status").textContent = "";
  lastRange = null;
  window.scrollTo(0, 0);
  Sheet.load(text, name === "Sem título" ? "" : name, changed);
  native("title", { title: titleText() });
}

async function newSheet() {
  if (!await flush()) return;
  loadSheet(null, "", "Sem título");
  doc.project = currentProject;
  Sheet.focusTitle();
}

async function openFile(request) {
  if (!await flush()) return;
  try {
    const file = await request();
    if (!file) return;
    if (file.sheet) return loadSheet(file.path, file.text, file.name);
    if (file.plain) {
      load(null, "", file.name);
      editor.innerHTML = `<h1>${esc(file.name)}</h1>` + file.text.split(/\r?\n/).filter(l => l.trim()).map(l => `<p>${esc(l)}</p>`).join("");
      changed();
    } else load(file.path, file.text, file.name);
  } catch (e) {
    alert("Não foi possível abrir o arquivo. " + e.message);
  }
}
const openPath = path => openFile(() => native("read", { path }));

function changed() {
  dirty = true;
  $("#status").textContent = "Editando…";
  clearTimeout(timer);
  timer = setTimeout(flush, 700);
}

// Salva o que estiver pendente. Devolve false se não conseguiu.
function flush() {
  clearTimeout(timer);
  saving = saving.then(async () => {
    if (!doc || !dirty) return true;
    const current = doc;
    dirty = false;
    try {
      current.path = await native("save", { path: current.path, title: titleText(), text: content(), ext: current.kind === "sheet" ? "csv" : "md", project: current.project || "" });
      $("#status").textContent = "Salvo";
      native("title", { title: titleText() });
      updateLocal();
      return true;
    } catch (e) {
      dirty = true;
      $("#status").textContent = "Não foi possível salvar: " + e.message;
      return false;
    }
  });
  return saving;
}

async function goHome() {
  if (!await flush()) return;
  doc = null;
  document.body.classList.remove("graph");
  document.body.classList.add("at-home");
  native("title", { title: "" });
  showRecents();
}

const ICONS = {
  sheet: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 10h17M3.5 14.8h17M10 4.5v15"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4v13H6zM9 12h6M9 16h6"/></svg>'
};
let listing = 0;
async function showRecents() {
  const turn = ++listing;
  const query = $("#search").value.trim();
  const projects = await native("projects");
  if (currentProject && !projects.includes(currentProject)) currentProject = null;
  const list = query ? await native("search", { query }) : await native("recents", currentProject ? { project: currentProject } : {});
  if (turn !== listing) return;

  const chips = $("#projects");
  chips.innerHTML = "";
  const chip = (label, on, run) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.classList.toggle("on", on);
    b.onclick = run;
    chips.append(b);
  };
  const pick = name => () => { currentProject = name; $("#search").value = ""; showRecents(); };
  chip("Tudo", !currentProject, pick(null));
  for (const name of projects) chip(name, currentProject === name, pick(name));
  chip("+ Projeto", false, async () => {
    const name = (await ask("Nome do projeto"))?.trim();
    if (!name) return;
    try { pick(await native("newProject", { name }))(); } catch (e) { alert(e.message); }
  });

  $("#listTitle").textContent = query ? "Resultados" : currentProject || "Recentes";
  const box = $("#recents");
  box.innerHTML = list.length ? "" : `<p>${query ? "Nada encontrado." : currentProject ? "Projeto vazio. Crie uma nota ou planilha." : "O que você criar ou abrir aparece aqui."}</p>`;
  for (const item of list) {
    const b = document.createElement("button");
    const snippet = item.snippet ? `<small>${esc(item.snippet)}</small>` : "";
    b.innerHTML = `${ICONS[item.sheet ? "sheet" : "note"]}<div><b>${esc(item.name)}</b>${snippet}</div><span>${esc(item.folder)}</span><span>${new Date(item.date).toLocaleDateString("pt-BR")}</span>`;
    b.onclick = () => openPath(item.path);
    box.append(b);
  }
}
$("#search").addEventListener("input", showRecents);
showRecents();

// Relê o documento ou a lista quando algo muda por fora do app.
async function refresh() {
  if (document.body.classList.contains("graph")) return drawGraph();
  if (document.body.classList.contains("at-home")) return showRecents();
  if (!doc?.path || dirty) return;
  const path = doc.path;
  if (await native("changed", { path }) && doc?.path === path && !dirty) {
    const y = scrollY;
    const file = await native("read", { path });
    if (file.sheet) loadSheet(file.path, file.text, file.name); else load(file.path, file.text, file.name);
    scrollTo(0, y);
    $("#status").textContent = "Atualizado";
  }
}

async function moveTo(project) {
  if (!await flush()) return;
  try {
    if (!doc.path) { doc.project = project; dirty = true; await flush(); }
    else {
      doc.path = await native("move", { path: doc.path, project, text: isSheet() ? "" : markdown() });
      // Recarrega para as imagens apontarem para a nova pasta.
      if (!isSheet()) { const file = await native("read", { path: doc.path }); load(file.path, file.text, file.name); }
    }
    $("#status").textContent = project ? "Movido para " + project : "Sem projeto";
  } catch (e) {
    alert("Só dá para mover arquivos que estão na pasta do Acervo. " + e.message);
  }
}
async function chooseProject() {
  const projects = await native("projects");
  const r = $('[data-menu="share"]').getBoundingClientRect();
  showMenu([
    ...projects.map(name => [name, () => moveTo(name)]),
    ["Novo projeto…", async () => { const name = (await ask("Nome do projeto"))?.trim(); if (name) moveTo(await native("newProject", { name })); }],
    ["Sem projeto", () => moveTo("")]
  ], r.left, r.bottom + 4);
}

/* ---------- Seleção ---------- */

function caret(node, end = false) {
  const r = document.createRange();
  r.selectNodeContents(node);
  r.collapse(!end);
  editor.focus({ preventScroll: true });
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}
function restore() {
  if (editor.contains(getSelection().anchorNode)) return;
  if (!lastRange) return caret(editor.lastElementChild || editor, true);
  editor.focus({ preventScroll: true });
  getSelection().removeAllRanges();
  getSelection().addRange(lastRange);
}
const closest = sel => {
  let n = getSelection().anchorNode;
  if (n && n.nodeType === 3) n = n.parentNode;
  const hit = n?.closest(sel);
  return hit && editor.contains(hit) && hit !== editor ? hit : null;
};
const topBlock = () => {
  let n = getSelection().anchorNode;
  while (n && n.parentNode !== editor) n = n.parentNode;
  return n;
};

// Mantém sempre um parágrafo depois de tabelas, código e divisores.
function ensureTail() {
  const last = editor.lastElementChild;
  if (!last || /^(TABLE|PRE|HR|BLOCKQUOTE)$/.test(last.tagName)) editor.insertAdjacentHTML("beforeend", "<p><br></p>");
}

// O WebKit às vezes cria listas dentro de um parágrafo; devolve cada bloco ao primeiro nível.
function normalize() {
  const nested = [...editor.querySelectorAll(":scope > p, :scope > div")].filter(p => p.querySelector(":scope > :is(ul,ol,p,div,blockquote,pre,table,h1,h2,h3,hr)"));
  if (!nested.length) return;
  const s = getSelection(), node = s.anchorNode, offset = s.anchorOffset;
  for (const p of nested) p.replaceWith(...p.childNodes);
  if (node && node !== editor && editor.contains(node)) s.collapse(node, Math.min(offset, node.nodeType === 3 ? node.length : node.childNodes.length));
}

/* ---------- Comandos ---------- */

const exec = (name, value = null) => document.execCommand(name, false, value);

function setBlock(tag) {
  if (tag === "quote") return exec("formatBlock", "blockquote");
  if (tag === "code") return exec("formatBlock", "pre");
  if (closest("blockquote")) exec("outdent");
  exec("formatBlock", tag);
}

function insertBlock(html, focus) {
  let block = topBlock();
  if (!block) { caret(editor.lastElementChild, true); block = topBlock(); }
  const t = document.createElement("template");
  t.innerHTML = html;
  const added = t.content.firstElementChild;
  const next = document.createElement("p");
  next.innerHTML = "<br>";
  if (block.tagName === "P" && !block.textContent.trim() && !block.querySelector("img")) block.replaceWith(added); else block.after(added);
  added.after(next);
  caret(focus ? added.querySelector(focus) : next);
}

function makeTasks() {
  if (!closest("li")) exec("insertUnorderedList");
  const li = closest("li");
  if (!li) return;
  const on = !li.classList.contains("task");
  li.classList.toggle("task", on);
  if (on) li.dataset.done = "false"; else delete li.dataset.done;
}

function tableEdit(kind) {
  const cell = closest("td,th");
  if (!cell) return;
  const row = cell.parentNode, table = cell.closest("table"), col = cell.cellIndex;
  if (kind === "rowAdd") {
    const tr = table.tBodies[0].insertRow(row.parentNode.tagName === "THEAD" ? 0 : row.sectionRowIndex + 1);
    for (let i = 0; i < row.cells.length; i++) tr.insertCell().innerHTML = "<br>";
    caret(tr.cells[col]);
  } else if (kind === "colAdd") {
    for (const tr of table.rows) {
      const c = document.createElement(tr.parentNode.tagName === "THEAD" ? "th" : "td");
      c.innerHTML = "<br>";
      tr.cells[col].after(c);
    }
  } else if (kind === "rowDel" && row.parentNode.tagName !== "THEAD") {
    row.remove();
    caret(table.rows[0].cells[0]);
  } else if (kind === "colDel" && row.cells.length > 1) {
    for (const tr of table.rows) tr.cells[col]?.remove();
    caret(table.rows[0].cells[0]);
  } else if (kind === "tableDel") {
    const p = document.createElement("p");
    p.innerHTML = "<br>";
    table.replaceWith(p);
    caret(p);
  }
  changed();
  placeTableTools();
}

const TABLE = "<table><thead><tr><th>Coluna 1</th><th>Coluna 2</th><th>Coluna 3</th></tr></thead><tbody>" +
  "<tr><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody></table>";

const actions = {
  new: newNote,
  home: goHome,
  graph: showGraph,
  dictate: () => Voice.start(),
  graphFit: () => graphView.fit(),
  localGraph: () => { document.body.classList.toggle("local"); updateLocal(); },
  search: async () => { if (!document.body.classList.contains("at-home")) await goHome(); $("#search").focus(); },
  newSheet,
  open: () => openFile(() => native("open")),
  save: () => { if (doc) { dirty = true; return flush(); } },
  md: async () => {
    if (!doc) return;
    if (await native("exportMD", { title: titleText(), text: markdown(), path: doc.path })) $("#status").textContent = "Markdown exportado";
  },
  csv: async () => {
    if (!isSheet()) return;
    if (await native("exportMD", { title: titleText(), text: Sheet.csv(), ext: "csv" })) $("#status").textContent = "CSV exportado";
  },
  pdf: async () => {
    if (!doc) return;
    if (isSheet()) Sheet.commit();
    getSelection().removeAllRanges();
    editor.querySelector("p.cursor")?.classList.remove("cursor");
    await Promise.all([...editor.querySelectorAll("img[src]")].map(i => i.decode().catch(() => {})));
    if (await native("exportPDF", { title: titleText() })) $("#status").textContent = "PDF exportado";
  }
};
const editing = {
  bold: () => exec("bold"), italic: () => exec("italic"), underline: () => exec("underline"), strikeThrough: () => exec("strikeThrough"),
  p: () => setBlock("p"), h1: () => setBlock("h1"), h2: () => setBlock("h2"), h3: () => setBlock("h3"),
  quote: () => setBlock("quote"), code: () => setBlock("code"),
  ul: () => exec("insertUnorderedList"), ol: () => exec("insertOrderedList"), task: makeTasks,
  image: () => addImages(note => native("pickImages", { note })),
  table: () => insertBlock(TABLE, "th"), hr: () => insertBlock("<hr>"),
  link: async () => {
    const a = closest("a");
    const range = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    let url = await ask("Endereço do link (deixe vazio para remover)", a?.getAttribute("href") || "https://");
    if (url === null || !range) return;
    editor.focus();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    url = url.trim();
    if (a) { const r = document.createRange(); r.selectNodeContents(a); getSelection().removeAllRanges(); getSelection().addRange(r); }
    if (!url || url === "https://") return exec("unlink");
    if (!/^(https?:|mailto:)/i.test(url)) url = "https://" + url;
    if (getSelection().isCollapsed) exec("insertHTML", `<a href="${esc(url)}">${esc(url)}</a>`);
    else exec("createLink", url);
  }
};
for (const k of ["rowAdd", "rowDel", "colAdd", "colDel", "tableDel"]) editing[k] = () => tableEdit(k);

async function command(name) {
  hideMenu();
  // Com o ditado aberto, o atalho dele conclui; os outros comandos esperam.
  if (Voice.open) { if (name === "dictate") Voice.finish(); return; }
  if (actions[name]) return actions[name]();
  if (isSheet()) { if (!document.body.classList.contains("at-home")) Sheet.run(name); return; }
  if (!doc || !editing[name] || document.body.classList.contains("reading")) return;
  restore();
  const pending = editing[name]();
  if (pending?.then) await pending;
  normalize();
  changed();
  buildOutline();
}

/* ---------- Imagens ---------- */

// O Markdown guarda o caminho relativo; na tela a imagem é lida do disco.
function showImage(img) {
  const src = img.dataset.src;
  if (!src || !doc?.path || /^[a-z][a-z+.-]*:/i.test(src)) { if (!img.alt) img.alt = "imagem"; return; }
  let rel = src;
  try { rel = decodeURIComponent(src); } catch {}
  const full = rel.startsWith("/") ? rel : doc.path.slice(0, doc.path.lastIndexOf("/") + 1) + rel;
  // No Windows o caminho começa pela letra do disco, sem a barra.
  img.src = "acervo-img://local" + (full.startsWith("/") ? "" : "/") + full.split("/").map(encodeURIComponent).join("/");
}
new MutationObserver(() => editor.querySelectorAll("img[data-src]:not([src])").forEach(showImage))
  .observe(editor, { childList: true, subtree: true });

// Grava as imagens ao lado da nota (salvando a nota antes, se preciso) e insere no texto.
async function addImages(store) {
  const current = doc;
  if (!current || current.kind === "sheet" || document.body.classList.contains("reading")) return false;
  if (!current.path) { dirty = true; if (!await flush()) return false; }
  try {
    const paths = await store(current.path);
    if (doc !== current || !paths.length) return false;
    restore();
    for (const path of paths) {
      const img = document.createElement("img");
      img.alt = "";
      img.dataset.src = path;
      if (closest("li,td,th")) {
        const r = getSelection().getRangeAt(0);
        r.deleteContents();
        r.insertNode(img);
        r.setStartAfter(img);
        r.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      } else {
        const p = document.createElement("p");
        p.append(img);
        insertBlock(p.outerHTML);
      }
    }
    changed();
    return true;
  } catch (e) {
    alert("Não foi possível adicionar a imagem. " + e.message);
    return false;
  }
}

const isImage = f => f.type.startsWith("image/");
const toBase64 = file => new Promise((ok, fail) => {
  const reader = new FileReader();
  reader.onload = () => ok(reader.result.slice(reader.result.indexOf(",") + 1));
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(file);
});

let draggingInside = false;
editor.addEventListener("dragstart", () => draggingInside = true);
document.addEventListener("dragend", () => draggingInside = false);
document.addEventListener("dragover", e => { if (!draggingInside && e.dataTransfer.types.includes("Files")) e.preventDefault(); });
document.addEventListener("drop", e => {
  if (draggingInside || !e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files].filter(isImage);
  if (!files.length || !doc || isSheet()) return;
  const range = document.caretRangeFromPoint(e.clientX, e.clientY);
  if (range && editor.contains(range.startContainer)) lastRange = range;
  if (lastRange) { editor.focus({ preventScroll: true }); getSelection().removeAllRanges(); getSelection().addRange(lastRange); }
  addImages(note => storeDropped(files, note));
});

async function storeDropped(files, note) {
  const paths = [];
  for (const f of files) paths.push(...await native("image", { note, data: await toBase64(f), ext: f.name.split(".").pop() || f.type.split("/")[1] }));
  return paths;
}

// Um clique seleciona a imagem, para apagar ou recortar.
editor.addEventListener("click", e => {
  if (e.target.tagName !== "IMG" || document.body.classList.contains("reading")) return;
  const r = document.createRange();
  r.selectNode(e.target);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
});

/* ---------- Links entre notas e grafo ---------- */

async function openWiki(target) {
  if (!await flush()) return;
  const notes = await native("notes");
  const here = notes.find(n => n.path === doc?.path);
  const project = here ? here.project : doc?.project || currentProject || "";
  const hit = Graph.resolve(notes, target, project);
  if (hit) return openPath(hit.path);
  // O link aponta para uma nota que ainda não existe: cria agora.
  const name = target.split("/").pop();
  load(null, "", name);
  doc.project = target.includes("/") ? target.split("/")[0] : project;
  editor.innerHTML = `<h1>${esc(name)}</h1><p><br></p>`;
  dirty = true;
  await flush();
  caret(editor.lastElementChild);
}

// Troca o trecho [start, end) do nó de texto por um link para a nota.
function insertWiki(node, start, end, target, label = target) {
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(node, Math.min(end, node.length));
  r.deleteContents();
  const a = document.createElement("a");
  a.className = "wiki";
  a.dataset.target = target;
  a.textContent = label;
  const space = document.createTextNode("\u00a0");
  r.insertNode(space);
  r.insertNode(a);
  r.setStart(space, 1);
  r.collapse(true);
  editor.focus({ preventScroll: true });
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  changed();
}

const graphView = Graph.view($("#graph canvas"), openNode);
const localView = Graph.view($("#local canvas"), openNode);
function openNode(node) {
  if (node.path) openPath(node.path);
  else if (node.type === "ghost") openWiki(node.label);
  else if (node.type === "tag") { $("#graphSearch").value = ""; goHome().then(() => { $("#search").value = node.label; showRecents(); }); }
}

async function drawGraph() {
  const notes = await native("notes");
  const graph = Graph.build(notes, { tags: $("#graphTags").checked, orphans: $("#graphOrphans").checked });
  const groups = Graph.paint(graph.nodes, $("#graphColor").value);
  $("#legend").innerHTML = groups.map(([name, color]) => `<span><i style="background:${color}"></i>${esc(name)}</span>`).join("");
  const alone = graph.nodes.filter(n => !n.degree).length;
  $("#graphInfo").textContent = graph.nodes.length
    ? `${graph.nodes.length} pontos · ${graph.links.length} links · ${alone} soltas`
    : "Crie notas e ligue uma à outra digitando [[";
  graphView.set(graph);
}

async function showGraph() {
  if (!await flush()) return;
  doc = null;
  document.body.classList.remove("at-home", "sheet");
  document.body.classList.add("graph");
  native("title", { title: "Grafo" });
  await drawGraph();
}

async function updateLocal() {
  if (!document.body.classList.contains("local") || !doc || isSheet()) return;
  const current = doc;
  const notes = await native("notes");
  if (doc !== current) return;
  // A nota aberta pode ser nova ou ter mudanças ainda não salvas.
  const id = current.path || "atual";
  const open = { path: id, name: titleText(), project: current.project || "", text: markdown() };
  const i = notes.findIndex(n => n.path === id);
  if (i >= 0) notes[i] = { ...notes[i], text: open.text }; else notes.push(open);
  const graph = Graph.local(Graph.build(notes, { tags: true }), id, +$("#depth").value);
  Graph.paint(graph.nodes, $("#graphColor").value);
  localView.set(graph, id);
}

$("#graphSearch").addEventListener("input", e => graphView.search(e.target.value));
for (const s of ["#graphColor", "#graphTags", "#graphOrphans"]) $(s).addEventListener("change", drawGraph);
$("#depth").addEventListener("change", updateLocal);

/* ---------- Menus ---------- */

function showMenu(items, x, y) {
  menu.innerHTML = "";
  for (const [label, run] of items) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onmousedown = e => { e.preventDefault(); hideMenu(); run(); };
    menu.append(b);
  }
  menu.style.display = "block";
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = (y + menu.offsetHeight > innerHeight ? Math.max(8, y - menu.offsetHeight - 28) : y) + "px";
}
function hideMenu() { menu.style.display = "none"; slash = null; }

function setReading(on) {
  document.body.classList.toggle("reading", on);
  editor.contentEditable = !on;
  Sheet.setReadOnly(on);
  $("#modeName").textContent = on ? "Leitura" : "Edição";
  $("#tableTools").style.display = "none";
}

const menus = {
  copy: () => isSheet() ? [["Copiar como tabela Markdown", () => native("copy", { text: markdown() })], ["Copiar como CSV", () => native("copy", { text: Sheet.csv().replace("\uFEFF", "") })]] : [
    ["Copiar como Markdown", () => native("copy", { text: markdown() })],
    ["Copiar como texto", () => native("copy", { text: editor.innerText })]
  ],
  mode: () => [["Edição", () => setReading(false)], ["Leitura", () => setReading(true)]],
  share: () => [
    ["Exportar como PDF…", actions.pdf],
    ["Exportar como Markdown (.md)…", actions.md],
    ...(isSheet() ? [["Exportar como CSV (Excel, Numbers)…", actions.csv]] : []),
    ["Mover para projeto…", () => setTimeout(chooseProject)],
    [isElectron ? "Mostrar na pasta" : "Mostrar no Finder", async () => { dirty = dirty || !doc.path; if (await flush()) native("reveal", { path: doc.path }); }]
  ]
};

document.addEventListener("mousedown", e => {
  if (!menu.contains(e.target)) hideMenu();
  if (e.target.closest("#bar button, #tools button, #tableTools button, #sheetTools button")) e.preventDefault();
});
document.addEventListener("click", e => {
  const b = e.target.closest("[data-cmd], [data-menu]");
  if (!b) return;
  if (b.dataset.cmd) return command(b.dataset.cmd);
  const r = b.getBoundingClientRect();
  showMenu(menus[b.dataset.menu](), r.left, r.bottom + 4);
});
$("#block").onchange = e => command(e.target.value);
// Fora do Mac, as fontes da lista não existem: oferece só as que o computador tem.
if (isElectron && window.acervo.platform !== "darwin") {
  const pen = document.createElement("canvas").getContext("2d");
  const width = family => { pen.font = `72px ${family}`; return pen.measureText("mmmmmwwwwlliiOQ0123").width; };
  const installed = name => ["monospace", "serif"].some(base => width(`"${name}", ${base}`) !== width(base));
  const found = ["Arial", "Calibri", "Cambria", "Cantarell", "Comic Sans MS", "Consolas", "DejaVu Sans", "DejaVu Serif", "Georgia", "Inter",
    "Liberation Sans", "Liberation Serif", "Noto Sans", "Noto Serif", "Roboto", "Segoe UI", "Times New Roman", "Ubuntu", "Verdana"].filter(installed);
  $("#font").replaceChildren(new Option("Fonte", ""), new Option("Sem serifa", "sans-serif"), new Option("Serifada", "serif"),
    new Option("Monoespaçada", "monospace"), ...found.map(name => new Option(name, name)));
}
$("#font").onchange = e => {
  if (!e.target.value) return;
  restore();
  exec("fontName", e.target.value);
  e.target.value = "";
  changed();
};

/* ---------- Menu "/" ---------- */

let slash = null; // { node, offset, index }
const BLOCK_MENU = [
  ["Texto", "p"], ["Título 1", "h1"], ["Título 2", "h2"], ["Título 3", "h3"], ["Lista", "ul"], ["Lista numerada", "ol"],
  ["Tarefas", "task"], ["Tabela", "table"], ["Imagem", "image"], ["Citação", "quote"], ["Código", "code"], ["Divisor", "hr"]
];
const plain = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function updateSlash() {
  const s = getSelection();
  if (slash?.wiki) return updateWikiMenu();
  if (!slash || s.anchorNode !== slash.node || s.anchorOffset <= slash.offset || slash.node.data[slash.offset] !== "/") return hideMenu();
  const query = plain(slash.node.data.slice(slash.offset + 1, s.anchorOffset));
  const found = BLOCK_MENU.filter(([label]) => plain(label).includes(query));
  if (!found.length) return hideMenu();
  const state = slash;
  const rect = s.getRangeAt(0).getBoundingClientRect();
  showMenu(found.map(([label, cmd]) => [label, () => {
    const r = document.createRange();
    r.setStart(state.node, state.offset);
    r.setEnd(state.node, state.offset + 1 + query.length);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    exec("delete");
    command(cmd);
  }]), rect.left, rect.bottom + 6);
  slash = state;
  slash.index = Math.min(slash.index, found.length - 1);
  menu.children[slash.index].classList.add("on");
}

function updateWikiMenu() {
  const s = getSelection(), state = slash;
  if (s.anchorNode !== state.node || s.anchorOffset < state.offset + 2 || state.node.data.slice(state.offset, state.offset + 2) !== "[[") return hideMenu();
  const query = state.node.data.slice(state.offset + 2, s.anchorOffset).replace(/\u00a0/g, " ");
  if (/[\[\]]/.test(query)) return hideMenu();
  const found = [...new Set(state.names)].filter(n => plain(n).includes(plain(query))).slice(0, 8);
  const pick = name => () => insertWiki(state.node, state.offset, state.offset + 2 + query.length, name);
  const items = found.map(name => [name, pick(name)]);
  if (query.trim() && !found.some(n => plain(n) === plain(query.trim()))) items.push([`Criar link “${query.trim()}”`, pick(query.trim())]);
  // Sem sugestões, o menu só se esconde: a busca continua enquanto se digita.
  if (!items.length) { menu.style.display = "none"; return; }
  const rect = s.getRangeAt(0).getBoundingClientRect();
  showMenu(items, rect.left, rect.bottom + 6);
  slash = state;
  slash.index = Math.min(slash.index, items.length - 1);
  menu.children[slash.index].classList.add("on");
}

/* ---------- Digitação ---------- */

const SHORTCUTS = { "#": "h1", "##": "h2", "###": "h3", "-": "ul", "*": "ul", "1.": "ol", "[]": "task", ">": "quote", "```": "code", "---": "hr" };

editor.addEventListener("input", e => {
  changed();
  normalize();
  const s = getSelection(), node = s.anchorNode;
  if (e.inputType === "insertText" && node?.nodeType === 3 && !closest("pre")) {
    const before = node.data.slice(0, s.anchorOffset);
    const block = closest("p,div");
    const typed = before.replace(/\u00a0/g, " ");
    const key = typed.slice(0, -1);
    const shortcut = typed === "---" ? "hr" : typed.endsWith(" ") && SHORTCUTS[key];
    if (shortcut && block?.parentNode === editor && block.textContent.replace(/\u00a0/g, " ").startsWith(typed)) {
      const r = document.createRange();
      r.setStart(block, 0);
      r.setEnd(node, s.anchorOffset);
      s.removeAllRanges();
      s.addRange(r);
      exec("delete");
      return command(shortcut);
    }
    const closed = typed.match(/\[\[([^\[\]]+)\]\]$/);
    if (closed) {
      hideMenu();
      const [target, ...alias] = closed[1].split("|");
      return insertWiki(node, s.anchorOffset - closed[0].length, s.anchorOffset, target.trim(), alias.join("|").trim() || target.trim());
    }
    if (typed.endsWith("[[")) {
      const state = { wiki: true, node, offset: s.anchorOffset - 2, index: 0, names: [] };
      slash = state;
      native("notes").then(notes => { if (slash !== state) return; state.names = notes.filter(n => !n.sheet && n.path !== doc?.path).map(n => n.name); updateSlash(); });
    }
    if (e.data === "/" && /(^|\s)\/$/.test(typed)) slash = { node, offset: s.anchorOffset - 1, index: 0 };
  }
  if (slash) updateSlash();
  ensureTail();
  buildOutline();
});

editor.addEventListener("keydown", e => {
  if (slash && menu.style.display === "block") {
    const n = menu.children.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      slash.index = (slash.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
      [...menu.children].forEach((b, i) => b.classList.toggle("on", i === slash.index));
      menu.children[slash.index].scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); menu.children[slash.index].onmousedown(e); return; }
    if (e.key === "Escape") { e.preventDefault(); hideMenu(); return; }
  }
  const cell = closest("td,th");
  if (e.key === "Tab") {
    e.preventDefault();
    if (cell) {
      const all = [...cell.closest("table").querySelectorAll("th,td")];
      const next = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)];
      if (next) caret(next, true); else if (!e.shiftKey) tableEdit("rowAdd");
    } else if (closest("li")) { exec(e.shiftKey ? "outdent" : "indent"); changed(); }
    else if (closest("pre")) exec("insertText", "    ");
  } else if (e.key === "Enter" && !e.isComposing) {
    const pre = closest("pre");
    if (cell) { e.preventDefault(); exec("insertLineBreak"); }
    else if (pre) {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) {
        const p = document.createElement("p");
        p.innerHTML = "<br>";
        pre.after(p);
        caret(p);
        changed();
      } else exec("insertLineBreak");
    } else if (!e.shiftKey) {
      // Um item de tarefa novo começa desmarcado.
      setTimeout(() => { const li = closest("li.task"); if (li && !li.textContent.trim()) li.dataset.done = "false"; });
    }
  }
});

editor.addEventListener("paste", e => {
  e.preventDefault();
  const data = e.clipboardData;
  const text = data.getData("text/plain"), html = data.getData("text/html");
  // Imagem copiada (captura de tela, navegador) ou arquivo de imagem copiado no Finder.
  const ownContent = /data-src=/.test(html);
  const files = [...data.files].filter(isImage);
  if (isElectron && !ownContent && files.length) addImages(note => storeDropped(files, note));
  else if (!ownContent && (!text.trim() || data.types.includes("Files"))) {
    addImages(note => native("pasteImages", { note })).then(added => { if (!added) pasteText(text, html); });
  } else pasteText(text, html);
});

function pasteText(text, html) {
  if (!text && !/data-src=/.test(html)) return;
  if (closest("pre")) return exec("insertText", text);
  // O HTML colado passa pelo Markdown, que descarta scripts e estilos estranhos.
  let md = text.replace(/\r\n?/g, "\n");
  if (html) md = htmlToMarkdown(new DOMParser().parseFromString(html.replace(/>\s*\n\s*</g, "><"), "text/html").body).trim() || md;
  let out = markdownToHTML(md);
  // Um único parágrafo entra no meio da linha atual.
  const one = out.match(/^<p>([\s\S]*)<\/p>$/);
  if (one && !one[1].includes("<p>")) out = one[1];
  else if (closest("td,th,li")) return exec("insertText", text);
  // Mantém os espaços das pontas de um trecho colado no meio da linha.
  if (one && !one[1].includes("<p>")) out = (/^\s/.test(text) ? "&nbsp;" : "") + out + (/\s$/.test(text) ? "&nbsp;" : "");
  exec("insertHTML", out);
  normalize();
  changed();
}

editor.addEventListener("click", e => {
  const li = e.target.closest("li.task");
  if (li && e.offsetX < 0 && e.target === li && !document.body.classList.contains("reading")) {
    li.dataset.done = li.dataset.done !== "true";
    changed();
  }
  const a = e.target.closest("a");
  if (a?.dataset.target) { e.preventDefault(); openWiki(a.dataset.target); return; }
  if (a) {
    e.preventDefault();
    if (e.metaKey || e.ctrlKey || document.body.classList.contains("reading")) location.href = a.getAttribute("href");
  }
});

function placeTableTools() {
  const table = closest("table"), bar = $("#tableTools");
  if (!table || document.body.classList.contains("reading")) return bar.style.display = "none";
  const r = table.getBoundingClientRect();
  bar.style.display = "flex";
  bar.style.left = r.left + "px";
  bar.style.top = (r.bottom + scrollY + 4) + "px";
}

document.addEventListener("selectionchange", () => {
  const s = getSelection();
  if (!doc || !s.rangeCount || !editor.contains(s.anchorNode)) return;
  lastRange = s.getRangeAt(0).cloneRange();
  editor.querySelector("p.cursor")?.classList.remove("cursor");
  const p = closest("p");
  if (p?.parentNode === editor) p.classList.add("cursor");
  const block = closest("h1,h2,h3,pre,blockquote");
  $("#block").value = !block ? "p" : block.tagName === "PRE" ? "code" : block.tagName === "BLOCKQUOTE" ? "quote" : block.tagName.toLowerCase();
  placeTableTools();
});

/* ---------- Índice lateral ---------- */

function buildOutline() {
  const nav = $("#outline");
  const heads = [...editor.querySelectorAll(":scope > h1, :scope > h2, :scope > h3")].filter(h => h.textContent.trim());
  nav.innerHTML = "";
  if (heads.length < 2) return;
  for (const h of heads) {
    const b = document.createElement("button");
    b.className = "l" + h.tagName[1];
    b.innerHTML = `<span>${esc(h.textContent)}</span>`;
    b.onclick = () => window.scrollTo({ top: h.offsetTop - 100, behavior: "smooth" });
    b.head = h;
    nav.append(b);
  }
  markOutline();
}
function markOutline() {
  const items = [...$("#outline").children];
  let current = items[0];
  for (const b of items) if (b.head.getBoundingClientRect().top < 160) current = b;
  items.forEach(b => b.classList.toggle("on", b === current));
}
addEventListener("scroll", () => { markOutline(); hideMenu(); }, { passive: true });
addEventListener("resize", placeTableTools);
