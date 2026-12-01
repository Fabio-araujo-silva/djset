/**
 * Estimativa de progresso e tempo restante da separação por IA.
 *
 * O relógio só começa quando o worker avisa "0/N" (modelo já aberto), então
 * o tempo de baixar e abrir o modelo não entra na conta. O tempo por
 * segmento é uma média móvel exponencial: o 1º segmento é mais lento
 * (aquecimento do wasm) e a CPU muda de ritmo (bateria, outras abas), então
 * a média segue o ritmo recente em vez de carregar o começo pra sempre.
 *
 * Entre um segmento e outro a fração avança sozinha pelo tempo esperado,
 * pra barra não ficar parada por 20 s e parecer travada.
 */
export interface LeituraEta {
  fracao: number;
  feitos: number;
  total: number;
  /** segundos até o fim, ou null antes do 1º segmento terminar */
  restante: number | null;
  /** segundos desde o início do laço de segmentos */
  decorrido: number;
}

const ALFA = 0.35;
/** A interpolação não passa disso dentro de um segmento: quem fecha é o worker. */
const TETO_PARCIAL = 0.9;

export class EstimadorEta {
  private inicio: number | null = null;
  private marca = 0;
  private feitos = 0;
  private total = 1;
  private porSegmento: number | null = null;

  /** Registra o progresso que o worker mandou. Tempos em ms (performance.now). */
  marcar(feitos: number, total: number, agora: number) {
    this.total = Math.max(1, total);
    if (this.inicio === null || feitos === 0) {
      this.inicio = agora;
      this.marca = agora;
      this.feitos = feitos;
      return;
    }
    const passos = feitos - this.feitos;
    if (passos > 0) {
      const dur = (agora - this.marca) / 1000 / passos;
      this.porSegmento = this.porSegmento === null ? dur : ALFA * dur + (1 - ALFA) * this.porSegmento;
    }
    this.feitos = feitos;
    this.marca = agora;
  }

  ler(agora: number): LeituraEta {
    const decorrido = this.inicio === null ? 0 : (agora - this.inicio) / 1000;
    const noSegmento = (agora - this.marca) / 1000;
    const faltam = this.total - this.feitos;
    let parcial = 0;
    let restante: number | null = null;
    if (this.porSegmento !== null && this.porSegmento > 0) {
      parcial = faltam > 0 ? Math.min(TETO_PARCIAL, noSegmento / this.porSegmento) : 0;
      // se o segmento atual demora mais que a média, a conta não desce
      // abaixo do que ainda falta depois dele
      restante = Math.max(0, this.porSegmento * (faltam - 1), this.porSegmento * faltam - noSegmento);
    }
    return {
      fracao: Math.min(1, (this.feitos + parcial) / this.total),
      feitos: this.feitos,
      total: this.total,
      restante,
      decorrido,
    };
  }
}
