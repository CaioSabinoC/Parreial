const Safra = require('../models/Safra');
const Previsao = require('../models/Previsao');
const { temAcessoAoCanal } = require('../services/acessoService');
const previsaoService = require('../services/previsaoService');
const { bloquear } = require('../middlewares/dono');

exports.criar = async (req, res, next) => {
  try {
    // Só campos permitidos; donoId vem do token (o corpo não pode definir dono nem status)
    const { nome, variedade, grausDiaColheita, areaHa, dataPoda, produtividadeBaseKgHa, canalId } = req.body;
    // Não dá para ligar a safra a um sensor ao qual o usuário não tem acesso
    if (canalId && !(await temAcessoAoCanal(req.usuario.id, canalId))) {
      return bloquear(req, res, 'canal', canalId);
    }
    const safra = await Safra.create({
      nome, variedade, grausDiaColheita, areaHa, dataPoda, produtividadeBaseKgHa, canalId, donoId: req.usuario.id,
    });
    res.status(201).json(safra);
  } catch (err) {
    if (err.name === 'ValidationError') err.status = 400;
    next(err);
  }
};

exports.listar = async (req, res, next) => {
  try {
    const filtro = { donoId: req.usuario.id };
    if (typeof req.query.status === 'string') filtro.status = req.query.status;
    res.json(await Safra.find(filtro).sort({ dataPoda: -1 }));
  } catch (err) { next(err); }
};

exports.buscar = async (req, res, next) => {
  try {
    res.json(req.safra); // já conferida por safraDoDono
  } catch (err) { next(err); }
};

exports.encerrar = async (req, res, next) => {
  try {
    const { colheitaRealKg } = req.body;
    if (typeof colheitaRealKg !== 'number' || colheitaRealKg < 0) {
      return res.status(400).json({ erro: 'Informe colheitaRealKg (número >= 0)' });
    }
    const safra = await Safra.findOneAndUpdate(
      { _id: req.params.id, donoId: req.usuario.id }, // dono conferido também na escrita
      { status: 'encerrada', colheitaRealKg, encerradaEm: new Date() },
      { new: true }
    );
    if (!safra) return res.status(404).json({ erro: 'Safra não encontrada' });
    res.json(safra);
  } catch (err) { next(err); }
};

exports.previsao = async (req, res, next) => {
  try {
    res.json(await previsaoService.calcularPrevisao(req.params.id, req.usuario.id, { persistir: true }));
  } catch (err) { next(err); }
};

exports.historicoPrevisoes = async (req, res, next) => {
  try {
    res.json(await Previsao.find({ safraId: req.safra._id }).sort({ calculadaEm: 1 }));
  } catch (err) { next(err); }
};

exports.previsaoPeriodo = async (req, res, next) => {
  try {
    const inicio = new Date(req.query.inicio);
    const fim = new Date(req.query.fim);
    if (Number.isNaN(inicio) || Number.isNaN(fim)) {
      return res.status(400).json({ erro: 'Use ?inicio=AAAA-MM-DD&fim=AAAA-MM-DD' });
    }
    res.json(await previsaoService.previsaoPorPeriodo(inicio, fim, req.usuario.id));
  } catch (err) { next(err); }
};

// Painel: todas as safras do usuário já com a previsão calculada (SEM gravar no histórico).
// Safra sem leituras volta com previsao: null e o motivo em previsaoErro.
exports.painel = async (req, res, next) => {
  try {
    const safras = await Safra.find({ donoId: req.usuario.id }).sort({ dataPoda: -1 }).lean();
    const itens = await Promise.all(safras.map(async (safra) => {
      try {
        return { ...safra, previsao: await previsaoService.calcularPrevisao(safra._id, req.usuario.id) };
      } catch (err) {
        if (err.status && err.status < 500) return { ...safra, previsao: null, previsaoErro: err.message };
        throw err;
      }
    }));
    res.json(itens);
  } catch (err) { next(err); }
};

// Edita a safra, inclusive o sensor ligado a ela. Vários safras podem usar o mesmo sensor.
// canalId vazio/null = usar todos os sensores do usuário. donoId e status nunca mudam por aqui.
exports.editar = async (req, res, next) => {
  try {
    const campos = ['nome', 'variedade', 'areaHa', 'dataPoda', 'produtividadeBaseKgHa', 'grausDiaColheita'];
    for (const c of campos) if (req.body[c] !== undefined) req.safra[c] = req.body[c];
    if (req.body.canalId !== undefined) {
      const canalId = req.body.canalId;
      if (canalId === null || canalId === '') {
        req.safra.canalId = undefined;
      } else {
        if (typeof canalId !== 'string' || !(await temAcessoAoCanal(req.usuario.id, canalId))) {
          return bloquear(req, res, 'canal', canalId);
        }
        req.safra.canalId = canalId;
      }
    }
    res.json(await req.safra.save());
  } catch (err) {
    if (err.name === 'ValidationError') err.status = 400;
    next(err);
  }
};
