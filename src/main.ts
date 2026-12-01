const raiz = document.querySelector<HTMLDivElement>("#app");
if (!raiz) throw new Error("faltou o #app no index.html");

raiz.textContent = "djset";
