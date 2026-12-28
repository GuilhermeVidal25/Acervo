// Arquivos do Acervo no Windows e no Linux. Faz o mesmo que Sources/main.swift faz no Mac.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
const caseless = process.platform === "win32" || process.platform === "darwin";

const posix = p => p.split(path.sep).join("/");
const full = p => posix(path.resolve(p));
const extOf = p => path.extname(p).slice(1).toLowerCase();
const stem = p => path.basename(p, path.extname(p));
const same = (a, b) => (caseless ? a.toLowerCase() === b.toLowerCase() : a === b);
const fold = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };
const readText = p => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } };

// Nome de arquivo que vale no Windows e no Linux.
function fileName(title) {
  let name = String(title).replace(/[<>:"/\\|?*\u0000-\u001f\u2028\u2029]/g, " ").trim().replace(/^\.+/, "").slice(0, 80).replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) name += "_";
  return name || "Sem título";
}

function createLibrary({ dir, supportDir, recents = { get: () => [], set: () => {} } }) {
  const root = full(dir);
  const seen = new Map();      // data de cada arquivo como o app o viu pela última vez
  const backedUp = new Set();

  const addRecent = (p, old) => recents.set([p, ...recents.get().filter(x => x !== p && x !== old)].slice(0, 30));
  const listDir = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => !e.name.startsWith(".")); } catch { return []; } };
  const projects = () => listDir(root).filter(e => e.isDirectory() && e.name !== "imagens").map(e => e.name)
    .sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
  const folder = project => (project ? root + "/" + fileName(project) : root);
  const filesIn = project => listDir(project ? root + "/" + project : root)
    .filter(e => e.isFile() && ["md", "csv"].includes(extOf(e.name))).map(e => (project ? root + "/" + project : root) + "/" + e.name);
  const projectOf = p => {
    const d = path.posix.dirname(p);
    return path.posix.dirname(d) === root && path.posix.basename(d) !== "imagens" ? path.posix.basename(d) : "";
  };
  const inLibrary = p => path.posix.dirname(p) === root || projectOf(p) !== "";

  function entry(p) {
    const date = mtime(p);
    if (date === null) return null;
    const name = projectOf(p);
    let where = name || (inLibrary(p) ? "" : path.posix.dirname(p));
    const home = posix(os.homedir());
    if (where.startsWith(home + "/")) where = "~" + where.slice(home.length);
    return { path: p, name: stem(p), date, sheet: extOf(p) === "csv", folder: where };
  }

  // Todos os arquivos conhecidos, ou só os de um projeto, do mais recente ao mais antigo.
  function entries(project) {
    const all = project != null ? filesIn(project) : [...recents.get(), ...["", ...projects()].flatMap(filesIn)];
    return [...new Set(all.map(full))].map(entry).filter(Boolean).sort((a, b) => b.date - a.date);
  }

  const recentList = project => entries(project).slice(0, project == null ? 20 : 200);

  function search(query) {
    const wanted = fold(query), found = [];
    for (const item of entries()) {
      const text = readText(item.path).normalize("NFC");
      // Posições no texto sem acentos correspondem ao texto NFC.
      const at = fold(text).indexOf(wanted);
      if (at >= 0) item.snippet = text.slice(Math.max(0, at - 30), at + wanted.length + 70).replace(/\n/g, " ");
      else if (!fold(item.name).includes(wanted)) continue;
      found.push(item);
      if (found.length === 40) break;
    }
    return found;
  }

  const allNotes = () => entries().map(e => ({ path: e.path, name: e.name, project: projectOf(e.path), sheet: e.sheet, text: readText(e.path) }));

  function freePath(name, ext, d, current) {
    let p = `${d}/${name}.${ext}`;
    for (let n = 2; fs.existsSync(p) && !(current && same(p, current)); n++) p = `${d}/${name} ${n}.${ext}`;
    return p;
  }

  // Quando uma nota muda de nome, os [[links]] para ela acompanham.
  function relink(oldName, newName) {
    const files = ["", ...projects()].flatMap(filesIn);
    if (files.some(f => stem(f).toLowerCase() === oldName.toLowerCase())) return;
    const pattern = new RegExp(`\\[\\[\\s*${escapeRegExp(oldName)}\\s*(?=\\]\\]|\\||\\\\\\||#)`, "gi");
    for (const file of files.filter(f => extOf(f) === "md")) {
      const text = readText(file), updated = text.replace(pattern, () => "[[" + newName);
      if (updated === text) continue;
      fs.writeFileSync(file, updated);
      if (seen.has(file)) seen.set(file, mtime(file));
    }
  }

  function save({ path: from, title, text, ext, project }) {
    let p;
    if (from) {
      p = full(from);
      // Se outro programa (ou o Claude) mudou o arquivo, guarda aquela versão antes de gravar por cima.
      const known = seen.get(p), now = mtime(p);
      if (known != null && now != null && known !== now) {
        fs.copyFileSync(p, freePath(stem(p) + " (outra versão)", extOf(p), path.posix.dirname(p)));
      }
      if (inLibrary(p)) {
        const base = stem(p), wanted = fileName(title);
        const sameName = base === wanted || new RegExp(`^${escapeRegExp(wanted)} \\d+$`).test(base);
        if (!sameName && fs.existsSync(p)) {
          const target = freePath(wanted, extOf(p), path.posix.dirname(p), p);
          fs.renameSync(p, target);
          addRecent(target, p);
          relink(base, stem(target));
          p = target;
        }
      } else if (!backedUp.has(p) && fs.existsSync(p)) {
        const backups = path.join(supportDir, "Backups");
        fs.mkdirSync(backups, { recursive: true });
        fs.copyFileSync(p, path.join(backups, `${Math.floor(Date.now() / 1000)}-${path.basename(p)}`));
        backedUp.add(p);
      }
    } else {
      const d = folder(project);
      fs.mkdirSync(d, { recursive: true });
      p = freePath(fileName(title), ext === "csv" ? "csv" : "md", d);
    }
    fs.writeFileSync(p, text);
    seen.set(p, mtime(p));
    addRecent(p);
    return p;
  }

  function read(from) {
    const p = full(from), ext = extOf(p), sheet = ext === "csv";
    const data = fs.readFileSync(p);
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data); }
    catch (e) {
      // CSVs antigos do Excel costumam vir em Windows-1252.
      if (!sheet) throw new Error("O arquivo não está em UTF-8.");
      text = new TextDecoder("windows-1252").decode(data);
    }
    // Um .txt é importado como nota nova, para o original não receber marcação Markdown.
    if (ext === "txt") return { path: null, text, plain: true, name: stem(p) };
    addRecent(p);
    seen.set(p, mtime(p));
    return { path: p, text, sheet, name: stem(p) };
  }

  const changed = p => seen.has(p) && mtime(p) !== null && seen.get(p) !== mtime(p);

  function newProject(title) {
    const name = fileName(title);
    if (name === "imagens") throw new Error("Esse nome é reservado.");
    fs.mkdirSync(root + "/" + name, { recursive: true });
    return name;
  }

  // Grava uma imagem na pasta "imagens" ao lado da nota e devolve o caminho relativo.
  function storeImage(data, ext, note) {
    ext = String(ext).toLowerCase();
    if (!IMAGES.includes(ext)) throw new Error("Formato de imagem não suportado. Use PNG, JPG, GIF, WebP ou SVG.");
    const d = path.posix.dirname(full(note)) + "/imagens";
    fs.mkdirSync(d, { recursive: true });
    const name = `img-${Math.floor(Date.now() / 1000)}-${Math.random().toString(16).slice(2, 8)}.${ext}`;
    fs.writeFileSync(`${d}/${name}`, data);
    return "imagens/" + name;
  }
  const storeFiles = (files, note) => files.filter(f => IMAGES.includes(extOf(f))).map(f => storeImage(fs.readFileSync(f), extOf(f), note));

  // Copia junto com o .md exportado as imagens que ele usa.
  function copyImages(text, note, target) {
    const source = path.dirname(path.resolve(note)), dest = path.dirname(path.resolve(target));
    if (source === dest) return;
    for (const match of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
      let rel = match[1];
      try { rel = decodeURIComponent(rel); } catch {}
      // Só caminhos relativos, dentro da pasta da nota.
      if (rel.includes(":") || rel.startsWith("/") || rel.split(/[/\\]/).includes("..") || !IMAGES.includes(extOf(rel))) continue;
      const from = path.join(source, rel), to = path.join(dest, rel);
      if (!fs.existsSync(from) || fs.existsSync(to)) continue;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }

  // Move uma nota da biblioteca para outro projeto, levando cópia das imagens que ela usa.
  function move(from, project, text) {
    const p = full(from);
    if (!inLibrary(p)) throw new Error("Arquivo fora da pasta de notas.");
    const d = folder(project);
    if (d === path.posix.dirname(p)) return p;
    fs.mkdirSync(d, { recursive: true });
    const target = freePath(stem(p), extOf(p), d);
    copyImages(text, p, target);
    fs.renameSync(p, target);
    addRecent(target, p);
    seen.set(target, mtime(target));
    return target;
  }

  return { root, projects, newProject, recentList, search, allNotes, save, read, changed, move, storeImage, storeFiles, copyImages };
}

module.exports = { createLibrary, fileName, IMAGES, full };
