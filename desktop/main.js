// Acervo para Windows e Linux: janela, menus, diálogos e exportação. O editor está em ../Resources.
"use strict";
const { app, BrowserWindow, Menu, dialog, shell, clipboard, ipcMain, protocol, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createLibrary, fileName, IMAGES, full } = require("./library");

const testing = !app.isPackaged && process.env.ACERVO_TEST;
if (testing) app.setPath("userData", path.join(process.env.ACERVO_OUT, "perfil"));

const resources = app.isPackaged ? path.join(process.resourcesPath, "Resources") : path.join(__dirname, "..", "Resources");
const index = path.join(resources, "index.html");
const userFile = name => path.join(app.getPath("userData"), name);
const readJSON = (name, fallback) => { try { return JSON.parse(fs.readFileSync(userFile(name), "utf8")); } catch { return fallback; } };
const writeJSON = (name, value) => { try { fs.writeFileSync(userFile(name), JSON.stringify(value)); } catch {} };

protocol.registerSchemesAsPrivileged([{ scheme: "acervo-img", privileges: { standard: true, secure: true } }]);

let win = null, library = null, ready = false, pending = null;

const run = code => win.webContents.executeJavaScript(code, true);
const openInEditor = file => (ready ? run(`openPath(${JSON.stringify(full(file))})`) : (pending = file));
const fileArgument = argv => argv.slice(1).find(a => /\.(md|markdown|txt|csv)$/i.test(a) && fs.existsSync(a));

// Entrega ao editor as imagens guardadas no disco. Só arquivos de imagem são servidos.
function serveImage(request) {
  let file = decodeURIComponent(new URL(request.url).pathname);
  if (process.platform === "win32") file = file.replace(/^\/([a-z]:)/i, "$1");
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!IMAGES.includes(ext)) return new Response(null, { status: 404 });
  const type = ext === "svg" ? "image/svg+xml" : "image/" + (ext === "jpg" ? "jpeg" : ext);
  try { return new Response(fs.readFileSync(file), { headers: { "content-type": type } }); }
  catch { return new Response(null, { status: 404 }); }
}

async function writePDF(target) {
  const margin = 0.78;  // polegadas
  const data = await win.webContents.printToPDF({ pageSize: "A4", printBackground: true, margins: { top: margin, bottom: margin, left: margin, right: margin } });
  fs.writeFileSync(target, data);
}

async function saveAs(name, ext) {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("documents"), fileName(name) + "." + ext), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  return r.canceled ? null : r.filePath;
}

const operations = {
  recents: m => library.recentList(m.project),
  projects: () => library.projects(),
  newProject: m => library.newProject(m.name),
  search: m => library.search(String(m.query)),
  notes: () => library.allNotes(),
  move: m => library.move(m.path, m.project, m.text || ""),
  changed: m => library.changed(m.path),
  read: m => library.read(m.path),
  save: m => library.save(m),
  async open() {
    const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: [{ name: "Notas e planilhas", extensions: ["md", "markdown", "txt", "csv"] }] });
    return r.canceled ? null : library.read(r.filePaths[0]);
  },
  async exportMD(m) {
    const target = await saveAs(m.title, m.ext === "csv" ? "csv" : "md");
    if (!target) return null;
    fs.writeFileSync(target, m.text);
    if (m.path) library.copyImages(m.text, m.path, target);
    return target;
  },
  async exportPDF(m) {
    const target = await saveAs(m.title, "pdf");
    if (target) await writePDF(target);
    return target;
  },
  image: m => [library.storeImage(Buffer.from(m.data, "base64"), m.ext, m.note)],
  async pickImages(m) {
    const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], filters: [{ name: "Imagens", extensions: IMAGES }] });
    return r.canceled ? [] : library.storeFiles(r.filePaths, m.note);
  },
  pasteImages(m) {
    const image = clipboard.readImage();
    return image.isEmpty() ? [] : [library.storeImage(image.toPNG(), "png", m.note)];
  },
  copy(m) { clipboard.writeText(m.text); return true; },
  reveal(m) { shell.showItemInFolder(path.resolve(m.path)); return true; },
  title(m) { win.setTitle(m.title || "Acervo"); return true; },
  dictate() { throw new Error("O ditado existe só na versão para Mac."); },
  dictateStop: () => true
};

