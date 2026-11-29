const router = require('express').Router();
const c = require('../controllers/dispositivoController');
const { dispositivoDoDono, soProprietario } = require('../middlewares/dono');

router.post('/', c.criar);
router.get('/', c.listar);

router.get('/:id', dispositivoDoDono, c.buscar);
router.patch('/:id', dispositivoDoDono, c.alterar);
router.post('/:id/comandos', dispositivoDoDono, c.comandar);

// Compartilhamento: só o proprietário adiciona; o membro pode sair (DELETE .../membros/eu)
router.post('/:id/membros', dispositivoDoDono, soProprietario, c.adicionarMembro);
router.delete('/:id/membros/:usuarioId', dispositivoDoDono, c.removerMembro);

// Calibração do sensor de solo
router.put('/:id/calibracao', dispositivoDoDono, c.calibrar);
router.post('/:id/calibracao/capturar', dispositivoDoDono, c.capturarPonto);
router.post('/:id/calibracao/recalcular', dispositivoDoDono, c.recalcular);
router.delete('/:id/calibracao', dispositivoDoDono, c.removerCalibracao);

module.exports = router;
