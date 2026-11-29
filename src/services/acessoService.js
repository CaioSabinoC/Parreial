const Dispositivo = require('../models/Dispositivo');

// Um sensor pode ser usado pelo dono e pelos membros com quem ele compartilhou.
// Esta é a ÚNICA definição de "quem tem acesso a um sensor": todo filtro passa por aqui.
const filtroAcesso = (usuarioId) => ({ $or: [{ donoId: usuarioId }, { membros: usuarioId }] });

// Canais (ThingSpeak) que o usuário pode ler
async function canaisDoUsuario(usuarioId) {
  const dispositivos = await Dispositivo.find(filtroAcesso(usuarioId)).select('canalId').lean();
  return dispositivos.map((d) => d.canalId);
}

const temAcessoAoCanal = (usuarioId, canalId) =>
  Dispositivo.exists({ canalId: String(canalId), ...filtroAcesso(usuarioId) });

module.exports = { filtroAcesso, canaisDoUsuario, temAcessoAoCanal };
