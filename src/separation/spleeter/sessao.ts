import type * as OrtTipos from "onnxruntime-web";
import type { ManifestoBase } from "../demucs/sessao";
import type { ConfigSpleeter, NucleoSpleeter } from "./separar";

type Ort = typeof OrtTipos;

/** Manifesto do Spleeter (motor LEVE). */
export interface ManifestoSpleeter extends ManifestoBase, ConfigSpleeter {}

/** Embrulha a sessão: mag [canais, T, F] → máscaras [fontes, canais, T, F]. */
export function criarNucleoSpleeter(ort: Ort, sessao: OrtTipos.InferenceSession, cfg: ConfigSpleeter): NucleoSpleeter {
  return async (mag) => {
    const out = await sessao.run({ mag: new ort.Tensor("float32", mag, [1, cfg.canais, cfg.frames, cfg.bins]) });
    const mascaras = (out.mascaras.data as Float32Array).slice();
    out.mascaras.dispose();
    return mascaras;
  };
}
