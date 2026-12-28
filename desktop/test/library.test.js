// Testes dos arquivos e da ponte MCP. Rodam só com o Node: node --test
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createLibrary, fileName } = require("../library");

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "acervo-"));
  let list = [];
  const lib = createLibrary({ dir: path.join(base, "notas"), supportDir: path.join(base, "apoio"), recents: { get: () => list, set: l => (list = l) } });
  return { base, lib };
}
const note = (title, text, project = "") => ({ path: null, title, text, ext: "md", project });

test("nomes de arquivo válidos no Windows", () => {
  assert.equal(fileName('a<b>:c"/\\|?*d.'), "a b  c      d");
  assert.equal(fileName("CON"), "CON_");
  assert.equal(fileName("..  "), "Sem título");
});

test("salva, renomeia, atualiza links, busca e move", () => {
  const { lib } = setup();
  const a = lib.save(note("Roteiros", "# Roteiros\n\nCâmera e luz\n", "Vídeo"));
  const b = lib.save(note("Ideias", "ver [[Roteiros]] e [[roteiros|este]]\n"));
  const renamed = lib.save({ path: a, title: "Roteiros 2027", text: "# Roteiros 2027\n\nCâmera e luz\n" });
  assert.ok(renamed.endsWith("Vídeo/Roteiros 2027.md"));
  assert.equal(fs.readFileSync(b, "utf8"), "ver [[Roteiros 2027]] e [[Roteiros 2027|este]]\n");
  assert.equal(lib.search("camera")[0].name, "Roteiros 2027");
  assert.ok(lib.move(renamed, "Cliente", "").endsWith("Cliente/Roteiros 2027.md"));
  assert.deepEqual(lib.projects(), ["Cliente", "Vídeo"]);
});

test("não sobrescreve e guarda a versão alterada por fora", () => {
  const { lib } = setup();
  const a = lib.save(note("Nota", "um\n")), b = lib.save(note("Nota", "dois\n"));
  assert.notEqual(a, b);
  fs.writeFileSync(a, "de fora\n");
  fs.utimesSync(a, new Date(), new Date(Date.now() + 5000));
  assert.equal(lib.changed(a), true);
  lib.save({ path: a, title: "Nota", text: "meu\n" });
  assert.equal(fs.readFileSync(a.replace("Nota.md", "Nota (outra versão).md"), "utf8"), "de fora\n");
});

test("imagens e CSV antigo", () => {
  const { lib, base } = setup();
  const a = lib.save(note("Foto", ""));
  const rel = lib.storeImage(Buffer.from("x"), "png", a);
  const out = path.join(base, "fora");
  fs.mkdirSync(out);
  lib.copyImages(`![](${rel})`, a, path.join(out, "Foto.md"));
  assert.ok(fs.existsSync(path.join(out, rel)));
  assert.throws(() => lib.storeImage(Buffer.from("x"), "exe", a));
  const csv = path.join(base, "velho.csv");
  fs.writeFileSync(csv, Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  assert.equal(lib.read(csv).text, "café");
});

test("ponte MCP cria, lê e recusa caminhos de fora", () => {
  const { lib, base } = setup();
  fs.writeFileSync(path.join(base, "segredo.md"), "nao");
  const requests = [["criar_nota", { titulo: "../fora", conteudo: "oi" }], ["listar_notas", {}], ["ler_nota", { nota: "../segredo.md" }]]
    .map(([name, args], id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })).join("\n");
  const out = execFileSync(process.execPath, [path.join(__dirname, "..", "mcp.js")], { input: requests + "\n", env: { ...process.env, ACERVO_LIBRARY: lib.root } })
    .toString().trim().split("\n").map(l => JSON.parse(l).result);
  assert.match(out[0].content[0].text, /^Nota criada: /);
  assert.deepEqual(fs.readdirSync(base).sort(), ["notas", "segredo.md"]);
  assert.equal(out[2].isError, true);
});
