/**
 * Helper mínimo pra montar DOM sem framework:
 *   h("button", { class: "tecla", onclick: tocar }, "PLAY")
 * Atributos que começam com "on" viram listeners; o resto vira atributo.
 */
type Filho = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...filhos: Filho[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on") && typeof v === "function") {
        el.addEventListener(k.slice(2), v as EventListener);
      } else if (k === "style" && typeof v === "object") {
        for (const [prop, val] of Object.entries(v as Record<string, string>)) {
          // variáveis CSS (--cor) só entram por setProperty
          if (prop.startsWith("--")) el.style.setProperty(prop, val);
          else (el.style as unknown as Record<string, string>)[prop] = val;
        }
      } else if (k === "dataset" && typeof v === "object") {
        Object.assign(el.dataset, v);
      } else if (v === true) {
        el.setAttribute(k, "");
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  for (const f of filhos) {
    if (f === null || f === undefined || f === false) continue;
    el.append(f instanceof Node ? f : String(f));
  }
  return el;
}

/** Troca o conteúdo de um elemento. */
export function trocar(el: Element, ...filhos: Filho[]): void {
  el.replaceChildren(
    ...filhos.filter((f): f is Node | string | number => f !== null && f !== undefined && f !== false)
      .map((f) => (f instanceof Node ? f : String(f))),
  );
}
