const mongoose = require('mongoose');

const dispositivoSchema = new mongoose.Schema({
  donoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Usuario', required: true, index: true },
  nome: { type: String, required: true, trim: true },
  // Canal do ThingSpeak. Único: um canal pertence a um só usuário
  canalId: { type: String, required: true, unique: true, trim: true },
  // Outros usuários que podem usar o sensor. Só o dono (donoId) gerencia essa lista.
  membros: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Usuario', index: true }],
  intervaloSegundos: { type: Number, min: 15, default: 60 }, // configuração do dispositivo
  // Calibração do sensor de solo (valores BRUTOS do ADC). Sem ela vale SOLO_RAW_* do .env.
  calibracao: {
    seco: Number,       // leitura com o sensor no ar
    molhado: Number,    // leitura com o sensor na água
    calibradoEm: Date,
    calibradoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'Usuario' },
  },
  comandos: [{
    comando: { type: String, required: true },
    registradoEm: { type: Date, default: Date.now },
  }],
}, { timestamps: true });

module.exports = mongoose.model('Dispositivo', dispositivoSchema);
