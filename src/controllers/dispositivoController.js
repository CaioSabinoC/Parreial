const Dispositivo = require('../models/Dispositivo');
const Usuario = require('../models/Usuario');
const calibracao = require('../services/calibracaoService');
const { filtroAcesso } = require('../services/acessoService');
const log = require('../seguranca/log');

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });

// Resposta da API: quem é o proprietário, o papel de quem pede e (só para o proprietário) a lista de membros
function serializar(d, usuarioId) {
  const obj = typeof d.toObject === 'function' ? d.toObject() : d;
  const dono = obj.donoId && obj.donoId._id ? obj.donoId : { _id: obj.donoId };
  const proprietario = String(dono._id) === String(usuarioId);
  const { donoId, membros, ...resto } = obj; // eslint-disable-line no-unused-vars
  return {
    ...resto,
    papel: proprietario ? 'proprietario' : 'membro',
    proprietario: { email: dono.email },
    membros: proprietario ? (membros || []).map((m) => ({ _id: m._id, email: m.email })) : [],
  };
}

const carregar = (filtro) => Dispositivo.findOne(filtro).populate('donoId', 'email').populate('membros', 'email');

exports.criar = async (req, res, next) => {
  try {
    const { nome, canalId, intervaloSegundos } = req.body;
    // donoId vem do token. Qualquer donoId enviado no corpo é ignorado.
    const dispositivo = await Dispositivo.create({ nome, canalId, intervaloSegundos, donoId: req.usuario.id });
    log.registrar('DISPOSITIVO_CRIADO', { usuario: req.usuario.id, dispositivo: String(dispositivo._id) });
    res.status(201).json(serializar(await carregar({ _id: dispositivo._id }), req.usuario.id));
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ erro: 'Canal já cadastrado. Se o sensor é de outra pessoa, peça para ela compartilhá-lo com o seu e-mail' });
    if (err.name === 'ValidationError') err.status = 400;
    next(err);
  }
};

exports.listar = async (req, res, next) => {
  try {
    const lista = await Dispositivo.find(filtroAcesso(req.usuario.id)).sort({ createdAt: -1 })
      .populate('donoId', 'email').populate('membros', 'email');
    res.json(lista.map((d) => serializar(d, req.usuario.id)));
  } catch (err) { next(err); }
};

exports.buscar = async (req, res, next) => {
  try {
    res.json(serializar(await carregar({ _id: req.dispositivo._id }), req.usuario.id));
  } catch (err) { next(err); }
};

// Altera a configuração (nome e intervalo). O canalId não muda depois de criado.
exports.alterar = async (req, res, next) => {
  try {
    const { nome, intervaloSegundos } = req.body;
    if (nome !== undefined) req.dispositivo.nome = nome;
    if (intervaloSegundos !== undefined) req.dispositivo.intervaloSegundos = intervaloSegundos;
    await req.dispositivo.save();
    res.json(serializar(await carregar({ _id: req.dispositivo._id }), req.usuario.id));
  } catch (err) {
    if (err.name === 'ValidationError') err.status = 400;
    next(err);
  }
};

// Comando ao dispositivo: por enquanto só é registrado (ainda não vai para o MQTT)
exports.comandar = async (req, res, next) => {
  try {
    const { comando } = req.body;
    if (typeof comando !== 'string' || !comando.trim()) {
      return res.status(400).json({ erro: 'Informe o comando' });
    }
    req.dispositivo.comandos.push({ comando: comando.trim() });
    await req.dispositivo.save();
    log.registrar('COMANDO_REGISTRADO', { usuario: req.usuario.id, dispositivo: String(req.dispositivo._id) });
    res.status(202).json({ aceito: true, comando: comando.trim() });
  } catch (err) { next(err); }
};

// ---------------- Compartilhamento (só o proprietário) ----------------
exports.adicionarMembro = async (req, res, next) => {
  try {
    const { email } = req.body;
    // typeof evita injeção de operador do Mongo
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw erro(400, 'E-mail inválido');
    const alvo = await Usuario.findOne({ email: email.toLowerCase().trim() }).select('_id');
    if (!alvo) throw erro(404, 'Nenhum usuário cadastrado com esse e-mail');
    if (String(alvo._id) === String(req.dispositivo.donoId)) throw erro(409, 'Esse usuário já é o proprietário do sensor');
    if (req.dispositivo.membros.some((m) => String(m) === String(alvo._id))) throw erro(409, 'Esse usuário já tem acesso ao sensor');
    await Dispositivo.updateOne({ _id: req.dispositivo._id }, { $addToSet: { membros: alvo._id } });
    log.registrar('SENSOR_COMPARTILHADO', { usuario: req.usuario.id, dispositivo: String(req.dispositivo._id), com: String(alvo._id) });
    res.status(201).json(serializar(await carregar({ _id: req.dispositivo._id }), req.usuario.id));
  } catch (err) { next(err); }
};

