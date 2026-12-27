// Janela de ditado: mostra a transcrição ao vivo e insere o texto na nota.
const Voice = (() => {
  const box = document.querySelector("#voice");
  const lang = box.querySelector("select");
  const state = box.querySelector("#voiceState");
  const output = box.querySelector("#voiceText");
  const insert = box.querySelector("#voiceInsert");
  let open = false, busy = false, id = 0, finals = "", partial = "", range = null, path = null, timer = 0, seconds = 0;

  try { lang.value = localStorage.getItem("idiomaDitado") || "pt-BR"; } catch {}
  if (!lang.value) lang.value = "pt-BR";

  const join = (a, b) => !a || !b || /\s$/.test(a) || /^[\s.,;:!?]/.test(b) ? a + b : a + " " + b;
  const text = () => join(finals, partial).trim();

  function show() {
    output.textContent = finals;
    const gray = document.createElement("span");
    gray.textContent = join(finals, partial).slice(finals.length);
    output.append(gray);
    output.scrollTop = output.scrollHeight;
    insert.disabled = !text();
  }

  function status(message, listening = false) {
    state.textContent = message;
    box.classList.toggle("listening", listening);
    clearInterval(timer);
    if (!listening) return;
    const tick = () => { state.textContent = `${message} ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; };
    tick();
    timer = setInterval(() => { seconds++; tick(); }, 1000);
  }

  async function record() {
    const current = ++id;
    status("Preparando…");
    try {
      await native("dictate", { lang: lang.value, id: current });
    } catch (e) {
      if (current === id && open) status(e.message);
    }
  }

  // Para de ouvir e guarda o que ainda era provisório.
  async function halt() {
    status("Terminando…");
    await native("dictateStop");
    finals = join(finals, partial);
    partial = "";
  }

  function event(from, kind, value) {
    if (from !== id || !open) return;
    if (kind === "nivel") return box.style.setProperty("--level", Math.min(1, value * 12));
    if (kind === "baixando") return status("Baixando o idioma da Apple (só na primeira vez)…");
    if (kind === "ouvindo") return status("Ouvindo", true);
    if (kind === "erro") return status(value);
    if (kind === "final") { finals = join(finals, value); partial = ""; }
    else partial = value;
    show();
  }

  function start() {
    if (open || !doc || isSheet() || document.body.classList.contains("reading")) return;
    range = lastRange && editor.contains(lastRange.startContainer) ? lastRange.cloneRange() : null;
    path = doc;
    open = true;
    busy = false;
    finals = partial = "";
    seconds = 0;
    show();
    box.classList.add("open");
    editor.blur();
    record();
  }

  function close() {
    open = false;
    id++;
    clearInterval(timer);
    box.classList.remove("open", "listening");
  }

  function cancel() {
    if (!open) return;
    close();
    native("dictateStop");
  }

  async function finish() {
    if (!open || busy) return;
    busy = true;
    await halt();
    const spoken = text();
    close();
    if (!spoken || doc !== path) return;
    editor.focus({ preventScroll: true });
    if (!range) {
      const p = document.createElement("p");
      p.innerHTML = "<br>";
      editor.append(p);
      range = document.createRange();
      range.setStart(p, 0);
    }
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const before = range.startContainer.nodeType === 3 ? range.startContainer.data.slice(0, range.startOffset) : "";
    exec("insertText", (before && !/\s$/.test(before) ? " " : "") + spoken);
    changed();
    buildOutline();
  }

  // Trocar o idioma no meio da fala recomeça a escuta, sem perder o texto.
  lang.addEventListener("change", async () => {
    try { localStorage.setItem("idiomaDitado", lang.value); } catch {}
    if (busy) return;
    busy = true;
    await halt();
    busy = false;
    show();
    if (open) record();
  });
  box.querySelector("#voiceCancel").addEventListener("click", cancel);
  insert.addEventListener("click", finish);
  addEventListener("keydown", e => {
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); if (!text()) cancel(); }
  }, true);

  return { start, finish, cancel, event, get open() { return open; } };
})();