// Só nos testes: digita como o teclado, um caractere por vez.
if (testing) operations.testType = async m => {
  win.webContents.focus();
  for (const keyCode of m.text) {
    win.webContents.sendInputEvent({ type: "char", keyCode });
    await new Promise(f => setTimeout(f, 30));
  }
  return true;
};

// Copia o comando que conecta o Claude Code a esta pasta de notas.
function connectClaude() {
  const script = userFile("acervo-mcp.js");
  fs.copyFileSync(app.isPackaged ? path.join(process.resourcesPath, "mcp.js") : path.join(__dirname, "mcp.js"), script);
  const exe = process.env.APPIMAGE || process.execPath;
  const command = `claude mcp add --scope user acervo -e ELECTRON_RUN_AS_NODE=1 -e "ACERVO_LIBRARY=${library.root}" -- "${exe}" "${script}"`;
  clipboard.writeText(command);
  dialog.showMessageBox(win, { message: "Comando copiado", detail: "Cole no terminal e aperte Enter. O Claude Code precisa estar instalado.\n\nO que o Claude ler das suas notas é enviado à Anthropic.\n\n" + command });
}

function buildMenu() {
  const cmd = (label, name, accelerator, extra = {}) => ({ label, accelerator, click: () => run(`command(${JSON.stringify(name)})`), ...extra });
  // Negrito, itálico e sublinhado o próprio editor já trata pelo teclado.
  const native = { registerAccelerator: false };
  const line = { type: "separator" };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
    { label: "Arquivo", submenu: [
      cmd("Nova nota", "new", "CmdOrCtrl+N"), cmd("Nova planilha", "newSheet", "CmdOrCtrl+Shift+N"), cmd("Abrir…", "open", "CmdOrCtrl+O"),
      cmd("Início", "home", "CmdOrCtrl+Shift+H"), cmd("Buscar nas notas", "search", "CmdOrCtrl+Shift+F"),
      cmd("Grafo das notas", "graph", "CmdOrCtrl+Shift+G"), cmd("Grafo local", "localGraph", "CmdOrCtrl+Shift+L"), line,
      cmd("Salvar", "save", "CmdOrCtrl+S"), cmd("Exportar como PDF…", "pdf", "CmdOrCtrl+Shift+E"), cmd("Exportar como Markdown…", "md", "CmdOrCtrl+Shift+M"), line,
      { label: "Sair", accelerator: "CmdOrCtrl+Q", click: () => win.close() }
    ] },
    { label: "Editar", submenu: [
      { role: "undo", label: "Desfazer" }, { role: "redo", label: "Refazer" }, line,
      { role: "cut", label: "Recortar" }, { role: "copy", label: "Copiar" }, { role: "paste", label: "Colar" }, { role: "selectAll", label: "Selecionar tudo" }
    ] },
    { label: "Inserir", submenu: [cmd("Imagem…", "image", "CmdOrCtrl+Shift+I")] },
    { label: "Formatar", submenu: [
      cmd("Negrito", "bold", "CmdOrCtrl+B", native), cmd("Itálico", "italic", "CmdOrCtrl+I", native), cmd("Sublinhado", "underline", "CmdOrCtrl+U", native),
      cmd("Tachado", "strikeThrough", "CmdOrCtrl+Shift+X"), cmd("Link…", "link", "CmdOrCtrl+K"), line,
      cmd("Texto", "p", "CmdOrCtrl+Alt+0"), cmd("Título 1", "h1", "CmdOrCtrl+Alt+1"), cmd("Título 2", "h2", "CmdOrCtrl+Alt+2"), cmd("Título 3", "h3", "CmdOrCtrl+Alt+3")
    ] },
    { label: "Ajuda", submenu: [{ label: "Conectar ao Claude…", click: connectClaude }] }
  ]));
}

