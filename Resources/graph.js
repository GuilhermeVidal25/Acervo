// Grafo das notas: cada ponto é uma nota (ou tag) e cada linha é um [[link]].
const Graph = (() => {
  const PALETTE = ["#6ea8fe", "#86d9ae", "#f2cc7c", "#d9655f", "#b794f6", "#5fd0d9", "#f29ac0", "#a8c96a"];
  const GRAY = "#a9adb0";

  const key = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const withoutCode = text => text.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, "").replace(/`[^`\n]*`/g, "");

  const linksIn = text => [...withoutCode(text).matchAll(/\[\[([^\[\]\n]+?)\]\]/g)]
    .map(m => m[1].split(/\\?\|/)[0].split("#")[0].trim()).filter(Boolean);
  // Também contam as tags escritas como link ([#tag](…) ou [[#tag]]) ou em negrito e itálico.
  const tagsIn = text => [...new Set([...withoutCode(text).replace(/\]\([^)\n]*\)/g, "]").matchAll(/(?:^|[\s\[*~>])#([\p{L}_][\p{L}\p{N}_\/-]*)/gu)].map(m => m[1].toLowerCase()))];

  // Encontra a nota de um link: pelo nome, ou "Projeto/Nome". Prefere o mesmo projeto.
  function resolve(notes, target, project = "") {
    const wanted = key(target.replace(/\.(md|csv)$/i, ""));
    const hits = notes.filter(n => key(n.name) === wanted || key(n.project + "/" + n.name) === wanted);
    return hits.find(n => n.project === project) || hits[0];
  }

  function build(notes, { tags = false, orphans = true, ghosts = true } = {}) {
    const nodes = notes.map(n => ({ id: n.path, label: n.name, path: n.path, project: n.project, tags: tagsIn(n.text), type: n.sheet ? "sheet" : "note", degree: 0 }));
    const byId = new Map(nodes.map(n => [n.id, n]));
    const links = new Map();
    const node = (id, data) => { if (!byId.has(id)) { const n = { id, degree: 0, tags: [], project: "", ...data }; byId.set(id, n); nodes.push(n); } return byId.get(id); };
    const connect = (a, b) => {
      const id = a.id < b.id ? a.id + "\n" + b.id : b.id + "\n" + a.id;
      if (a === b || links.has(id)) return;
      links.set(id, { a, b });
      a.degree++;
      b.degree++;
    };
    for (const note of notes) {
      const from = byId.get(note.path);
      if (!note.sheet) for (const target of linksIn(note.text)) {
        const hit = resolve(notes, target, note.project);
        if (hit) connect(from, byId.get(hit.path));
        else if (ghosts) connect(from, node("ghost:" + key(target), { label: target, type: "ghost" }));
      }
      if (tags && !note.sheet) for (const tag of from.tags) connect(from, node("tag:" + tag, { label: "#" + tag, type: "tag" }));
    }
    const all = [...links.values()];
    return { nodes: orphans ? nodes : nodes.filter(n => n.degree), links: all };
  }

  // Só a nota escolhida e as vizinhas até `depth` passos.
  function local({ nodes, links }, id, depth) {
    const near = new Set([id]);
    for (let d = 0; d < depth; d++) {
      const add = [];
      for (const { a, b } of links) { if (near.has(a.id)) add.push(b.id); if (near.has(b.id)) add.push(a.id); }
      add.forEach(x => near.add(x));
    }
    return { nodes: nodes.filter(n => near.has(n.id)), links: links.filter(l => near.has(l.a.id) && near.has(l.b.id)) };
  }

  // Define a cor de cada ponto e devolve a legenda.
  function paint(nodes, by) {
    const group = n => n.type === "tag" || n.type === "ghost" ? "" : by === "tag" ? (n.tags[0] ? "#" + n.tags[0] : "") : n.project;
    const count = new Map();
    for (const n of nodes) if (group(n)) count.set(group(n), (count.get(group(n)) || 0) + 1);
    const names = [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a.localeCompare(b));
    const colors = new Map(names.map((name, i) => [name, PALETTE[i % PALETTE.length]]));
    for (const n of nodes) n.color = n.type === "tag" ? "#e8e8e6" : n.type === "ghost" ? "#5d6165" : colors.get(group(n)) || GRAY;
    return names.map(name => [name, colors.get(name)]);
  }

  /** Desenha e anima um grafo em um canvas. */
  function view(canvas, open) {
    const ctx = canvas.getContext("2d");
    let nodes = [], links = [], near = new Map(), alpha = 0, frame = 0, scale = 1, ox = 0, oy = 0;
    let hover = null, drag = null, moved = false, query = "", focus = "", auto = true;
    const radius = n => 3 + Math.sqrt(n.degree) * 1.9;

    function set(graph, focused = "") {
      const old = new Map(nodes.map(n => [n.id, n]));
      nodes = graph.nodes;
      links = graph.links;
      focus = focused;
      nodes.forEach((n, i) => {
        const prev = old.get(n.id);
        // Espiral inicial, para o resultado ser sempre parecido.
        const r = 14 * Math.sqrt(i + 1), t = i * 2.39996;
        Object.assign(n, prev ? { x: prev.x, y: prev.y } : { x: r * Math.cos(t), y: r * Math.sin(t) }, { vx: 0, vy: 0 });
      });
      near = new Map(nodes.map(n => [n.id, new Set([n.id])]));
      for (const { a, b } of links) { near.get(a.id)?.add(b.id); near.get(b.id)?.add(a.id); }
      alpha = 1;
      auto = true;
      hover = drag = null;
      // Adianta parte da simulação para o grafo já abrir organizado.
      for (let i = 0; i < (nodes.length > 800 ? 30 : 120); i++) step();
      fit();
      run();
    }

    function step() {
      const k = alpha;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
          if (d2 > 90000) continue;
          if (d2 < 0.01) { dx = 0.1; dy = 0.1; d2 = 0.02; }
          const f = 900 * k / Math.max(d2, 100);
          a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
        }
        a.vx -= a.x * 0.012 * k;
        a.vy -= a.y * 0.012 * k;
      }
      for (const { a, b } of links) {
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        const f = (d - 60) / d * 0.06 * k / Math.sqrt(Math.min(a.degree, b.degree) || 1);
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
      for (const n of nodes) {
        if (n === drag) { n.vx = n.vy = 0; continue; }
        n.vx *= 0.6; n.vy *= 0.6;
        n.x += Math.max(-30, Math.min(30, n.vx));
        n.y += Math.max(-30, Math.min(30, n.vy));
      }
      alpha *= 0.985;
    }

    function fit() {
      const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
      const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
      if (!nodes.length) { scale = 1; ox = w / 2; oy = h / 2; return; }
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      scale = Math.min(1.6, (w - 70) / Math.max(1, x1 - x0), (h - 70) / Math.max(1, y1 - y0));
      ox = w / 2 - (x0 + x1) / 2 * scale;
      oy = h / 2 - (y0 + y1) / 2 * scale;
    }

    function draw() {
      const w = canvas.clientWidth, h = canvas.clientHeight, ratio = devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.translate(ox, oy);
      ctx.scale(scale, scale);
      const lit = hover ? near.get(hover.id) : query ? new Set(nodes.filter(n => key(n.label).includes(query)).map(n => n.id)) : null;
      ctx.lineWidth = 0.7 / scale;
      for (const { a, b } of links) {
        const on = hover && (a === hover || b === hover);
        ctx.strokeStyle = on ? "rgba(255,255,255,.75)" : lit ? "rgba(180,184,188,.07)" : "rgba(180,184,188,.28)";
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      ctx.textAlign = "center";
      ctx.font = `${11 / scale}px -apple-system`;
      for (const n of nodes) {
        const dim = lit && !lit.has(n.id);
        ctx.globalAlpha = dim ? 0.15 : 1;
        ctx.fillStyle = n.color;
        ctx.beginPath(); ctx.arc(n.x, n.y, radius(n), 0, 7); ctx.fill();
        if (n.id === focus) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 2 / scale; ctx.stroke(); }
        // Nomes: sempre nas notas centrais; nas demais, ao aproximar ou destacar.
        if (!dim && (lit || n.id === focus || scale > 1.1 || nodes.length <= 40 || (n.degree >= 6 && scale > 0.45))) {
          ctx.fillStyle = "#e4e5e3";
          ctx.fillText(n.label.length > 30 ? n.label.slice(0, 29) + "…" : n.label, n.x, n.y + radius(n) + 12 / scale);
        }
      }
      ctx.globalAlpha = 1;
    }

    function tick() {
      frame = 0;
      if (!canvas.clientWidth) return;
      if (alpha > 0.02) { step(); if (auto) fit(); }
      draw();
      if (alpha > 0.02 || drag) run();
    }
    function run() { if (!frame) frame = requestAnimationFrame(tick); }

    const point = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale }; };
    const at = e => { const p = point(e); return nodes.findLast(n => Math.hypot(n.x - p.x, n.y - p.y) <= radius(n) + 4 / scale) || null; };
    let last = null;
    canvas.addEventListener("mousedown", e => { drag = at(e); last = { x: e.clientX, y: e.clientY }; moved = false; });
    addEventListener("mousemove", e => {
      if (last) {
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        auto = false;
        if (drag) { const p = point(e); drag.x = p.x; drag.y = p.y; alpha = Math.max(alpha, 0.3); }
        else { ox += dx; oy += dy; }
        last = { x: e.clientX, y: e.clientY };
        run();
      } else if (e.target === canvas) {
        const n = at(e);
        if (n !== hover) { hover = n; canvas.style.cursor = n ? "pointer" : "grab"; run(); }
      }
    });
    addEventListener("mouseup", () => { if (last && drag && !moved) open(drag); last = drag = null; });
    canvas.addEventListener("mouseleave", () => { if (!last) { hover = null; run(); } });

    function zoom(factor, x, y) {
      const next = Math.max(0.08, Math.min(6, scale * factor));
      ox = x - (x - ox) * next / scale;
      oy = y - (y - oy) * next / scale;
      scale = next;
      auto = false;
      run();
    }
    // Dois dedos arrastam; pinça (ou ⌘ + rolagem) aproxima.
    canvas.addEventListener("wheel", e => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else { ox -= e.deltaX; oy -= e.deltaY; auto = false; run(); }
    }, { passive: false });
    let pinch = 1;
    canvas.addEventListener("gesturestart", e => { e.preventDefault(); pinch = 1; });
    canvas.addEventListener("gesturechange", e => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoom(e.scale / pinch, e.clientX - r.left, e.clientY - r.top);
      pinch = e.scale;
    });
    addEventListener("resize", () => { if (canvas.clientWidth) { if (auto) fit(); run(); } });

    return {
      set,
      search(text) { query = key(text); run(); },
      zoom: factor => zoom(factor, canvas.clientWidth / 2, canvas.clientHeight / 2),
      fit() { auto = true; fit(); run(); }
    };
  }

  return { build, local, paint, view, resolve, linksIn, tagsIn, key };
})();