// O proprietário remove qualquer membro; um membro só pode sair (remover a si mesmo)
exports.removerMembro = async (req, res, next) => {
  try {
    const alvo = req.params.usuarioId === 'eu' ? req.usuario.id : req.params.usuarioId;
    if (!req.ehProprietario && String(alvo) !== String(req.usuario.id)) {
      throw erro(403, 'Só o proprietário pode remover outros usuários');
    }
    await Dispositivo.updateOne({ _id: req.dispositivo._id }, { $pull: { membros: alvo } });
    log.registrar('SENSOR_MEMBRO_REMOVIDO', { usuario: req.usuario.id, dispositivo: String(req.dispositivo._id), removido: String(alvo) });
    res.json({ removido: true });
  } catch (err) { next(err); }
};

// ---------------- Calibração do sensor de solo (dono ou membro) ----------------
const numero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

async function gravarCalibracao(req, parcial) {
  const atual = req.dispositivo.calibracao?.toObject?.() || req.dispositivo.calibracao || {};
  const nova = { seco: atual.seco, molhado: atual.molhado, ...parcial, calibradoEm: new Date(), calibradoPor: req.usuario.id };
  await Dispositivo.updateOne({ _id: req.dispositivo._id }, { calibracao: nova });
  calibracao.invalidar(req.dispositivo.canalId);
  log.registrar('SENSOR_CALIBRADO', { usuario: req.usuario.id, dispositivo: String(req.dispositivo._id) });
  return nova;
}

// Informa os dois pontos de uma vez (manual). recalcular=true reaplica às leituras antigas.
exports.calibrar = async (req, res, next) => {
  try {
    const seco = numero(req.body.seco);
    const molhado = numero(req.body.molhado);
    if (seco === null || molhado === null) throw erro(400, 'Informe seco e molhado (números)');
    if (seco === molhado) throw erro(400, 'Os valores seco e molhado precisam ser diferentes');
    if ([seco, molhado].some((v) => v < 0 || v > 65535)) throw erro(400, 'Valores fora da faixa do ADC (0 a 65535)');
    const nova = await gravarCalibracao(req, { seco, molhado });
    const recalculadas = req.body.recalcular === true ? await calibracao.recalcularHistorico(req.dispositivo.canalId, nova) : 0;
    res.json({ calibracao: nova, recalculadas });
  } catch (err) { next(err); }
};

// Guiado: com o sensor no ar ou na água, grava a média das últimas leituras brutas como ponto seco/molhado
exports.capturarPonto = async (req, res, next) => {
  try {
    const { ponto } = req.body;
    if (ponto !== 'seco' && ponto !== 'molhado') throw erro(400, "Informe ponto: 'seco' ou 'molhado'");
    const amostra = await calibracao.amostraBruta(req.dispositivo.canalId);
    if (!amostra) throw erro(422, 'Ainda não chegaram leituras brutas deste sensor nos últimos 10 minutos');
    if (amostra.amostras < 2) throw erro(422, `Só chegou ${amostra.amostras} leitura; aguarde pelo menos 2 (o sensor envia a cada ${req.dispositivo.intervaloSegundos} s)`);
    const nova = await gravarCalibracao(req, { [ponto]: amostra.media });
    res.json({ calibracao: nova, amostra });
  } catch (err) { next(err); }
};

exports.recalcular = async (req, res, next) => {
  try {
    const c = req.dispositivo.calibracao;
    if (!calibracao.completa(c)) throw erro(409, 'Calibre os dois pontos (seco e molhado) antes de recalcular');
    res.json({ recalculadas: await calibracao.recalcularHistorico(req.dispositivo.canalId, c) });
  } catch (err) { next(err); }
};

// Volta a usar a calibração padrão do servidor (.env)
exports.removerCalibracao = async (req, res, next) => {
  try {
    await Dispositivo.updateOne({ _id: req.dispositivo._id }, { $unset: { calibracao: '' } });
    calibracao.invalidar(req.dispositivo.canalId);
    log.registrar('SENSOR_CALIBRACAO_REMOVIDA', { usuario: req.usuario.id, dispositivo: String(req.dispositivo._id) });
    res.json({ removida: true });
  } catch (err) { next(err); }
};
