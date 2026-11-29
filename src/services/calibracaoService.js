const Dispositivo = require('../models/Dispositivo');
const Leitura = require('../models/Leitura');
const config = require('../config/env');

// ---- Calibração do sensor de solo, por dispositivo ----
// O ESP32 manda o valor BRUTO do ADC. A porcentagem é calculada aqui:
//   % = (seco - bruto) / (seco - molhado) * 100, limitada a 0..100
// Vale para sensor capacitivo (seco = valor alto) e resistivo (seco = valor baixo).
// Sem calibração do dispositivo, vale SOLO_RAW_SECO / SOLO_RAW_MOLHADO do .env.

const TTL_MS = 30 * 1000;
const cache = new Map(); // canalId -> { em, soloRaw }

const completa = (c) => c && Number.isFinite(c.seco) && Number.isFinite(c.molhado) && c.seco !== c.molhado;

async function soloRawDoCanal(canalId) {
  const hit = cache.get(String(canalId));
  if (hit && Date.now() - hit.em < TTL_MS) return hit.soloRaw;
  const d = await Dispositivo.findOne({ canalId: String(canalId) }).select('calibracao').lean();
  const soloRaw = completa(d?.calibracao)
    ? { seco: d.calibracao.seco, molhado: d.calibracao.molhado }
    : config.soloRaw;
  cache.set(String(canalId), { em: Date.now(), soloRaw });
  return soloRaw;
}

const invalidar = (canalId) => cache.delete(String(canalId));

// Média das últimas leituras brutas do canal (últimos 10 min), para "capturar" o ponto seco/molhado
async function amostraBruta(canalId, { janelaMs = 10 * 60 * 1000, max = 10 } = {}) {
  const desde = new Date(Date.now() - janelaMs);
  const linhas = await Leitura.find({ canalId: String(canalId), lidoEm: { $gte: desde }, umidadeSoloBruta: { $ne: null } })
    .sort({ lidoEm: -1 }).limit(max).select('umidadeSoloBruta lidoEm').lean();
  if (!linhas.length) return null;
  const valores = linhas.map((l) => l.umidadeSoloBruta);
  return {
    amostras: valores.length,
    media: Math.round(valores.reduce((a, b) => a + b, 0) / valores.length),
    min: Math.min(...valores),
    max: Math.max(...valores),
    ultimaLeitura: linhas[0].lidoEm,
  };
}

// Reaplica a calibração às leituras antigas que têm o valor bruto guardado
async function recalcularHistorico(canalId, { seco, molhado }) {
  const pct = { $divide: [{ $multiply: [100, { $subtract: [seco, '$umidadeSoloBruta'] }] }, seco - molhado] };
  const r = await Leitura.updateMany(
    { canalId: String(canalId), umidadeSoloBruta: { $ne: null } },
    [{ $set: { umidadeSolo: { $round: [{ $min: [100, { $max: [0, pct] }] }, 2] } } }],
    { updatePipeline: true } // Mongoose 9 exige esta opção para update com pipeline
  );
  return r.modifiedCount;
}

module.exports = { soloRawDoCanal, invalidar, amostraBruta, recalcularHistorico, completa };
