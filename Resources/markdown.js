// Conversão entre Markdown e o HTML do editor.
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inlineToHTML(src) {
  const kept = [];
  const keep = html => `\u0001${kept.push(html) - 1}\u0001`;
  let s = src.replace(/\u0001/g, "")
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, code) => keep(`<code>${esc(code.replace(/^ (.*) $/, "$1"))}</code>`))
    .replace(/\\\n/g, () => keep("<br>"))
    .replace(/\[\[([^\[\]\n]+?)\]\]/g, (_, inner) => {
      const [target, ...alias] = inner.split(/\\?\|/);
      return keep(`<a class="wiki" data-target="${esc(target.trim())}">${esc(alias.join("|").trim() || target.trim())}</a>`);
    })
    .replace(/\\([\\`*_{}\[\]()#+\-.!~<>|])/g, (_, c) => keep(esc(c)))
    .replace(/<br\s*\/?>/gi, () => keep("<br>"))
    .replace(/<(\/?)u>/gi, (_, c) => keep(`<${c}u>`))
    .replace(/<span style="font-family: ?([\w \-]+)">/g, (_, f) => keep(`<font face="${f}">`))
    .replace(/<\/span>/g, () => keep("</font>"))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => keep(`<img alt="${esc(alt)}" data-src="${esc(url)}">`));
  s = esc(s)
    .replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (_, text, url) => keep(`<a href="${/^\s*(javascript|data|file|vbscript):/i.test(url) ? "#" : url}">`) + text + keep("</a>"))
    .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, "<b><i>$1</i></b>")
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1<b>$2</b>")
    .replace(/\*(?=\S)([\s\S]*?\S)\*/g, "<i>$1</i>")
    .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, "$1<i>$2</i>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<s>$1</s>");
  const restore = t => t.replace(/\u0001(\d+)\u0001/g, (_, i) => restore(kept[i]));
  return restore(s);
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const isRow = l => l.trim().startsWith("|");
const cells = l => l.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map(c => c.trim());
const startsBlock = l => /^(#{1,6}\s|```|~~~|>|<(?!u>|span |br)|\s*([-*+]|\d+[.)])\s)/.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l) || isRow(l);

function markdownToHTML(md) {
  const lines = md.split("\n");
  let i = 0, out = "";
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) { i++; continue; }
    if ((m = line.match(/^(```|~~~)(.*)$/))) {
      const body = [];
      for (i++; i < lines.length && !lines[i].startsWith(m[1]); i++) body.push(lines[i]);
      i++;
      out += `<pre data-lang="${esc(m[2].trim())}">${esc(body.join("\n")) || "<br>"}</pre>`;
    } else if ((m = line.match(/^(#{1,6})\s+(.*?)\s*$/))) {
      out += `<h${m[1].length}>${inlineToHTML(m[2]) || "<br>"}</h${m[1].length}>`;
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out += "<hr>";
      i++;
    } else if (isRow(line) && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] || "")) {
      const align = cells(lines[i + 1]);
      const row = (l, tag) => "<tr>" + cells(l).map((c, n) => `<${tag} data-sep="${esc(align[n] || "---")}">${inlineToHTML(c) || "<br>"}</${tag}>`).join("") + "</tr>";
      let html = `<table><thead>${row(line, "th")}</thead><tbody>`;
      for (i += 2; i < lines.length && isRow(lines[i]); i++) html += row(lines[i], "td");
      out += html + "</tbody></table>";
    } else if (line.startsWith(">")) {
      const body = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) body.push(lines[i].replace(/^> ?/, ""));
      out += `<blockquote>${markdownToHTML(body.join("\n")) || "<p><br></p>"}</blockquote>`;
    } else if (LIST.test(line)) {
      const items = [];
      for (; i < lines.length; i++) {
        const item = lines[i].match(LIST);
        if (item) items.push({ indent: item[1].length, ordered: /\d/.test(item[2]), start: parseInt(item[2]), text: item[3] });
        else if (lines[i].trim() && /^\s+/.test(lines[i])) items[items.length - 1].text += " " + lines[i].trim();
        else if (!lines[i].trim() && LIST.test(lines[i + 1] || "")) continue;
        else break;
      }
      let k = 0;
      const build = () => {
        const { indent, ordered, start } = items[k];
        const tag = ordered ? "ol" : "ul";
        let html = ordered && start !== 1 ? `<ol start="${start}">` : `<${tag}>`;
        while (k < items.length && items[k].indent >= indent && (items[k].indent > indent || items[k].ordered === ordered)) {
          const task = items[k].text.match(/^\[([ xX])\](?:\s+|$)(.*)$/);
          const text = task ? task[2] : items[k].text;
          html += (task ? `<li class="task" data-done="${task[1] !== " "}">` : "<li>") + (inlineToHTML(text) || "<br>");
          k++;
          while (k < items.length && items[k].indent > indent) html += build();
          html += "</li>";
        }
        return html + `</${tag}>`;
      };
      while (k < items.length) out += build();
    } else if (/^<(?!u>|span |br)[!\/a-zA-Z]/.test(line) || /^\[[^\]]+\]:\s/.test(line)) {
      // HTML e referências que o editor não entende são preservados como estão.
      const body = [];
      for (; i < lines.length && lines[i].trim(); i++) body.push(lines[i]);
      out += `<pre class="raw">${esc(body.join("\n"))}</pre>`;
    } else {
      const body = [line];
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i++) body.push(lines[i]);
      out += `<p>${inlineToHTML(body.join("\n").replace(/ {2,}\n/g, "\\\n").replace(/(?<!\\)\n/g, " "))}</p>`;
    }
  }
  return out;
}

const BLOCKS = /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR)$/;

function inlineToMD(node) {
  if (node.nodeType === 3) return node.data.replace(/\u00a0/g, " ").replace(/\u200b/g, "").replace(/\n/g, " ").replace(/[\\`*\[\]<~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\$&");
  if (node.nodeType !== 1) return "";
  const tag = node.tagName;
  if (tag === "BR") return node.nextSibling ? "\\\n" : "";
  if (tag === "IMG") return `![${node.alt}](${node.dataset.src || node.getAttribute("src") || ""})`;
  if (tag === "CODE") {
    const t = node.textContent.replace(/\u200b/g, "");
    const fence = t.includes("`") ? "``" : "`";
    return t ? (fence.length > 1 ? `${fence} ${t} ${fence}` : fence + t + fence) : "";
  }
  if (tag === "A" && node.dataset.target) {
    const label = node.textContent.replace(/\u200b/g, "").replace(/[\[\]|]/g, "").trim();
    const target = node.dataset.target;
    return !label ? "" : label === target ? `[[${target}]]` : `[[${target}|${label}]]`;
  }
  let inner = [...node.childNodes].map(inlineToMD).join("");
  const wrap = (a, b = a) => {
    const [, lead, core, tail] = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
    inner = core ? lead + a + core + b + tail : inner;
  };
  const st = node.style;
  if (tag === "B" || tag === "STRONG" || st.fontWeight === "bold" || +st.fontWeight >= 600) wrap("**");
  if (tag === "I" || tag === "EM" || st.fontStyle === "italic") wrap("*");
  if (tag === "U" || st.textDecorationLine.includes("underline")) wrap("<u>", "</u>");
  if (tag === "S" || tag === "STRIKE" || tag === "DEL" || st.textDecorationLine.includes("line-through")) wrap("~~");
  const font = (tag === "FONT" && node.getAttribute("face")) || "";
  const face = font.replace(/["']/g, "").split(",")[0].trim();
  if (/^[\w \-]+$/.test(face)) wrap(`<span style="font-family: ${face}">`, "</span>");
  if (tag === "A" && node.getAttribute("href")) wrap("[", `](${node.getAttribute("href").replace(/ /g, "%20")})`);
  return inner;
}

// Protege o começo da linha para um parágrafo não virar título, lista ou citação.
const guard = t => t.replace(/^(\s*)(#{1,6}\s|>|[-+]\s|\||---)/, "$1\\$2").replace(/^(\s*\d+)([.)]\s)/, "$1\\$2");

function listToMD(list, depth) {
  let n = +(list.getAttribute("start") || 1), out = [];
  for (const li of list.children) {
    if (li.tagName !== "LI") { out.push(listToMD(li, depth + 1)); continue; }
    const nested = [], own = [];
    for (const c of li.childNodes) (/^(UL|OL)$/.test(c.tagName) ? nested : own).push(c);
    const text = own.map(c => c.nodeType === 1 && /^(P|DIV)$/.test(c.tagName) ? inlineToMD(c) : inlineToMD(c)).join("").replace(/\\\n$/, "").replace(/\\\n/g, "<br>");
    const mark = list.tagName === "OL" ? `${n++}. ` : "- ";
    const box = li.classList.contains("task") ? (li.dataset.done === "true" ? "[x] " : "[ ] ") : "";
    out.push("    ".repeat(depth) + mark + box + text);
    for (const sub of nested) out.push(listToMD(sub, depth + 1));
  }
  return out.join("\n");
}

function htmlToMarkdown(root) {
  const out = [];
  let loose = "";
  const flushLoose = () => { if (loose.trim()) out.push(guard(loose)); loose = ""; };
  for (const el of root.childNodes) {
    const tag = el.tagName;
    if (!tag || !BLOCKS.test(tag)) { loose += inlineToMD(el); continue; }
    flushLoose();
    if (/^H[1-6]$/.test(tag)) {
      const t = inlineToMD(el).replace(/\\\n/g, " ").trim();
      out.push("#".repeat(+tag[1]) + " " + t);
    } else if (tag === "UL" || tag === "OL") out.push(listToMD(el, 0));
    else if (tag === "HR") out.push("---");
    else if (tag === "PRE") {
      const t = el.innerText.replace(/\u200b/g, "").replace(/\n$/, "");
      if (el.classList.contains("raw")) out.push(t);
      else { const f = t.includes("```") ? "~~~" : "```"; out.push(f + (el.dataset.lang || "") + "\n" + t + "\n" + f); }
    } else if (tag === "BLOCKQUOTE") out.push(htmlToMarkdown(el).trim().split("\n").map(l => ("> " + l).trimEnd()).join("\n"));
    else if (tag === "TABLE") {
      const rows = [...el.rows].map(r => [...r.cells].map(c => inlineToMD(c).replace(/\\\n$/, "").replace(/\\\n/g, "<br>").replace(/\|/g, "\\|").trim()));
      if (!rows.length) continue;
      const line = r => "| " + r.join(" | ") + " |";
      out.push([line(rows[0]), line([...el.rows[0].cells].map(c => c.dataset.sep || "---")), ...rows.slice(1).map(line)].join("\n"));
    } else if ([...el.children].some(c => BLOCKS.test(c.tagName))) out.push(htmlToMarkdown(el).trim());
    else {
      const t = inlineToMD(el).replace(/\\\n$/, "");
      if (t.trim()) out.push(guard(t));
    }
  }
  flushLoose();
  return out.filter(Boolean).join("\n\n") + "\n";
}
