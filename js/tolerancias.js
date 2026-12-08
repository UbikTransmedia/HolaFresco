/* Tolerancias individuales a ingredientes (perfil de cada persona → «Intolerancias») y nivel de gluten.
   - Las filas salen de js/data-tolerancias.js y solo se muestran las que usa alguna receta.
   - «No tolerado»: ninguna receta con ese ingrediente (salvo como opcional, que se avisa para prepararla sin él).
   - «En poca cantidad»: solo recetas que lo lleven en poca cantidad por ración (umbral de la fila o de su grupo); el
     generador, además, prefiere las que no lo llevan.
   - Gluten: «celiaquía» = sin gluten (mismo veto estricto de siempre); «intolerancia» = sin gluten o muy poco por ración.
   Una persona sin la casilla «Intolerancias» come de todo en cualquier cantidad (solo cuentan su gluten y sus alergias). */
(function () {
  "use strict";
  const { Catalogo } = window;
  const T = window.TOLERANCIAS;
  const GRUPO = Object.fromEntries(T.GRUPOS.map((g) => [g.id, g]));
  const ITEMS = T.ITEMS.map((it) => ({ ...it, R: new RegExp(it.re), X: it.excluir ? new RegExp(it.excluir) : null, umbral: it.poco != null ? it.poco : GRUPO[it.grupo].poco }));
  const porId = (id) => ITEMS.find((x) => x.id === id) || null;

  const memoItems = new Map();
  const itemsDe = (nombre) => {
    const k = Catalogo.normalizar(nombre);
    let v = memoItems.get(k);
    if (!v) { v = ITEMS.filter((it) => it.R.test(k) && !(it.X && it.X.test(k))); memoItems.set(k, v); }
    return v;
  };

  /* Filas visibles: las que usa alguna receta, por grupo, con los nombres de ingredientes que cubren */
  let cacheVisibles = null, cacheN = -1;
  const visibles = () => {
    const recetas = window.Recetas ? window.Recetas.todas() : [];
    if (cacheVisibles && cacheN === recetas.length) return cacheVisibles;
    const usos = new Map();
    for (const r of recetas) for (const i of r.ingredientes || []) for (const it of itemsDe(i.n)) {
      if (!usos.has(it.id)) usos.set(it.id, new Map());
      const m = usos.get(it.id), k = Catalogo.normalizar(i.n);
      if (!m.has(k)) m.set(k, { n: i.n, recetas: 0 });
      m.get(k).recetas++;
    }
    cacheVisibles = T.GRUPOS.map((g) => ({ ...g, items: ITEMS.filter((it) => it.grupo === g.id && usos.has(it.id)).map((it) => {
      const ings = [...usos.get(it.id).values()].sort((a, b) => b.recetas - a.recetas);
      const nom = Catalogo.normalizar(it.nombre);
      return { ...it, ingredientes: ings.map((x) => x.n), similares: ings.map((x) => x.n).filter((n) => !nom.includes(Catalogo.normalizar(n))), recetas: ings.reduce((a, x) => a + x.recetas, 0) };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" })) })).filter((g) => g.items.length);
    cacheN = recetas.length;
    return cacheVisibles;
  };

  /* Perfil de una persona */
  const glutenDe = (p) => (p && T.GLUTEN.some((g) => g.id === p.gluten) ? p.gluten : (p && (p.intolerancias || []).includes("gluten") ? "celiaquia" : "tolerante"));
  const nivel = (p, itemId) => (p && p.toleranciasActivas && p.tolerancias && p.tolerancias[itemId]) || "si";
  const marcadas = (p) => (p && p.toleranciasActivas ? Object.entries(p.tolerancias || {}).filter(([id, v]) => v !== "si" && porId(id)) : []);
  const tieneRestricciones = (p) => marcadas(p).length > 0 || glutenDe(p) === "intolerante";

  /* Gramos por ración de un ingrediente (null si no se sabe y no es «al gusto») */
  const gramosRacion = (r, i) => {
    if (i.u === "al gusto" || i.u === "pizca") return 0;
    const g = window.Calorias ? window.Calorias.gramosNetos(i) : null;
    return g == null ? null : g / (r.raciones || 2);
  };

  /* Evalúa una receta para una persona: { bloqueos: [{ item, ingredientes, motivo }], poco: n, opcionales: [ingrediente] } */
  const evaluarPersona = (r, p) => {
    const res = { bloqueos: [], poco: 0, opcionales: [] };
    const activas = marcadas(p);
    const gl = glutenDe(p);
    if (!activas.length && gl !== "intolerante") return res;
    const niveles = new Map(activas);
    const porItem = new Map(); // id → { item, g, ings, opc }
    let gluten = 0; const ingsGluten = [];
    for (const i of r.ingredientes || []) {
      for (const it of itemsDe(i.n)) {
        const nv = niveles.get(it.id);
        if (!nv) continue;
        if (i.opcional) { res.opcionales.push(i.n); continue; }
        if (!porItem.has(it.id)) porItem.set(it.id, { item: it, nivel: nv, g: 0, desconocido: false, ings: [] });
        const x = porItem.get(it.id), g = gramosRacion(r, i);
        if (g == null) x.desconocido = true; else x.g += g;
        x.ings.push(i.n);
      }
      if (gl === "intolerante" && !i.opcional && Catalogo.gruposDe(i.n).includes("gluten")) {
        const g = gramosRacion(r, i);
        gluten += g == null ? T.GLUTEN_POCO + 1 : g; ingsGluten.push(i.n);
      }
    }
    for (const x of porItem.values()) {
      if (x.nivel === "no") res.bloqueos.push({ item: x.item, ingredientes: x.ings, motivo: "no tolerado" });
      else if (x.desconocido || x.g > x.item.umbral) res.bloqueos.push({ item: x.item, ingredientes: x.ings, motivo: `más de ${x.item.umbral} g por ración` });
      else res.poco++;
    }
    if (ingsGluten.length) {
      if (gluten > T.GLUTEN_POCO) res.bloqueos.push({ item: { id: "gluten", nombre: "Gluten" }, ingredientes: ingsGluten, motivo: "intolerancia al gluten" });
      else res.poco++;
    }
    res.opcionales = [...new Set(res.opcionales)];
    return res;
  };

  /* Filtro para un grupo de personas (memorizado por receta) */
  const filtro = (personas) => {
    const conRestr = (personas || []).filter(tieneRestricciones);
    if (!conRestr.length) return null;
    const memo = new Map();
    const evaluar = (r) => {
      let v = memo.get(r.id);
      if (!v) { v = conRestr.map((p) => ({ persona: p, ...evaluarPersona(r, p) })); memo.set(r.id, v); }
      return v;
    };
    return {
      personas: conRestr,
      evaluar,
      bloqueada: (r) => evaluar(r).some((x) => x.bloqueos.length),
      penalizacion: (r) => evaluar(r).reduce((a, x) => a + x.poco * 1.5, 0),
      avisosOpcionales: (r) => evaluar(r).filter((x) => x.opcionales.length).map((x) => `Prepárala sin ${x.opcionales.join(", ")} (es opcional): ${x.persona.nombre || "alguien"} no lo tolera bien.`),
    };
  };

  /* Para los avisos «No apta para…»: [{ id, corto, ingredientes }] por persona */
  const motivosNoApta = (r, p) => evaluarPersona(r, p).bloqueos.map((b) => ({ id: "tol-" + b.item.id, corto: `${b.item.nombre.toLowerCase()}: ${b.motivo}`, icono: "⚠️", ingredientes: [...new Set(b.ingredientes)] }));

  /* Resumen para el perfil */
  const resumen = (p) => {
    const m = marcadas(p);
    return { no: m.filter(([, v]) => v === "no").length, poco: m.filter(([, v]) => v === "poco").length, gluten: glutenDe(p) };
  };

  window.Tolerancias = { NIVELES: T.NIVELES, GLUTEN: T.GLUTEN, GRUPOS: T.GRUPOS, porId, itemsDe, visibles, glutenDe, nivel, marcadas, tieneRestricciones, evaluarPersona, filtro, motivosNoApta, resumen };
})();