function createWindow() {
  const bounds = readJSON("janela.json", { width: 1100, height: 780 });
  win = new BrowserWindow({
    ...bounds, minWidth: 640, minHeight: 480, title: "Acervo", backgroundColor: "#ffffff", show: !testing,
    icon: path.join(__dirname, "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, spellcheck: true }
  });
  const web = win.webContents;
  win.on("page-title-updated", e => e.preventDefault());
  // O app nunca navega para fora do editor; links abrem no navegador.
  const external = url => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); };
  web.on("will-navigate", (e, url) => { e.preventDefault(); external(url); });
  web.setWindowOpenHandler(({ url }) => { external(url); return { action: "deny" }; });
  web.on("did-finish-load", () => {
    ready = true;
    if (pending) { openInEditor(pending); pending = null; }
    if (testing) runTest();
  });
  win.on("focus", () => ready && run("refresh()").catch(() => {}));

  // Salva o que estiver pendente antes de fechar.
  let closing = false;
  win.on("close", async e => {
    if (closing) return;
    e.preventDefault();
    const saved = !ready || (await run("flush()").catch(() => false));
    const discard = saved || dialog.showMessageBoxSync(win, { type: "warning", message: "Não foi possível salvar a nota.", detail: "Se sair agora, as últimas alterações serão perdidas.", buttons: ["Cancelar", "Sair sem salvar"], cancelId: 0, defaultId: 0 }) === 1;
    if (!discard) return;
    closing = true;
    writeJSON("janela.json", win.getNormalBounds());
    win.close();
  });
  win.loadFile(index);
}

// Só existe fora do app instalado: roda um roteiro de teste, gera imagem e PDF e sai.
async function runTest() {
  let code = 0;
  try {
    const result = await run(`(async () => { ${fs.readFileSync(process.env.ACERVO_TEST, "utf8")} })()`);
    console.log("RESULTADO:", result);
    await new Promise(f => setTimeout(f, 800));
    fs.writeFileSync(path.join(process.env.ACERVO_OUT, "tela.png"), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG());
    await writePDF(path.join(process.env.ACERVO_OUT, "teste.pdf"));
    console.log("PDF: true");
  } catch (e) {
    console.error("FALHOU:", e.message);
    code = 1;
  }
  app.exit(code);
}

if (!testing && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const file = fileArgument(argv);
    if (file) openInEditor(file);
  });
  app.on("open-file", (e, file) => { e.preventDefault(); openInEditor(file); });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    const dir = (!app.isPackaged && process.env.ACERVO_LIBRARY) || path.join(app.getPath("documents"), "Acervo");
    let recents = testing ? [] : readJSON("recentes.json", []);
    library = createLibrary({ dir, supportDir: app.getPath("userData"), recents: { get: () => recents, set: list => { recents = list; if (!testing) writeJSON("recentes.json", list); } } });
    pending = fileArgument(process.argv) || pending;
    protocol.handle("acervo-img", serveImage);
    session.defaultSession.setPermissionRequestHandler((_, __, done) => done(false));
    ipcMain.handle("app", async (event, message) => {
      // Só o editor pode pedir arquivos.
      if (event.senderFrame?.url.split("#")[0] !== pathToFileURL(index).href) return { error: "pedido recusado" };
      try {
        const operation = Object.hasOwn(operations, message?.op) && operations[message.op];
        if (!operation) return { error: "operação desconhecida" };
        return { value: await operation(message) };
      } catch (e) {
        return { error: e.message };
      }
    });
    buildMenu();
    createWindow();
  });
}
