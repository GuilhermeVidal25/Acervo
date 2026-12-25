// Planilha: grade, fórmulas e leitura/gravação em CSV.
const Sheet = (() => {
  const view = document.querySelector("#sheet"), table = view.querySelector("table"), wrap = view.querySelector(".grid");
  const titleInput = view.querySelector("#sheetTitle"), bar = view.querySelector("#formula"), label = view.querySelector("#cellName");
  const input = document.createElement("input");
  input.id = "cellInput";
  input.spellcheck = false;
  input.autocomplete = "off";

  let rows = [], cols = 10, format = { sep: ";", bom: true, eol: "\r\n" };
  let at = { r: 0, c: 0 }, anchor = { r: 0, c: 0 };
  let editing = false, readOnly = false, undoStack = [], redoStack = [], onChange = () => {};

  const colName = c => (c >= 26 ? colName(Math.floor(c / 26) - 1) : "") + String.fromCharCode(65 + c % 26);
  const colIndex = s => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const raw = (r, c) => rows[r]?.[c] ?? "";

  /* ---------- CSV ---------- */

  function detectSeparator(text) {
    let quoted = false;
    const count = { ";": 0, ",": 0, "\t": 0 };
    for (const ch of text) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === "\n") break;
      else if (!quoted && ch in count) count[ch]++;
    }
    const best = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    return count[best] ? best : ";";
  }

  function parseCSV(text, sep) {
    const out = [[]];
    let field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch !== '"') field += ch;
        else if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else if (ch === '"' && !field) quoted = true;
      else if (ch === sep) { out.at(-1).push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        out.at(-1).push(field);
        field = "";
        out.push([]);
      } else field += ch;
    }
    out.at(-1).push(field);
    if (out.at(-1).length === 1 && !out.at(-1)[0]) out.pop();
    return out;
  }

  function used() {
    let h = 0, w = 0;
    rows.forEach((row, r) => row.forEach((v, c) => { if (v) { h = Math.max(h, r + 1); w = Math.max(w, c + 1); } }));
    return { h, w };
  }
  const quote = (v, sep) => v.includes(sep) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const delimited = (grid, sep, eol) => grid.map(row => row.map(v => quote(v, sep)).join(sep)).join(eol);
  const slice = (r1, c1, r2, c2, get) => Array.from({ length: r2 - r1 + 1 }, (_, i) => Array.from({ length: c2 - c1 + 1 }, (_, j) => get(r1 + i, c1 + j)));

  function csv() {
    commit();
    const { h, w } = used();
    const body = h ? delimited(slice(0, 0, h - 1, w - 1, raw), format.sep, format.eol) + format.eol : "";
    return (format.bom ? "\uFEFF" : "") + body;
  }

  function markdownTable() {
    commit();
    const { h, w } = used();
    if (!h) return "";
    const lines = slice(0, 0, h - 1, w - 1, (r, c) => display(r, c).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>")).map(r => "| " + r.join(" | ") + " |");
    lines.splice(1, 0, "| " + Array(w).fill("---").join(" | ") + " |");
    return `# ${titleInput.value.trim() || "Planilha"}\n\n${lines.join("\n")}\n`;
  }

  /* ---------- Fórmulas ---------- */

  function toNumber(s) {
    let t = s.trim().replace(/^R\$\s*/, ""), scale = 1;
    if (t.endsWith("%")) { t = t.slice(0, -1).trim(); scale = 0.01; }
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else if (/^-?\d+(,\d+)?$/.test(t)) t = t.replace(",", ".");
    else if (!/^-?\d+\.\d+$/.test(t)) return null;
    return Number(t) * scale;
  }

  const FUNCTIONS = {
    SOMA: n => n.reduce((a, b) => a + b, 0),
    MEDIA: n => { if (!n.length) throw "#DIV/0!"; return FUNCTIONS.SOMA(n) / n.length; },
    MIN: n => n.length ? Math.min(...n) : 0,
    MAX: n => n.length ? Math.max(...n) : 0,
    CONTAR: n => n.length
  };
  Object.assign(FUNCTIONS, { SUM: FUNCTIONS.SOMA, AVERAGE: FUNCTIONS.MEDIA, COUNT: FUNCTIONS.CONTAR, "CONT.NUM": FUNCTIONS.CONTAR });

  function valueOf(r, c, seen) {
    const text = raw(r, c);
    if (!text.startsWith("=") || text.length < 2) return toNumber(text) ?? text;
    const key = r + ":" + c;
    if (seen.has(key)) throw "#CICLO!";
    seen.add(key);
    try { return evaluate(text.slice(1), seen); }
    finally { seen.delete(key); }
  }

  function evaluate(source, seen) {
    const text = source.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const tokens = text.match(/\$?[A-Z]+\$?\d+|[A-Z]+(\.[A-Z]+)?|\d+([.,]\d+)?|\S/g) || [];
    let i = 0;
    const REF = /^\$?([A-Z]+)\$?(\d+)$/;
    const eat = t => tokens[i] === t && ++i;
    const need = t => { if (!eat(t)) throw "#ERRO!"; };
    const number = v => { if (typeof v === "number") return v; if (v === "") return 0; throw "#VALOR!"; };
    const ref = t => { const m = t.match(REF); return { r: +m[2] - 1, c: colIndex(m[1]) }; };
    const sum = () => { let v = term(); for (;;) { if (eat("+")) v = number(v) + number(term()); else if (eat("-")) v = number(v) - number(term()); else return v; } };
    const term = () => {
      let v = power();
      for (;;) {
        if (eat("*")) v = number(v) * number(power());
        else if (eat("/")) { const d = number(power()); if (!d) throw "#DIV/0!"; v = number(v) / d; }
        else return v;
      }
    };
    const power = () => { const v = unary(); return eat("^") ? number(v) ** number(power()) : v; };
    const unary = () => eat("-") ? -number(unary()) : eat("+") ? number(unary()) : postfix();
    const postfix = () => { let v = atom(); while (eat("%")) v = number(v) / 100; return v; };
    const atom = () => {
      const t = tokens[i++];
      if (t === "(") { const v = sum(); need(")"); return v; }
      if (/^\d/.test(t || "")) return Number(t.replace(",", "."));
      if (REF.test(t || "")) { const p = ref(t); return valueOf(p.r, p.c, seen); }
      const fn = FUNCTIONS[t];
      if (!fn) throw "#NOME?";
      need("(");
      const list = [];
      do {
        if (REF.test(tokens[i] || "") && tokens[i + 1] === ":" && REF.test(tokens[i + 2] || "")) {
          const a = ref(tokens[i]), b = ref(tokens[i + 2]);
          i += 3;
          // Só percorre as células que existem, mesmo que o intervalo seja enorme.
          for (let r = Math.min(a.r, b.r); r <= Math.min(Math.max(a.r, b.r), rows.length - 1); r++)
            for (let c = Math.min(a.c, b.c); c <= Math.min(Math.max(a.c, b.c), cols - 1); c++) {
              const v = valueOf(r, c, seen);
              if (typeof v === "number") list.push(v);
            }
        } else {
          const v = sum();
          if (typeof v === "number") list.push(v);
        }
      } while (eat(";"));
      need(")");
      return fn(list);
    };
    const result = sum();
    if (i < tokens.length) throw "#ERRO!";
    return result;
  }

  function display(r, c) {
    const text = raw(r, c);
    if (!text.startsWith("=") || text.length < 2) return text;
    try {
      const v = valueOf(r, c, new Set());
      if (typeof v !== "number") return v;
      return Number.isFinite(v) ? v.toLocaleString("pt-BR", { maximumFractionDigits: 10 }) : "#NUM!";
    } catch (e) {
      return typeof e === "string" ? e : "#ERRO!";
    }
  }

  // Ao inserir ou excluir linhas e colunas, as fórmulas continuam apontando para os mesmos dados.
  function shiftRefs(axis, index, delta) {
    rows = rows.map(row => row.map(v => !v?.startsWith("=") ? v : v.replace(/(\$?)\b([A-Za-z]+)(\$?)(\d+)\b/g, (all, d1, letters, d2, n) => {
      let c = colIndex(letters), r = +n - 1;
      const pos = axis === "r" ? r : c;
      if (delta < 0 && pos === index) return "#REF!";
      if (pos < index) return all;
      if (axis === "r") r += delta; else c += delta;
      return d1 + colName(c) + d2 + (r + 1);
    })));
  }

  /* ---------- Desenho ---------- */

  function render() {
    const head = "<tr><th></th>" + Array.from({ length: cols }, (_, c) => `<th>${colName(c)}</th>`).join("") + "</tr>";
    table.innerHTML = `<thead>${head}</thead><tbody>` + rows.map((_, r) =>
      `<tr><th>${r + 1}</th>` + "<td></td>".repeat(cols) + "</tr>").join("") + "</tbody>";
    refresh();
  }
  const cell = (r, c) => table.tBodies[0].rows[r].cells[c + 1];

  function refresh() {
    const { h, w } = used();
    table.tHead.rows[0].cells[0].className = "";
    [...table.tBodies[0].rows].forEach((tr, r) => {
      tr.classList.toggle("blank", r >= h);
      for (let c = 0; c < cols; c++) {
        const td = tr.cells[c + 1], shown = display(r, c);
        td.textContent = shown;
        td.className = (toNumber(shown) !== null ? "num" : "") + (shown.startsWith("#") && raw(r, c).startsWith("=") ? " err" : "") + (c >= w ? " blank" : "");
      }
    });
    [...table.tHead.rows[0].cells].forEach((th, i) => th.classList.toggle("blank", i > w));
    paint();
  }

  const range = () => ({ r1: Math.min(at.r, anchor.r), r2: Math.max(at.r, anchor.r), c1: Math.min(at.c, anchor.c), c2: Math.max(at.c, anchor.c) });

  function paint() {
    table.querySelectorAll(".sel, .active").forEach(e => e.classList.remove("sel", "active"));
    const { r1, r2, c1, c2 } = range();
    if (r1 !== r2 || c1 !== c2) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cell(r, c).classList.add("sel");
    const td = cell(at.r, at.c);
    td.classList.add("active");
    table.tHead.rows[0].cells[at.c + 1].classList.add("sel");
    table.tBodies[0].rows[at.r].cells[0].classList.add("sel");
    label.textContent = colName(at.c) + (at.r + 1);
    if (document.activeElement !== bar) bar.value = editing ? input.value : raw(at.r, at.c);
    input.style.left = td.offsetLeft + "px";
    input.style.top = td.offsetTop + "px";
    input.style.width = Math.max(td.offsetWidth, editing ? 180 : 0) + "px";
    input.style.height = td.offsetHeight + "px";
  }

  // Fora da edição o campo fica invisível, com um espaço selecionado para receber digitação, copiar e colar.
  function ready() {
    editing = false;
    input.classList.remove("on");
    input.value = " ";
    input.focus({ preventScroll: true });
    input.select();
    paint();
  }

  function select(r, c, extend = false) {
    at = { r: Math.max(0, Math.min(r, rows.length - 1)), c: Math.max(0, Math.min(c, cols - 1)) };
    if (!extend) anchor = { ...at };
    ready();
    cell(at.r, at.c).scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /* ---------- Edição ---------- */

  const snapshot = () => JSON.stringify({ rows, cols });
  function change(fn) {
    if (readOnly) return;
    const before = snapshot();
    fn();
    if (snapshot() === before) return refresh();
    undoStack.push(before);
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
    refresh();
    onChange();
  }
  function history(from, to) {
    if (!from.length || readOnly) return;
    to.push(snapshot());
    ({ rows, cols } = JSON.parse(from.pop()));
    render();
    select(at.r, at.c);
    onChange();
  }

  function grow(h, w) {
    const bigger = h > rows.length || w > cols;
    cols = Math.max(cols, w);
    while (rows.length < h) rows.push([]);
    if (bigger) render();
  }

  function set(r, c, value) {
    while (rows[r].length < c) rows[r].push("");
    rows[r][c] = value;
  }

  function startEdit(value) {
    if (readOnly) return;
    editing = true;
    if (value !== undefined) input.value = value;
    input.classList.add("on");
    paint();
  }
  function commit() {
    if (!editing) return;
    editing = false;
    input.classList.remove("on");
    const value = input.value;
    change(() => set(at.r, at.c, value));
    input.value = " ";
  }

  function clearRange() {
    const { r1, r2, c1, c2 } = range();
    change(() => { for (let r = r1; r <= r2; r++) for (let c = c1; c <= Math.min(c2, rows[r].length - 1); c++) rows[r][c] = ""; });
  }

  const operations = {
    rowAdd: () => change(() => { shiftRefs("r", at.r + 1, 1); rows.splice(at.r + 1, 0, []); render(); }),
    colAdd: () => change(() => { shiftRefs("c", at.c + 1, 1); rows.forEach(row => { if (row.length > at.c + 1) row.splice(at.c + 1, 0, ""); }); cols++; render(); }),
    rowDel: () => { if (rows.length > 1) change(() => { rows.splice(at.r, 1); shiftRefs("r", at.r, -1); render(); }); },
    colDel: () => { if (cols > 1) change(() => { rows.forEach(row => row.splice(at.c, 1)); shiftRefs("c", at.c, -1); cols--; render(); }); },
    // Soma o intervalo selecionado ou, com uma célula só, os números logo acima.
    sum: () => {
      const { r1, r2, c1, c2 } = range();
      if (r1 !== r2 || c1 !== c2) {
        grow(r2 + 2, cols);
        change(() => { for (let c = c1; c <= c2; c++) set(r2 + 1, c, `=SOMA(${colName(c)}${r1 + 1}:${colName(c)}${r2 + 1})`); });
        return select(r2 + 1, c1);
      }
      let top = at.r;
      while (top > 0 && toNumber(display(top - 1, at.c)) !== null) top--;
      if (top === at.r) return;
      change(() => set(at.r, at.c, `=SOMA(${colName(at.c)}${top + 1}:${colName(at.c)}${at.r})`));
    },
    undo: () => history(undoStack, redoStack),
    redo: () => history(redoStack, undoStack)
  };
  function run(name) {
    if (!operations[name]) return;
    commit();
    operations[name]();
    select(at.r, at.c, name === "sum");
    anchor = { ...at };
    paint();
  }

  input.addEventListener("input", () => {
    if (readOnly) return;
    if (!editing) startEdit();
    else paint();
  });
  input.addEventListener("compositionstart", () => { if (!editing && !readOnly) startEdit(); });

  input.addEventListener("keydown", e => {
    if (e.isComposing) return;
    const meta = e.metaKey || e.ctrlKey;
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      commit();
      const back = e.shiftKey ? -1 : 1;
      if (e.key === "Enter") { if (back > 0) grow(at.r + 2, cols); select(at.r + back, at.c); }
      else select(at.r, at.c + back);
    } else if (e.key === "Escape") { e.preventDefault(); ready(); }
    else if (e.key === "F2") { e.preventDefault(); startEdit(raw(at.r, at.c)); }
    else if (editing) return;
    else if (meta && e.key.toLowerCase() === "z") { e.preventDefault(); run(e.shiftKey ? "redo" : "undo"); }
    else if (meta && e.key.toLowerCase() === "a") {
      e.preventDefault();
      const { h, w } = used();
      anchor = { r: 0, c: 0 };
      at = { r: Math.max(0, h - 1), c: Math.max(0, w - 1) };
      paint();
    } else if (move) { e.preventDefault(); select(at.r + move[0], at.c + move[1], e.shiftKey); }
    else if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); clearRange(); ready(); }
  });

  function copy(e) {
    if (editing) return false;
    const { r1, r2, c1, c2 } = range();
    e.preventDefault();
    e.clipboardData.setData("text/plain", delimited(slice(r1, c1, r2, c2, display), "\t", "\n"));
    return true;
  }
  input.addEventListener("copy", copy);
  input.addEventListener("cut", e => { if (copy(e)) { clearRange(); ready(); } });
  input.addEventListener("paste", e => {
    if (editing) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/(\r\n|\r|\n)$/, "");
    if (!text || readOnly) return;
    const grid = parseCSV(text, "\t");
    const { r1, c1 } = range();
    const width = Math.max(...grid.map(row => row.length));
    grow(r1 + grid.length, c1 + width);
    change(() => grid.forEach((row, i) => row.forEach((v, j) => set(r1 + i, c1 + j, v))));
    at = { r: r1, c: c1 };
    anchor = { r: r1 + grid.length - 1, c: c1 + width - 1 };
    ready();
  });

  table.addEventListener("mousedown", e => {
    const td = e.target.closest("td");
    if (!td) return;
    e.preventDefault();
    commit();
    select(td.parentNode.sectionRowIndex, td.cellIndex - 1, e.shiftKey);
  });
  table.addEventListener("mouseover", e => {
    const td = e.target.closest("td");
    if (td && e.buttons === 1 && !editing) { at = { r: td.parentNode.sectionRowIndex, c: td.cellIndex - 1 }; paint(); }
  });
  table.addEventListener("dblclick", e => { if (e.target.closest("td")) startEdit(raw(at.r, at.c)); });
  input.addEventListener("dblclick", () => { if (!editing) startEdit(raw(at.r, at.c)); });
  input.addEventListener("mousedown", e => { if (!editing) e.preventDefault(); });

  bar.addEventListener("input", () => { if (!readOnly) { input.value = bar.value; startEdit(); } });
  bar.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); bar.blur(); commit(); select(at.r + 1, at.c); }
    if (e.key === "Escape") { e.preventDefault(); bar.blur(); ready(); }
  });
  bar.addEventListener("blur", () => commit());
  titleInput.addEventListener("input", () => onChange());
  titleInput.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); select(0, 0); } });
  wrap.append(input);

  function load(text, name, changed) {
    onChange = () => {};
    const bom = text.startsWith("\uFEFF");
    if (bom) text = text.slice(1);
    format = text
      ? { sep: detectSeparator(text), bom, eol: text.includes("\r\n") ? "\r\n" : "\n" }
      : { sep: ";", bom: true, eol: "\r\n" };
    rows = parseCSV(text, format.sep);
    cols = Math.max(8, ...rows.map(r => r.length + 1));
    while (rows.length < 24) rows.push([]);
    rows.push([], []);
    titleInput.value = name;
    editing = false;
    undoStack = [];
    redoStack = [];
    at = { r: 0, c: 0 };
    anchor = { r: 0, c: 0 };
    render();
    ready();
    onChange = changed;
  }

  return {
    load, csv, markdownTable, run, commit,
    title: () => titleInput.value.trim(),
    focusTitle: () => { titleInput.focus(); titleInput.select(); },
    setReadOnly(on) { commit(); readOnly = on; bar.readOnly = on; titleInput.readOnly = on; }
  };
})();
